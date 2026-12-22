// 存储管理：磁盘占用统计、日志与临时目录清理、孤儿目录处理与 pnpm 维护
import fs from 'node:fs';
import path from 'node:path';

import { getConfig, updateConfig, effectiveRegistry } from './config';
import { isProcessRunningFor } from './dsh';
import { HttpError } from './http-error';
import { paths, isSafeSegment } from './paths';
import { listEnvironmentsView } from './services';
import { createTask, finishTask, runCommand, listTasks, acquireEnvLock, releaseEnvLock, type Task } from './tasks';
import { cachedDirSize, invalidateSizeCache, envHome, profileDirOf, listPrograms, listBackups, hasDshProgram, applyTemplateHome, allocateEnvId, writeEnvMeta } from './versions';

const hasRunningInstallTask = (): boolean => {
  return listTasks().some((t) => t.status === 'running' && (
    t.type.startsWith('env-create') || t.type.startsWith('env-derive') || t.type.startsWith('env-version') ||
    t.type === 'dsh-install' || t.type === 'plugin-install' || t.type === 'plugin-batch' || t.type === 'plugin-sync'
  ));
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

  const cfg = getConfig();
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
  let tempDirsSize = 0;
  let tempDirsCount = 0;
  try {
    for (const n of fs.readdirSync(paths.dshInstallDir)) {
      if (n.startsWith('.tmp-') || n.startsWith('.installing-')) {
        tempDirsCount++;
        tempDirsSize += await cachedDirSize(path.join(paths.dshInstallDir, n), force);
      }
    }
  } catch { }

  const pnpmStoreSize = await cachedDirSize(paths.pnpmStoreDir, force);
  let logSize = 0;
  try { logSize = fs.statSync(paths.dshLogFile).size; } catch { }

  // 备份总量用于存储卡片展示
  const backups = await listBackups();
  const backupsTotalSize = backups.reduce((acc, b) => acc + b.size, 0);

  const orphanDirs: string[] = [];
  try {
    for (const n of fs.readdirSync(paths.envsDir)) {
      const full = path.join(paths.envsDir, n);
      if (fs.statSync(full).isDirectory() && isSafeSegment(n) && !cfg.environments[n]) {
        if (!orphanDirs.includes(n)) {
          orphanDirs.push(n);
        }
      }
    }
  } catch { }

  const orphanItems = await Promise.all(orphanDirs.map(async (d) => ({
    id: d,
    size: await cachedDirSize(envHome(d), force),
    running: isProcessRunningFor(d),
  })));

  const missingDirs = Object.entries(cfg.environments)
    .filter(([id]) => !fs.existsSync(envHome(id)))
    .map(([id, m]) => ({ id, name: m.name, isCurrent: cfg.currentEnvId === id }));

  const missingPrograms = Object.entries(cfg.environments)
    .filter(([, m]) => !hasDshProgram(m.dshVersion))
    .map(([id, m]) => ({ id, name: m.name, dshVersion: m.dshVersion }));

  return {
    disk: {
      total: stat.total,
      avail: stat.avail,
      used: Math.max(0, stat.total - stat.avail),
      freeRatio: stat.total > 0 ? stat.avail / stat.total : 1,
    },
    envs: envDetails,
    programs: programs.map((p) => ({ dirName: p.dirName, version: p.version, size: p.size, isPreset: p.isPreset, usedByCount: p.usedByCount })),
    tempDirs: { size: tempDirsSize, count: tempDirsCount },
    pnpmStore: { path: paths.pnpmStoreDir, size: pnpmStoreSize },
    log: { path: paths.dshLogFile, size: logSize },
    backups: { count: backups.length, size: backupsTotalSize },
    orphans: {
      envDirs: orphanItems,
      missingEnvData: missingDirs,
      missingPrograms,
    },
  };
};

export const clearDshLogFile = (): void => {
  try {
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

export const removeOrphanEnvDir = (id: string): void => {
  const cfg = getConfig();
  if (cfg.environments[id]) {
    throw new HttpError(400, '该目录已登记在环境中，请通过环境删除功能处理');
  }
  if (isProcessRunningFor(id)) {
    throw new HttpError(409, '该目录正在被运行进程使用');
  }
  fs.rmSync(envHome(id), { recursive: true, force: true });
  invalidateSizeCache();
};

export const registerOrphanEnvDir = (id: string, dshVersion?: string): void => {
  const cfg = getConfig();
  if (cfg.environments[id]) {
    throw new HttpError(400, '环境记录已存在');
  }
  if (!fs.existsSync(envHome(id))) {
    throw new HttpError(404, '目录不存在');
  }
  writeEnvMeta(id, {
    name: id,
    dshVersion: dshVersion || Object.values(cfg.environments)[0]?.dshVersion || '',
    workDir: paths.workDir,
    note: '从孤儿目录重新登记',
    createdAt: new Date().toISOString(),
    template: 'seed',
  });
};

export const removeStaleEnvRecord = (id: string): void => {
  const cfg = getConfig();
  if (fs.existsSync(envHome(id))) {
    throw new HttpError(400, '数据目录存在，不能按失效记录移除');
  }
  updateConfig((c) => {
    delete c.environments[id];
    if (c.currentEnvId === id) {
      c.currentEnvId = Object.keys(c.environments)[0] || '';
    }
  });
};

export const rebuildMissingEnvData = (id: string): void => {
  const cfg = getConfig();
  const meta = cfg.environments[id];
  if (!meta) {
    throw new HttpError(404, '环境记录不存在');
  }
  if (fs.existsSync(envHome(id))) {
    throw new HttpError(400, '数据目录已存在');
  }
  applyTemplateHome(envHome(id));
  invalidateSizeCache();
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
    }
  })();
  return task;
};
