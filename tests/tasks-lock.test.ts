// 被测对象：src/server/tasks.ts 的 finishTask 幂等、取消钩子注销、cancelTask 终态与环境/包缓存互斥锁
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { HttpError } from '../src/server/http-error';
import { acquireEnvLock, acquireStoreLock, cancelTask, createTask, finishTask, getTask, listTasks, lockedEnvIds, onTaskCancel, releaseEnvLock, releaseStoreLock, type Task } from '../src/server/tasks';

let tmpDir: string;

const captureError = (fn: () => void): unknown => {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
};

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tasks-'));
  process.env.DATA_DIR = tmpDir;
});

afterEach(() => {
  delete process.env.DATA_DIR;
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
});

describe('tasks lifecycle & locks', () => {
  it('finishTask 幂等：重复调用不覆盖结束时间、状态与结果且仅写一次操作日志', async () => {
    const task = createTask('demo', '幂等任务');
    finishTask({ task, status: 'success', result: { value: 1 } });
    expect(task.status).toBe('success');
    expect(typeof task.endedAt).toBe('string');
    const endedAt = task.endedAt;
    expect(task.result).toEqual({ value: 1 });

    finishTask({ task, status: 'error', error: '迟到错误', result: { value: 2 } });
    expect(task.status).toBe('success');
    expect(task.endedAt).toBe(endedAt);
    expect(task.error).toBeUndefined();
    expect(task.result).toEqual({ value: 1 });
    expect(getTask(task.id)?.task.status).toBe('success');
    expect(listTasks().filter((item) => item.id === task.id).length).toBe(1);

    const opsFile = path.join(tmpDir, 'logs', 'operations.log');
    const lines = fs.readFileSync(opsFile, 'utf8').trim().split('\n');
    expect(lines.length).toBe(1);
    const entry = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(entry.type).toBe('demo');
    expect(entry.status).toBe('success');

    await expect(cancelTask(task.id)).resolves.toBe(false);
  });

  it('cancelTask 触发剩余取消钩子并保持已取消终态，注销的钩子不再调用', async () => {
    const task = createTask('demo', '取消任务');
    let keptCalls = 0;
    let removedCalls = 0;
    const off = onTaskCancel(task, () => {
      removedCalls += 1;
    });
    onTaskCancel(task, async () => {
      keptCalls += 1;
    });
    off();

    const cancelled = await cancelTask(task.id);
    expect(cancelled).toBe(true);
    expect(keptCalls).toBe(1);
    expect(removedCalls).toBe(0);
    expect(task.status).toBe('cancelled');
    expect(task.error).toBe('任务已取消');
    expect(typeof task.endedAt).toBe('string');
    const endedAt = task.endedAt;

    finishTask({ task, status: 'success' });
    expect(task.status).toBe('cancelled');
    expect(task.endedAt).toBe(endedAt);
    await expect(cancelTask(task.id)).resolves.toBe(false);
    expect(() => off()).not.toThrow();
  });

  it('onTaskCancel 对不存在的任务返回安全的空注销函数', () => {
    const seed = createTask('ghost', '幽灵任务');
    finishTask({ task: seed, status: 'success' });
    const fake: Task = { ...seed, id: 'not-exist-task-id' };
    let called = 0;
    const off = onTaskCancel(fake, () => {
      called += 1;
    });
    expect(() => off()).not.toThrow();
    expect(called).toBe(0);
  });

  it('acquireEnvLock 同一环境重复加锁返回 409，释放后可重新获取', () => {
    acquireEnvLock('env-lock-a', '安装插件');
    try {
      expect(lockedEnvIds()).toContain('env-lock-a');
      const err = captureError(() => { acquireEnvLock('env-lock-a', '切换环境'); });
      expect(err instanceof HttpError).toBe(true);
      if (err instanceof HttpError) {
        expect(err.status).toBe(409);
        expect(err.message).toContain('安装插件');
      }
      acquireEnvLock('env-lock-b', '另一个环境');
      releaseEnvLock('env-lock-b');
      expect(lockedEnvIds()).not.toContain('env-lock-b');
    } finally {
      releaseEnvLock('env-lock-a');
    }
    expect(lockedEnvIds()).not.toContain('env-lock-a');
  });

  it('acquireStoreLock 占用时重复加锁返回 409，释放后可再次获取', () => {
    acquireStoreLock('pnpm 安装');
    try {
      const err = captureError(() => { acquireStoreLock('另一个包管理任务'); });
      expect(err instanceof HttpError).toBe(true);
      if (err instanceof HttpError) {
        expect(err.status).toBe(409);
        expect(err.message).toContain('pnpm 安装');
      }
    } finally {
      releaseStoreLock();
    }
    acquireStoreLock('释放后任务');
    releaseStoreLock();
  });
});
