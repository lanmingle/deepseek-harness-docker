// 环境与版本编排：默认环境自愈、环境克隆切换升降级、插件策略、备份恢复与任务编排
import fs from 'node:fs';
import path from 'node:path';

import { ensurePasswordInitialized } from './auth';
import { classifyCompat } from './compat';
import { getConfig, updateConfig, type EnvMeta } from './config';
import { readJsonSafe } from './config';
import { enqueueLifecycle, startProcessNow, stopProcessNow, getDshStatus, isProcessRunningFor, isCurrentProcessRunning } from './dsh';
import { HttpError } from './http-error';
import { paths, isSafeSegment } from './paths';
import { listPluginsForHome, installPluginOnHome, removePluginsOnHome, setToggleBundles, writeBundles, getBundles, readManifest, applyStrategyOnHome, approveBuildScripts, setExemption, getProtectedBundleNames, extractPackageName, type InstallOutcome } from './plugins';
import { findCompatiblePluginVersion } from './registry';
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
  } else if (!cfg.environments[cfg.currentEnvId]) {
    updateConfig((c) => { c.currentEnvId = Object.keys(c.environments)[0] || ''; });
  }

  // 若配置中登记的默认环境目录缺失或种子元文件损坏，自动从镜像种子重新铺底
  const freshCfg = getConfig();
  if (freshCfg.environments.default) {
    const defaultHome = envHome('default');
    const profilePkg = path.join(profileDirOf(defaultHome), 'package.json');
    const profileModules = path.join(profileDirOf(defaultHome), 'node_modules');
    if (!fs.existsSync(profilePkg) || !fs.existsSync(profileModules)) {
      applyTemplateHome(defaultHome);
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
    applyTemplateHome(home);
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
  // 编排队列异常必须兜底捕获，避免未处理拒绝导致管理进程退出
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
      const b = businessResult ? businessResult(result) : null;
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

const ensureProgramVersion = async (spec: string, task: Task): Promise<string> => {
  const clean = String(spec || '').trim() || presetVersion();
  if (!clean) {
    throw new HttpError(400, '未指定 DSH 版本且没有预装版本');
  }
  if (hasDshProgram(clean)) {
    return clean;
  }
  appendTaskLog(task, `[manager] 本地未安装版本 ${clean}，开始在线安装...`);
  return installProgramInto(clean, task);
};

export const preflightPlugins = (sourceEnvId: string, targetDshVersion: string) => {
  // 先校验源环境存在，再读取其 profile 评估跨版本插件兼容性
  getMetaOrThrow(sourceEnvId);
  const home = envHome(sourceEnvId);
  const items: { name: string; version: string; compat: string; requirement: string }[] = [];
  const m = readManifest(home);
  const bundles = getBundles(m || {});
  const deps = m?.dependencies || {};
  for (const [name, spec] of Object.entries(deps)) {
    const pjFile = path.join(profileDirOf(home), 'node_modules', name, 'package.json');
    let pj: { version?: string; dsh?: { bundle?: unknown } } | null = null;
    try { pj = JSON.parse(fs.readFileSync(pjFile, 'utf8')); } catch { }
    const version = pj?.version || String(spec).replace(/^[\^~]/, '');
    const c = classifyCompat(targetDshVersion, pj || {});
    items.push({ name, version, compat: bundles.includes(name) ? c.status : 'disabled', requirement: c.requirement });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  const summary = { total: items.length, compatible: 0, incompatible: 0, unknown: 0 };
  for (const i of items) {
    if (i.compat === 'compatible') {
      summary.compatible++;
    }
    else if (i.compat === 'incompatible') {
      summary.incompatible++;
    }
    else if (i.compat === 'unknown') {
      summary.unknown++;
    }
  }
  return { sourceEnvId, targetDshVersion, items, summary };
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
  const cfg = getConfig();
  const cleanName = String(opts.name || '').trim() || opts.dshVersion || '新环境';
  const dshVer = await ensureProgramVersion(opts.dshVersion, task);

  const id = allocateEnvId(dshVer || cleanName);
  const dir = envHome(id);
  const wasCurrentRunning = isCurrentProcessRunning() && cfg.currentEnvId && cfg.environments[cfg.currentEnvId] &&
    (opts.source === 'clone' && opts.sourceEnvId === cfg.currentEnvId || opts.switchAfter);

  if (opts.source === 'clone') {
    if (!opts.sourceEnvId || !cfg.environments[opts.sourceEnvId]) {
      throw new HttpError(400, '克隆源环境不存在');
    }
    if (!fs.existsSync(envHome(opts.sourceEnvId))) {
      throw new HttpError(400, '克隆源环境数据目录不存在');
    }
  }

  let strategyReport: unknown = null;
  try {
    if (wasCurrentRunning) {
      appendTaskLog(task, '[manager] 暂停当前运行的 DSH 以一致性地复制/切换数据...');
      await enqueueLifecycle(() => stopProcessNow());
    }

    if (opts.source === 'template') {
      applyTemplateHome(dir);
    } else if (opts.source === 'clone') {
      const srcHome = envHome(opts.sourceEnvId!);
      const srcMeta = cfg.environments[opts.sourceEnvId!];
      cloneHome(srcHome, dir, opts.includeSessions !== false);
      if (srcMeta.dshVersion !== dshVer && opts.pluginStrategy && opts.pluginStrategy !== 'keep') {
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
    appendTaskLog(task, `[manager] 环境「${cleanName}」（${id}）创建成功，绑定 DSH ${dshVer}`);

    if (opts.switchAfter) {
      await enqueueLifecycle(async () => {
        await stopProcessNow();
        await startEnvNow(id);
      });
    } else if (wasCurrentRunning) {
      const prevId = cfg.currentEnvId;
      await enqueueLifecycle(() => startEnvNow(prevId));
    }
    return { envId: id, strategyReport };
  } catch (e) {
    if (!getConfig().environments[id] && fs.existsSync(dir)) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { }
    }
    if (wasCurrentRunning && !opts.switchAfter) {
      try { await enqueueLifecycle(() => startEnvNow(cfg.currentEnvId)); } catch { }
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
    await enqueueLifecycle(async () => {
      await stopProcessNow();
      if (disableIncompatible) {
        const meta = getMetaOrThrow(envId);
        const ver = hasDshProgram(meta.dshVersion) ? meta.dshVersion : presetVersion();
        const data = await listPluginsForHome(envHome(envId), ver);
        const names = data.plugins.filter((p) => p.compat === 'incompatible').map((p) => p.name);
        if (names.length > 0) {
          const cur = getBundles(readManifest(envHome(envId)) || {});
          writeBundles(envHome(envId), cur.filter((b) => !names.includes(b)));
          appendTaskLog(task, `[manager] 已暂时停用与目标版本不兼容的插件: ${names.join(', ')}`);
        }
      }
      await startEnvNow(envId);
    });
    return { ok: true, envId };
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

export const changeEnvVersionFlow = (params: ChangeEnvVersionFlowOptions): Task => {
  const { envId, targetVersion, mode, pluginStrategy, switchAfter = true, newName } = params;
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
    const wasRunning = isProcessRunningFor(envId) || (isCurrentProcessRunning() && getConfig().currentEnvId === envId);
    if (wasRunning) {
      await enqueueLifecycle(() => stopProcessNow());
    }

    const backupDir = copyEnvToBackup(envId, 'inplace-version-change');
    appendTaskLog(task, `[manager] 已备份当前环境数据到备份库: ${backupDir || '(无目录)'}`);

    try {
      const realVer = await ensureProgramVersion(targetVersion, task);
      const dir = envHome(envId);
      const strategyReport = await applyStrategyOnHome({ home: dir, targetDshVersion: realVer, strategy: pluginStrategy, task: task });
      updateConfig((c) => { if (c.environments[envId]) {
        c.environments[envId].dshVersion = realVer;
      } });
      appendTaskLog(task, `[manager] 环境版本已更新为 ${realVer}`);

      if (wasRunning || switchAfter) {
        await enqueueLifecycle(() => startEnvNow(envId));
      }
      return { ok: true, version: realVer, backup: backupDir, strategyReport };
    } catch (e) {
      if (wasRunning) {
        try { await enqueueLifecycle(() => startEnvNow(envId)); } catch { }
      }
      throw e;
    }
  } });
};

export const editEnvironment = (id: string, patch: { name?: string; note?: string; workDir?: string; dshVersion?: string }): void => {
  getMetaOrThrow(id);
  const nextVersion = patch.dshVersion !== undefined ? String(patch.dshVersion).trim() : '';
  // 版本目录名只允许安全字符，避免写入非法值导致状态接口与启动流程异常
  if (nextVersion && !isSafeSegment(nextVersion)) {
    throw new HttpError(400, `非法 DSH 版本号: ${nextVersion}`);
  }
  if (patch.workDir !== undefined || patch.dshVersion !== undefined) {
    if (isProcessRunningFor(id)) {
      throw new HttpError(409, '环境正在运行中，请先切换或停止后再修改工作目录或版本绑定');
    }
  }
  updateConfig((c) => {
    const m = c.environments[id];
    if (patch.name !== undefined && String(patch.name).trim()) {
      m.name = String(patch.name).trim();
    }
    if (patch.note !== undefined) {
      m.note = String(patch.note);
    }
    if (patch.workDir !== undefined && String(patch.workDir).trim()) {
      m.workDir = String(patch.workDir).trim();
    }
    if (nextVersion) {
      m.dshVersion = nextVersion;
    }
  });
};

export const deleteEnvironments = (ids: string[], withBackup = true): { succeeded: string[]; failed: { target: string; reason: string }[] } => {
  const cfg = getConfig();
  const succeeded: string[] = [];
  const failed: { target: string; reason: string }[] = [];
  for (const id of ids) {
    try {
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
        moveEnvToBackup(id, 'delete-env');
      }
      else if (fs.existsSync(envHome(id))) {
        fs.rmSync(envHome(id), { recursive: true, force: true });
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
    const dir = envHome(envId);
    const backup = moveEnvToBackup(envId, 'reset-data');
    appendTaskLog(task, `[manager] 原数据已移入备份目录: ${backup || '(原本为空)'}`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (mode === 'template') {
        applyTemplateHome(dir);
      }
      else {
        if (!sourceEnvId || !getConfig().environments[sourceEnvId]) {
          throw new HttpError(400, '源环境不存在');
        }
        cloneHome(envHome(sourceEnvId), dir, includeSessions);
      }
      return { ok: true, backup };
    } catch (e) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        if (backup && fs.existsSync(path.join(paths.backupsDir, backup))) {
          moveDir(path.join(paths.backupsDir, backup), dir);
        }
      } catch { }
      throw e;
    }
  } });
};

export const listEnvironmentsView = async () => {
  const cfg = getConfig();
  const st = getDshStatus();
  const list = await Promise.all(Object.entries(cfg.environments).map(async ([id, m]) => {
    const dir = envHome(id);
    const size = await cachedDirSize(dir);
    const dirExists = fs.existsSync(dir);
    const procRunning = st.runningEnvId === id && Boolean(st.pid);
    return {
      id,
      ...m,
      running: procRunning,
      httpReady: procRunning ? Boolean(st.httpReady) : false,
      procState: procRunning ? (st.httpReady ? 'running' : 'starting') : (st.runningEnvId === id && st.state === 'error' ? 'error' : 'stopped'),
      isCurrent: cfg.currentEnvId === id,
      dirExists,
      programExists: hasDshProgram(m.dshVersion),
      size,
    };
  }));
  return list;
};

const isBusinessFailure = (r: { businessError?: boolean; error?: string } | null): { ok: boolean; error?: string } | null => {
  if (r && r.businessError) {
    return { ok: false, error: r.error };
  }
  return null;
};

export const pluginInstallFlow = (envId: string, spec: string, opts: { saveExact?: boolean; approvedBuilds?: string[]; exempt?: boolean } = {}): Task => {
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'plugin-install', label: `安装插件 ${spec}`, lockEnvIds: [envId], runner: async (task) => {
    const meta = getMetaOrThrow(envId);
    const home = envHome(envId);
    if (opts.approvedBuilds && opts.approvedBuilds.length) {
      approveBuildScripts(home, opts.approvedBuilds);
      appendTaskLog(task, `[manager] 已批准构建脚本: ${opts.approvedBuilds.join(', ')}`);
    }
    let res: InstallOutcome = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact: opts.saveExact } });

    if (!res.ok && opts.exempt && (res.analysis?.kind === 'incompatible-version' || res.code === 'incompatible-version')) {
      // 显式授权豁免时先写入版本豁免记录，再重试一次安装
      const pkgName = extractPackageName(spec);
      const data = await listPluginsForHome(home, meta.dshVersion);
      const item = data.plugins.find((p) => p.name === pkgName);
      const pkgVer = spec.includes('@', spec.startsWith('@') ? 1 : 0) ? spec.slice(spec.lastIndexOf('@') + 1) : (item?.version || 'latest');
      if (pkgName) {
        const key = `${pkgName}@${pkgVer}`;
        appendTaskLog(task, `[manager] 写入版本豁免 ${key} -> ${meta.dshVersion} 后重试安装`);
        setExemption({ home: home, pkgVersionKey: key, dshVersions: [meta.dshVersion], grant: true });
        res = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact: opts.saveExact } });
      }
    }

    if (!res.ok) {
      const tailLines = (res.outputTail || res.error || '').split('\n').slice(-12).join('\n');
      return { businessError: true, error: `${res.error || '插件安装失败'}\n${tailLines}`.trim(), code: res.code || res.analysis?.kind, pendingBuilds: res.analysis?.pendingBuilds, outputTail: res.outputTail };
    }
    const running = isProcessRunningFor(envId);
    if (running) {
      appendTaskLog(task, '[manager] 插件已写入 profile；若未自动热重载，请重启环境使其生效');
    }
    return { ok: true, restartRequired: running };
  }, businessResult: isBusinessFailure });
};

export const pluginRemoveFlow = (envId: string, names: string[]): Task => {
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'plugin-remove', label: `卸载插件 (${names.length} 个)`, lockEnvIds: [envId], runner: async (task) => {
    const meta = getMetaOrThrow(envId);
    const r = await removePluginsOnHome({ home: envHome(envId), dshVersion: meta.dshVersion, names: names, task: task });
    return { ok: true, ...r, restartRequired: isProcessRunningFor(envId) };
  } });
};

export const pluginToggleFlow = async (envId: string, changes: { name: string; enabled: boolean; kind?: string }[]): Promise<{ rejected: string[]; restartRequired: boolean }> => {
  getMetaOrThrow(envId);
  // 环境正在执行后台任务时禁止直接改写 profile，避免与安装任务并发丢失配置
  if (lockedEnvIds().includes(envId)) {
    throw new HttpError(409, '该环境正在执行后台任务，请等待完成后再操作');
  }
  const meta = getMetaOrThrow(envId);
  const protectedNames = await getProtectedBundleNames(meta.dshVersion);
  const r = setToggleBundles(envHome(envId), changes, protectedNames);
  return { ...r, restartRequired: isProcessRunningFor(envId) };
};

export const pluginBatchFlow = (envId: string, action: 'enable' | 'disable' | 'upgrade-compatible' | 'remove', names: string[]): Task => {
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'plugin-batch', label: `批量插件操作 ${action} (${names.length} 项)`, lockEnvIds: [envId], runner: async (task) => {
    const meta = getMetaOrThrow(envId);
    const home = envHome(envId);
    const succeeded: string[] = [];
    const failed: { name: string; reason: string }[] = [];

    if (action === 'enable' || action === 'disable') {
      // 服务端计算受保护核心包名，禁止通过批量操作禁用核心组件
      const protectedNames = await getProtectedBundleNames(meta.dshVersion);
      const r = setToggleBundles(home, names.map((name) => ({ name, enabled: action === 'enable' })), protectedNames);
      for (const n of names) {
        if (r.rejected.includes(n)) {
          failed.push({ name: n, reason: '受保护的核心组件不可禁用' });
        }
        else {
          succeeded.push(n);
        }
      }
      return { total: names.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
    }

    for (const name of names) {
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
    return { total: names.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
  } });
};

export const pluginSafeModeFlow = (envId: string, mode: 'disable' | 'restore'): { ok: boolean; count?: number } => {
  getMetaOrThrow(envId);
  // 环境正在执行后台任务时禁止修改 profile bundles
  if (lockedEnvIds().includes(envId)) {
    throw new HttpError(409, '该环境正在执行后台任务，请等待完成后再操作');
  }
  const meta = getMetaOrThrow(envId);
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
  } else {
    let saved: string[] = [];
    try { saved = JSON.parse(fs.readFileSync(backupFile, 'utf8')).bundles || []; } catch { }
    const merged = Array.from(new Set([...saved, ...cur]));
    writeBundles(home, merged);
    fs.rmSync(backupFile, { force: true });
    if (isProcessRunningFor(envId)) {
      restartDshFlow();
    }
    return { ok: true, count: saved.length };
  }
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

  const plan: { name: string; action: 'install' | 'update' | 'remove' | 'skip' | 'incompatible'; from?: string | null; to?: string | null; reason?: string }[] = [];
  for (const [name] of Object.entries(srcDeps)) {
    const pjFile = path.join(profileDirOf(srcHome), 'node_modules', name, 'package.json');
    let pj: { version?: string; dsh?: { bundle?: unknown } } | null = null;
    try { pj = JSON.parse(fs.readFileSync(pjFile, 'utf8')); } catch { }
    if (!pj?.dsh?.bundle && !getBundles(srcM).includes(name)) {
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

  return runEnvTask({ envId: targetEnvId, type: 'plugin-sync', label: `从环境 ${srcMeta.name} 同步插件`, lockEnvIds: [targetEnvId], runner: async (task) => {
    const succeeded: string[] = [];
    const failed: { name: string; reason: string }[] = [];
    for (const item of plan) {
      if (item.action === 'skip' || item.action === 'incompatible') {
        continue;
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
            const c = classifyCompat(dstMeta.dshVersion, JSON.parse(fs.readFileSync(path.join(profileDirOf(srcHome), 'node_modules', item.name, 'package.json'), 'utf8')) || {});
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
    return { ok: true, total: succeeded.length + failed.length, succeeded, failed };
  } });
};

export const installProgramFlow = (version: string): Task => {
  return runEnvTask({ envId: null, type: 'dsh-install', label: `安装 DSH 程序 @${version}`, lockEnvIds: [], runner: async (task) => {
    const ver = await installProgramInto(version, task);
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
      const r = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact: true } });
      if (r.ok) {
        succeeded.push(spec);
      }
      else {
        failed.push({ name: spec, reason: (r.error || '安装失败') + (r.outputTail ? ' | ' + r.outputTail.split('\n').slice(-3).join(' ') : '') });
      }
    }
    return { ok: true, total: cleanList.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
  } });
};

export const restoreBackupFlow = (backupDirName: string, newEnvName?: string, dshVersionOverride?: string): { envId: string } => {
  const srcDir = path.join(paths.backupsDir, path.basename(backupDirName));
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    throw new HttpError(404, '备份不存在');
  }
  const info = readJsonSafe<{ sourceEnvId?: string; envName?: string; dshVersion?: string; workDir?: string }>(path.join(paths.backupsDir, `${path.basename(backupDirName)}.json`), {});
  const verOverride = dshVersionOverride ? String(dshVersionOverride).trim() : '';
  // 覆盖版本同样做目录名安全校验，防止写入非法绑定
  if (verOverride && !isSafeSegment(verOverride)) {
    throw new HttpError(400, `非法 DSH 版本号: ${verOverride}`);
  }
  const restoredVersion = verOverride || String(info.dshVersion || '').trim();
  const finalVersion = restoredVersion && isSafeSegment(restoredVersion) ? restoredVersion : presetVersion();
  const id = allocateEnvId(info.sourceEnvId || 'restored');
  const dest = envHome(id);
  moveDir(srcDir, dest);
  fs.rmSync(path.join(paths.backupsDir, `${path.basename(backupDirName)}.json`), { force: true });
  const meta: EnvMeta = {
    name: newEnvName && newEnvName.trim() ? newEnvName.trim() : `${info.envName || '恢复的环境'}(恢复)`,
    dshVersion: finalVersion,
    workDir: info.workDir || paths.workDir,
    note: `从备份 ${path.basename(backupDirName)} 恢复`,
    createdAt: new Date().toISOString(),
    template: 'seed',
  };
  writeEnvMeta(id, meta);
  invalidateSizeCache();
  return { envId: id };
};
