// dsh.ts 模块：封装该文件相关的类型、常量与函数实现
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { extractLaunchToken, maskTokenInLine } from './compat';
import { effectiveRegistry } from './config';
import { broadcast } from './events';
import { paths } from './paths';

/** handle 函数的业务处理逻辑。
 */
export type DshState = 'stopped' | 'starting' | 'running' | 'error';

// 局部变量 proc 用于当前步骤处理
let proc: ChildProcess | null = null;
// 局部变量 state 用于当前步骤处理
let state: DshState = 'stopped';
// 局部变量 httpReady 用于当前步骤处理
let httpReady = false;
// 局部变量 runningEnvId 用于当前步骤处理
let runningEnvId: string | null = null;
// 局部变量 runningDshVersion 用于当前步骤处理
let runningDshVersion: string | null = null;
// 局部变量 startedAtMs 用于当前步骤处理
let startedAtMs = 0;
// 局部变量 lastExit 用于当前步骤处理
let lastExit: string | null = null;
// 局部变量 launchToken 用于当前步骤处理
let launchToken: string | null = null;
// 局部变量 tokenSource 用于当前步骤处理
let tokenSource: string | null = null;
// 局部变量 tokenFileCheckedAt 用于当前步骤处理
let tokenFileCheckedAt = 0;
// 局部变量 stoppingIntentional 用于当前步骤处理
let stoppingIntentional = false;

// 局部变量 logRing 用于当前步骤处理
const logRing: string[] = [];
// 局部变量 tailBuf 用于当前步骤处理
let tailBuf = '';
// 局部变量 logStream 用于当前步骤处理
let logStream: fs.WriteStream | null = null;
// 局部变量 logWrittenBytes 用于当前步骤处理
let logWrittenBytes = 0;
// 局部变量 MAX_LOG_BYTES 用于当前步骤处理
const MAX_LOG_BYTES = 20 * 1024 * 1024;

// 局部变量 lifecycleQueue 用于当前步骤处理
let lifecycleQueue: Promise<unknown> = Promise.resolve();

/** enqueueLifecycle 函数的业务处理逻辑。
 * @param fn fn 入参
 * @returns 处理结果
 */
export const enqueueLifecycle = <T>(fn: () => Promise<T>): Promise<T> => {
  // 局部变量 next 用于当前步骤处理
  const next = lifecycleQueue.then(fn, fn);
  lifecycleQueue = next.then(() => undefined, () => undefined);
  return next;
};

/** publishStatus 函数的业务处理逻辑。
 */
const publishStatus = (): void => {
  /** broadcast 字段配置 */
  broadcast('dsh-status', getDshStatus());
};

/** openLogStream 函数的业务处理逻辑。
 */
const openLogStream = (): void => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    fs.mkdirSync(path.dirname(paths.dshLogFile), { recursive: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(paths.dshLogFile) && fs.statSync(paths.dshLogFile).size > MAX_LOG_BYTES) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try { fs.renameSync(paths.dshLogFile, `${paths.dshLogFile}.1`); } catch { }
    }
    logWrittenBytes = fs.existsSync(paths.dshLogFile) ? fs.statSync(paths.dshLogFile).size : 0;
    logStream = fs.createWriteStream(paths.dshLogFile, { flags: 'a' });
    // 监听写入流错误（如磁盘写满或卷只读），避免未捕获 error 事件使管理进程退出
    logStream.on('error', (err) => {
      console.error('[manager] DSH 日志写入流异常:', err.message);
      logStream = null;
    });
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    logStream = null;
    console.error('[manager] 打开 DSH 日志失败:', (e instanceof Error ? e.message : String(e)));
  }
};

/** closeLogStream 函数的业务处理逻辑。
 */
const closeLogStream = (): void => {
  // 局部变量 s 用于当前步骤处理
  const s = logStream;
  logStream = null;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (s) { try { s.end(); } catch { } }
};

/** pushDshLine 函数的业务处理逻辑。
 * @param rawLine rawLine 入参
 * @param level level 入参
 */
const pushDshLine = (rawLine: string, level: 'stdout' | 'stderr'): void => {
  // 局部变量 line 用于当前步骤处理
  const line = rawLine.replace(/\r$/, '');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!line.trim()) {
    return;
  }
  logRing.push(line);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (logRing.length > 1200) {
    logRing.splice(0, logRing.length - 1000);
  }

  tailBuf = (tailBuf + '\n' + line).slice(-16384);
  // 局部变量 found 用于当前步骤处理
  const found = extractLaunchToken(tailBuf, process.env.DSH_LAUNCH_TOKEN_PATTERN);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (found && found !== launchToken && tokenSource !== 'env') {
    launchToken = found;
    tokenSource = 'log';
  }

  process.stdout.write(`[dsh] ${line}\n`);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (logStream) {
    // 二进制缓冲区对象，供后续处理使用
    const buf = Buffer.from(line + '\n', 'utf8');
    logStream.write(buf);
    logWrittenBytes += buf.length;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (logWrittenBytes > MAX_LOG_BYTES) {
      /** closeLogStream 字段配置 */
      closeLogStream();
      // 尝试执行下方操作，异常时交由捕获块处理
      try { fs.renameSync(paths.dshLogFile, `${paths.dshLogFile}.1`); } catch { }
      /** openLogStream 字段配置 */
      openLogStream();
    }
  }
  /** broadcast 字段配置 */
  broadcast('log', { source: level === 'stderr' ? 'dsh-err' : 'dsh', line: maskTokenInLine(line) });
};

/** 读取并返回所需的getToken数据结果。
 */
export const getToken = (): { token: string | null; source: string | null } => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (process.env.DSH_TOKEN && process.env.DSH_TOKEN.trim()) {
    return { token: process.env.DSH_TOKEN.trim(), source: 'env' };
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (process.env.DSH_TOKEN_FILE) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 t 用于当前步骤处理
      const t = fs.readFileSync(process.env.DSH_TOKEN_FILE, 'utf8').trim();
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (t) {
        return { token: t, source: 'env-file' };
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { }
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (launchToken) {
    return { token: launchToken, source: tokenSource || 'log' };
  }
  // 上次日志探针未命中后的短窗口内跳过重复同步读取，降低页面请求开销
  // 控制分支处理说明
  /** if  字段配置 */
  if (Date.now() - tokenFileCheckedAt < 3000) {
    return { token: null, source: null };
  }
  tokenFileCheckedAt = Date.now();
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 文件或进程状态信息，供后续处理使用
    const st = fs.statSync(paths.dshLogFile);
    // 局部变量 start 用于当前步骤处理
    const start = Math.max(0, st.size - 512 * 1024);
    // 局部变量 fd 用于当前步骤处理
    const fd = fs.openSync(paths.dshLogFile, 'r');
    // 二进制缓冲区对象，供后续处理使用
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    // 局部变量 t 用于当前步骤处理
    const t = extractLaunchToken(buf.toString('utf8'), process.env.DSH_LAUNCH_TOKEN_PATTERN);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (t) { launchToken = t; tokenSource = 'log'; return { token: t, source: 'log' }; }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
  return { token: null, source: null };
};

/** pollReady 函数的业务处理逻辑。
 * @param child child 入参
 * @returns 处理结果
 */
const pollReady = async (child: ChildProcess): Promise<void> => {
  // 局部变量 deadline 用于当前步骤处理
  const deadline = Date.now() + 120000;
  // 条件满足时执行对应分支处理
  /** while  字段配置 */
  while (Date.now() < deadline) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (proc !== child || child.exitCode !== null) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 上游或文件系统响应对象，供后续处理使用
      const res = await fetch(`${paths.dshOrigin}/`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (res.status < 600) {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (res.status === 401 && !getToken().token) {
          // DSH 先开 HTTP 端口再打印 launch token URL，最多额外等 8 秒让 token 写入日志
          const tokenDeadline = Date.now() + 8000;
          // 条件满足时执行对应分支处理
          /** while  字段配置 */
          while (Date.now() < tokenDeadline && proc === child && child.exitCode === null && !getToken().token) {
            await new Promise((r) => setTimeout(r, 300));
          }
        }
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (proc === child && child.exitCode === null) {
          httpReady = true;
          state = 'running';
          /** publishStatus 字段配置 */
          publishStatus();
          console.log(`[manager] DSH HTTP 已就绪 (status=${res.status}, token=${getToken().token ? 'captured' : 'none'})`);
        }
        return;
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { }
    await new Promise((r) => setTimeout(r, 1000));
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (proc === child) {
    console.log('[manager] DSH 120 秒内 HTTP 未就绪');
    /** publishStatus 字段配置 */
    publishStatus();
  }
};

/** startProcessNow 函数的业务处理逻辑。
 * @param opts 函数具名参数选项对象
 * @returns 处理结果
 */
export const startProcessNow = async (opts: { envId: string; entryJs: string; homeDir: string; cwd: string; dshVersion: string }): Promise<void> => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (proc && proc.exitCode === null) {
    await stopProcessNow();
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(opts.entryJs)) {
    state = 'error';
    lastExit = `dsh 入口文件不存在: ${opts.entryJs}`;
    /** publishStatus 字段配置 */
    publishStatus();
    return;
  }
  fs.mkdirSync(opts.homeDir, { recursive: true });
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.mkdirSync(opts.cwd, { recursive: true }); } catch { }

  /** openLogStream 字段配置 */
  openLogStream();
  tailBuf = '';
  launchToken = process.env.DSH_TOKEN?.trim() || null;
  tokenSource = launchToken ? 'env' : null;
  tokenFileCheckedAt = 0;
  httpReady = false;
  stoppingIntentional = false;
  state = 'starting';
  lastExit = null;
  runningEnvId = opts.envId;
  runningDshVersion = opts.dshVersion;
  startedAtMs = Date.now();

  // 默认给 DSH 主进程设置 V8 堆上限，可通过 DSH_MAX_OLD_SPACE_MB 环境变量调整
  const heapMb = Number(process.env.DSH_MAX_OLD_SPACE_MB) || 1024;
  // 运行环境信息对象，供后续处理使用
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    /** NODE_OPTIONS 字段配置 */
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --max-old-space-size=${heapMb}`.trim(),
    // 配置对象字段项
    /** DSH_HOME 字段配置 */
    DSH_HOME: opts.homeDir,
    // 配置对象字段项
    /** NPM_CONFIG_REGISTRY 字段配置 */
    NPM_CONFIG_REGISTRY: effectiveRegistry(),
    // 配置对象字段项
    /** npm_config_registry 字段配置 */
    npm_config_registry: effectiveRegistry(),
    // 配置对象字段项
    /** PATH 字段配置 */
    PATH: `${path.resolve(path.dirname(opts.entryJs), '..', '..', '..', 'bin')}:${process.env.PATH || ''}`,
  };
  // 局部变量 args 用于当前步骤处理
  const args = [opts.entryJs, 'web', '--no-open', '--port', String(paths.dshPort)];
  logRing.push(`[manager] 启动 DSH 环境=${opts.envId} 版本=${opts.dshVersion} 入口=${opts.entryJs}`);
  console.log(`[manager] 启动 DSH: ${process.execPath} ${args.join(' ')} (cwd=${opts.cwd}, DSH_HOME=${opts.homeDir})`);

  // 局部变量 child 用于当前步骤处理
  let child: ChildProcess;
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    child = spawn(process.execPath, args, { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    state = 'error';
    lastExit = (e instanceof Error ? e.message : String(e));
    /** publishStatus 字段配置 */
    publishStatus();
    return;
  }
  proc = child;

  /** onData 函数的业务处理逻辑。
   * @param level 日志来源级别
   * @param d 数据块内容
   */
  const lineBuffers: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
  /** handleChunk 处理逻辑。
   * @param level 日志来源级别
   * @param chunk 原始输出缓冲
   */
  const handleChunk = (level: 'stdout' | 'stderr', chunk: Buffer): void => {
    // 与上次残留拼接后再按换行拆分，避免跨 chunk 断行破坏日志与 launch token 捕获
    // 控制分支处理说明
    /** if  字段配置 */
    lineBuffers[level] += chunk.toString('utf8');
    // 局部变量 parts 用于当前步骤处理
    const parts = lineBuffers[level].split('\n');
    lineBuffers[level] = parts.pop() ?? '';
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const l of parts) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (l.trim()) {
        /** pushDshLine 字段配置 */
        pushDshLine(l, level);
      }
    }
  };
  child.stdout?.on('data', (d: Buffer) => handleChunk('stdout', d));
  child.stderr?.on('data', (d: Buffer) => handleChunk('stderr', d));
  child.on('close', () => {
    // 进程退出时冲刷尚未以换行结尾的尾部残留
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const level of ['stdout', 'stderr'] as const) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (lineBuffers[level].trim()) {
        /** pushDshLine 字段配置 */
        pushDshLine(lineBuffers[level], level);
        lineBuffers[level] = '';
      }
    }
  });

  child.on('error', (err) => {
    /** pushDshLine 字段配置 */
    pushDshLine(`进程启动错误: ${err.message}`, 'stderr');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (proc === child) {
      state = 'error';
      httpReady = false;
      lastExit = err.message;
      proc = null;
      /** closeLogStream 字段配置 */
      closeLogStream();
      /** publishStatus 字段配置 */
      publishStatus();
    }
  });

  child.on('exit', (code, sig) => {
    /** pushDshLine 字段配置 */
    pushDshLine(`[manager] DSH 进程退出 code=${code} sig=${sig || ''}`, 'stderr');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (proc === child) {
      proc = null;
      httpReady = false;
      lastExit = `code=${code} sig=${sig || ''}`;
      state = stoppingIntentional ? 'stopped' : 'error';
      /** closeLogStream 字段配置 */
      closeLogStream();
      /** publishStatus 字段配置 */
      publishStatus();
    }
  });

  /** publishStatus 字段配置 */
  publishStatus();
  void pollReady(child);
};

/** stopProcessNow 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const stopProcessNow = async (): Promise<void> => {
  stoppingIntentional = true;
  // 目标路径或参数对象，供后续处理使用
  const p = proc;
  httpReady = false;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!p) {
    state = 'stopped';
    /** publishStatus 字段配置 */
    publishStatus();
    return;
  }
  await new Promise<void>((resolve) => {
    // 局部变量 done 用于当前步骤处理
    let done = false;
    // 局部变量 killTimer 用于当前步骤处理
    let killTimer: NodeJS.Timeout | null = null;
    // 局部变量 finishTimer 用于当前步骤处理
    let finishTimer: NodeJS.Timeout | null = null;
    /** finish 函数的业务处理逻辑。
     */
    const finish = () => {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!done) {
        done = true;
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (killTimer) {
          clearTimeout(killTimer);
        }
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (finishTimer) {
          clearTimeout(finishTimer);
        }
        resolve();
      }
    };
    p.once('exit', finish);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (p.pid && process.platform !== 'win32') {
        process.kill(-p.pid, 'SIGTERM');
      }
      else {
        p.kill('SIGTERM');
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { try { p.kill('SIGTERM'); } catch { finish(); } }
    killTimer = setTimeout(() => {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (p.exitCode === null) {
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (p.pid && process.platform !== 'win32') {
            process.kill(-p.pid, 'SIGKILL');
          }
          else {
            p.kill('SIGKILL');
          }
        }
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch { }
    }, 8000);
    killTimer.unref();
    finishTimer = setTimeout(finish, 10000);
    finishTimer.unref();
  });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (proc === p) {
    proc = null;
  }
  state = 'stopped';
  launchToken = process.env.DSH_TOKEN?.trim() || null;
  tokenSource = launchToken ? 'env' : null;
  tokenFileCheckedAt = 0;
  /** closeLogStream 字段配置 */
  closeLogStream();
  /** publishStatus 字段配置 */
  publishStatus();
};

/** isProcessRunningFor 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @returns 处理结果
 */
export const isProcessRunningFor = (envId: string): boolean => {
  return Boolean(proc && proc.exitCode === null && runningEnvId === envId);
};

/** isCurrentProcessRunning 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const isCurrentProcessRunning = (): boolean => {
  return Boolean(proc && proc.exitCode === null);
};

/** isDshHttpReady 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const isDshHttpReady = (): boolean => {
  return Boolean(httpReady && proc && proc.exitCode === null);
};

/** 读取并返回所需的getDshStatus数据结果。
 */
export const getDshStatus = () => {
  return {
    state,
    httpReady,
    runningEnvId,
    runningDshVersion,
    // 配置对象字段项
    /** pid 字段配置 */
    pid: proc && proc.exitCode === null ? proc.pid : null,
    // 配置对象字段项
    /** startedAt 字段配置 */
    startedAt: startedAtMs || null,
    // 配置对象字段项
    /** uptimeSec 字段配置 */
    uptimeSec: startedAtMs && state !== 'stopped' ? Math.floor((Date.now() - startedAtMs) / 1000) : 0,
    lastExit,
  };
};

/** 读取并返回所需的getRecentLogs数据结果。
 * @returns 处理结果
 */
export const getRecentLogs = (): string[] => {
  return logRing.slice(-500).map(maskTokenInLine);
};
