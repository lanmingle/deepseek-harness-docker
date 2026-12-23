// 后台任务：任务状态机、命令执行与取消、日志缓冲及环境与包缓存互斥锁
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { broadcast } from './events';
import { HttpError } from './http-error';
import { paths } from './paths';

export type TaskStatus = 'running' | 'success' | 'error' | 'cancelled';

export interface Task {
  id: string;
  type: string;
  label: string;
  envId?: string;
  status: TaskStatus;
  startedAt: string;
  endedAt?: string;
  error?: string;
  logs: string[];
  result?: unknown;
}

interface Handle {
  task: Task;
  procs: Set<ChildProcess>;
  cancelHooks: (() => void | Promise<void>)[];
}

const handles = new Map<string, Handle>();
const completedIds: string[] = [];
const envLocks = new Map<string, string>();
let storeLockLabel: string | null = null;
const closedProcs = new WeakSet<ChildProcess>();

const OPS_LOG_MAX_BYTES = 2 * 1024 * 1024;
const OPS_LOG_KEEP_BYTES = 1024 * 1024;
const CANCEL_TERM_WAIT_MS = 3000;
const CANCEL_KILL_WAIT_MS = 1000;

// 按字节截断操作审计日志并丢弃首半行，保留 UTF-8 完整且原子替换文件
const trimOpsLog = (): void => {
  try {
    const file = paths.opsLogFile;
    if (!fs.existsSync(file)) {
      return;
    }
    const size = fs.statSync(file).size;
    if (size <= OPS_LOG_MAX_BYTES) {
      return;
    }
    const buf = fs.readFileSync(file);
    let cut = Math.max(0, buf.length - OPS_LOG_KEEP_BYTES);
    const nl = buf.indexOf(0x0a, cut);
    if (nl !== -1) {
      cut = nl + 1;
    } else {
      while (cut < buf.length && (buf[cut] & 0xc0) === 0x80) {
        cut++;
      }
    }
    const kept = buf.subarray(Math.min(cut, buf.length));
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      fs.writeFileSync(tmp, kept);
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { }
      throw e;
    }
  } catch { }
};

export const createTask = (type: string, label: string, envId?: string): Task => {
  const task: Task = {
    id: `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    type,
    label,
    envId,
    status: 'running',
    startedAt: new Date().toISOString(),
    logs: [],
  };
  handles.set(task.id, { task, procs: new Set(), cancelHooks: [] });
  broadcast('task', publicTask(task));
  return task;
};

export const publicTask = (t: Task) => {
  return {
    id: t.id, type: t.type, label: t.label, envId: t.envId, status: t.status,
    startedAt: t.startedAt, endedAt: t.endedAt, error: t.error, result: t.result,
  };
};

export const appendTaskLog = (task: Task, line: string): void => {
  if (!line) {
    return;
  }
  // 保留回车分隔的进度输出为独立行，避免直接删除 \r 导致多段进度粘连
  const clean = line.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n+$/g, '');
  if (!clean) {
    return;
  }
  task.logs.push(clean);
  if (task.logs.length > 600) {
    task.logs.splice(0, task.logs.length - 500);
  }
  process.stdout.write(`[task ${task.id}] ${clean.replace(/\n/g, ' ')}\n`);
};

export const getTask = (id: string): { task: Task } | null => {
  const h = handles.get(id);
  return h ? { task: h.task } : null;
};

export const listRunningTasks = (): Task[] => {
  const running: Task[] = [];
  for (const h of handles.values()) {
    if (h.task.status === 'running') {
      running.push(h.task);
    }
  }
  return running;
};

export const hasRunningTaskWhere = (pred: (t: Task) => boolean): boolean => {
  for (const h of handles.values()) {
    if (h.task.status === 'running' && pred(h.task)) {
      return true;
    }
  }
  return false;
};

export const listTasks = () => {
  const running: Task[] = [];
  const finished: Task[] = [];
  for (const h of handles.values()) {
    if (h.task.status === 'running') {
      running.push(h.task);
    } else {
      finished.push(h.task);
    }
  }
  running.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  finished.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const rest = finished.slice(0, Math.max(0, 60 - running.length));
  return [...running, ...rest].map(publicTask);
};

interface FinishTaskOptions {
  task: Task;
  status: TaskStatus;
  error?: string;
  result?: unknown;
}

export const finishTask = (opts: FinishTaskOptions): void => {
  const { task, status, error, result } = opts;
  // endedAt 作为终态唯一标记，重复或并发调用直接忽略避免重复审计与广播
  if (task.endedAt) {
    return;
  }
  const finalStatus: TaskStatus = task.status === 'cancelled' ? 'cancelled' : status;
  task.status = finalStatus;
  task.endedAt = new Date().toISOString();
  if (error) {
    task.error = error;
  }
  if (result !== undefined) {
    task.result = result;
  }
  const h = handles.get(task.id);
  if (h) {
    h.procs.clear();
    h.cancelHooks.length = 0;
  }
  completedIds.push(task.id);
  while (completedIds.length > 50) {
    const oldest = completedIds.shift()!;
    handles.delete(oldest);
  }
  broadcast('task', publicTask(task));
  try {
    fs.mkdirSync(path.dirname(paths.opsLogFile), { recursive: true });
    trimOpsLog();
    fs.appendFileSync(paths.opsLogFile, JSON.stringify({ time: task.endedAt, type: task.type, label: task.label, envId: task.envId, status: finalStatus, error: error || '' }) + '\n', 'utf8');
  } catch { }
};

export const onTaskCancel = (task: Task, hook: () => void | Promise<void>): (() => void) => {
  const h = handles.get(task.id);
  if (!h) {
    return () => { };
  }
  h.cancelHooks.push(hook);
  return () => {
    const idx = h.cancelHooks.indexOf(hook);
    if (idx !== -1) {
      h.cancelHooks.splice(idx, 1);
    }
  };
};

export interface RunCommandOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  onLine?: (line: string) => void;
  logToTask?: boolean;
}

interface RunCommandTaskParams {
  task: Task;
  cmd: string;
  args: string[];
  opts?: RunCommandOptions;
}

interface StreamLineState {
  buf: string;
}

export const runCommand = (params: RunCommandTaskParams): Promise<number> => {
  const { task, cmd, args, opts = {} } = params;
  return new Promise((resolve, reject) => {
    const h = handles.get(task.id);
    if (task.status === 'cancelled') {
      return reject(new Error('任务已取消'));
    }
    let child: ChildProcess;
    try {
      const spawnOpts: SpawnOptions = {
        cwd: opts.cwd,
        env: opts.env || process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      };
      child = spawn(cmd, args, spawnOpts);
    } catch (e) {
      return reject(e);
    }
    h?.procs.add(child);
    let settled = false;
    const settle = (fn: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      fn();
    };
    const logLine = (line: string) => {
      if (opts.logToTask !== false) {
        appendTaskLog(task, line);
      }
      opts.onLine?.(line);
    };
    const flushState = (state: StreamLineState | null): void => {
      if (!state) {
        return;
      }
      if (state.buf.trim()) {
        logLine(state.buf);
      }
      state.buf = '';
    };
    const attach = (stream: NodeJS.ReadableStream | null): StreamLineState | null => {
      if (!stream) {
        return null;
      }
      const state: StreamLineState = { buf: '' };
      stream.on('data', (chunk: Buffer) => {
        state.buf += chunk.toString('utf8');
        let idx;
        while ((idx = state.buf.indexOf('\n')) !== -1) {
          const line = state.buf.slice(0, idx).replace(/\r$/, '');
          state.buf = state.buf.slice(idx + 1);
          if (line.trim()) {
            logLine(line);
          }
        }
        if (state.buf.length > 65536) {
          logLine(state.buf);
          state.buf = '';
        }
      });
      stream.on('end', () => { flushState(state); });
      return state;
    };
    const stdoutState = attach(child.stdout);
    const stderrState = attach(child.stderr);
    child.on('error', (err) => {
      h?.procs.delete(child);
      flushState(stdoutState);
      flushState(stderrState);
      settle(() => reject(err));
    });
    // close 在 stdio 全部结束之后触发，确保尾部输出已通过 onLine/logToTask 送达
    child.on('close', (code) => {
      h?.procs.delete(child);
      flushState(stdoutState);
      flushState(stderrState);
      closedProcs.add(child);
      if (task.status === 'cancelled') {
        settle(() => reject(new Error('任务已取消')));
      } else {
        settle(() => resolve(code ?? 1));
      }
    });
  });
};

const isProcessAlive = (p: ChildProcess): boolean => {
  return p.exitCode === null && p.signalCode === null;
};

// 优先向进程组发信号，失败时回退单进程信号
const signalProcess = (p: ChildProcess, signal: NodeJS.Signals): void => {
  if (!isProcessAlive(p)) {
    return;
  }
  if (p.pid && process.platform !== 'win32') {
    try {
      process.kill(-p.pid, signal);
      return;
    } catch {
      // 进程组信号失败（如子进程非组长或已退出）时回退到单进程信号
    }
  }
  try {
    p.kill(signal);
  } catch { }
};

// 等待一组子进程全部触发 close（stdio 已冲刷完毕），超时返回 false
const waitForProcsExit = (procs: ChildProcess[], timeoutMs: number): Promise<boolean> => {
  const pending = procs.filter((p) => !closedProcs.has(p));
  if (pending.length === 0) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let done = false;
    let timer: NodeJS.Timeout | null = null;
    const allClosed = (): boolean => {
      return pending.every((p) => closedProcs.has(p));
    };
    const cleanup = (): void => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      for (const p of pending) {
        p.off('close', onStateChange);
        p.off('error', onStateChange);
      }
    };
    const finish = (exited: boolean): void => {
      if (done) {
        return;
      }
      done = true;
      cleanup();
      resolve(exited);
    };
    const onStateChange = (): void => {
      if (allClosed()) {
        finish(true);
      }
    };
    timer = setTimeout(() => { finish(allClosed()); }, timeoutMs);
    for (const p of pending) {
      p.on('close', onStateChange);
      p.on('error', onStateChange);
    }
  });
};

export const cancelTask = async (taskId: string): Promise<boolean> => {
  const h = handles.get(taskId);
  if (!h || h.task.status !== 'running') {
    return false;
  }
  h.task.status = 'cancelled';
  // 先快照钩子，避免等待子进程退出期间被并发 finishTask 清空而跳过取消钩子
  const hooks = [...h.cancelHooks];
  const procs = Array.from(h.procs);
  for (const p of procs) {
    signalProcess(p, 'SIGTERM');
  }
  if (procs.length > 0) {
    const termExited = await waitForProcsExit(procs, CANCEL_TERM_WAIT_MS);
    if (!termExited) {
      for (const p of procs) {
        signalProcess(p, 'SIGKILL');
      }
      await waitForProcsExit(procs, CANCEL_KILL_WAIT_MS);
    }
  }
  for (const hook of hooks) {
    try { await hook(); } catch { }
  }
  if (!h.task.endedAt) {
    appendTaskLog(h.task, '[manager] 任务已被用户取消');
    finishTask({ task: h.task, status: 'cancelled', error: '任务已取消' });
  }
  return true;
};

export const acquireEnvLock = (envId: string, label: string): void => {
  const existing = envLocks.get(envId);
  if (existing) {
    throw new HttpError(409, `该环境正在执行任务「${existing}」，请等待完成后再操作`);
  }
  envLocks.set(envId, label);
};

export const releaseEnvLock = (envId: string): void => {
  envLocks.delete(envId);
};

export const lockedEnvIds = (): string[] => {
  return Array.from(envLocks.keys());
};

export const acquireStoreLock = (label: string): void => {
  if (storeLockLabel) {
    throw new HttpError(409, `包管理缓存正在执行任务「${storeLockLabel}」，请等待完成后再操作`);
  }
  storeLockLabel = label;
};

export const releaseStoreLock = (): void => {
  storeLockLabel = null;
};
