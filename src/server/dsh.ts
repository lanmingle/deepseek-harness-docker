// DSH 子进程管理：启停与串行生命周期队列、状态广播、launch token 捕获与日志缓冲
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { extractLaunchToken, maskTokenInLine } from './compat';
import { effectiveRegistry } from './config';
import { broadcast } from './events';
import { paths } from './paths';

export type DshState = 'stopped' | 'starting' | 'running' | 'error';

let proc: ChildProcess | null = null;
let state: DshState = 'stopped';
let httpReady = false;
let runningEnvId: string | null = null;
let runningDshVersion: string | null = null;
let startedAtMs = 0;
let lastExit: string | null = null;
let launchToken: string | null = null;
let tokenSource: string | null = null;
let tokenFileCheckedAt = 0;
let stoppingIntentional = false;

const logRing: string[] = [];
let tailBuf = '';
let logStream: fs.WriteStream | null = null;
let logWrittenBytes = 0;
const MAX_LOG_BYTES = 20 * 1024 * 1024;

let lifecycleQueue: Promise<unknown> = Promise.resolve();

export const enqueueLifecycle = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = lifecycleQueue.then(fn, fn);
  lifecycleQueue = next.then(() => undefined, () => undefined);
  return next;
};

const publishStatus = (): void => {
  broadcast('dsh-status', getDshStatus());
};

const openLogStream = (): void => {
  try {
    fs.mkdirSync(path.dirname(paths.dshLogFile), { recursive: true });
    if (fs.existsSync(paths.dshLogFile) && fs.statSync(paths.dshLogFile).size > MAX_LOG_BYTES) {
      try { fs.renameSync(paths.dshLogFile, `${paths.dshLogFile}.1`); } catch { }
    }
    logWrittenBytes = fs.existsSync(paths.dshLogFile) ? fs.statSync(paths.dshLogFile).size : 0;
    logStream = fs.createWriteStream(paths.dshLogFile, { flags: 'a' });
    // 监听写入流错误（如磁盘写满或卷只读），避免未捕获 error 事件使管理进程退出
    logStream.on('error', (err) => {
      console.error('[manager] DSH 日志写入流异常:', err.message);
      logStream = null;
    });
  } catch (e) {
    logStream = null;
    console.error('[manager] 打开 DSH 日志失败:', (e instanceof Error ? e.message : String(e)));
  }
};

const closeLogStream = (): void => {
  const s = logStream;
  logStream = null;
  if (s) { try { s.end(); } catch { } }
};

const pushDshLine = (rawLine: string, level: 'stdout' | 'stderr'): void => {
  const line = rawLine.replace(/\r$/, '');
  if (!line.trim()) {
    return;
  }
  logRing.push(line);
  if (logRing.length > 1200) {
    logRing.splice(0, logRing.length - 1000);
  }

  tailBuf = (tailBuf + '\n' + line).slice(-16384);
  const found = extractLaunchToken(tailBuf, process.env.DSH_LAUNCH_TOKEN_PATTERN);
  if (found && found !== launchToken && tokenSource !== 'env') {
    launchToken = found;
    tokenSource = 'log';
  }

  process.stdout.write(`[dsh] ${line}\n`);
  if (logStream) {
    const buf = Buffer.from(line + '\n', 'utf8');
    logStream.write(buf);
    logWrittenBytes += buf.length;
    if (logWrittenBytes > MAX_LOG_BYTES) {
      closeLogStream();
      try { fs.renameSync(paths.dshLogFile, `${paths.dshLogFile}.1`); } catch { }
      openLogStream();
    }
  }
  broadcast('log', { source: level === 'stderr' ? 'dsh-err' : 'dsh', line: maskTokenInLine(line) });
};

export const getToken = (): { token: string | null; source: string | null } => {
  if (process.env.DSH_TOKEN && process.env.DSH_TOKEN.trim()) {
    return { token: process.env.DSH_TOKEN.trim(), source: 'env' };
  }
  if (process.env.DSH_TOKEN_FILE) {
    try {
      const t = fs.readFileSync(process.env.DSH_TOKEN_FILE, 'utf8').trim();
      if (t) {
        return { token: t, source: 'env-file' };
      }
    } catch { }
  }
  if (launchToken) {
    return { token: launchToken, source: tokenSource || 'log' };
  }
  // 上次日志探针未命中后的短窗口内跳过重复同步读取，降低页面请求开销
  if (Date.now() - tokenFileCheckedAt < 3000) {
    return { token: null, source: null };
  }
  tokenFileCheckedAt = Date.now();
  try {
    const st = fs.statSync(paths.dshLogFile);
    const start = Math.max(0, st.size - 512 * 1024);
    const fd = fs.openSync(paths.dshLogFile, 'r');
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    const t = extractLaunchToken(buf.toString('utf8'), process.env.DSH_LAUNCH_TOKEN_PATTERN);
    if (t) { launchToken = t; tokenSource = 'log'; return { token: t, source: 'log' }; }
  } catch { }
  return { token: null, source: null };
};

const pollReady = async (child: ChildProcess): Promise<void> => {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (proc !== child || child.exitCode !== null) {
      return;
    }
    try {
      const res = await fetch(`${paths.dshOrigin}/`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
      if (res.status < 600) {
        if (res.status === 401 && !getToken().token) {
          // DSH 先开 HTTP 端口再打印 launch token URL，最多额外等 8 秒让 token 写入日志
          const tokenDeadline = Date.now() + 8000;
          while (Date.now() < tokenDeadline && proc === child && child.exitCode === null && !getToken().token) {
            await new Promise((r) => setTimeout(r, 300));
          }
        }
        if (proc === child && child.exitCode === null) {
          httpReady = true;
          state = 'running';
          publishStatus();
          console.log(`[manager] DSH HTTP 已就绪 (status=${res.status}, token=${getToken().token ? 'captured' : 'none'})`);
        }
        return;
      }
    } catch { }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (proc === child) {
    console.log('[manager] DSH 120 秒内 HTTP 未就绪');
    publishStatus();
  }
};

export const startProcessNow = async (opts: { envId: string; entryJs: string; homeDir: string; cwd: string; dshVersion: string }): Promise<void> => {
  if (proc && proc.exitCode === null) {
    await stopProcessNow();
  }
  if (!fs.existsSync(opts.entryJs)) {
    state = 'error';
    lastExit = `dsh 入口文件不存在: ${opts.entryJs}`;
    publishStatus();
    return;
  }
  fs.mkdirSync(opts.homeDir, { recursive: true });
  try { fs.mkdirSync(opts.cwd, { recursive: true }); } catch { }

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
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --max-old-space-size=${heapMb}`.trim(),
    DSH_HOME: opts.homeDir,
    NPM_CONFIG_REGISTRY: effectiveRegistry(),
    npm_config_registry: effectiveRegistry(),
    PATH: `${path.resolve(path.dirname(opts.entryJs), '..', '..', '..', 'bin')}:${process.env.PATH || ''}`,
  };
  const args = [opts.entryJs, 'web', '--no-open', '--port', String(paths.dshPort)];
  logRing.push(`[manager] 启动 DSH 环境=${opts.envId} 版本=${opts.dshVersion} 入口=${opts.entryJs}`);
  console.log(`[manager] 启动 DSH: ${process.execPath} ${args.join(' ')} (cwd=${opts.cwd}, DSH_HOME=${opts.homeDir})`);

  let child: ChildProcess;
  try {
    child = spawn(process.execPath, args, { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  } catch (e) {
    state = 'error';
    lastExit = (e instanceof Error ? e.message : String(e));
    publishStatus();
    return;
  }
  proc = child;

  const lineBuffers: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
  const handleChunk = (level: 'stdout' | 'stderr', chunk: Buffer): void => {
    // 与上次残留拼接后再按换行拆分，避免跨 chunk 断行破坏日志与 launch token 捕获
    lineBuffers[level] += chunk.toString('utf8');
    const parts = lineBuffers[level].split('\n');
    lineBuffers[level] = parts.pop() ?? '';
    for (const l of parts) {
      if (l.trim()) {
        pushDshLine(l, level);
      }
    }
  };
  child.stdout?.on('data', (d: Buffer) => handleChunk('stdout', d));
  child.stderr?.on('data', (d: Buffer) => handleChunk('stderr', d));
  child.on('close', () => {
    // 进程退出时冲刷尚未以换行结尾的尾部残留
    for (const level of ['stdout', 'stderr'] as const) {
      if (lineBuffers[level].trim()) {
        pushDshLine(lineBuffers[level], level);
        lineBuffers[level] = '';
      }
    }
  });

  child.on('error', (err) => {
    pushDshLine(`进程启动错误: ${err.message}`, 'stderr');
    if (proc === child) {
      state = 'error';
      httpReady = false;
      lastExit = err.message;
      proc = null;
      closeLogStream();
      publishStatus();
    }
  });

  child.on('exit', (code, sig) => {
    pushDshLine(`[manager] DSH 进程退出 code=${code} sig=${sig || ''}`, 'stderr');
    if (proc === child) {
      proc = null;
      httpReady = false;
      lastExit = `code=${code} sig=${sig || ''}`;
      state = stoppingIntentional ? 'stopped' : 'error';
      closeLogStream();
      publishStatus();
    }
  });

  publishStatus();
  void pollReady(child);
};

export const stopProcessNow = async (): Promise<void> => {
  stoppingIntentional = true;
  const p = proc;
  httpReady = false;
  if (!p) {
    state = 'stopped';
    publishStatus();
    return;
  }
  await new Promise<void>((resolve) => {
    let done = false;
    let killTimer: NodeJS.Timeout | null = null;
    let finishTimer: NodeJS.Timeout | null = null;
    const finish = () => {
      if (!done) {
        done = true;
        if (killTimer) {
          clearTimeout(killTimer);
        }
        if (finishTimer) {
          clearTimeout(finishTimer);
        }
        resolve();
      }
    };
    p.once('exit', finish);
    try {
      if (p.pid && process.platform !== 'win32') {
        process.kill(-p.pid, 'SIGTERM');
      }
      else {
        p.kill('SIGTERM');
      }
    } catch { try { p.kill('SIGTERM'); } catch { finish(); } }
    killTimer = setTimeout(() => {
      try {
        if (p.exitCode === null) {
          if (p.pid && process.platform !== 'win32') {
            process.kill(-p.pid, 'SIGKILL');
          }
          else {
            p.kill('SIGKILL');
          }
        }
      } catch { }
    }, 8000);
    killTimer.unref();
    finishTimer = setTimeout(finish, 10000);
    finishTimer.unref();
  });
  if (proc === p) {
    proc = null;
  }
  state = 'stopped';
  launchToken = process.env.DSH_TOKEN?.trim() || null;
  tokenSource = launchToken ? 'env' : null;
  tokenFileCheckedAt = 0;
  closeLogStream();
  publishStatus();
};

export const isProcessRunningFor = (envId: string): boolean => {
  return Boolean(proc && proc.exitCode === null && runningEnvId === envId);
};

export const isCurrentProcessRunning = (): boolean => {
  return Boolean(proc && proc.exitCode === null);
};

export const isDshHttpReady = (): boolean => {
  return Boolean(httpReady && proc && proc.exitCode === null);
};

export const getDshStatus = () => {
  return {
    state,
    httpReady,
    runningEnvId,
    runningDshVersion,
    pid: proc && proc.exitCode === null ? proc.pid : null,
    startedAt: startedAtMs || null,
    uptimeSec: startedAtMs && state !== 'stopped' ? Math.floor((Date.now() - startedAtMs) / 1000) : 0,
    lastExit,
  };
};

export const getRecentLogs = (): string[] => {
  return logRing.slice(-500).map(maskTokenInLine);
};
