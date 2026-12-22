// tasks.ts 模块：封装该文件相关的类型、常量与函数实现
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { broadcast } from './events';
import { HttpError } from './http-error';
import { paths } from './paths';

/** handle 函数的业务处理逻辑。
 */
export type TaskStatus = 'running' | 'success' | 'error' | 'cancelled';

/** handle 函数的业务处理逻辑。
 */
export interface Task {
  /** handle 函数的业务处理逻辑。
   */
  id: string;
  /** handle 函数的业务处理逻辑。
   */
  type: string;
  /** handle 函数的业务处理逻辑。
   */
  label: string;
  /** handle 函数的业务处理逻辑。
   */
  envId?: string;
  /** handle 函数的业务处理逻辑。
   */
  status: TaskStatus;
  /** handle 函数的业务处理逻辑。
   */
  startedAt: string;
  /** handle 函数的业务处理逻辑。
   */
  endedAt?: string;
  /** handle 函数的业务处理逻辑。
   */
  error?: string;
  /** handle 函数的业务处理逻辑。
   */
  logs: string[];
  /** handle 函数的业务处理逻辑。
   */
  result?: unknown;
}

// 配置对象字段项
interface Handle {
  // 配置对象字段项
  /** task 字段说明 */
  task: Task;
  // 配置对象字段项
  /** procs 字段说明 */
  procs: Set<ChildProcess>;
  /** handle 函数的业务处理逻辑。
   */
  cancelHooks: (() => void | Promise<void>)[];
}

// 局部变量 handles 用于当前步骤处理
const handles = new Map<string, Handle>();
// 局部变量 completedIds 用于当前步骤处理
const completedIds: string[] = [];
// 局部变量 envLocks 用于当前步骤处理
const envLocks = new Map<string, string>();

/** trimOpsLog 函数的业务处理逻辑。
 */
const trimOpsLog = (): void => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 file 用于当前步骤处理
    const file = paths.opsLogFile;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(file) && fs.statSync(file).size > 2 * 1024 * 1024) {
      // 文本内容字符串，供后续处理使用
      const text = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, text.slice(-1024 * 1024), 'utf8');
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
};

/** 创建并初始化所需的createTask目标对象或实例。
 * @param type type 入参
 * @param label label 入参
 * @param envId 环境唯一标识
 * @returns 处理结果
 */
export const createTask = (type: string, label: string, envId?: string): Task => {
  // 局部变量 task 用于当前步骤处理
  const task: Task = {
    // 配置对象字段项
    /** id 字段配置 */
    id: `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    type,
    label,
    envId,
    // 配置对象字段项
    /** status 字段配置 */
    status: 'running',
    // 配置对象字段项
    /** startedAt 字段配置 */
    startedAt: new Date().toISOString(),
    // 配置对象字段项
    /** logs 字段配置 */
    logs: [],
  };
  handles.set(task.id, { task, procs: new Set(), cancelHooks: [] });
  /** broadcast 字段配置 */
  broadcast('task', publicTask(task));
  return task;
};

/** publicTask 函数的业务处理逻辑。
 * @param t t 入参
 */
export const publicTask = (t: Task) => {
  return {
    // 配置对象字段项
    /** id 字段配置 */
    id: t.id, type: t.type, label: t.label, envId: t.envId, status: t.status,
    // 配置对象字段项
    /** startedAt 字段配置 */
    startedAt: t.startedAt, endedAt: t.endedAt, error: t.error, result: t.result,
  };
};

/** appendTaskLog 函数的业务处理逻辑。
 * @param task 后台任务跟踪对象
 * @param line 文本行内容
 */
export const appendTaskLog = (task: Task, line: string): void => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!line) {
    return;
  }
  // 局部变量 clean 用于当前步骤处理
  const clean = line.replace(/\r/g, '');
  task.logs.push(clean);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (task.logs.length > 600) {
    task.logs.splice(0, task.logs.length - 500);
  }
  /** broadcast 字段配置 */
  broadcast('tasklog', { taskId: task.id, line: clean });
  process.stdout.write(`[task ${task.id}] ${clean}\n`);
};

/** 读取并返回所需的getTask数据结果。
 * @param id id 入参
 */
export const getTask = (id: string): { task: Task; full: boolean } | null => {
  // 局部变量 h 用于当前步骤处理
  const h = handles.get(id);
  return h ? { task: h.task, full: true } : null;
};

/** 读取并返回所需的listTasks数据结果。
 */
export const listTasks = () => {
  // 汇总结果对象，供后续处理使用
  const all = Array.from(handles.values()).map((h) => h.task);
  all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return all.slice(0, 60).map(publicTask);
};

/** finishTask 函数的具名参数选项。 */
interface FinishTaskOptions {
  /** task 参数值 */
  task: Task;
  /** status 参数值 */
  status: TaskStatus;
  /** error 参数值 */
  error?: string;
  /** result 参数值 */
  result?: unknown;
}



/** finishTask 函数的业务处理逻辑。
 * @param opts 函数具名参数选项对象
 */
export const finishTask = (opts: FinishTaskOptions): void => {
  // 从对象参数中解构业务入参
  const { task, status, error, result } = opts;
  // 局部变量 h 用于当前步骤处理
  const h = handles.get(task.id);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (h && h.task.status !== 'running' && h.task.status !== status) {
    return;
  }
  task.status = status;
  task.endedAt = new Date().toISOString();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (error) {
    task.error = error;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (result !== undefined) {
    task.result = result;
  }
  completedIds.push(task.id);
  // 条件满足时执行对应分支处理
  /** while  字段配置 */
  while (completedIds.length > 50) {
    // 局部变量 oldest 用于当前步骤处理
    const oldest = completedIds.shift()!;
    handles.delete(oldest);
  }
  /** broadcast 字段配置 */
  broadcast('task', publicTask(task));
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    fs.mkdirSync(path.dirname(paths.opsLogFile), { recursive: true });
    /** trimOpsLog 字段配置 */
    trimOpsLog();
    fs.appendFileSync(paths.opsLogFile, JSON.stringify({ time: task.endedAt, type: task.type, label: task.label, envId: task.envId, status, error: error || '' }) + '\n', 'utf8');
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
};

/** onTaskCancel 函数的业务处理逻辑。
 * @param task 后台任务跟踪对象
 * @param hook hook 入参
 */
export const onTaskCancel = (task: Task, hook: () => void | Promise<void>): void => {
  handles.get(task.id)?.cancelHooks.push(hook);
};

/** handle 函数的业务处理逻辑。
 */
export interface RunCommandOptions {
  /** handle 函数的业务处理逻辑。
   */
  env?: NodeJS.ProcessEnv;
  /** handle 函数的业务处理逻辑。
   */
  cwd?: string;
  /** handle 函数的业务处理逻辑。
   * @param line line 参数（业务入参）
   */
  onLine?: (line: string) => void;
  /** handle 函数的业务处理逻辑。
   */
  logToTask?: boolean;
}

/** runCommand 函数的具名参数选项。 */
interface RunCommandTaskParams {
  /** task 参数值 */
  task: Task;
  /** cmd 参数值 */
  cmd: string;
  /** args 参数值 */
  args: string[];
  /** opts 参数值 */
  opts?: RunCommandOptions;
}



/** runCommand 函数的业务处理逻辑。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
export const runCommand = (params: RunCommandTaskParams): Promise<number> => {
  // 从对象参数中解构业务入参
  const { task, cmd, args, opts = {} } = params;
  return new Promise((resolve, reject) => {
    // 局部变量 h 用于当前步骤处理
    const h = handles.get(task.id);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (task.status === 'cancelled') {
      return reject(new Error('任务已取消'));
    }
    // 局部变量 child 用于当前步骤处理
    let child: ChildProcess;
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 spawnOpts 用于当前步骤处理
      const spawnOpts: SpawnOptions = {
        // 配置对象字段项
        /** cwd 字段配置 */
        cwd: opts.cwd,
        // 配置对象字段项
        /** env 字段配置 */
        env: opts.env || process.env,
        // 配置对象字段项
        /** stdio 字段配置 */
        stdio: ['ignore', 'pipe', 'pipe'],
        // 配置对象字段项
        /** detached 字段配置 */
        detached: process.platform !== 'win32',
      };
      child = spawn(cmd, args, spawnOpts);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      return reject(e);
    }
    h?.procs.add(child);
    /** logLine 函数的业务处理逻辑。
     * @param line 文本行内容
     */
    const logLine = (line: string) => {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (opts.logToTask !== false) {
        /** appendTaskLog 字段配置 */
        appendTaskLog(task, line);
      }
      opts.onLine?.(line);
    };
    /** attach 函数的业务处理逻辑。
     * @param stream stream 入参
     */
    const attach = (stream: NodeJS.ReadableStream | null) => {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!stream) {
        return;
      }
      // 二进制缓冲区对象，供后续处理使用
      let buf = '';
      stream.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        // 局部变量 idx 用于当前步骤处理
        let idx;
        // 条件满足时执行对应分支处理
        /** while  字段配置 */
        while ((idx = buf.indexOf('\n')) !== -1) {
          // 局部变量 line 用于当前步骤处理
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (line.trim()) {
            /** logLine 字段配置 */
            logLine(line);
          }
        }
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (buf.length > 65536) { logLine(buf); buf = ''; }
      });
      stream.on('end', () => { if (buf.trim()) {
        /** logLine 字段配置 */
        logLine(buf);
      } });
    };
    /** attach 字段配置 */
    attach(child.stdout);
    /** attach 字段配置 */
    attach(child.stderr);
    child.on('error', (err) => {
      h?.procs.delete(child);
      /** reject 字段配置 */
      reject(err);
    });
    child.on('exit', (code) => {
      h?.procs.delete(child);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (task.status === 'cancelled') {
        /** reject 字段配置 */
        reject(new Error('任务已取消'));
      }
      else {
        /** resolve 字段配置 */
        resolve(code ?? 1);
      }
    });
  });
};

/** cancelTask 函数的业务处理逻辑。
 * @param taskId taskId 入参
 * @returns 处理结果
 */
export const cancelTask = async (taskId: string): Promise<boolean> => {
  // 局部变量 h 用于当前步骤处理
  const h = handles.get(taskId);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!h || h.task.status !== 'running') {
    return false;
  }
  h.task.status = 'cancelled';
  // 局部变量 procs 用于当前步骤处理
  const procs = Array.from(h.procs);
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const p of procs) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { if (p.pid && process.platform !== 'win32') {
      process.kill(-p.pid, 'SIGTERM');
    // 当前语句或控制分支的作用说明
    } else {
      p.kill('SIGTERM');
    } } catch { }
  }
  /** setTimeout 字段配置 */
  setTimeout(() => {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const p of procs) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (p.exitCode === null && !p.killed) {
        // 尝试执行下方操作，异常时交由捕获块处理
        try { if (p.pid && process.platform !== 'win32') {
          process.kill(-p.pid, 'SIGKILL');
        // 当前语句或控制分支的作用说明
        } else {
          p.kill('SIGKILL');
        } } catch { }
      }
    }
  }, 3000).unref();
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const hook of h.cancelHooks) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { await hook(); } catch { }
  }
  /** appendTaskLog 字段配置 */
  appendTaskLog(h.task, '[manager] 任务已被用户取消');
  /** finishTask 字段配置 */
  finishTask({ task: h.task, status: 'cancelled', error: '任务已取消' });
  return true;
};

/** acquireEnvLock 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param label label 入参
 */
export const acquireEnvLock = (envId: string, label: string): void => {
  // 局部变量 existing 用于当前步骤处理
  const existing = envLocks.get(envId);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (existing) {
    throw new HttpError(409, `该环境正在执行任务「${existing}」，请等待完成后再操作`);
  }
  envLocks.set(envId, label);
};

/** releaseEnvLock 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 */
export const releaseEnvLock = (envId: string): void => {
  envLocks.delete(envId);
};

/** lockedEnvIds 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const lockedEnvIds = (): string[] => {
  return Array.from(envLocks.keys());
};
