// 后台任务：任务状态机、命令执行与取消、日志缓冲及环境互斥锁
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

const trimOpsLog = (): void => {
  try {
    const file = paths.opsLogFile;
    if (fs.existsSync(file) && fs.statSync(file).size > 2 * 1024 * 1024) {
      const text = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, text.slice(-1024 * 1024), 'utf8');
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
  const clean = line.replace(/\r/g, '');
  task.logs.push(clean);
  if (task.logs.length > 600) {
    task.logs.splice(0, task.logs.length - 500);
  }
  broadcast('tasklog', { taskId: task.id, line: clean });
  process.stdout.write(`[task ${task.id}] ${clean}\n`);
};

export const getTask = (id: string): { task: Task; full: boolean } | null => {
  const h = handles.get(id);
  return h ? { task: h.task, full: true } : null;
};

export const listTasks = () => {
  const all = Array.from(handles.values()).map((h) => h.task);
  all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return all.slice(0, 60).map(publicTask);
};

interface FinishTaskOptions {
  task: Task;
  status: TaskStatus;
  error?: string;
  result?: unknown;
}

export const finishTask = (opts: FinishTaskOptions): void => {
  const { task, status, error, result } = opts;
  const h = handles.get(task.id);
  if (h && h.task.status !== 'running' && h.task.status !== status) {
    return;
  }
  task.status = status;
  task.endedAt = new Date().toISOString();
  if (error) {
    task.error = error;
  }
  if (result !== undefined) {
    task.result = result;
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
    fs.appendFileSync(paths.opsLogFile, JSON.stringify({ time: task.endedAt, type: task.type, label: task.label, envId: task.envId, status, error: error || '' }) + '\n', 'utf8');
  } catch { }
};

export const onTaskCancel = (task: Task, hook: () => void | Promise<void>): void => {
  handles.get(task.id)?.cancelHooks.push(hook);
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
    const logLine = (line: string) => {
      if (opts.logToTask !== false) {
        appendTaskLog(task, line);
      }
      opts.onLine?.(line);
    };
    const attach = (stream: NodeJS.ReadableStream | null) => {
      if (!stream) {
        return;
      }
      let buf = '';
      stream.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (line.trim()) {
            logLine(line);
          }
        }
        if (buf.length > 65536) { logLine(buf); buf = ''; }
      });
      stream.on('end', () => { if (buf.trim()) {
        logLine(buf);
      } });
    };
    attach(child.stdout);
    attach(child.stderr);
    child.on('error', (err) => {
      h?.procs.delete(child);
      reject(err);
    });
    child.on('exit', (code) => {
      h?.procs.delete(child);
      if (task.status === 'cancelled') {
        reject(new Error('任务已取消'));
      }
      else {
        resolve(code ?? 1);
      }
    });
  });
};

export const cancelTask = async (taskId: string): Promise<boolean> => {
  const h = handles.get(taskId);
  if (!h || h.task.status !== 'running') {
    return false;
  }
  h.task.status = 'cancelled';
  const procs = Array.from(h.procs);
  for (const p of procs) {
    try { if (p.pid && process.platform !== 'win32') {
      process.kill(-p.pid, 'SIGTERM');
    } else {
      p.kill('SIGTERM');
    } } catch { }
  }
  setTimeout(() => {
    for (const p of procs) {
      if (p.exitCode === null && !p.killed) {
        try { if (p.pid && process.platform !== 'win32') {
          process.kill(-p.pid, 'SIGKILL');
        } else {
          p.kill('SIGKILL');
        } } catch { }
      }
    }
  }, 3000).unref();
  for (const hook of h.cancelHooks) {
    try { await hook(); } catch { }
  }
  appendTaskLog(h.task, '[manager] 任务已被用户取消');
  finishTask({ task: h.task, status: 'cancelled', error: '任务已取消' });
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
