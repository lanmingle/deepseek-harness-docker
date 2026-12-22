// storage.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import path from 'node:path';

import { getConfig, updateConfig, effectiveRegistry } from './config';
import { isProcessRunningFor } from './dsh';
import { HttpError } from './http-error';
import { paths, isSafeSegment } from './paths';
import { listEnvironmentsView } from './services';
import { createTask, finishTask, runCommand, listTasks, acquireEnvLock, releaseEnvLock, type Task } from './tasks';
import { cachedDirSize, invalidateSizeCache, envHome, profileDirOf, listPrograms, hasDshProgram, applyTemplateHome, allocateEnvId, writeEnvMeta } from './versions';

/** hasRunningInstallTask 函数的业务处理逻辑。
 * @returns 处理结果
 */
const hasRunningInstallTask = (): boolean => {
  return listTasks().some((t) => t.status === 'running' && (
    t.type.startsWith('env-create') || t.type.startsWith('env-derive') || t.type.startsWith('env-version') ||
    t.type === 'dsh-install' || t.type === 'plugin-install' || t.type === 'plugin-batch' || t.type === 'plugin-sync'
  ));
};

/** 读取并返回所需的getStorageOverview数据结果。
 * @param force force 入参
 */
export const getStorageOverview = async (force = false) => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (force) {
    /** invalidateSizeCache 字段配置 */
    invalidateSizeCache();
  }
  fs.mkdirSync(paths.dataDir, { recursive: true });
  // 局部变量 stat 用于当前步骤处理
  let stat: { total: number; avail: number } = { total: 0, avail: 0 };
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 s 用于当前步骤处理
    const s = fs.statfsSync(paths.dataDir);
    stat = { total: Number(s.blocks) * Number(s.bsize), avail: Number(s.bavail) * Number(s.bsize) };
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }

  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 局部变量 envs 用于当前步骤处理
  const envs = await listEnvironmentsView();
  // 局部变量 envDetails 用于当前步骤处理
  const envDetails = await Promise.all(envs.map(async (e) => {
    // DSH 家目录路径，供后续处理使用
    const home = envHome(e.id);
    // 局部变量 nmSize 用于当前步骤处理
    const nmSize = await cachedDirSize(path.join(profileDirOf(home), 'node_modules'), force);
    return {
      // 配置对象字段项
      /** id 字段配置 */
      id: e.id,
      // 配置对象字段项
      /** name 字段配置 */
      name: e.name,
      // 配置对象字段项
      /** running 字段配置 */
      running: e.running,
      // 配置对象字段项
      /** size 字段配置 */
      size: e.size,
      // 配置对象字段项
      /** pluginDirSize 字段配置 */
      pluginDirSize: nmSize,
      // 配置对象字段项
      /** otherSize 字段配置 */
      otherSize: Math.max(0, e.size - nmSize),
    };
  }));

  // 局部变量 programs 用于当前步骤处理
  const programs = await listPrograms();
  // 局部变量 tempDirsSize 用于当前步骤处理
  let tempDirsSize = 0;
  // 局部变量 tempDirsCount 用于当前步骤处理
  let tempDirsCount = 0;
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const n of fs.readdirSync(paths.dshInstallDir)) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (n.startsWith('.tmp-') || n.startsWith('.installing-')) {
        tempDirsCount++;
        tempDirsSize += await cachedDirSize(path.join(paths.dshInstallDir, n), force);
      }
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }

  // 局部变量 pnpmStoreSize 用于当前步骤处理
  const pnpmStoreSize = await cachedDirSize(paths.pnpmStoreDir, force);
  // 局部变量 logSize 用于当前步骤处理
  let logSize = 0;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { logSize = fs.statSync(paths.dshLogFile).size; } catch { }

  // 待处理的值，供后续处理使用
  const { listBackups } = await import('./versions');
  // 局部变量 backups 用于当前步骤处理
  const backups = await listBackups();
  // 局部变量 backupsTotalSize 用于当前步骤处理
  const backupsTotalSize = backups.reduce((acc, b) => acc + b.size, 0);

  // 局部变量 orphanDirs 用于当前步骤处理
  const orphanDirs: string[] = [];
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const n of fs.readdirSync(paths.envsDir)) {
      // 文件或目录完整路径，供后续处理使用
      const full = path.join(paths.envsDir, n);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (fs.statSync(full).isDirectory() && isSafeSegment(n) && !cfg.environments[n]) {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!orphanDirs.includes(n)) {
          orphanDirs.push(n);
        }
      }
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }

  // 局部变量 orphanItems 用于当前步骤处理
  const orphanItems = await Promise.all(orphanDirs.map(async (d) => ({
    // 配置对象字段项
    /** id 字段配置 */
    id: d,
    // 配置对象字段项
    /** size 字段配置 */
    size: await cachedDirSize(envHome(d), force),
    // 配置对象字段项
    /** running 字段配置 */
    running: isProcessRunningFor(d),
  })));

  // 局部变量 missingDirs 用于当前步骤处理
  const missingDirs = Object.entries(cfg.environments)
    .filter(([id]) => !fs.existsSync(envHome(id)))
    .map(([id, m]) => ({ id, name: m.name, isCurrent: cfg.currentEnvId === id }));

  // 局部变量 missingPrograms 用于当前步骤处理
  const missingPrograms = Object.entries(cfg.environments)
    .filter(([, m]) => !hasDshProgram(m.dshVersion))
    .map(([id, m]) => ({ id, name: m.name, dshVersion: m.dshVersion }));

  return {
    // 配置对象字段项
    /** disk 字段配置 */
    disk: {
      // 配置对象字段项
      /** total 字段配置 */
      total: stat.total,
      // 配置对象字段项
      /** avail 字段配置 */
      avail: stat.avail,
      // 配置对象字段项
      /** used 字段配置 */
      used: Math.max(0, stat.total - stat.avail),
      // 配置对象字段项
      /** freeRatio 字段配置 */
      freeRatio: stat.total > 0 ? stat.avail / stat.total : 1,
    },
    // 配置对象字段项
    /** envs 字段配置 */
    envs: envDetails,
    // 配置对象字段项
    /** programs 字段配置 */
    programs: programs.map((p) => ({ dirName: p.dirName, version: p.version, size: p.size, isPreset: p.isPreset, usedByCount: p.usedByCount })),
    // 配置对象字段项
    /** tempDirs 字段配置 */
    tempDirs: { size: tempDirsSize, count: tempDirsCount },
    // 配置对象字段项
    /** pnpmStore 字段配置 */
    pnpmStore: { path: paths.pnpmStoreDir, size: pnpmStoreSize },
    // 配置对象字段项
    /** log 字段配置 */
    log: { path: paths.dshLogFile, size: logSize },
    // 配置对象字段项
    /** backups 字段配置 */
    backups: { count: backups.length, size: backupsTotalSize },
    // 配置对象字段项
    /** orphans 字段配置 */
    orphans: {
      // 配置对象字段项
      /** envDirs 字段配置 */
      envDirs: orphanItems,
      // 配置对象字段项
      /** missingEnvData 字段配置 */
      missingEnvData: missingDirs,
      missingPrograms,
    },
  };
};

/** clearDshLogFile 函数的业务处理逻辑。
 */
export const clearDshLogFile = (): void => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    fs.mkdirSync(path.dirname(paths.dshLogFile), { recursive: true });
    fs.writeFileSync(paths.dshLogFile, '', { flag: 'w' });
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    throw new HttpError(500, `清空日志失败: ${(e instanceof Error ? e.message : String(e))}`);
  }
};

/** cleanPluginManagerLogs 函数的业务处理逻辑。
 * @param targetEnvId 目标环境标识
 */
export const cleanPluginManagerLogs = (targetEnvId?: string): { cleaned: string[]; skipped: string[] } => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 局部变量 ids 用于当前步骤处理
  const ids = targetEnvId ? [targetEnvId] : Object.keys(cfg.environments);
  // 局部变量 cleaned 用于当前步骤处理
  const cleaned: string[] = [];
  // 局部变量 skipped 用于当前步骤处理
  const skipped: string[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const id of ids) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (isProcessRunningFor(id)) { skipped.push(id); continue; }
    // 目录完整路径，供后续处理使用
    const dir = path.join(profileDirOf(envHome(id)), '.plugin-manager', 'logs');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(dir)) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        cleaned.push(id);
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch { skipped.push(id); }
    }
  }
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
  return { cleaned, skipped };
};

/** cleanInstallTempDirs 函数的业务处理逻辑。
 */
export const cleanInstallTempDirs = (): { removed: number } => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (hasRunningInstallTask()) {
    throw new HttpError(409, '当前有安装任务正在运行，请稍后再清理临时目录');
  }
  // 局部变量 count 用于当前步骤处理
  let count = 0;
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const n of fs.readdirSync(paths.dshInstallDir)) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (n.startsWith('.tmp-') || n.startsWith('.installing-')) {
        fs.rmSync(path.join(paths.dshInstallDir, n), { recursive: true, force: true });
        count++;
      }
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    throw new HttpError(500, `清理失败: ${(e instanceof Error ? e.message : String(e))}`);
  }
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
  return { removed: count };
};

/** 删除或移除指定的removeOrphanEnvDir目标项。
 * @param id id 入参
 */
export const removeOrphanEnvDir = (id: string): void => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (cfg.environments[id]) {
    throw new HttpError(400, '该目录已登记在环境中，请通过环境删除功能处理');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (isProcessRunningFor(id)) {
    throw new HttpError(409, '该目录正在被运行进程使用');
  }
  fs.rmSync(envHome(id), { recursive: true, force: true });
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
};

/** registerOrphanEnvDir 函数的业务处理逻辑。
 * @param id id 入参
 * @param dshVersion 目标 DSH 版本号
 */
export const registerOrphanEnvDir = (id: string, dshVersion?: string): void => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (cfg.environments[id]) {
    throw new HttpError(400, '环境记录已存在');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(envHome(id))) {
    throw new HttpError(404, '目录不存在');
  }
  /** writeEnvMeta 字段配置 */
  writeEnvMeta(id, {
    // 配置对象字段项
    /** name 字段配置 */
    name: id,
    // 配置对象字段项
    /** dshVersion 字段配置 */
    dshVersion: dshVersion || Object.values(cfg.environments)[0]?.dshVersion || '',
    // 配置对象字段项
    /** workDir 字段配置 */
    workDir: paths.workDir,
    // 配置对象字段项
    /** note 字段配置 */
    note: '从孤儿目录重新登记',
    // 配置对象字段项
    /** createdAt 字段配置 */
    createdAt: new Date().toISOString(),
    // 配置对象字段项
    /** template 字段配置 */
    template: 'seed',
  });
};

/** 删除或移除指定的removeStaleEnvRecord目标项。
 * @param id id 入参
 */
export const removeStaleEnvRecord = (id: string): void => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (fs.existsSync(envHome(id))) {
    throw new HttpError(400, '数据目录存在，不能按失效记录移除');
  }
  /** updateConfig 字段配置 */
  updateConfig((c) => {
    delete c.environments[id];
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (c.currentEnvId === id) {
      c.currentEnvId = Object.keys(c.environments)[0] || '';
    }
  });
};

/** rebuildMissingEnvData 函数的业务处理逻辑。
 * @param id id 入参
 */
export const rebuildMissingEnvData = (id: string): void => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 元数据信息对象，供后续处理使用
  const meta = cfg.environments[id];
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!meta) {
    throw new HttpError(404, '环境记录不存在');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (fs.existsSync(envHome(id))) {
    throw new HttpError(400, '数据目录已存在');
  }
  /** applyTemplateHome 字段配置 */
  applyTemplateHome(envHome(id));
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
};

/** pnpmMaintenanceTask 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param action action 入参
 * @returns 处理结果
 */
export const pnpmMaintenanceTask = (envId: string | null, action: 'prune-deps' | 'prune-store'): Task => {
  // 局部变量 label 用于当前步骤处理
  const label = action === 'prune-deps' ? `清理孤儿依赖 (${envId})` : '清理 pnpm 包缓存';
  // 局部变量 locks 用于当前步骤处理
  const locks = envId ? [envId] : [];
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (action === 'prune-deps' && envId && isProcessRunningFor(envId)) {
    throw new HttpError(409, '目标环境正在运行，请先切换后再清理孤儿依赖');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (hasRunningInstallTask()) {
    throw new HttpError(409, '当前有安装任务正在运行');
  }
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const id of locks) {
    /** acquireEnvLock 字段配置 */
    acquireEnvLock(id, label);
  }
  // 局部变量 task 用于当前步骤处理
  const task = createTask('storage-clean', label, envId || undefined);
  /** void  字段配置 */
  void (async () => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 args 用于当前步骤处理
      const args = action === 'prune-deps'
        ? ['prune', `--store-dir=${paths.pnpmStoreDir}`, `--registry=${effectiveRegistry()}`]
        : ['store', 'prune', `--store-dir=${paths.pnpmStoreDir}`];
      // 局部变量 cwd 用于当前步骤处理
      const cwd = action === 'prune-deps' && envId ? profileDirOf(envHome(envId)) : paths.dataDir;
      // 局部变量 code 用于当前步骤处理
      const code = await runCommand({ task: task, cmd: paths.pnpmCmd, args: args, opts: { cwd, env: { ...process.env } } });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (code !== 0) {
        throw new Error(`pnpm 退出码 ${code}`);
      }
      /** invalidateSizeCache 字段配置 */
      invalidateSizeCache();
      /** finishTask 字段配置 */
      finishTask({ task: task, status: 'success', result: { ok: true } });
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      /** finishTask 字段配置 */
      finishTask({ task: task, status: task.status === 'cancelled' ? 'cancelled' : 'error', error: (e instanceof Error ? e.message : String(e)) || String(e) });
    // 无论是否发生异常都执行收尾清理逻辑
    } finally {
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const id of locks) {
        /** releaseEnvLock 字段配置 */
        releaseEnvLock(id);
      }
    }
  })();
  return task;
};
