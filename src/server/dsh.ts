// DSH 子进程管理：串行生命周期队列、启停与状态广播、launch token 捕获、日志缓冲与写盘轮转
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { extractLaunchToken, maskTokenInLine } from './compat';
import { effectiveRegistry } from './config';
import { broadcast } from './events';
import { paths } from './paths';

export type DshState = 'stopped' | 'starting' | 'running' | 'error';

export interface DshLogEntry {
  seq: number;
  source: 'dsh' | 'dsh-err' | 'manager';
  line: string;
}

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

const logEntries: DshLogEntry[] = [];
let logSeq = 0;
let tailBuf = '';
let logStream: fs.WriteStream | null = null;
let logStreamOwner: ChildProcess | null = null;
let logWrittenBytes = 0;
const MAX_LOG_BYTES = 20 * 1024 * 1024;
const closedChildren = new WeakSet<ChildProcess>();

const START_CONFIRM_WINDOW_MS = 2000;
const STOP_TERM_GRACE_MS = 8000;
const STOP_KILL_WAIT_MS = 10000;
const CLOSE_FLUSH_WAIT_MS = 300;

let lifecycleQueue: Promise<unknown> = Promise.resolve();

/** 将 DSH 启停等生命周期操作串行排队执行：前序失败不阻塞后续任务，并透传本次任务结果。 */
export const enqueueLifecycle = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = lifecycleQueue.then(fn, fn);
  lifecycleQueue = next.then(() => undefined, () => undefined);
  return next;
};

const isProcessAlive = (p: ChildProcess | null | undefined): boolean => {
  return Boolean(p && p.exitCode === null && p.signalCode === null);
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
    // 监听写入流 error（如磁盘写满或卷只读），避免未捕获异常使管理进程退出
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

const appendLogEntry = (source: DshLogEntry['source'], line: string): void => {
  logSeq += 1;
  const entry: DshLogEntry = { seq: logSeq, source, line };
  logEntries.push(entry);
  if (logEntries.length > 1200) {
    logEntries.splice(0, logEntries.length - 1000);
  }
  broadcast('log', { source, line: maskTokenInLine(line), seq: entry.seq });
};

const writeLogFileLine = (line: string): void => {
  if (!logStream) {
    return;
  }
  const buf = Buffer.from(line + '\n', 'utf8');
  logStream.write(buf);
  logWrittenBytes += buf.length;
  if (logWrittenBytes > MAX_LOG_BYTES) {
    closeLogStream();
    try { fs.renameSync(paths.dshLogFile, `${paths.dshLogFile}.1`); } catch { }
    openLogStream();
  }
};

const pushDshLine = (rawLine: string, level: 'stdout' | 'stderr', owner: ChildProcess | null = null): void => {
  const line = rawLine.replace(/\r$/, '');
  if (!line.trim()) {
    return;
  }
  appendLogEntry(level === 'stderr' ? 'dsh-err' : 'dsh', line);
  const isCurrentOwner = owner === null || owner === logStreamOwner;
  if (isCurrentOwner) {
    tailBuf = (tailBuf + '\n' + line).slice(-16384);
    const found = extractLaunchToken(tailBuf, process.env.DSH_LAUNCH_TOKEN_PATTERN);
    if (found && found !== launchToken && tokenSource !== 'env') {
      launchToken = found;
      tokenSource = 'log';
    }
    writeLogFileLine(line);
  }
  process.stdout.write(`[dsh] ${line}\n`);
};

const pushManagerLine = (text: string): void => {
  const line = text.startsWith('[manager]') ? text : `[manager] ${text}`;
  appendLogEntry('manager', line);
  writeLogFileLine(line);
  process.stdout.write(`${line}\n`);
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
  // 上次日志探针未命中后的短窗口内跳过重复同步读取，降低页面轮询开销
  if (Date.now() - tokenFileCheckedAt < 3000) {
    return { token: null, source: null };
  }
  tokenFileCheckedAt = Date.now();
  let fd: number | null = null;
  try {
    const st = fs.statSync(paths.dshLogFile);
    const start = Math.max(0, st.size - 512 * 1024);
    const opened = fs.openSync(paths.dshLogFile, 'r');
    fd = opened;
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(opened, buf, 0, buf.length, start);
    const t = extractLaunchToken(buf.toString('utf8'), process.env.DSH_LAUNCH_TOKEN_PATTERN);
    if (t) {
      launchToken = t;
      tokenSource = 'log';
      return { token: t, source: 'log' };
    }
  } catch { } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch { }
    }
  }
  return { token: null, source: null };
};

const pollReady = async (child: ChildProcess): Promise<void> => {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (proc !== child || !isProcessAlive(child) || stoppingIntentional) {
      return;
    }
    try {
      const res = await fetch(`${paths.dshOrigin}/`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
      const status = res.status;
      await res.body?.cancel().catch(() => { });
      if (proc !== child || !isProcessAlive(child) || stoppingIntentional) {
        return;
      }
      if (status < 500) {
        if (status === 401 && !getToken().token) {
          // DSH 先监听 HTTP 端口再打印 launch token URL，最多额外等 8 秒让 token 写入日志
          const tokenDeadline = Date.now() + 8000;
          while (Date.now() < tokenDeadline && proc === child && isProcessAlive(child) && !stoppingIntentional && !getToken().token) {
            await new Promise((r) => setTimeout(r, 300));
          }
          if (!getToken().token) {
            // 401 且拿不到 token 时不算就绪，继续轮询直至超时
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
        }
        if (proc === child && isProcessAlive(child) && !stoppingIntentional) {
          httpReady = true;
          state = 'running';
          publishStatus();
          console.log(`[manager] DSH HTTP 已就绪 (status=${status}, token=${getToken().token ? 'captured' : 'none'})`);
        }
        return;
      }
    } catch { }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (proc === child && isProcessAlive(child) && !stoppingIntentional) {
    httpReady = false;
    state = 'error';
    lastExit = 'DSH HTTP 在 120 秒内未就绪（可能启动失败或端口被占用）';
    console.log('[manager] DSH 120 秒内 HTTP 未就绪');
    publishStatus();
  }
};

const parseHeapMb = (): number => {
  const raw = Number(process.env.DSH_MAX_OLD_SPACE_MB);
  if (Number.isInteger(raw) && raw >= 128) {
    return raw;
  }
  return 1024;
};

export interface StartProcessOptions {
  envId: string;
  entryJs: string;
  homeDir: string;
  cwd: string;
  dshVersion: string;
  binDir?: string;
}

export const startProcessNow = async (opts: StartProcessOptions): Promise<void> => {
  if (proc) {
    await stopProcessNow();
  }
  if (!fs.existsSync(opts.entryJs)) {
    const message = `dsh 入口文件不存在: ${opts.entryJs}`;
    state = 'error';
    httpReady = false;
    lastExit = message;
    publishStatus();
    throw new Error(message);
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

  // V8 堆上限通过 node argv 传入，避免 NODE_OPTIONS 污染 DSH 派生的插件子进程
  const heapMb = parseHeapMb();
  // 由入口文件上溯 5 级得到版本程序根并拼 bin 目录（<ver>/bin），可执行软链位于该处
  const computedBinDir = path.resolve(path.dirname(opts.entryJs), '..', '..', '..', '..', '..', 'bin');
  // 优先采用入口路径推导的 bin 目录，仅在其不存在且调用方显式传入 binDir 时回退
  const binDir = !fs.existsSync(computedBinDir) && opts.binDir ? opts.binDir : computedBinDir;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DSH_HOME: opts.homeDir,
    NPM_CONFIG_REGISTRY: effectiveRegistry(),
    npm_config_registry: effectiveRegistry(),
    PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}`,
  };
  const args = [`--max-old-space-size=${heapMb}`, opts.entryJs, 'web', '--no-open', '--port', String(paths.dshPort)];
  pushManagerLine(`启动 DSH 环境=${opts.envId} 版本=${opts.dshVersion} 入口=${opts.entryJs}`);
  console.log(`[manager] 启动 DSH: ${process.execPath} ${args.join(' ')} (cwd=${opts.cwd}, DSH_HOME=${opts.homeDir})`);

  let child: ChildProcess;
  try {
    child = spawn(process.execPath, args, { cwd: opts.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    state = 'error';
    httpReady = false;
    lastExit = message;
    logStreamOwner = null;
    closeLogStream();
    publishStatus();
    throw new Error(`启动 DSH 进程失败: ${message}`);
  }
  proc = child;
  logStreamOwner = child;

  const lineBuffers: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' };
  const handleChunk = (level: 'stdout' | 'stderr', chunk: Buffer): void => {
    // 拼接上次残留后按换行拆分，避免跨 chunk 断行破坏日志与 launch token 捕获
    lineBuffers[level] += chunk.toString('utf8');
    const parts = lineBuffers[level].split('\n');
    lineBuffers[level] = parts.pop() ?? '';
    for (const l of parts) {
      if (l.trim()) {
        pushDshLine(l, level, child);
      }
    }
  };
  const flushLineBuffers = (): void => {
    // 进程退出时冲刷未以换行结尾的尾部残留
    for (const level of ['stdout', 'stderr'] as const) {
      if (lineBuffers[level].trim()) {
        pushDshLine(lineBuffers[level], level, child);
      }
      lineBuffers[level] = '';
    }
  };
  child.stdout?.on('data', (d: Buffer) => handleChunk('stdout', d));
  child.stderr?.on('data', (d: Buffer) => handleChunk('stderr', d));

  let exitRecorded = false;
  child.on('error', (err) => {
    flushLineBuffers();
    pushManagerLine(`进程启动错误: ${err.message}`);
    if (proc === child) {
      httpReady = false;
      lastExit = err.message;
      state = 'error';
      const spawnFailed = child.pid === undefined;
      if (spawnFailed || !isProcessAlive(child)) {
        proc = null;
        if (logStreamOwner === child) {
          logStreamOwner = null;
          closeLogStream();
        }
      }
      publishStatus();
    }
  });

  child.on('exit', (code, sig) => {
    exitRecorded = true;
    if (proc === child) {
      httpReady = false;
      lastExit = `code=${code} sig=${sig || ''}`;
      state = stoppingIntentional ? 'stopped' : 'error';
      publishStatus();
    }
  });

  child.on('close', (code, sig) => {
    flushLineBuffers();
    if (exitRecorded) {
      pushManagerLine(`DSH 进程退出 code=${code} sig=${sig || ''}`);
    }
    if (logStreamOwner === child) {
      logStreamOwner = null;
      closeLogStream();
    }
    closedChildren.add(child);
    if (proc === child) {
      proc = null;
      httpReady = false;
      if (!exitRecorded) {
        lastExit = `code=${code} sig=${sig || ''}`;
      }
      state = stoppingIntentional ? 'stopped' : 'error';
      launchToken = process.env.DSH_TOKEN?.trim() || null;
      tokenSource = launchToken ? 'env' : null;
      tokenFileCheckedAt = 0;
      publishStatus();
    }
  });

  publishStatus();
  void pollReady(child);

  // 启动确认窗口：入口错误或进程提前退出时快速失败，避免上层任务误报成功
  const earlyError = await new Promise<Error | null>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (err: Error | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      child.off('error', onError);
      child.off('exit', onExit);
      resolve(err);
    };
    const onError = (err: Error): void => {
      finish(err);
    };
    const onExit = (code: number | null, sig: NodeJS.Signals | null): void => {
      finish(new Error(`进程提前退出 code=${code} sig=${sig || ''}`));
    };
    child.on('error', onError);
    child.on('exit', onExit);
    timer = setTimeout(() => { finish(null); }, START_CONFIRM_WINDOW_MS);
  });
  if (earlyError) {
    throw new Error(`DSH 进程启动失败: ${lastExit || earlyError.message}`);
  }
};

/** 等待子进程 close 事件完成 stdio 冲刷，超时（300ms）后继续，避免关闭流程卡死。 */
const waitForCloseFlush = async (p: ChildProcess): Promise<void> => {
  if (closedChildren.has(p)) {
    return;
  }
  await new Promise<void>((resolve) => {
    let done = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (): void => {
      if (done) {
        return;
      }
      done = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      p.off('close', finish);
      resolve();
    };
    p.once('close', finish);
    timer = setTimeout(finish, CLOSE_FLUSH_WAIT_MS);
  });
};

const resetStoppedRuntime = (): void => {
  state = 'stopped';
  httpReady = false;
  launchToken = process.env.DSH_TOKEN?.trim() || null;
  tokenSource = launchToken ? 'env' : null;
  tokenFileCheckedAt = 0;
  logStreamOwner = null;
  closeLogStream();
};

// 优先向进程组发送信号，失败时回退单进程信号
const signalChild = (p: ChildProcess, signal: NodeJS.Signals): void => {
  if (!isProcessAlive(p)) {
    return;
  }
  if (p.pid && process.platform !== 'win32') {
    try {
      process.kill(-p.pid, signal);
      return;
    } catch {
    }
  }
  try {
    p.kill(signal);
  } catch { }
};

export const stopProcessNow = async (): Promise<void> => {
  stoppingIntentional = true;
  const p = proc;
  httpReady = false;
  if (!p) {
    resetStoppedRuntime();
    publishStatus();
    return;
  }
  if (!isProcessAlive(p)) {
    await waitForCloseFlush(p);
    if (proc === p) {
      proc = null;
    }
    resetStoppedRuntime();
    publishStatus();
    return;
  }
  await new Promise<void>((resolve) => {
    let done = false;
    let killTimer: NodeJS.Timeout | null = null;
    let finishTimer: NodeJS.Timeout | null = null;
    let onExit: () => void = () => { };
    const cleanup = (): void => {
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (finishTimer) {
        clearTimeout(finishTimer);
        finishTimer = null;
      }
      p.off('exit', onExit);
      p.off('close', onExit);
    };
    const finish = (): void => {
      if (done) {
        return;
      }
      done = true;
      cleanup();
      resolve();
    };
    onExit = (): void => {
      finish();
    };
    p.once('exit', onExit);
    p.once('close', onExit);
    signalChild(p, 'SIGTERM');
    killTimer = setTimeout(() => {
      if (isProcessAlive(p)) {
        signalChild(p, 'SIGKILL');
      }
    }, STOP_TERM_GRACE_MS);
    killTimer.unref();
    finishTimer = setTimeout(finish, STOP_KILL_WAIT_MS);
    finishTimer.unref();
  });
  if (isProcessAlive(p)) {
    // 未确认退出时保留 proc 句柄，阻止拉起新实例并交由人工排查残留进程
    const message = `DSH 进程未能在 10 秒内终止（pid=${p.pid ?? '未知'}），已保留进程句柄并阻止启动新实例`;
    state = 'error';
    httpReady = false;
    lastExit = message;
    publishStatus();
    throw new Error(message);
  }
  await waitForCloseFlush(p);
  if (proc === p) {
    proc = null;
  }
  resetStoppedRuntime();
  publishStatus();
};

export const isProcessRunningFor = (envId: string): boolean => {
  return Boolean(isProcessAlive(proc) && runningEnvId === envId);
};

export const isCurrentProcessRunning = (): boolean => {
  return isProcessAlive(proc);
};

export const isDshHttpReady = (): boolean => {
  return Boolean(httpReady && isProcessAlive(proc));
};

export const getDshStatus = () => {
  const alive = isProcessAlive(proc);
  const pid = alive && proc ? (proc.pid ?? null) : null;
  const active = state === 'starting' || state === 'running';
  return {
    state,
    httpReady,
    runningEnvId,
    runningDshVersion,
    pid,
    startedAt: startedAtMs || null,
    uptimeSec: active && pid !== null && startedAtMs ? Math.floor((Date.now() - startedAtMs) / 1000) : 0,
    lastExit,
  };
};

export const getRecentLogs = (): string[] => {
  return logEntries.slice(-500).map((e) => maskTokenInLine(e.line));
};

export const getRecentLogEntries = (): { seq: number; source: string; line: string }[] => {
  return logEntries.slice(-500).map((e) => ({ seq: e.seq, source: e.source, line: maskTokenInLine(e.line) }));
};

export const clearDshLogState = (): void => {
  logEntries.length = 0;
  tailBuf = '';
  if (logStream) {
    const s = logStream;
    logStream = null;
    try { s.destroy(); } catch { }
    if (logStreamOwner && isProcessAlive(logStreamOwner)) {
      openLogStream();
    }
  }
  // 清理后从 0 重新累计写盘字节，避免旧计数导致日志提前轮转
  logWrittenBytes = 0;
};
