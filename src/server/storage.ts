// 存储管理：统计磁盘占用、清理 DSH 日志/插件日志/安装临时目录并编排 pnpm 维护任务
import fs from 'node:fs';
import path from 'node:path';

import { getConfig, effectiveRegistry } from './config';
import { clearDshLogState, isProcessRunningFor } from './dsh';
import { HttpError } from './http-error';
import { paths } from './paths';
import { listEnvironmentsView } from './services';
import { createTask, finishTask, runCommand, acquireEnvLock, releaseEnvLock, acquireStoreLock, releaseStoreLock, hasRunningTaskWhere, type Task } from './tasks';
import { cachedDirSize, invalidateSizeCache, envHome, profileDirOf, listPrograms, listBackups } from './versions';

// 进行中时禁止清理安装临时目录与执行 pnpm 维护的任务类型前缀
const INSTALL_TASK_TYPES = ['env-create', 'env-derive', 'env-version', 'dsh-install', 'plugin-install', 'plugin-batch', 'plugin-sync'];

const hasRunningInstallTask = (): boolean => {
  return hasRunningTaskWhere((t) => INSTALL_TASK_TYPES.some((prefix) => t.type.startsWith(prefix)));
};

export const getStorageOverview = async (force = false) => {
  if (force) {
    invalidateSizeCache();
  }
  fs.mkdirSync(paths.dataDir, { recursive: true });
  let stat: { total: number; avail: number } = { total: 0, avail: 0 };
  try {
    const s = fs.statfsSync(paths.dataDir);
    stat = { total: Number(s.blocks) * Number(s.bsize), avail: Number(s.bavail) * Number(s.bsize) };
  } catch { }

  const envs = await listEnvironmentsView();
  const envDetails = await Promise.all(envs.map(async (e) => {
    const home = envHome(e.id);
    const nmSize = await cachedDirSize(path.join(profileDirOf(home), 'node_modules'), force);
    return {
      id: e.id,
      name: e.name,
      running: e.running,
      size: e.size,
      pluginDirSize: nmSize,
      otherSize: Math.max(0, e.size - nmSize),
    };
  }));

  const programs = await listPrograms();
  let tempDirsCount = 0;
  try {
    for (const n of fs.readdirSync(paths.dshInstallDir)) {
      if (n.startsWith('.tmp-') || n.startsWith('.installing-')) {
        tempDirsCount++;
      }
    }
  } catch { }

  const pnpmStoreSize = await cachedDirSize(paths.pnpmStoreDir, force);
  let logSize = 0;
  try { logSize = fs.statSync(paths.dshLogFile).size; } catch { }

  const backups = await listBackups();
  const backupsTotalSize = backups.reduce((acc, b) => acc + b.size, 0);

  return {
    disk: {
      total: stat.total,
      avail: stat.avail,
      used: Math.max(0, stat.total - stat.avail),
      freeRatio: stat.total > 0 ? stat.avail / stat.total : 1,
    },
    envs: envDetails,
    programs: programs.map((p) => ({ dirName: p.dirName, version: p.version, size: p.size, isPreset: p.isPreset, usedByCount: p.usedByCount })),
    tempDirs: { count: tempDirsCount },
    pnpmStore: { path: paths.pnpmStoreDir, size: pnpmStoreSize },
    log: { path: paths.dshLogFile, size: logSize },
    backups: { count: backups.length, size: backupsTotalSize },
  };
};

/** 清空 DSH 日志：同一同步流程内重置内存日志状态并截断磁盘日志文件。 */
export const clearDshLogFile = (): void => {
  try {
    clearDshLogState();
    fs.mkdirSync(path.dirname(paths.dshLogFile), { recursive: true });
    fs.writeFileSync(paths.dshLogFile, '', { flag: 'w' });
  } catch (e) {
    throw new HttpError(500, `清空日志失败: ${(e instanceof Error ? e.message : String(e))}`);
  }
};

export const cleanPluginManagerLogs = (targetEnvId?: string): { cleaned: string[]; skipped: string[] } => {
  const cfg = getConfig();
  const ids = targetEnvId ? [targetEnvId] : Object.keys(cfg.environments);
  const cleaned: string[] = [];
  const skipped: string[] = [];
  for (const id of ids) {
    // 运行中的环境跳过，避免删除正在写入的插件管理日志
    if (isProcessRunningFor(id)) { skipped.push(id); continue; }
    const dir = path.join(profileDirOf(envHome(id)), '.plugin-manager', 'logs');
    if (fs.existsSync(dir)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        cleaned.push(id);
      } catch { skipped.push(id); }
    }
  }
  invalidateSizeCache();
  return { cleaned, skipped };
};

export const cleanInstallTempDirs = (): { removed: number } => {
  if (hasRunningInstallTask()) {
    throw new HttpError(409, '当前有安装任务正在运行，请稍后再清理临时目录');
  }
  let count = 0;
  try {
    for (const n of fs.readdirSync(paths.dshInstallDir)) {
      if (n.startsWith('.tmp-') || n.startsWith('.installing-')) {
        fs.rmSync(path.join(paths.dshInstallDir, n), { recursive: true, force: true });
        count++;
      }
    }
  } catch (e) {
    throw new HttpError(500, `清理失败: ${(e instanceof Error ? e.message : String(e))}`);
  }
  invalidateSizeCache();
  return { removed: count };
};

export const pnpmMaintenanceTask = (envId: string | null, action: 'prune-deps' | 'prune-store'): Task => {
  const label = action === 'prune-deps' ? `清理孤儿依赖 (${envId})` : '清理 pnpm 包缓存';
  const locks = envId ? [envId] : [];
  if (action === 'prune-deps' && envId && isProcessRunningFor(envId)) {
    throw new HttpError(409, '目标环境正在运行，请先切换后再清理孤儿依赖');
  }
  if (hasRunningInstallTask()) {
    throw new HttpError(409, '当前有安装任务正在运行');
  }
  for (const id of locks) {
    acquireEnvLock(id, label);
  }
  // pnpm store 全局互斥锁与插件安装及并发 prune 任务共用，获取失败时释放已持有的环境锁
  try {
    acquireStoreLock(label);
  } catch (e) {
    for (const id of locks) {
      releaseEnvLock(id);
    }
    throw e;
  }
  const task = createTask('storage-clean', label, envId || undefined);
  void (async () => {
    try {
      const args = action === 'prune-deps'
        ? ['prune', `--store-dir=${paths.pnpmStoreDir}`, `--registry=${effectiveRegistry()}`]
        : ['store', 'prune', `--store-dir=${paths.pnpmStoreDir}`];
      const cwd = action === 'prune-deps' && envId ? profileDirOf(envHome(envId)) : paths.dataDir;
      const code = await runCommand({ task: task, cmd: paths.pnpmCmd, args: args, opts: { cwd, env: { ...process.env } } });
      if (code !== 0) {
        throw new Error(`pnpm 退出码 ${code}`);
      }
      invalidateSizeCache();
      finishTask({ task: task, status: 'success', result: { ok: true } });
    } catch (e) {
      finishTask({ task: task, status: task.status === 'cancelled' ? 'cancelled' : 'error', error: (e instanceof Error ? e.message : String(e)) || String(e) });
    } finally {
      for (const id of locks) {
        releaseEnvLock(id);
      }
      releaseStoreLock();
    }
  })();
  return task;
};
