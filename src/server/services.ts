// 环境与版本编排：默认环境自愈、环境克隆切换升降级、插件策略、备份恢复与任务编排
import fs from 'node:fs';
import path from 'node:path';

import semver from 'semver';

import { ensurePasswordInitialized } from './auth';
import { classifyCompat, type PkgMetaLike } from './compat';
import { getConfig, updateConfig, readJsonSafe, type EnvMeta } from './config';
import { enqueueLifecycle, startProcessNow, stopProcessNow, getDshStatus, isProcessRunningFor, isCurrentProcessRunning } from './dsh';
import { HttpError } from './http-error';
import { paths, isSafeSegment } from './paths';
import { listPluginsForHome, installPluginOnHome, removePluginsOnHome, setToggleBundles, writeBundles, getBundles, readManifest, readExemptions, applyStrategyOnHome, approveBuildScripts, setExemption, getProtectedBundleNames, extractPackageName, type InstallOutcome, type ProfileManifest } from './plugins';
import { findCompatiblePluginVersion, fetchPackument, type Packument } from './registry';
import { createTask, finishTask, appendTaskLog, acquireEnvLock, releaseEnvLock, lockedEnvIds, type Task } from './tasks';
import { presetVersion, dshEntryJs, hasDshProgram, envHome, profileDirOf, cloneHome, applyTemplateHome, allocateEnvId, writeEnvMeta, deleteEnvMeta, installProgramInto, invalidateSizeCache, cachedDirSize, moveEnvToBackup, copyEnvToBackup, moveDir, ensurePresetProgram, migrateDataLayout } from './versions';

let runtimeFallback: { from: string; to: string } | null = null;

export const getRuntimeFallback = () => {
  return runtimeFallback;
};

export const ensureDefaultEnvironment = (): void => {
  // 先把旧数据卷中的分散目录迁移到统一布局，再执行自愈与默认环境初始化
  migrateDataLayout();
  // 启动时自愈被外部挂载卷遮盖而缺失的预装程序目录
  ensurePresetProgram();
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.envsDir, { recursive: true });
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  fs.mkdirSync(paths.toolBackupsDir, { recursive: true });
  fs.mkdirSync(paths.cacheDir, { recursive: true });
  fs.mkdirSync(paths.logsDir, { recursive: true });
  ensurePasswordInitialized();
  const cfg = getConfig();
  if (Object.keys(cfg.environments).length === 0) {
    const pv = presetVersion();
    const id = 'default';
    writeEnvMeta(id, {
      name: '默认环境',
      dshVersion: pv,
      workDir: paths.workDir,
      note: '系统默认创建',
      createdAt: new Date().toISOString(),
      template: 'seed',
    });
    if (!fs.existsSync(path.join(profileDirOf(envHome(id)), 'package.json'))) {
      applyTemplateHome(envHome(id));
    }
    updateConfig((c) => { c.currentEnvId = id; });
  }
  else if (!cfg.environments[cfg.currentEnvId]) {
    updateConfig((c) => { c.currentEnvId = Object.keys(c.environments)[0] || ''; });
  }

  // 默认环境自愈只补缺不覆盖用户清单：package.json 缺失才铺种子，node_modules 缺失仅提示
  const freshCfg = getConfig();
  if (freshCfg.environments.default) {
    const defaultHome = envHome('default');
    const profilePkg = path.join(profileDirOf(defaultHome), 'package.json');
    const profileModules = path.join(profileDirOf(defaultHome), 'node_modules');
    if (!fs.existsSync(profilePkg)) {
      applyTemplateHome(defaultHome);
    }
    else if (!fs.existsSync(profileModules)) {
      console.warn(`[manager] 默认环境 ${defaultHome} 的 node_modules 缺失，已保留现有 package.json 不覆盖；如需补装依赖请在插件管理中重新安装或执行 pnpm install`);
    }
  }
};

export const currentTargetEnvId = (): string => {
  const cfg = getConfig();
  if (cfg.environments[cfg.currentEnvId]) {
    return cfg.currentEnvId;
  }
  return Object.keys(cfg.environments)[0] || '';
};

const getMetaOrThrow = (envId: string): EnvMeta => {
  const meta = getConfig().environments[envId];
  if (!meta) {
    throw new HttpError(404, `环境不存在: ${envId}`);
  }
  return meta;
};

const startEnvNow = async (envId: string): Promise<void> => {
  const meta = getMetaOrThrow(envId);
  const cfg = getConfig();
  if (cfg.currentEnvId !== envId) {
    updateConfig((c) => { c.currentEnvId = envId; });
  }

  const home = envHome(envId);
  fs.mkdirSync(home, { recursive: true });
  if (!fs.existsSync(path.join(profileDirOf(home), 'package.json')) && meta.template !== 'official') {
    await applyTemplateHome(home);
  }

  runtimeFallback = null;
  let ver = meta.dshVersion;
  if (!hasDshProgram(ver)) {
    const pv = presetVersion();
    runtimeFallback = { from: ver || '(未指定)', to: pv };
    appendRuntimeLog(`环境 ${envId} 绑定的 DSH 版本 ${ver} 程序缺失，临时回退预装版本 ${pv} 启动`);
    ver = pv;
  }
  await startProcessNow({
    envId,
    entryJs: dshEntryJs(ver),
    homeDir: home,
    cwd: meta.workDir || paths.workDir,
    dshVersion: ver,
  });
};

const appendRuntimeLog = (line: string): void => {
  console.log(`[manager] ${line}`);
};

export const startDshFlow = (): void => {
  const id = currentTargetEnvId();
  if (!id) {
    throw new HttpError(400, '尚未创建任何环境');
  }
  // 编排队列异常必须兜底捕获，避免未处理拒绝导致管理进程退出；失败状态由 dsh 模块广播
  void enqueueLifecycle(() => startEnvNow(id)).catch((e) => {
    console.error('[manager] 启动 DSH 失败:', e instanceof Error ? e.message : String(e));
  });
};

export const stopDshFlow = (): void => {
  void enqueueLifecycle(async () => { await stopProcessNow(); }).catch((e) => {
    console.error('[manager] 停止 DSH 失败:', e instanceof Error ? e.message : String(e));
  });
};

export const restartDshFlow = (): void => {
  const id = currentTargetEnvId();
  void enqueueLifecycle(async () => {
    await stopProcessNow();
    if (id) {
      await startEnvNow(id);
    }
  }).catch((e) => {
    console.error('[manager] 重启 DSH 失败:', e instanceof Error ? e.message : String(e));
  });
};

/** 环境任务执行回调类型 */
type EnvTaskRunner<T = unknown> = (task: Task) => Promise<T>;
/** 环境任务业务结果判定回调类型 */
type EnvTaskBusinessMapper<T = unknown> = (result: T) => { ok: boolean; error?: string } | null;

interface RunEnvTaskOptions<T = unknown> {
  envId: string | null;
  type: string;
  label: string;
  lockEnvIds: string[];
  runner: EnvTaskRunner<T>;
  businessResult?: EnvTaskBusinessMapper<T>;
}

interface FailedItemLike {
  name?: unknown;
  target?: unknown;
  reason?: unknown;
}

/** 通用业务失败判定：结果包含非空 failed 数组（或旧 businessError 标记）时视为任务失败。
 * @param result runner 返回结果
 * @returns 业务失败摘要或 null
 */
const detectFailedResult = (result: unknown): { ok: boolean; error?: string } | null => {
  if (!result || typeof result !== 'object') {
    return null;
  }
  const r = result as { failed?: unknown; succeeded?: unknown; businessError?: unknown; error?: unknown };
  if (Array.isArray(r.failed) && r.failed.length > 0) {
    const successCount = Array.isArray(r.succeeded) ? r.succeeded.length : 0;
    const first = r.failed[0] as FailedItemLike | string | null;
    let detail = '';
    let prefix = '';
    if (typeof first === 'string') {
      detail = first;
    }
    else if (first && typeof first === 'object') {
      if (typeof first.name === 'string' && first.name) {
        prefix = `${first.name}: `;
      }
      else if (typeof first.target === 'string' && first.target) {
        prefix = `${first.target}: `;
      }
      if (typeof first.reason === 'string') {
        detail = first.reason;
      }
    }
    const summary = `成功 ${successCount} 项，失败 ${r.failed.length} 项`;
    const reasonText = detail ? `${prefix}${detail}` : '';
    return { ok: false, error: reasonText ? `${summary}（${reasonText}）` : summary };
  }
  if (r.businessError === true) {
    return { ok: false, error: typeof r.error === 'string' && r.error ? r.error : '操作未完成' };
  }
  return null;
};

const runEnvTask = <T>(params: RunEnvTaskOptions<T>): Task => {
  const { envId, type, label, lockEnvIds, runner, businessResult } = params;
  // 已成功获取的环境锁列表，便于失败与收尾时精确释放
  const acquired: string[] = [];
  // 去重后逐个加锁，避免重复 ID 导致回滚遗漏
  for (const id of new Set(lockEnvIds)) {
    try {
      acquireEnvLock(id, label);
      acquired.push(id);
    } catch (e) {
      // 仅释放本次已成功获取的锁
      for (const done of acquired) {
        releaseEnvLock(done);
      }
      throw e;
    }
  }
  const task = createTask(type, label, envId || undefined);
  void (async () => {
    try {
      const result = await runner(task);
      let b = businessResult ? businessResult(result) : null;
      if (!b) {
        b = detectFailedResult(result);
      }
      if (task.status === 'cancelled') {
        finishTask({ task: task, status: 'cancelled', error: '任务已取消', result: result });
      } else if (b && !b.ok) {
        finishTask({ task: task, status: 'error', error: b.error || '操作未完成', result: result });
      } else {
        finishTask({ task: task, status: 'success', result: result });
      }
    } catch (e) {
      if (task.status === 'cancelled') {
        finishTask({ task: task, status: 'cancelled', error: '任务已取消' });
      }
      else {
        appendTaskLog(task, `[错误] ${(e instanceof Error ? e.message : String(e)) || String(e)}`);
        finishTask({ task: task, status: 'error', error: (e instanceof Error ? e.message : String(e)) || String(e) });
      }
    } finally {
      for (const id of acquired) {
        releaseEnvLock(id);
      }
      invalidateSizeCache();
    }
  })();
  return task;
};

// 同版本 DSH 程序安装单飞表：并发创建环境/安装任务共享同一次在线安装
const programInstallInflight = new Map<string, Promise<string>>();

const installProgramShared = async (cleanSpec: string, task: Task): Promise<string> => {
  const existing = programInstallInflight.get(cleanSpec);
  if (existing) {
    appendTaskLog(task, `[manager] 版本 ${cleanSpec} 已有安装任务在途，等待复用其结果`);
    return existing;
  }
  appendTaskLog(task, `[manager] 开始在线安装 DSH 版本 ${cleanSpec}...`);
  const p = installProgramInto(cleanSpec, task).finally(() => {
    programInstallInflight.delete(cleanSpec);
  });
  programInstallInflight.set(cleanSpec, p);
  return p;
};

const ensureProgramVersion = async (spec: string, task: Task): Promise<string> => {
  const clean = String(spec || '').trim() || presetVersion();
  if (!clean) {
    throw new HttpError(400, '未指定 DSH 版本且没有预装版本');
  }
  if (hasDshProgram(clean)) {
    return clean;
  }
  return installProgramShared(clean, task);
};

/** 预检环境或模板的插件兼容性。
 * @param sourceEnvId 源环境 ID（template/blank 模式不要求存在）
 * @param targetDshVersion 目标 DSH 版本
 * @param sourceMode 来源模式：env 读取环境 profile，template 读取镜像种子 profile，blank 视为空依赖
 */
export const preflightPlugins = (sourceEnvId: string, targetDshVersion: string, sourceMode: 'env' | 'template' | 'blank' = 'env') => {
  const mode = sourceMode === 'template' || sourceMode === 'blank' ? sourceMode : 'env';
  // profileDir 指向实际 profiles/web 目录，用于定位插件 node_modules 元数据
  let profileDir = '';
  let m: ProfileManifest | null = null;
  let exemptions: Record<string, string[]> = {};
  if (mode === 'env') {
    // 源环境必须存在，再读取其 profile 评估跨版本插件兼容性
    getMetaOrThrow(sourceEnvId);
    const envRoot = envHome(sourceEnvId);
    profileDir = profileDirOf(envRoot);
    m = readManifest(envRoot);
    exemptions = readExemptions(envRoot);
  } else if (mode === 'template') {
    profileDir = path.join(paths.seedDir, 'profiles', 'web');
    m = readJsonSafe<ProfileManifest>(path.join(profileDir, 'package.json'), { dependencies: {} });
    exemptions = readExemptions(paths.seedDir);
  }
  const bundles = getBundles(m || {});
  const deps = m?.dependencies || {};
  const items: { name: string; version: string; compat: string; requirement: string }[] = [];
  for (const [name, spec] of Object.entries(deps)) {
    const pjFile = path.join(profileDir, 'node_modules', name, 'package.json');
    let pj: (PkgMetaLike & { version?: string }) | null = null;
    try { pj = JSON.parse(fs.readFileSync(pjFile, 'utf8')); } catch { }
    const version = pj?.version || String(spec).replace(/^[\^~]/, '');
    const c = classifyCompat(targetDshVersion, pj || {}, exemptions[`${name}@${version}`]);
    items.push({ name, version, compat: bundles.includes(name) ? c.status : 'disabled', requirement: c.requirement });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  const summary = { total: items.length, compatible: 0, incompatible: 0, unknown: 0, disabled: 0 };
  for (const i of items) {
    if (i.compat === 'compatible' || i.compat === 'exempted') {
      summary.compatible++;
    }
    else if (i.compat === 'incompatible') {
      summary.incompatible++;
    }
    else if (i.compat === 'unknown') {
      summary.unknown++;
    }
    else if (i.compat === 'disabled') {
      summary.disabled++;
    }
  }
  return { sourceEnvId, sourceMode: mode, targetDshVersion, items, summary };
};

interface CreateEnvOptions {
  name?: string;
  dshVersion: string;
  workDirMode?: 'shared' | 'own' | string;
  source: 'template' | 'clone' | 'blank';
  sourceEnvId?: string;
  includeSessions?: boolean;
  switchAfter?: boolean;
  pluginStrategy?: 'disable' | 'replace' | 'keep' | 'exempt';
  exemptSpecs?: string[];
}

const createEnvCore = async (opts: CreateEnvOptions, task: Task): Promise<{ envId: string; strategyReport: unknown }> => {
  const cfg0 = getConfig();
  const cleanName = String(opts.name || '').trim() || opts.dshVersion || '新环境';

  // 克隆源校验在安装程序与暂停当前环境之前完成
  if (opts.source === 'clone') {
    const srcMeta = opts.sourceEnvId ? cfg0.environments[opts.sourceEnvId] : undefined;
    if (!opts.sourceEnvId || !srcMeta) {
      throw new HttpError(400, '克隆源环境不存在');
    }
    if (!fs.existsSync(envHome(opts.sourceEnvId))) {
      throw new HttpError(400, '克隆源环境数据目录不存在');
    }
  }

  const dshVer = await ensureProgramVersion(opts.dshVersion, task);
  const cfg = getConfig();
  const prevEnvId = cfg.currentEnvId;
  const prevMeta = prevEnvId && cfg.environments[prevEnvId] ? { ...cfg.environments[prevEnvId] } : null;
  const runningEnvId = isCurrentProcessRunning() ? (getDshStatus().runningEnvId || prevEnvId) : '';
  // 仅当克隆的源环境正是当前运行环境时才需要在复制前暂停；switchAfter 的停止统一放到最后切换阶段
  const pauseSourceForClone = opts.source === 'clone' && Boolean(runningEnvId) && opts.sourceEnvId === runningEnvId;
  const switchAfter = Boolean(opts.switchAfter);

  const id = allocateEnvId(dshVer || cleanName);
  const dir = envHome(id);
  let stoppedOriginal = false;
  let metaWritten = false;
  let strategyReport: unknown = null;
  try {
    if (pauseSourceForClone) {
      appendTaskLog(task, '[manager] 暂停当前运行的 DSH 以一致性地复制克隆源数据...');
      await enqueueLifecycle(async () => {
        const wasProcRunning = isCurrentProcessRunning();
        await stopProcessNow();
        if (wasProcRunning) {
          stoppedOriginal = true;
        }
      });
    }

    if (opts.source === 'template') {
      await applyTemplateHome(dir);
    } else if (opts.source === 'clone') {
      const srcHome = envHome(opts.sourceEnvId!);
      const srcMeta = getConfig().environments[opts.sourceEnvId!];
      await cloneHome(srcHome, dir, opts.includeSessions !== false);
      if (srcMeta && srcMeta.dshVersion !== dshVer && opts.pluginStrategy && opts.pluginStrategy !== 'keep') {
        appendTaskLog(task, `[manager] 执行跨版本插件策略: ${opts.pluginStrategy} (目标 DSH ${dshVer})`);
        strategyReport = await applyStrategyOnHome({ home: dir, targetDshVersion: dshVer, strategy: opts.pluginStrategy, task: task, exemptSpecs: opts.exemptSpecs });
      }
    } else {
      fs.mkdirSync(dir, { recursive: true });
    }

    let workDir = paths.workDir;
    if (opts.workDirMode === 'own') {
      workDir = path.join(dir, 'workspace');
    }
    else if (opts.workDirMode && opts.workDirMode !== 'shared') {
      workDir = opts.workDirMode;
    }

    const meta: EnvMeta = {
      name: cleanName,
      dshVersion: dshVer,
      workDir,
      note: '',
      createdAt: new Date().toISOString(),
      template: opts.source === 'blank' ? 'official' : 'seed',
    };
    writeEnvMeta(id, meta);
    metaWritten = true;
    appendTaskLog(task, `[manager] 环境「${cleanName}」（${id}）创建成功，绑定 DSH ${dshVer}`);

    if (switchAfter) {
      // 切换动作在同一生命周期回调内完成：停一次当前 DSH 后启动新环境，避免嵌套入队
      await enqueueLifecycle(async () => {
        const wasProcRunning = isCurrentProcessRunning();
        await stopProcessNow();
        if (wasProcRunning) {
          stoppedOriginal = true;
        }
        await startEnvNow(id);
      });
    } else if (stoppedOriginal && prevEnvId) {
      await enqueueLifecycle(() => startEnvNow(prevEnvId));
    }
    return { envId: id, strategyReport };
  } catch (e) {
    // 失败回滚：清理新环境元数据与目录
    if (metaWritten) {
      try { deleteEnvMeta(id); } catch { }
    }
    if (fs.existsSync(dir)) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { }
    }
    const cfgAfter = getConfig();
    if (cfgAfter.currentEnvId === id || !cfgAfter.environments[cfgAfter.currentEnvId]) {
      const fallbackId = prevEnvId && cfgAfter.environments[prevEnvId] ? prevEnvId : (Object.keys(cfgAfter.environments)[0] || '');
      try { updateConfig((c) => { c.currentEnvId = fallbackId; }); } catch { }
    }
    // 本次流程停过原本运行的原环境时恢复其运行（使用进入前的 prevEnvId）
    if (stoppedOriginal && prevEnvId && prevMeta) {
      try {
        const nowCfg = getConfig();
        if (!nowCfg.environments[prevEnvId]) {
          updateConfig((c) => { c.environments[prevEnvId] = { ...prevMeta }; });
        }
        await enqueueLifecycle(() => startEnvNow(prevEnvId));
      } catch (restartErr) {
        appendTaskLog(task, `[manager] 回滚重启原环境 ${prevEnvId} 失败: ${restartErr instanceof Error ? restartErr.message : String(restartErr)}`);
      }
    }
    throw e;
  }
};

export const createEnvironmentFlow = (opts: CreateEnvOptions): Task => {
  return runEnvTask({ envId: null, type: 'env-create', label: `创建环境 ${opts.name || opts.dshVersion}`, lockEnvIds: opts.sourceEnvId ? [opts.sourceEnvId] : [], runner: (task) => createEnvCore(opts, task) });
};

export const switchEnvironmentFlow = (envId: string, disableIncompatible = false): Task => {
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'env-switch', label: `切换到环境 ${getMetaOrThrow(envId).name}`, lockEnvIds: [envId], runner: async (task) => {
    const beforeCfg = getConfig();
    const prevEnvId = beforeCfg.currentEnvId;
    const runningNow = isCurrentProcessRunning();
    const runningEnvId = runningNow ? (getDshStatus().runningEnvId || prevEnvId) : '';
    const prevWasRunning = Boolean(runningEnvId && prevEnvId && runningEnvId === prevEnvId);
    let stoppedOld = false;
    const disabledNames: string[] = [];
    try {
      await enqueueLifecycle(async () => {
        const wasRunningBeforeStop = isCurrentProcessRunning();
        await stopProcessNow();
        if (wasRunningBeforeStop) {
          stoppedOld = true;
        }
        if (disableIncompatible) {
          const meta = getMetaOrThrow(envId);
          const ver = hasDshProgram(meta.dshVersion) ? meta.dshVersion : presetVersion();
          const data = await listPluginsForHome(envHome(envId), ver);
          const names = data.plugins.filter((p) => p.compat === 'incompatible').map((p) => p.name);
          if (names.length > 0) {
            // 仅从 bundles 启用列表移除不兼容插件，不删除依赖与配置，之后可在插件管理中重新启用
            const cur = getBundles(readManifest(envHome(envId)) || {});
            writeBundles(envHome(envId), cur.filter((b) => !names.includes(b)));
            disabledNames.push(...names);
            appendTaskLog(task, `[manager] 已从启用列表停用与目标版本不兼容的插件: ${names.join(', ')}`);
          }
        }
        await startEnvNow(envId);
      });
      return { ok: true, envId, disabled: disabledNames };
    } catch (e) {
      if (stoppedOld && prevWasRunning && prevEnvId && getConfig().environments[prevEnvId]) {
        try {
          await enqueueLifecycle(() => startEnvNow(prevEnvId));
          appendTaskLog(task, `[manager] 切换失败，已恢复原运行环境 ${prevEnvId}`);
        } catch (restoreErr) {
          appendTaskLog(task, `[manager] 切换失败且恢复原运行环境 ${prevEnvId} 失败: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}`);
        }
      } else if (prevEnvId && prevEnvId !== envId && getConfig().environments[prevEnvId]) {
        try {
          updateConfig((c) => {
            if (c.currentEnvId === envId) {
              c.currentEnvId = prevEnvId;
            }
          });
        } catch { }
      }
      throw e;
    }
  } });
};

interface ChangeEnvVersionFlowOptions {
  envId: string;
  targetVersion: string;
  mode: 'inplace' | 'derive';
  pluginStrategy: 'disable' | 'replace' | 'keep' | 'exempt';
  switchAfter?: boolean;
  newName?: string;
}

/** 将备份目录移回环境目录并清理对应 .json 元数据，避免备份库残留孤儿记录。
 * @param backupDirName 备份目录名
 * @param targetDir 目标环境目录
 * @returns 是否实际完成恢复
 */
const restoreEnvDirFromBackup = (backupDirName: string, targetDir: string): boolean => {
  const backupPath = path.join(paths.backupsDir, backupDirName);
  if (!fs.existsSync(backupPath)) {
    return false;
  }
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  moveDir(backupPath, targetDir);
  fs.rmSync(path.join(paths.backupsDir, `${backupDirName}.json`), { force: true });
  return true;
};

export const changeEnvVersionFlow = (params: ChangeEnvVersionFlowOptions): Task => {
  const { envId, targetVersion, mode, pluginStrategy, switchAfter = false, newName } = params;
  getMetaOrThrow(envId);
  if (mode === 'derive') {
    return runEnvTask({ envId: envId, type: 'env-derive', label: `派生环境至 DSH ${targetVersion}`, lockEnvIds: [envId], runner: (task) => createEnvCore({
      name: newName || targetVersion,
      dshVersion: targetVersion,
      source: 'clone',
      sourceEnvId: envId,
      includeSessions: true,
      switchAfter,
      pluginStrategy,
    }, task) });
  }

  return runEnvTask({ envId: envId, type: 'env-version-change', label: `原地变更环境版本 → ${targetVersion}`, lockEnvIds: [envId], runner: async (task) => {
    const beforeCfg = getConfig();
    const prevMeta: EnvMeta | null = beforeCfg.environments[envId] ? { ...beforeCfg.environments[envId] } : null;
    const prevCurrentEnvId = beforeCfg.currentEnvId;
    const wasRunning = isProcessRunningFor(envId) || (isCurrentProcessRunning() && beforeCfg.currentEnvId === envId);
    let stopped = false;
    let backupDir: string | null = null;
    let backedUp = false;
    try {
      if (wasRunning) {
        const wasProcRunning = isCurrentProcessRunning();
        await enqueueLifecycle(() => stopProcessNow());
        stopped = wasProcRunning;
      }

      // 备份在任何策略修改前执行，失败时据此恢复原 profile
      backupDir = await copyEnvToBackup(envId, 'inplace-version-change');
      backedUp = Boolean(backupDir);
      appendTaskLog(task, `[manager] 已备份当前环境数据到备份库: ${backupDir || '(无目录)'}`);

      const realVer = await ensureProgramVersion(targetVersion, task);
      const dir = envHome(envId);
      const strategyReport = await applyStrategyOnHome({ home: dir, targetDshVersion: realVer, strategy: pluginStrategy, task: task });
      updateConfig((c) => {
        if (c.environments[envId]) {
          c.environments[envId].dshVersion = realVer;
        }
      });
      appendTaskLog(task, `[manager] 环境版本已更新为 ${realVer}`);

      if (wasRunning || switchAfter) {
        await enqueueLifecycle(() => startEnvNow(envId));
      }
      return { ok: true, version: realVer, backup: backupDir, strategyReport };
    } catch (e) {
      // 回滚元数据版本与原 profile 目录，再按需重启原环境
      if (prevMeta) {
        try {
          updateConfig((c) => {
            const curMeta = c.environments[envId];
            if (curMeta) {
              curMeta.dshVersion = prevMeta.dshVersion;
            } else {
              c.environments[envId] = { ...prevMeta };
            }
          });
        } catch { }
      }
      if (backedUp && backupDir) {
        try {
          if (restoreEnvDirFromBackup(backupDir, envHome(envId))) {
            appendTaskLog(task, `[manager] 已从备份 ${backupDir} 恢复环境数据目录`);
          }
        } catch (rollbackErr) {
          appendTaskLog(task, `[manager] 回滚环境数据目录失败: ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`);
        }
      }
      if (stopped || wasRunning) {
        try {
          await enqueueLifecycle(() => startEnvNow(envId));
        } catch (restartErr) {
          appendTaskLog(task, `[manager] 回滚重启环境失败: ${restartErr instanceof Error ? restartErr.message : String(restartErr)}`);
        }
      } else if (prevCurrentEnvId && prevCurrentEnvId !== envId && getConfig().environments[prevCurrentEnvId]) {
        try {
          updateConfig((c) => {
            if (c.currentEnvId === envId) {
              c.currentEnvId = prevCurrentEnvId;
            }
          });
        } catch { }
      }
      throw e;
    }
  } });
};

export const editEnvironment = (id: string, patch: { name?: string; note?: string; workDir?: string; dshVersion?: string }): void => {
  const cur = getMetaOrThrow(id);
  const nextName = patch.name !== undefined ? String(patch.name).trim() : '';
  const nextVersion = patch.dshVersion !== undefined ? String(patch.dshVersion).trim() : '';
  const nextWorkDir = patch.workDir !== undefined ? String(patch.workDir).trim() : '';
  // 版本目录名只允许安全字符，避免写入非法值导致状态接口与启动流程异常
  if (nextVersion && !isSafeSegment(nextVersion)) {
    throw new HttpError(400, `非法 DSH 版本号: ${nextVersion}`);
  }
  if (nextWorkDir && !path.isAbsolute(nextWorkDir)) {
    throw new HttpError(400, `非法工作目录: ${nextWorkDir}`);
  }
  const workDirChanged = Boolean(nextWorkDir) && nextWorkDir !== (cur.workDir || '');
  const versionChanged = Boolean(nextVersion) && nextVersion !== (cur.dshVersion || '');
  // 仅在值真正变化时检查运行与后台任务占用，避免运行中环境只改名称/备注被误拒
  if (workDirChanged || versionChanged) {
    if (isProcessRunningFor(id)) {
      throw new HttpError(409, '环境正在运行中，请先切换或停止后再修改工作目录或版本绑定');
    }
    if (lockedEnvIds().includes(id)) {
      throw new HttpError(409, '该环境正在执行后台任务，请等待完成后再修改工作目录或版本绑定');
    }
  }
  updateConfig((c) => {
    const m = c.environments[id];
    if (!m) {
      return;
    }
    if (nextName) {
      m.name = nextName;
    }
    if (patch.note !== undefined) {
      m.note = String(patch.note);
    }
    if (workDirChanged) {
      m.workDir = nextWorkDir;
    }
    if (versionChanged) {
      m.dshVersion = nextVersion;
    }
  });
};

export const deleteEnvironments = async (ids: string[], withBackup = true): Promise<{ succeeded: string[]; failed: { target: string; reason: string }[] }> => {
  const succeeded: string[] = [];
  const failed: { target: string; reason: string }[] = [];
  for (const id of ids) {
    try {
      const cfg = getConfig();
      const meta = cfg.environments[id];
      if (!meta) {
        throw new Error('环境不存在');
      }
      if (isProcessRunningFor(id) || cfg.currentEnvId === id) {
        throw new Error('当前激活/正在运行的环境不可删除，请先切换到其它环境');
      }
      // 环境正在执行后台任务时禁止删除，避免与任务写入并发冲突
      if (lockedEnvIds().includes(id)) {
        throw new Error('该环境正在执行后台任务，请等待完成后再删除');
      }
      if (withBackup) {
        await moveEnvToBackup(id, 'delete-env');
      }
      else if (fs.existsSync(envHome(id))) {
        await fs.promises.rm(envHome(id), { recursive: true, force: true });
      }
      deleteEnvMeta(id);
      succeeded.push(id);
    } catch (e) {
      failed.push({ target: id, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  invalidateSizeCache();
  return { succeeded, failed };
};

interface ResetEnvironmentFlowOptions {
  envId: string;
  mode: 'template' | 'clone';
  sourceEnvId?: string;
  includeSessions?: boolean;
}

export const resetEnvironmentFlow = (params: ResetEnvironmentFlowOptions): Task => {
  const { envId, mode, sourceEnvId, includeSessions = true } = params;
  getMetaOrThrow(envId);
  // 复制模式不允许将源环境指向自身，避免重复加锁与无意义自拷贝
  if (mode === 'clone' && sourceEnvId && sourceEnvId === envId) {
    throw new HttpError(400, '克隆源环境不能与目标环境相同');
  }
  if (isProcessRunningFor(envId)) {
    throw new HttpError(409, '目标环境正在运行，请先切换到其它环境再重置数据');
  }
  return runEnvTask({ envId: envId, type: 'env-reset', label: `重置环境数据`, lockEnvIds: [envId, ...(mode === 'clone' && sourceEnvId ? [sourceEnvId] : [])], runner: async (task) => {
    const meta = getMetaOrThrow(envId);
    let sourceHome = '';
    if (mode === 'clone') {
      if (!sourceEnvId || !getConfig().environments[sourceEnvId]) {
        throw new HttpError(400, '源环境不存在');
      }
      sourceHome = envHome(sourceEnvId);
      if (!fs.existsSync(sourceHome)) {
        throw new HttpError(400, '源环境数据目录不存在');
      }
    }
    const dir = envHome(envId);
    const backup = await moveEnvToBackup(envId, 'reset-data');
    appendTaskLog(task, `[manager] 原数据已移入备份目录: ${backup || '(原本为空)'}`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (mode === 'template') {
        if (meta.template === 'official') {
          // 空白官方环境重置后保持空目录，不铺默认种子插件
          appendTaskLog(task, '[manager] 目标为空白官方环境，已保持空目录等待 DSH 原生初始化');
        } else {
          await applyTemplateHome(dir);
        }
      }
      else {
        await cloneHome(sourceHome, dir, includeSessions);
      }
      return { ok: true, backup };
    } catch (e) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        if (backup && restoreEnvDirFromBackup(backup, dir)) {
          appendTaskLog(task, `[manager] 已从备份 ${backup} 恢复原环境数据目录`);
        }
      } catch (rollbackErr) {
        appendTaskLog(task, `[manager] 重置回滚失败: ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`);
      }
      throw e;
    }
  } });
};

export const listEnvironmentsView = async (opts: { includeSize?: boolean } = {}) => {
  const cfg = getConfig();
  const st = getDshStatus();
  const includeSize = opts.includeSize !== false;
  const list = await Promise.all(Object.entries(cfg.environments).map(async ([id, m]) => {
    const procRunning = st.runningEnvId === id && Boolean(st.pid);
    const base = {
      id,
      ...m,
      running: procRunning,
      httpReady: procRunning ? Boolean(st.httpReady) : false,
      procState: procRunning ? (st.httpReady ? 'running' : 'starting') : (st.runningEnvId === id && st.state === 'error' ? 'error' : 'stopped'),
      isCurrent: cfg.currentEnvId === id,
      dirExists: false,
      programExists: hasDshProgram(m.dshVersion),
      size: 0,
    };
    try {
      const dir = envHome(id);
      base.dirExists = fs.existsSync(dir);
      if (includeSize) {
        base.size = await cachedDirSize(dir);
      }
    } catch {
      // 非法环境键等异常容错：保留基础条目，避免单个坏键导致整个列表接口失败
    }
    return base;
  }));
  return list;
};

/** 将安装 spec 解析为可写入豁免键的精确版本号。
 * 支持精确版本、dist-tag 与 semver 范围；无法确定时返回 null，避免写入 latest 等无效键。
 * @param spec 用户输入的插件 spec
 * @param pkgName 已解析出的包名
 * @returns 精确版本号或 null
 */
const resolveExactPluginVersion = async (spec: string, pkgName: string): Promise<string | null> => {
  const raw = String(spec || '').trim();
  let selector = '';
  if (raw.startsWith(pkgName)) {
    selector = raw.slice(pkgName.length);
    if (selector.startsWith('@')) {
      selector = selector.slice(1);
    }
    selector = selector.trim();
  }
  const exact = selector ? semver.valid(selector) : null;
  if (exact) {
    return exact;
  }
  let pack: Packument | null = null;
  try {
    pack = await fetchPackument(pkgName);
  } catch {
    pack = null;
  }
  if (!pack) {
    return null;
  }
  const tags = pack['dist-tags'] || {};
  const versions = Object.keys(pack.versions || {});
  if (selector) {
    const tagged = tags[selector];
    if (tagged && semver.valid(tagged)) {
      return semver.valid(tagged);
    }
    if (semver.validRange(selector)) {
      const best = semver.maxSatisfying(versions, selector) || semver.maxSatisfying(versions, selector, { includePrerelease: true });
      if (best && semver.valid(best)) {
        return best;
      }
    }
    return null;
  }
  const latest = tags.latest;
  if (latest && semver.valid(latest)) {
    return semver.valid(latest);
  }
  const validVersions = versions.filter((v) => semver.valid(v));
  if (validVersions.length === 0) {
    return null;
  }
  validVersions.sort((a, b) => semver.rcompare(a, b));
  return validVersions[0];
};

interface InstallContextInfo {
  envId: string;
  spec: string;
  saveExact: boolean;
  approvedBuilds?: string[];
}

interface PluginInstallTaskResult {
  ok: boolean;
  error?: string;
  code?: string;
  pendingBuilds?: string[];
  outputTail?: string;
  restartRequired?: boolean;
  installContext: InstallContextInfo;
}

export const pluginInstallFlow = (envId: string, spec: string, opts: { saveExact?: boolean; approvedBuilds?: string[]; exempt?: boolean } = {}): Task => {
  getMetaOrThrow(envId);
  const saveExact = opts.saveExact !== false;
  const installContext: InstallContextInfo = { envId, spec, saveExact };
  if (opts.approvedBuilds && opts.approvedBuilds.length > 0) {
    installContext.approvedBuilds = opts.approvedBuilds.slice();
  }
  return runEnvTask<PluginInstallTaskResult>({
    envId: envId,
    type: 'plugin-install',
    label: `安装插件 ${spec}`,
    lockEnvIds: [envId],
    runner: async (task) => {
      try {
        const meta = getMetaOrThrow(envId);
        const home = envHome(envId);
        if (opts.approvedBuilds && opts.approvedBuilds.length) {
          approveBuildScripts(home, opts.approvedBuilds);
          appendTaskLog(task, `[manager] 已批准构建脚本: ${opts.approvedBuilds.join(', ')}`);
        }
        let res: InstallOutcome = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact } });
        let exemptFailureNote = '';
        if (!res.ok && opts.exempt && (res.analysis?.kind === 'incompatible-version' || res.code === 'incompatible-version')) {
          const pkgName = extractPackageName(spec);
          if (!pkgName) {
            exemptFailureNote = '；无法解析插件包名，未写入版本豁免';
          } else {
            const exactVer = await resolveExactPluginVersion(spec, pkgName);
            if (!exactVer) {
              exemptFailureNote = '；无法确定插件精确版本，未写入版本豁免';
              appendTaskLog(task, `[manager] 无法从 ${spec} 解析精确版本，跳过版本豁免`);
            } else {
              const key = `${pkgName}@${exactVer}`;
              appendTaskLog(task, `[manager] 写入版本豁免 ${key} -> ${meta.dshVersion} 后重试安装`);
              setExemption({ home: home, pkgVersionKey: key, dshVersions: [meta.dshVersion], grant: true });
              res = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact } });
              if (!res.ok) {
                try {
                  setExemption({ home: home, pkgVersionKey: key, dshVersions: [meta.dshVersion], grant: false });
                  exemptFailureNote = '；重试安装仍失败，已回滚写入的版本豁免';
                  appendTaskLog(task, `[manager] 重试安装仍失败，已回滚版本豁免 ${key}`);
                } catch (rollbackErr) {
                  exemptFailureNote = '；重试安装仍失败，且回滚版本豁免未成功';
                  appendTaskLog(task, `[manager] 回滚版本豁免 ${key} 失败: ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`);
                }
              }
            }
          }
        }
        if (!res.ok) {
          const tailLines = (res.outputTail || res.error || '').split('\n').slice(-12).join('\n');
          const errorText = `${res.error || '插件安装失败'}${exemptFailureNote}${tailLines ? `\n${tailLines}` : ''}`.trim();
          return {
            ok: false,
            error: errorText,
            code: res.code || res.analysis?.kind,
            pendingBuilds: res.analysis?.pendingBuilds,
            outputTail: res.outputTail,
            installContext: { ...installContext },
          };
        }
        const running = isProcessRunningFor(envId);
        if (running) {
          appendTaskLog(task, '[manager] 插件已写入 profile；若未自动热重载，请重启环境使其生效');
        }
        return { ok: true, restartRequired: running, installContext: { ...installContext } };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          installContext: { ...installContext },
        };
      }
    },
    businessResult: (r) => (r && r.ok === false ? { ok: false, error: r.error || '插件安装失败' } : null),
  });
};

export const pluginRemoveFlow = (envId: string, names: string[]): Task => {
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'plugin-remove', label: `卸载插件 (${names.length} 个)`, lockEnvIds: [envId], runner: async (task) => {
    const meta = getMetaOrThrow(envId);
    const r = await removePluginsOnHome({ home: envHome(envId), dshVersion: meta.dshVersion, names: names, task: task });
    return { succeeded: r.succeeded, failed: r.failed, restartRequired: isProcessRunningFor(envId) };
  } });
};

export const pluginToggleFlow = async (envId: string, changes: { name: string; enabled: boolean; kind?: string }[]): Promise<{ rejected: string[]; reasons: Record<string, string>; restartRequired: boolean }> => {
  getMetaOrThrow(envId);
  if (!Array.isArray(changes) || changes.length === 0) {
    throw new HttpError(400, '缺少插件开关变更项');
  }
  const meta = getMetaOrThrow(envId);
  const home = envHome(envId);
  // 所有异步查询先完成，锁检查通过后同步落盘，消除检查与写入之间的竞态窗口
  const protectedNames = await getProtectedBundleNames(meta.dshVersion);
  const data = await listPluginsForHome(home, meta.dshVersion);
  const availableNames = Array.from(new Set([...data.plugins.map((p) => p.name), ...data.optionals.map((o) => o.name), ...data.core.map((c) => c.name)]));
  // 环境正在执行后台任务时禁止直接改写 profile，避免与安装任务并发丢失配置
  if (lockedEnvIds().includes(envId)) {
    throw new HttpError(409, '该环境正在执行后台任务，请等待完成后再操作');
  }
  const r = setToggleBundles({ home: home, changes: changes, protectedNames: protectedNames, availableNames: availableNames });
  return { rejected: r.rejected, reasons: r.reasons, restartRequired: isProcessRunningFor(envId) };
};

export const pluginBatchFlow = (envId: string, action: 'enable' | 'disable' | 'upgrade-compatible' | 'remove', names: string[]): Task => {
  getMetaOrThrow(envId);
  const allowedActions = ['enable', 'disable', 'upgrade-compatible', 'remove'];
  if (!allowedActions.includes(action)) {
    throw new HttpError(400, `未知的批量插件操作: ${String(action)}`);
  }
  const cleanNames = Array.isArray(names) ? names.map((n) => String(n ?? '').trim()) : [];
  return runEnvTask({ envId: envId, type: 'plugin-batch', label: `批量插件操作 ${action} (${cleanNames.length} 项)`, lockEnvIds: [envId], runner: async (task) => {
    const meta = getMetaOrThrow(envId);
    const home = envHome(envId);
    const succeeded: string[] = [];
    const failed: { name: string; reason: string }[] = [];

    if (action === 'enable' || action === 'disable') {
      // 服务端计算受保护核心包名与合法可选插件集合，禁止禁用核心与启用不存在的插件
      const protectedNames = await getProtectedBundleNames(meta.dshVersion);
      const data = await listPluginsForHome(home, meta.dshVersion);
      const availableNames = Array.from(new Set([...data.plugins.map((p) => p.name), ...data.optionals.map((o) => o.name), ...data.core.map((c) => c.name)]));
      const validChanges: { name: string; enabled: boolean }[] = [];
      for (const n of cleanNames) {
        if (!n) {
          failed.push({ name: '', reason: '非法插件名' });
        } else {
          validChanges.push({ name: n, enabled: action === 'enable' });
        }
      }
      const r = setToggleBundles({ home: home, changes: validChanges, protectedNames: protectedNames, availableNames: availableNames });
      for (const ch of validChanges) {
        if (r.rejected.includes(ch.name)) {
          failed.push({ name: ch.name, reason: r.reasons[ch.name] || (action === 'disable' ? '受保护的核心组件不可禁用' : '插件未安装或不存在') });
        }
        else {
          succeeded.push(ch.name);
        }
      }
      return { total: cleanNames.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
    }

    for (const name of cleanNames) {
      if (task.status === 'cancelled') {
        break;
      }
      if (!name) {
        failed.push({ name: '', reason: '非法插件名' });
        continue;
      }
      try {
        if (action === 'remove') {
          const r = await removePluginsOnHome({ home: home, dshVersion: meta.dshVersion, names: [name], task: task });
          if (r.failed.length) {
            failed.push(...r.failed);
          }
          else {
            succeeded.push(name);
          }
        } else if (action === 'upgrade-compatible') {
          // 绑定版本程序缺失时回退预装版本，查询与安装使用同一有效版本
          const effectiveVer = hasDshProgram(meta.dshVersion) ? meta.dshVersion : presetVersion();
          const candidate = await findCompatiblePluginVersion(name, effectiveVer);
          if (!candidate) { failed.push({ name, reason: '未找到兼容当前 DSH 版本的插件版本' }); continue; }
          const r = await installPluginOnHome({ home: home, dshVersion: effectiveVer, spec: `${name}@${candidate}`, task: task, opts: { saveExact: true } });
          if (r.ok) {
            succeeded.push(name);
          }
          else {
            failed.push({ name, reason: r.error || '安装失败' });
          }
        }
      } catch (e) {
        failed.push({ name, reason: (e instanceof Error ? e.message : String(e)) });
      }
    }
    return { total: cleanNames.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
  } });
};

export const pluginSafeModeFlow = (envId: string, mode: 'disable' | 'restore'): { ok: boolean; count: number } => {
  getMetaOrThrow(envId);
  // 环境正在执行后台任务时禁止修改 profile bundles
  if (lockedEnvIds().includes(envId)) {
    throw new HttpError(409, '该环境正在执行后台任务，请等待完成后再操作');
  }
  const home = envHome(envId);
  const backupFile = path.join(home, '.thirdparty-bundles-backup.json');
  const m = readManifest(home);
  if (!m) {
    throw new HttpError(400, 'profile 尚未初始化');
  }
  const cur = getBundles(m);

  if (mode === 'disable') {
    if (!fs.existsSync(backupFile)) {
      fs.writeFileSync(backupFile, JSON.stringify({ savedAt: new Date().toISOString(), bundles: cur }, null, 2), 'utf8');
    }
    const deps = new Set(Object.keys(m.dependencies || {}));
    const kept = cur.filter((b) => !deps.has(b));
    writeBundles(home, kept);
    if (isProcessRunningFor(envId)) {
      restartDshFlow();
    }
    return { ok: true, count: cur.length - kept.length };
  }

  if (!fs.existsSync(backupFile)) {
    throw new HttpError(400, '没有可恢复的插件停用备份');
  }
  let saved: string[] = [];
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const rawBundles = (parsed as { bundles?: unknown }).bundles;
      saved = Array.isArray(rawBundles) ? rawBundles.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())) : [];
    }
  } catch {
    throw new HttpError(400, '插件停用备份文件损坏，无法恢复');
  }
  const beforeSet = new Set(cur);
  const merged = Array.from(new Set([...saved, ...cur]));
  // restore 的 count 表示本次恢复相对恢复前新增的启用项数量
  const restoredCount = merged.filter((b) => !beforeSet.has(b)).length;
  writeBundles(home, merged);
  fs.rmSync(backupFile, { force: true });
  if (isProcessRunningFor(envId)) {
    restartDshFlow();
  }
  return { ok: true, count: restoredCount };
};

interface SyncPluginsFlowOptions {
  sourceEnvId: string;
  targetEnvId: string;
  mode: 'merge' | 'exact';
  onIncompat: 'skip' | 'best';
  dryRun: boolean;
}

export const syncPluginsFlow = (params: SyncPluginsFlowOptions) => {
  const { sourceEnvId, targetEnvId, mode, onIncompat, dryRun } = params;
  const srcMeta = getMetaOrThrow(sourceEnvId);
  const dstMeta = getMetaOrThrow(targetEnvId);
  const srcHome = envHome(sourceEnvId);
  const dstHome = envHome(targetEnvId);
  const srcM = readManifest(srcHome) || { dependencies: {} };
  const dstM = readManifest(dstHome) || { dependencies: {} };
  const srcDeps = srcM.dependencies || {};
  const dstDeps = dstM.dependencies || {};
  const srcBundles = getBundles(srcM);

  const plan: { name: string; action: 'install' | 'update' | 'remove' | 'skip' | 'incompatible'; from?: string | null; to?: string | null; reason?: string }[] = [];
  for (const [name] of Object.entries(srcDeps)) {
    const pjFile = path.join(profileDirOf(srcHome), 'node_modules', name, 'package.json');
    let pj: { version?: string; dsh?: { bundle?: unknown } } | null = null;
    try { pj = JSON.parse(fs.readFileSync(pjFile, 'utf8')); } catch { }
    if (!pj?.dsh?.bundle && !srcBundles.includes(name)) {
      continue;
    }
    const ver = pj?.version || String(srcDeps[name]).replace(/^[\^~]/, '');
    const curSpec = dstDeps[name];
    const curVer = curSpec ? String(curSpec).replace(/^[\^~]/, '') : null;
    const c = classifyCompat(dstMeta.dshVersion, pj || {});
    if (!curVer) {
      plan.push({ name, action: c.status === 'incompatible' && onIncompat === 'skip' ? 'incompatible' : 'install', to: `${name}@${ver}`, from: null, reason: c.requirement });
    } else if (curVer !== ver) {
      plan.push({ name, action: c.status === 'incompatible' && onIncompat === 'skip' ? 'incompatible' : 'update', from: curSpec, to: `${name}@${ver}`, reason: c.requirement });
    } else {
      plan.push({ name, action: 'skip', to: curVer });
    }
  }
  if (mode === 'exact') {
    for (const name of Object.keys(dstDeps)) {
      if (!Object.prototype.hasOwnProperty.call(srcDeps, name)) {
        plan.push({ name, action: 'remove', from: dstDeps[name] });
      }
    }
  }

  if (dryRun) {
    return { plan, sourceDshVersion: srcMeta.dshVersion, targetDshVersion: dstMeta.dshVersion };
  }

  const lockIds = Array.from(new Set([sourceEnvId, targetEnvId])).sort();
  return runEnvTask({ envId: targetEnvId, type: 'plugin-sync', label: `从环境 ${srcMeta.name} 同步插件`, lockEnvIds: lockIds, runner: async (task) => {
    const succeeded: string[] = [];
    const failed: { name: string; reason: string }[] = [];
    let skipped = 0;
    const protectedNames = await getProtectedBundleNames(dstMeta.dshVersion);
    const protectedSet = new Set(protectedNames);
    let officialOptionals = new Set<string>();
    try {
      const dstData = await listPluginsForHome(dstHome, dstMeta.dshVersion);
      officialOptionals = new Set(dstData.optionals.map((o) => o.name));
    } catch { }
    for (const item of plan) {
      if (task.status === 'cancelled') {
        break;
      }
      if (item.action === 'skip' || item.action === 'incompatible') {
        skipped++;
        continue;
      }
      if (item.action === 'remove') {
        if (protectedSet.has(item.name)) {
          failed.push({ name: item.name, reason: '受保护的核心组件不可卸载' });
          continue;
        }
        if (officialOptionals.has(item.name)) {
          skipped++;
          continue;
        }
        const currentDst = readManifest(dstHome) || { dependencies: {} };
        const dstDepsNow = currentDst.dependencies || {};
        if (!Object.prototype.hasOwnProperty.call(dstDepsNow, item.name)) {
          skipped++;
          continue;
        }
        let dstPj: { dsh?: { bundle?: unknown; bundlePatch?: unknown; client?: unknown } } | null = null;
        try {
          dstPj = JSON.parse(fs.readFileSync(path.join(profileDirOf(dstHome), 'node_modules', item.name, 'package.json'), 'utf8'));
        } catch { dstPj = null; }
        // 仅清理确实属于第三方插件的依赖；内置可选组件与普通非插件依赖跳过
        const isThirdParty = !dstPj || Boolean(dstPj.dsh?.bundle || dstPj.dsh?.bundlePatch || dstPj.dsh?.client) || getBundles(currentDst).includes(item.name);
        if (!isThirdParty) {
          skipped++;
          continue;
        }
      }
      try {
        if (item.action === 'remove') {
          const r = await removePluginsOnHome({ home: dstHome, dshVersion: dstMeta.dshVersion, names: [item.name], task: task });
          if (r.failed.length) {
            failed.push({ name: item.name, reason: r.failed[0].reason });
          }
          else {
            succeeded.push(item.name);
          }
        } else {
          let specToInstall = item.to!;
          if (item.reason) {
            let srcPj: PkgMetaLike = {};
            try {
              srcPj = JSON.parse(fs.readFileSync(path.join(profileDirOf(srcHome), 'node_modules', item.name, 'package.json'), 'utf8')) || {};
            } catch { srcPj = {}; }
            const c = classifyCompat(dstMeta.dshVersion, srcPj);
            if (c.status === 'incompatible' && onIncompat === 'best') {
              const best = await findCompatiblePluginVersion(item.name, dstMeta.dshVersion);
              if (best) {
                specToInstall = `${item.name}@${best}`;
              }
              else { failed.push({ name: item.name, reason: '无兼容当前目标版本的替代包' }); continue; }
            }
          }
          const r = await installPluginOnHome({ home: dstHome, dshVersion: dstMeta.dshVersion, spec: specToInstall, task: task, opts: { saveExact: true } });
          if (r.ok) {
            succeeded.push(item.name);
          }
          else {
            failed.push({ name: item.name, reason: r.error || '安装失败' });
          }
        }
      } catch (e) {
        failed.push({ name: item.name, reason: (e instanceof Error ? e.message : String(e)) });
      }
    }
    return { ok: true, total: plan.length, succeeded, failed, skipped };
  } });
};

export const installProgramFlow = (version: string): Task => {
  return runEnvTask({ envId: null, type: 'dsh-install', label: `安装 DSH 程序 @${version}`, lockEnvIds: [], runner: async (task) => {
    const ver = await installProgramShared(String(version || '').trim(), task);
    return { ok: true, version: ver };
  } });
};

export const pluginInstallBatchFlow = (envId: string, specs: string[]): Task => {
  getMetaOrThrow(envId);
  const cleanList = specs.map((s) => String(s).trim()).filter(Boolean);
  if (!cleanList.length) {
    throw new HttpError(400, '安装清单为空');
  }
  return runEnvTask({ envId: envId, type: 'plugin-batch', label: `按清单批量安装插件 (${cleanList.length} 个)`, lockEnvIds: [envId], runner: async (task) => {
    const meta = getMetaOrThrow(envId);
    const home = envHome(envId);
    const succeeded: string[] = [];
    const failed: { name: string; reason: string }[] = [];
    for (const spec of cleanList) {
      if (task.status === 'cancelled') {
        break;
      }
      try {
        const r = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact: true } });
        if (r.ok) {
          succeeded.push(spec);
        }
        else {
          failed.push({ name: spec, reason: (r.error || '安装失败') + (r.outputTail ? ' | ' + r.outputTail.split('\n').slice(-3).join(' ') : '') });
        }
      } catch (e) {
        failed.push({ name: spec, reason: e instanceof Error ? e.message : String(e) });
      }
    }
    return { ok: true, total: cleanList.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
  } });
};

export const restoreBackupFlow = (backupDirName: string, newEnvName?: string, dshVersionOverride?: string): Task => {
  const rawName = typeof backupDirName === 'string' ? backupDirName : '';
  if (!rawName || !isSafeSegment(rawName) || rawName === '.' || rawName === '..' || path.basename(rawName) !== rawName) {
    throw new HttpError(400, '非法备份目录名');
  }
  const backupsRoot = path.resolve(paths.backupsDir);
  const srcDir = path.resolve(backupsRoot, rawName);
  if (path.dirname(srcDir) !== backupsRoot || srcDir === backupsRoot) {
    throw new HttpError(400, '非法备份目录名');
  }
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    throw new HttpError(404, '备份不存在');
  }
  const info = readJsonSafe<{ sourceEnvId?: string; envName?: string; dshVersion?: string; workDir?: string; template?: string }>(path.join(backupsRoot, `${rawName}.json`), {});
  const verOverride = dshVersionOverride ? String(dshVersionOverride).trim() : '';
  // 覆盖版本同样做目录名安全校验，防止写入非法绑定
  if (verOverride && !isSafeSegment(verOverride)) {
    throw new HttpError(400, `非法 DSH 版本号: ${verOverride}`);
  }
  const restoredVersion = verOverride || String(info.dshVersion || '').trim();
  const finalVersion = restoredVersion && isSafeSegment(restoredVersion) ? restoredVersion : presetVersion();
  const template: 'seed' | 'official' = info.template === 'official' ? 'official' : 'seed';
  const baseHint = info.sourceEnvId || 'restored';
  const displayName = newEnvName && newEnvName.trim() ? newEnvName.trim() : `${info.envName || '恢复的环境'}(恢复)`;
  const workDir = info.workDir || paths.workDir;

  return runEnvTask({ envId: null, type: 'env-restore', label: `从备份恢复环境 ${rawName}`, lockEnvIds: [], runner: async (task) => {
    const id = allocateEnvId(baseHint);
    const dest = envHome(id);
    appendTaskLog(task, `[manager] 从备份 ${rawName} 复制恢复到环境 ${id}（原备份目录与元数据保留）`);
    let copied = false;
    try {
      if (fs.existsSync(dest)) {
        throw new Error(`目标环境目录已存在: ${id}`);
      }
      fs.mkdirSync(paths.envsDir, { recursive: true });
      copied = true;
      await fs.promises.cp(srcDir, dest, { recursive: true, dereference: false, force: true });
      const meta: EnvMeta = {
        name: displayName,
        dshVersion: finalVersion,
        workDir: workDir,
        note: `从备份 ${rawName} 恢复`,
        createdAt: new Date().toISOString(),
        template: template,
      };
      writeEnvMeta(id, meta);
      invalidateSizeCache();
      appendTaskLog(task, `[manager] 环境「${displayName}」（${id}）已从备份 ${rawName} 恢复完成`);
      return { envId: id, backup: rawName, template: template };
    } catch (e) {
      if (copied) {
        try { await fs.promises.rm(dest, { recursive: true, force: true }); } catch { }
      }
      try {
        if (getConfig().environments[id]) {
          deleteEnvMeta(id);
        }
      } catch { }
      throw e;
    }
  } });
};
