// services.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import path from 'node:path';

import { ensurePasswordInitialized } from './auth';
import { classifyCompat } from './compat';
import { getConfig, updateConfig, type EnvMeta } from './config';
import { readJsonSafe } from './config';
import { enqueueLifecycle, startProcessNow, stopProcessNow, getDshStatus, isProcessRunningFor, isCurrentProcessRunning } from './dsh';
import { HttpError } from './http-error';
import { paths, isSafeSegment } from './paths';
import { listPluginsForHome, installPluginOnHome, removePluginsOnHome, setToggleBundles, writeBundles, getBundles, readManifest, applyStrategyOnHome, approveBuildScripts, setExemption, getProtectedBundleNames, type InstallOutcome } from './plugins';
import { findCompatiblePluginVersion } from './registry';
import { createTask, finishTask, appendTaskLog, acquireEnvLock, releaseEnvLock, lockedEnvIds, type Task } from './tasks';
import { presetVersion, dshEntryJs, hasDshProgram, envHome, profileDirOf, cloneHome, applyTemplateHome, allocateEnvId, writeEnvMeta, deleteEnvMeta, installProgramInto, invalidateSizeCache, cachedDirSize, moveEnvToBackup, copyEnvToBackup, moveDir, ensurePresetProgram, migrateDataLayout } from './versions';

// 局部变量 runtimeFallback 用于当前步骤处理
let runtimeFallback: { from: string; to: string } | null = null;

/** 读取并返回所需的getRuntimeFallback数据结果。
 */
export const getRuntimeFallback = () => {
  return runtimeFallback;
};

/** ensureDefaultEnvironment 函数的业务处理逻辑。
 */
export const ensureDefaultEnvironment = (): void => {
  // 先把旧数据卷中的分散目录迁移到统一布局，再执行自愈与默认环境初始化
  /** migrateDataLayout 字段配置 */
  migrateDataLayout();
  // 启动时自愈被外部挂载卷遮盖而缺失的预装程序目录
  /** ensurePresetProgram 字段配置 */
  ensurePresetProgram();
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.envsDir, { recursive: true });
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  fs.mkdirSync(paths.toolBackupsDir, { recursive: true });
  fs.mkdirSync(paths.cacheDir, { recursive: true });
  fs.mkdirSync(paths.logsDir, { recursive: true });
  /** ensurePasswordInitialized 字段配置 */
  ensurePasswordInitialized();
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (Object.keys(cfg.environments).length === 0) {
    // 局部变量 pv 用于当前步骤处理
    const pv = presetVersion();
    // 唯一标识字符串，供后续处理使用
    const id = 'default';
    /** writeEnvMeta 字段配置 */
    writeEnvMeta(id, {
      // 配置对象字段项
      /** name 字段配置 */
      name: '默认环境',
      // 配置对象字段项
      /** dshVersion 字段配置 */
      dshVersion: pv,
      // 配置对象字段项
      /** workDir 字段配置 */
      workDir: paths.workDir,
      // 配置对象字段项
      /** note 字段配置 */
      note: '系统默认创建',
      // 配置对象字段项
      /** createdAt 字段配置 */
      createdAt: new Date().toISOString(),
      // 配置对象字段项
      /** template 字段配置 */
      template: 'seed',
    });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!fs.existsSync(path.join(profileDirOf(envHome(id)), 'package.json'))) {
      /** applyTemplateHome 字段配置 */
      applyTemplateHome(envHome(id));
    }
    /** updateConfig 字段配置 */
    updateConfig((c) => { c.currentEnvId = id; });
  // 上方条件不满足时执行备选分支处理
  } else if (!cfg.environments[cfg.currentEnvId]) {
    /** updateConfig 字段配置 */
    updateConfig((c) => { c.currentEnvId = Object.keys(c.environments)[0] || ''; });
  }

  // 若配置中登记的默认环境目录缺失或种子元文件损坏，自动从镜像种子重新铺底
  const freshCfg = getConfig();
  /** if  字段配置 */
  if (freshCfg.environments.default) {
    // 当前语句或控制分支的作用说明
    const defaultHome = envHome('default');
    // 当前语句或控制分支的作用说明
    const profilePkg = path.join(profileDirOf(defaultHome), 'package.json');
    // 当前语句或控制分支的作用说明
    const profileModules = path.join(profileDirOf(defaultHome), 'node_modules');
    /** if  字段配置 */
    if (!fs.existsSync(profilePkg) || !fs.existsSync(profileModules)) {
      /** applyTemplateHome 字段配置 */
      applyTemplateHome(defaultHome);
    }
  }
};

/** currentTargetEnvId 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const currentTargetEnvId = (): string => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (cfg.environments[cfg.currentEnvId]) {
    return cfg.currentEnvId;
  }
  return Object.keys(cfg.environments)[0] || '';
};

/** 读取并返回所需的getMetaOrThrow数据结果。
 * @param envId 环境唯一标识
 * @returns 处理结果
 */
const getMetaOrThrow = (envId: string): EnvMeta => {
  // 元数据信息对象，供后续处理使用
  const meta = getConfig().environments[envId];
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!meta) {
    throw new HttpError(404, `环境不存在: ${envId}`);
  }
  return meta;
};

/** startEnvNow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @returns 处理结果
 */
const startEnvNow = async (envId: string): Promise<void> => {
  // 元数据信息对象，供后续处理使用
  const meta = getMetaOrThrow(envId);
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (cfg.currentEnvId !== envId) {
    /** updateConfig 字段配置 */
    updateConfig((c) => { c.currentEnvId = envId; });
  }

  // DSH 家目录路径，供后续处理使用
  const home = envHome(envId);
  fs.mkdirSync(home, { recursive: true });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(path.join(profileDirOf(home), 'package.json')) && meta.template !== 'official') {
    /** applyTemplateHome 字段配置 */
    applyTemplateHome(home);
  }

  runtimeFallback = null;
  // 局部变量 ver 用于当前步骤处理
  let ver = meta.dshVersion;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!hasDshProgram(ver)) {
    // 局部变量 pv 用于当前步骤处理
    const pv = presetVersion();
    runtimeFallback = { from: ver || '(未指定)', to: pv };
    /** appendRuntimeLog 字段配置 */
    appendRuntimeLog(`环境 ${envId} 绑定的 DSH 版本 ${ver} 程序缺失，临时回退预装版本 ${pv} 启动`);
    ver = pv;
  }
  await startProcessNow({
    envId,
    // 配置对象字段项
    /** entryJs 字段配置 */
    entryJs: dshEntryJs(ver),
    // 配置对象字段项
    /** homeDir 字段配置 */
    homeDir: home,
    // 配置对象字段项
    /** cwd 字段配置 */
    cwd: meta.workDir || paths.workDir,
    // 配置对象字段项
    /** dshVersion 字段配置 */
    dshVersion: ver,
  });
};

/** appendRuntimeLog 函数的业务处理逻辑。
 * @param line 文本行内容
 */
const appendRuntimeLog = (line: string): void => {
  console.log(`[manager] ${line}`);
};

/** startDshFlow 函数的业务处理逻辑。
 */
export const startDshFlow = (): void => {
  // 唯一标识字符串，供后续处理使用
  const id = currentTargetEnvId();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!id) {
    throw new HttpError(400, '尚未创建任何环境');
  }
  // 编排队列异常必须兜底捕获，避免未处理拒绝导致管理进程退出
  // 控制分支处理说明
  /** catch 字段配置 */
  void enqueueLifecycle(() => startEnvNow(id)).catch((e) => {
    console.error('[manager] 启动 DSH 失败:', e instanceof Error ? e.message : String(e));
  });
};

/** stopDshFlow 函数的业务处理逻辑。
 */
export const stopDshFlow = (): void => {
  /** catch 字段配置 */
  void enqueueLifecycle(async () => { await stopProcessNow(); }).catch((e) => {
    console.error('[manager] 停止 DSH 失败:', e instanceof Error ? e.message : String(e));
  });
};

/** restartDshFlow 函数的业务处理逻辑。
 */
export const restartDshFlow = (): void => {
  // 唯一标识字符串，供后续处理使用
  const id = currentTargetEnvId();
  /** catch 字段配置 */
  void enqueueLifecycle(async () => {
    await stopProcessNow();
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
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

/** runEnvTask 函数的具名参数选项。 */
interface RunEnvTaskOptions<T = unknown> {
  /** envId 参数值 */
  envId: string | null;
  /** type 参数值 */
  type: string;
  /** label 参数值 */
  label: string;
  /** lockEnvIds 参数值 */
  lockEnvIds: string[];
  /** runner 参数值 */
  runner: EnvTaskRunner<T>;
  /** businessResult 参数值 */
  businessResult?: EnvTaskBusinessMapper<T>;
}



/** runEnvTask 函数的业务处理逻辑。
 */
const runEnvTask = <T>(params: RunEnvTaskOptions<T>): Task => {
  // 从对象参数中解构业务入参
  const { envId, type, label, lockEnvIds, runner, businessResult } = params;
  // 已成功获取的环境锁列表，便于失败与收尾时精确释放
  // 局部变量 acquired 用于当前步骤处理
  const acquired: string[] = [];
  // 去重后逐个加锁，避免重复 ID 导致回滚遗漏
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const id of new Set(lockEnvIds)) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      acquireEnvLock(id, label);
      acquired.push(id);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      // 仅释放本次已成功获取的锁
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const done of acquired) {
        /** releaseEnvLock 字段配置 */
        releaseEnvLock(done);
      }
      throw e;
    }
  }
  // 局部变量 task 用于当前步骤处理
  const task = createTask(type, label, envId || undefined);
  /** void  字段配置 */
  void (async () => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 处理结果对象，供后续处理使用
      const result = await runner(task);
      // 接口请求体解析出的 JSON 数据对象，供后续处理使用
      const b = businessResult ? businessResult(result) : null;
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (task.status === 'cancelled') {
        /** finishTask 字段配置 */
        finishTask({ task: task, status: 'cancelled', error: '任务已取消', result: result });
      // 上方条件不满足时执行备选分支处理
      } else if (b && !b.ok) {
        /** finishTask 字段配置 */
        finishTask({ task: task, status: 'error', error: b.error || '操作未完成', result: result });
      // 上方条件不满足时执行备选分支处理
      } else {
        /** finishTask 字段配置 */
        finishTask({ task: task, status: 'success', result: result });
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (task.status === 'cancelled') {
        /** finishTask 字段配置 */
        finishTask({ task: task, status: 'cancelled', error: '任务已取消' });
      }
      else {
        /** appendTaskLog 字段配置 */
        appendTaskLog(task, `[错误] ${(e instanceof Error ? e.message : String(e)) || String(e)}`);
        /** finishTask 字段配置 */
        finishTask({ task: task, status: 'error', error: (e instanceof Error ? e.message : String(e)) || String(e) });
      }
    // 无论是否发生异常都执行收尾清理逻辑
    } finally {
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const id of acquired) {
        /** releaseEnvLock 字段配置 */
        releaseEnvLock(id);
      }
      /** invalidateSizeCache 字段配置 */
      invalidateSizeCache();
    }
  })();
  return task;
};

/** ensureProgramVersion 函数的业务处理逻辑。
 * @param spec 插件包名与版本范围
 * @param task 后台任务跟踪对象
 * @returns 处理结果
 */
const ensureProgramVersion = async (spec: string, task: Task): Promise<string> => {
  // 局部变量 clean 用于当前步骤处理
  const clean = String(spec || '').trim() || presetVersion();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!clean) {
    throw new HttpError(400, '未指定 DSH 版本且没有预装版本');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (hasDshProgram(clean)) {
    return clean;
  }
  /** appendTaskLog 字段配置 */
  appendTaskLog(task, `[manager] 本地未安装版本 ${clean}，开始在线安装...`);
  return installProgramInto(clean, task);
};

/** preflightPlugins 函数的业务处理逻辑。
 * @param sourceEnvId 源环境标识
 * @param targetDshVersion targetDshVersion 入参
 */
export const preflightPlugins = (sourceEnvId: string, targetDshVersion: string) => {
  // 元数据信息对象，供后续处理使用
  const meta = getMetaOrThrow(sourceEnvId);
  void meta;
  // DSH 家目录路径，供后续处理使用
  const home = envHome(sourceEnvId);
  // 条目集合数组，供后续处理使用
  const items: { name: string; version: string; compat: string; requirement: string }[] = [];
  // 当前配置文件内容对象，供后续处理使用
  const m = readManifest(home);
  // 局部变量 bundles 用于当前步骤处理
  const bundles = getBundles(m || {});
  // 局部变量 deps 用于当前步骤处理
  const deps = m?.dependencies || {};
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const [name, spec] of Object.entries(deps)) {
    // 局部变量 pjFile 用于当前步骤处理
    const pjFile = path.join(profileDirOf(home), 'node_modules', name, 'package.json');
    // 局部变量 pj 用于当前步骤处理
    let pj: { version?: string; dsh?: { bundle?: unknown } } | null = null;
    // 尝试执行下方操作，异常时交由捕获块处理
    try { pj = JSON.parse(fs.readFileSync(pjFile, 'utf8')); } catch { }
    // 局部变量 version 用于当前步骤处理
    const version = pj?.version || String(spec).replace(/^[\^~]/, '');
    // 局部变量 c 用于当前步骤处理
    const c = classifyCompat(targetDshVersion, pj || {});
    items.push({ name, version, compat: bundles.includes(name) ? c.status : 'disabled', requirement: c.requirement });
  }
  items.sort((a, b) => a.name.localeCompare(b.name));
  // 局部变量 summary 用于当前步骤处理
  const summary = { total: items.length, compatible: 0, incompatible: 0, unknown: 0 };
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const i of items) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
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

// 配置对象字段项
interface CreateEnvOptions {
  // 配置对象字段项
  /** name 字段说明 */
  name?: string;
  // 配置对象字段项
  /** dshVersion 字段说明 */
  dshVersion: string;
  // 配置对象字段项
  /** workDirMode 字段说明 */
  workDirMode?: 'shared' | 'own' | string;
  // 配置对象字段项
  /** source 字段说明 */
  source: 'template' | 'clone' | 'blank';
  // 配置对象字段项
  /** sourceEnvId 字段说明 */
  sourceEnvId?: string;
  // 配置对象字段项
  /** includeSessions 字段说明 */
  includeSessions?: boolean;
  // 配置对象字段项
  /** switchAfter 字段说明 */
  switchAfter?: boolean;
  // 配置对象字段项
  /** pluginStrategy 字段说明 */
  pluginStrategy?: 'disable' | 'replace' | 'keep' | 'exempt';
  // 配置对象字段项
  /** exemptSpecs 字段说明 */
  exemptSpecs?: string[];
}

/** 创建并初始化所需的createEnvCore目标对象或实例。
 * @param opts 函数具名参数选项对象
 * @param task 后台任务跟踪对象
 * @returns 处理结果
 */
const createEnvCore = async (opts: CreateEnvOptions, task: Task): Promise<{ envId: string; strategyReport: unknown }> => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 局部变量 cleanName 用于当前步骤处理
  const cleanName = String(opts.name || '').trim() || opts.dshVersion || '新环境';
  // 局部变量 dshVer 用于当前步骤处理
  const dshVer = await ensureProgramVersion(opts.dshVersion, task);

  // 唯一标识字符串，供后续处理使用
  const id = allocateEnvId(dshVer || cleanName);
  // 目录完整路径，供后续处理使用
  const dir = envHome(id);
  // 局部变量 wasCurrentRunning 用于当前步骤处理
  const wasCurrentRunning = isCurrentProcessRunning() && cfg.currentEnvId && cfg.environments[cfg.currentEnvId] &&
    (opts.source === 'clone' && opts.sourceEnvId === cfg.currentEnvId || opts.switchAfter);

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (opts.source === 'clone') {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!opts.sourceEnvId || !cfg.environments[opts.sourceEnvId]) {
      throw new HttpError(400, '克隆源环境不存在');
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!fs.existsSync(envHome(opts.sourceEnvId))) {
      throw new HttpError(400, '克隆源环境数据目录不存在');
    }
  }

  // 局部变量 strategyReport 用于当前步骤处理
  let strategyReport: unknown = null;
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (wasCurrentRunning) {
      /** appendTaskLog 字段配置 */
      appendTaskLog(task, '[manager] 暂停当前运行的 DSH 以一致性地复制/切换数据...');
      await enqueueLifecycle(() => stopProcessNow());
    }

    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (opts.source === 'template') {
      /** applyTemplateHome 字段配置 */
      applyTemplateHome(dir);
    // 上方条件不满足时执行备选分支处理
    } else if (opts.source === 'clone') {
      // 局部变量 srcHome 用于当前步骤处理
      const srcHome = envHome(opts.sourceEnvId!);
      // 局部变量 srcMeta 用于当前步骤处理
      const srcMeta = cfg.environments[opts.sourceEnvId!];
      /** cloneHome 字段配置 */
      cloneHome(srcHome, dir, opts.includeSessions !== false);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (srcMeta.dshVersion !== dshVer && opts.pluginStrategy && opts.pluginStrategy !== 'keep') {
        /** appendTaskLog 字段配置 */
        appendTaskLog(task, `[manager] 执行跨版本插件策略: ${opts.pluginStrategy} (目标 DSH ${dshVer})`);
        strategyReport = await applyStrategyOnHome({ home: dir, targetDshVersion: dshVer, strategy: opts.pluginStrategy, task: task, exemptSpecs: opts.exemptSpecs });
      }
    // 上方条件不满足时执行备选分支处理
    } else {
      fs.mkdirSync(dir, { recursive: true });
    }

    // 局部变量 workDir 用于当前步骤处理
    let workDir = paths.workDir;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (opts.workDirMode === 'own') {
      workDir = path.join(dir, 'workspace');
    }
    else if (opts.workDirMode && opts.workDirMode !== 'shared') {
      workDir = opts.workDirMode;
    }

    // 元数据信息对象，供后续处理使用
    const meta: EnvMeta = {
      // 配置对象字段项
      /** name 字段配置 */
      name: cleanName,
      // 配置对象字段项
      /** dshVersion 字段配置 */
      dshVersion: dshVer,
      workDir,
      // 配置对象字段项
      /** note 字段配置 */
      note: '',
      // 配置对象字段项
      /** createdAt 字段配置 */
      createdAt: new Date().toISOString(),
      // 配置对象字段项
      /** template 字段配置 */
      template: opts.source === 'blank' ? 'official' : 'seed',
    };
    /** writeEnvMeta 字段配置 */
    writeEnvMeta(id, meta);
    /** appendTaskLog 字段配置 */
    appendTaskLog(task, `[manager] 环境「${cleanName}」（${id}）创建成功，绑定 DSH ${dshVer}`);

    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (opts.switchAfter) {
      await enqueueLifecycle(async () => {
        await stopProcessNow();
        await startEnvNow(id);
      });
    // 上方条件不满足时执行备选分支处理
    } else if (wasCurrentRunning) {
      // 局部变量 prevId 用于当前步骤处理
      const prevId = cfg.currentEnvId;
      await enqueueLifecycle(() => startEnvNow(prevId));
    }
    return { envId: id, strategyReport };
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!getConfig().environments[id] && fs.existsSync(dir)) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { }
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (wasCurrentRunning && !opts.switchAfter) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try { await enqueueLifecycle(() => startEnvNow(cfg.currentEnvId)); } catch { }
    }
    throw e;
  }
};

/** 创建并初始化所需的createEnvironmentFlow目标对象或实例。
 * @param opts 函数具名参数选项对象
 * @returns 处理结果
 */
export const createEnvironmentFlow = (opts: CreateEnvOptions): Task => {
  return runEnvTask({ envId: null, type: 'env-create', label: `创建环境 ${opts.name || opts.dshVersion}`, lockEnvIds: opts.sourceEnvId ? [opts.sourceEnvId] : [], runner: (task) => createEnvCore(opts, task) });
};

/** switchEnvironmentFlow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param disableIncompatible disableIncompatible 入参
 * @returns 处理结果
 */
export const switchEnvironmentFlow = (envId: string, disableIncompatible = false): Task => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'env-switch', label: `切换到环境 ${getMetaOrThrow(envId).name}`, lockEnvIds: [envId], runner: async (task) => {
    await enqueueLifecycle(async () => {
      await stopProcessNow();
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (disableIncompatible) {
        // 元数据信息对象，供后续处理使用
        const meta = getMetaOrThrow(envId);
        // 局部变量 ver 用于当前步骤处理
        const ver = hasDshProgram(meta.dshVersion) ? meta.dshVersion : presetVersion();
        // 返回或待写入的数据内容，供后续处理使用
        const data = await listPluginsForHome(envHome(envId), ver);
        // 局部变量 names 用于当前步骤处理
        const names = data.plugins.filter((p) => p.compat === 'incompatible').map((p) => p.name);
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (names.length > 0) {
          // 局部变量 cur 用于当前步骤处理
          const cur = getBundles(readManifest(envHome(envId)) || {});
          /** writeBundles 字段配置 */
          writeBundles(envHome(envId), cur.filter((b) => !names.includes(b)));
          /** appendTaskLog 字段配置 */
          appendTaskLog(task, `[manager] 已暂时停用与目标版本不兼容的插件: ${names.join(', ')}`);
        }
      }
      await startEnvNow(envId);
    });
    return { ok: true, envId };
  } });
};

/** changeEnvVersionFlow 函数的具名参数选项。 */
interface ChangeEnvVersionFlowOptions {
  /** envId 参数值 */
  envId: string;
  /** targetVersion 参数值 */
  targetVersion: string;
  /** mode 参数值 */
  mode: 'inplace' | 'derive';
  /** pluginStrategy 参数值 */
  pluginStrategy: 'disable' | 'replace' | 'keep' | 'exempt';
  /** switchAfter 参数值 */
  switchAfter?: boolean;
  /** newName 参数值 */
  newName?: string;
}



/** changeEnvVersionFlow 函数的业务处理逻辑。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
export const changeEnvVersionFlow = (params: ChangeEnvVersionFlowOptions): Task => {
  // 从对象参数中解构业务入参
  const { envId, targetVersion, mode, pluginStrategy, switchAfter = true, newName } = params;
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (mode === 'derive') {
    return runEnvTask({ envId: envId, type: 'env-derive', label: `派生环境至 DSH ${targetVersion}`, lockEnvIds: [envId], runner: (task) => createEnvCore({
      // 配置对象字段项
      /** name 字段配置 */
      name: newName || targetVersion,
      // 配置对象字段项
      /** dshVersion 字段配置 */
      dshVersion: targetVersion,
      // 配置对象字段项
      /** source 字段配置 */
      source: 'clone',
      // 配置对象字段项
      /** sourceEnvId 字段配置 */
      sourceEnvId: envId,
      // 配置对象字段项
      /** includeSessions 字段配置 */
      includeSessions: true,
      switchAfter,
      pluginStrategy,
    }, task) });
  }

  return runEnvTask({ envId: envId, type: 'env-version-change', label: `原地变更环境版本 → ${targetVersion}`, lockEnvIds: [envId], runner: async (task) => {
    // 局部变量 wasRunning 用于当前步骤处理
    const wasRunning = isProcessRunningFor(envId) || (isCurrentProcessRunning() && getConfig().currentEnvId === envId);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (wasRunning) {
      await enqueueLifecycle(() => stopProcessNow());
    }

    // 局部变量 backupDir 用于当前步骤处理
    const backupDir = copyEnvToBackup(envId, 'inplace-version-change');
    /** appendTaskLog 字段配置 */
    appendTaskLog(task, `[manager] 已备份当前环境数据到备份库: ${backupDir || '(无目录)'}`);

    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 realVer 用于当前步骤处理
      const realVer = await ensureProgramVersion(targetVersion, task);
      // 目录完整路径，供后续处理使用
      const dir = envHome(envId);
      // 局部变量 strategyReport 用于当前步骤处理
      const strategyReport = await applyStrategyOnHome({ home: dir, targetDshVersion: realVer, strategy: pluginStrategy, task: task });
      /** updateConfig 字段配置 */
      updateConfig((c) => { if (c.environments[envId]) {
        c.environments[envId].dshVersion = realVer;
      } });
      /** appendTaskLog 字段配置 */
      appendTaskLog(task, `[manager] 环境版本已更新为 ${realVer}`);

      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (wasRunning || switchAfter) {
        await enqueueLifecycle(() => startEnvNow(envId));
      }
      return { ok: true, version: realVer, backup: backupDir, strategyReport };
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (wasRunning) {
        // 尝试执行下方操作，异常时交由捕获块处理
        try { await enqueueLifecycle(() => startEnvNow(envId)); } catch { }
      }
      throw e;
    }
  } });
};

/** editEnvironment 函数的业务处理逻辑。
 * @param id id 入参
 * @param patch patch 入参
 */
export const editEnvironment = (id: string, patch: { name?: string; note?: string; workDir?: string; dshVersion?: string }): void => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(id);
  // 局部变量 nextVersion 用于当前步骤处理
  const nextVersion = patch.dshVersion !== undefined ? String(patch.dshVersion).trim() : '';
  // 版本目录名只允许安全字符，避免写入非法值导致状态接口与启动流程异常
  // 控制分支处理说明
  /** if  字段配置 */
  if (nextVersion && !isSafeSegment(nextVersion)) {
    throw new HttpError(400, `非法 DSH 版本号: ${nextVersion}`);
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (patch.workDir !== undefined || patch.dshVersion !== undefined) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (isProcessRunningFor(id)) {
      throw new HttpError(409, '环境正在运行中，请先切换或停止后再修改工作目录或版本绑定');
    }
  }
  /** updateConfig 字段配置 */
  updateConfig((c) => {
    // 当前配置文件内容对象，供后续处理使用
    const m = c.environments[id];
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (patch.name !== undefined && String(patch.name).trim()) {
      m.name = String(patch.name).trim();
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (patch.note !== undefined) {
      m.note = String(patch.note);
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (patch.workDir !== undefined && String(patch.workDir).trim()) {
      m.workDir = String(patch.workDir).trim();
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (nextVersion) {
      m.dshVersion = nextVersion;
    }
  });
};

/** 删除或移除指定的deleteEnvironments目标项。
 * @param ids ids 入参
 * @param withBackup withBackup 入参
 */
export const deleteEnvironments = (ids: string[], withBackup = true): { succeeded: string[]; failed: { target: string; reason: string }[] } => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 局部变量 succeeded 用于当前步骤处理
  const succeeded: string[] = [];
  // 局部变量 failed 用于当前步骤处理
  const failed: { target: string; reason: string }[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const id of ids) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 元数据信息对象，供后续处理使用
      const meta = cfg.environments[id];
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!meta) {
        throw new Error('环境不存在');
      }
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (isProcessRunningFor(id) || cfg.currentEnvId === id) {
        throw new Error('当前激活/正在运行的环境不可删除，请先切换到其它环境');
      }
      // 环境正在执行后台任务时禁止删除，避免与任务写入并发冲突
      // 控制分支处理说明
      /** if  字段配置 */
      if (lockedEnvIds().includes(id)) {
        throw new Error('该环境正在执行后台任务，请等待完成后再删除');
      }
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (withBackup) {
        /** moveEnvToBackup 字段配置 */
        moveEnvToBackup(id, 'delete-env');
      }
      else if (fs.existsSync(envHome(id))) {
        fs.rmSync(envHome(id), { recursive: true, force: true });
      }
      /** deleteEnvMeta 字段配置 */
      deleteEnvMeta(id);
      succeeded.push(id);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      failed.push({ target: id, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
  return { succeeded, failed };
};

/** resetEnvironmentFlow 函数的具名参数选项。 */
interface ResetEnvironmentFlowOptions {
  /** envId 参数值 */
  envId: string;
  /** mode 参数值 */
  mode: 'template' | 'clone';
  /** sourceEnvId 参数值 */
  sourceEnvId?: string;
  /** includeSessions 参数值 */
  includeSessions?: boolean;
}



/** resetEnvironmentFlow 函数的业务处理逻辑。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
export const resetEnvironmentFlow = (params: ResetEnvironmentFlowOptions): Task => {
  // 从对象参数中解构业务入参
  const { envId, mode, sourceEnvId, includeSessions = true } = params;
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  // 复制模式不允许将源环境指向自身，避免重复加锁与无意义自拷贝
  // 控制分支处理说明
  /** if  字段配置 */
  if (mode === 'clone' && sourceEnvId && sourceEnvId === envId) {
    throw new HttpError(400, '克隆源环境不能与目标环境相同');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (isProcessRunningFor(envId)) {
    throw new HttpError(409, '目标环境正在运行，请先切换到其它环境再重置数据');
  }
  return runEnvTask({ envId: envId, type: 'env-reset', label: `重置环境数据`, lockEnvIds: [envId, ...(mode === 'clone' && sourceEnvId ? [sourceEnvId] : [])], runner: async (task) => {
    // 目录完整路径，供后续处理使用
    const dir = envHome(envId);
    // 局部变量 backup 用于当前步骤处理
    const backup = moveEnvToBackup(envId, 'reset-data');
    /** appendTaskLog 字段配置 */
    appendTaskLog(task, `[manager] 原数据已移入备份目录: ${backup || '(原本为空)'}`);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      fs.mkdirSync(dir, { recursive: true });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (mode === 'template') {
        /** applyTemplateHome 字段配置 */
        applyTemplateHome(dir);
      }
      else {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!sourceEnvId || !getConfig().environments[sourceEnvId]) {
          throw new HttpError(400, '源环境不存在');
        }
        /** cloneHome 字段配置 */
        cloneHome(envHome(sourceEnvId), dir, includeSessions);
      }
      return { ok: true, backup };
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (backup && fs.existsSync(path.join(paths.backupsDir, backup))) {
          /** moveDir 字段配置 */
          moveDir(path.join(paths.backupsDir, backup), dir);
        }
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch { }
      throw e;
    }
  } });
};

/** 读取并返回所需的listEnvironmentsView数据结果。
 */
export const listEnvironmentsView = async () => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 文件或进程状态信息，供后续处理使用
  const st = getDshStatus();
  // 列表数据集合，供后续处理使用
  const list = await Promise.all(Object.entries(cfg.environments).map(async ([id, m]) => {
    // 目录完整路径，供后续处理使用
    const dir = envHome(id);
    // 局部变量 size 用于当前步骤处理
    const size = await cachedDirSize(dir);
    // 局部变量 dirExists 用于当前步骤处理
    const dirExists = fs.existsSync(dir);
    // 局部变量 procRunning 用于当前步骤处理
    const procRunning = st.runningEnvId === id && Boolean(st.pid);
    return {
      id,
      ...m,
      // 配置对象字段项
      /** running 字段配置 */
      running: procRunning,
      // 配置对象字段项
      /** httpReady 字段配置 */
      httpReady: procRunning ? Boolean(st.httpReady) : false,
      // 配置对象字段项
      /** procState 字段配置 */
      procState: procRunning ? (st.httpReady ? 'running' : 'starting') : (st.runningEnvId === id && st.state === 'error' ? 'error' : 'stopped'),
      // 配置对象字段项
      /** isCurrent 字段配置 */
      isCurrent: cfg.currentEnvId === id,
      dirExists,
      // 配置对象字段项
      /** programExists 字段配置 */
      programExists: hasDshProgram(m.dshVersion),
      size,
    };
  }));
  return list;
};

/** isBusinessFailure 函数的业务处理逻辑。
 * @param r r 入参
 */
const isBusinessFailure = (r: { businessError?: boolean; error?: string } | null): { ok: boolean; error?: string } | null => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (r && r.businessError) {
    return { ok: false, error: r.error };
  }
  return null;
};

/** pluginInstallFlow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param spec 插件包名与版本范围
 * @param opts 函数具名参数选项对象
 * @returns 处理结果
 */
export const pluginInstallFlow = (envId: string, spec: string, opts: { saveExact?: boolean; approvedBuilds?: string[]; exempt?: boolean } = {}): Task => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'plugin-install', label: `安装插件 ${spec}`, lockEnvIds: [envId], runner: async (task) => {
    // 元数据信息对象，供后续处理使用
    const meta = getMetaOrThrow(envId);
    // DSH 家目录路径，供后续处理使用
    const home = envHome(envId);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (opts.approvedBuilds && opts.approvedBuilds.length) {
      /** approveBuildScripts 字段配置 */
      approveBuildScripts(home, opts.approvedBuilds);
      /** appendTaskLog 字段配置 */
      appendTaskLog(task, `[manager] 已批准构建脚本: ${opts.approvedBuilds.join(', ')}`);
    }
    // 上游或文件系统响应对象，供后续处理使用
    let res: InstallOutcome = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact: opts.saveExact } });

    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!res.ok && opts.exempt && (res.analysis?.kind === 'incompatible-version' || res.code === 'incompatible-version')) {
      // 局部变量 pkgName 用于当前步骤处理
      const pkgName = (await import('./plugins')).extractPackageName(spec);
      // 返回或待写入的数据内容，供后续处理使用
      const data = await listPluginsForHome(home, meta.dshVersion);
      // 当前处理的条目对象，供后续处理使用
      const item = data.plugins.find((p) => p.name === pkgName);
      // 局部变量 pkgVer 用于当前步骤处理
      const pkgVer = spec.includes('@', spec.startsWith('@') ? 1 : 0) ? spec.slice(spec.lastIndexOf('@') + 1) : (item?.version || 'latest');
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (pkgName) {
        // 键名或索引标识，供后续处理使用
        const key = `${pkgName}@${pkgVer}`;
        /** appendTaskLog 字段配置 */
        appendTaskLog(task, `[manager] 写入版本豁免 ${key} -> ${meta.dshVersion} 后重试安装`);
        /** setExemption 字段配置 */
        setExemption({ home: home, pkgVersionKey: key, dshVersions: [meta.dshVersion], grant: true });
        res = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact: opts.saveExact } });
      }
    }

    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!res.ok) {
      // 局部变量 tailLines 用于当前步骤处理
      const tailLines = (res.outputTail || res.error || '').split('\n').slice(-12).join('\n');
      return { businessError: true, error: `${res.error || '插件安装失败'}\n${tailLines}`.trim(), code: res.code || res.analysis?.kind, pendingBuilds: res.analysis?.pendingBuilds, outputTail: res.outputTail };
    }
    // 局部变量 running 用于当前步骤处理
    const running = isProcessRunningFor(envId);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (running) {
      /** appendTaskLog 字段配置 */
      appendTaskLog(task, '[manager] 插件已写入 profile；若未自动热重载，请重启环境使其生效');
    }
    return { ok: true, restartRequired: running };
  }, businessResult: isBusinessFailure });
};

/** pluginRemoveFlow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param names 插件包名列表
 * @returns 处理结果
 */
export const pluginRemoveFlow = (envId: string, names: string[]): Task => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'plugin-remove', label: `卸载插件 (${names.length} 个)`, lockEnvIds: [envId], runner: async (task) => {
    // 元数据信息对象，供后续处理使用
    const meta = getMetaOrThrow(envId);
    // 调用返回的结果对象，供后续处理使用
    const r = await removePluginsOnHome({ home: envHome(envId), dshVersion: meta.dshVersion, names: names, task: task });
    return { ok: true, ...r, restartRequired: isProcessRunningFor(envId) };
  } });
};

/** pluginToggleFlow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param changes changes 入参
 * @returns 处理结果
 */
export const pluginToggleFlow = async (envId: string, changes: { name: string; enabled: boolean; kind?: string }[]): Promise<{ rejected: string[]; restartRequired: boolean }> => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  // 环境正在执行后台任务时禁止直接改写 profile，避免与安装任务并发丢失配置
  // 控制分支处理说明
  /** if  字段配置 */
  if (lockedEnvIds().includes(envId)) {
    throw new HttpError(409, '该环境正在执行后台任务，请等待完成后再操作');
  }
  // 元数据信息对象，供后续处理使用
  const meta = getMetaOrThrow(envId);
  // 局部变量 protectedNames 用于当前步骤处理
  const protectedNames = await getProtectedBundleNames(meta.dshVersion);
  // 调用返回的结果对象，供后续处理使用
  const r = setToggleBundles(envHome(envId), changes, protectedNames);
  return { ...r, restartRequired: isProcessRunningFor(envId) };
};

/** pluginBatchFlow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param action action 入参
 * @param names 插件包名列表
 * @returns 处理结果
 */
export const pluginBatchFlow = (envId: string, action: 'enable' | 'disable' | 'upgrade-compatible' | 'remove', names: string[]): Task => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  return runEnvTask({ envId: envId, type: 'plugin-batch', label: `批量插件操作 ${action} (${names.length} 项)`, lockEnvIds: [envId], runner: async (task) => {
    // 元数据信息对象，供后续处理使用
    const meta = getMetaOrThrow(envId);
    // DSH 家目录路径，供后续处理使用
    const home = envHome(envId);
    // 局部变量 succeeded 用于当前步骤处理
    const succeeded: string[] = [];
    // 局部变量 failed 用于当前步骤处理
    const failed: { name: string; reason: string }[] = [];

    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (action === 'enable' || action === 'disable') {
      // 服务端计算受保护核心包名，禁止通过批量操作禁用核心组件
      // 局部变量 protectedNames 用于当前步骤处理
      const protectedNames = await getProtectedBundleNames(meta.dshVersion);
      // 调用返回的结果对象，供后续处理使用
      const r = setToggleBundles(home, names.map((name) => ({ name, enabled: action === 'enable' })), protectedNames);
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const n of names) {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (r.rejected.includes(n)) {
          failed.push({ name: n, reason: '受保护的核心组件不可禁用' });
        }
        else {
          succeeded.push(n);
        }
      }
      return { total: names.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
    }

    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const name of names) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (action === 'remove') {
          // 调用返回的结果对象，供后续处理使用
          const r = await removePluginsOnHome({ home: home, dshVersion: meta.dshVersion, names: [name], task: task });
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (r.failed.length) {
            failed.push(...r.failed);
          }
          else {
            succeeded.push(name);
          }
        // 上方条件不满足时执行备选分支处理
        } else if (action === 'upgrade-compatible') {
          // 绑定版本程序缺失时回退预装版本，查询与安装使用同一有效版本
          // 局部变量 effectiveVer 用于当前步骤处理
          const effectiveVer = hasDshProgram(meta.dshVersion) ? meta.dshVersion : presetVersion();
          // 局部变量 candidate 用于当前步骤处理
          const candidate = await findCompatiblePluginVersion(name, effectiveVer);
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (!candidate) { failed.push({ name, reason: '未找到兼容当前 DSH 版本的插件版本' }); continue; }
          // 调用返回的结果对象，供后续处理使用
          const r = await installPluginOnHome({ home: home, dshVersion: effectiveVer, spec: `${name}@${candidate}`, task: task, opts: { saveExact: true } });
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (r.ok) {
            succeeded.push(name);
          }
          else {
            failed.push({ name, reason: r.error || '安装失败' });
          }
        }
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch (e) {
        failed.push({ name, reason: (e instanceof Error ? e.message : String(e)) });
      }
    }
    return { total: names.length, succeeded, failed, restartRequired: isProcessRunningFor(envId) };
  } });
};

/** pluginSafeModeFlow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param mode 操作执行模式
 */
export const pluginSafeModeFlow = (envId: string, mode: 'disable' | 'restore'): { ok: boolean; count?: number } => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  // 环境正在执行后台任务时禁止修改 profile bundles
  // 控制分支处理说明
  /** if  字段配置 */
  if (lockedEnvIds().includes(envId)) {
    throw new HttpError(409, '该环境正在执行后台任务，请等待完成后再操作');
  }
  // 元数据信息对象，供后续处理使用
  const meta = getMetaOrThrow(envId);
  // DSH 家目录路径，供后续处理使用
  const home = envHome(envId);
  // 局部变量 backupFile 用于当前步骤处理
  const backupFile = path.join(home, '.thirdparty-bundles-backup.json');
  // 当前配置文件内容对象，供后续处理使用
  const m = readManifest(home);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!m) {
    throw new HttpError(400, 'profile 尚未初始化');
  }
  // 局部变量 cur 用于当前步骤处理
  const cur = getBundles(m);

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (mode === 'disable') {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!fs.existsSync(backupFile)) {
      fs.writeFileSync(backupFile, JSON.stringify({ savedAt: new Date().toISOString(), bundles: cur }, null, 2), 'utf8');
    }
    // 局部变量 deps 用于当前步骤处理
    const deps = new Set(Object.keys(m.dependencies || {}));
    // 局部变量 kept 用于当前步骤处理
    const kept = cur.filter((b) => !deps.has(b));
    /** writeBundles 字段配置 */
    writeBundles(home, kept);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (isProcessRunningFor(envId)) {
      /** restartDshFlow 字段配置 */
      restartDshFlow();
    }
    return { ok: true, count: cur.length - kept.length };
  // 上方条件不满足时执行备选分支处理
  } else {
    // 局部变量 saved 用于当前步骤处理
    let saved: string[] = [];
    // 尝试执行下方操作，异常时交由捕获块处理
    try { saved = JSON.parse(fs.readFileSync(backupFile, 'utf8')).bundles || []; } catch { }
    // 局部变量 merged 用于当前步骤处理
    const merged = Array.from(new Set([...saved, ...cur]));
    /** writeBundles 字段配置 */
    writeBundles(home, merged);
    fs.rmSync(backupFile, { force: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (isProcessRunningFor(envId)) {
      /** restartDshFlow 字段配置 */
      restartDshFlow();
    }
    return { ok: true, count: saved.length };
  }
};

/** syncPluginsFlow 函数的具名参数选项。 */
interface SyncPluginsFlowOptions {
  /** sourceEnvId 参数值 */
  sourceEnvId: string;
  /** targetEnvId 参数值 */
  targetEnvId: string;
  /** mode 参数值 */
  mode: 'merge' | 'exact';
  /** onIncompat 参数值 */
  onIncompat: 'skip' | 'best';
  /** dryRun 参数值 */
  dryRun: boolean;
}



/** syncPluginsFlow 函数的业务处理逻辑。
 * @param params 函数具名参数选项对象
 */
export const syncPluginsFlow = (params: SyncPluginsFlowOptions) => {
  // 从对象参数中解构业务入参
  const { sourceEnvId, targetEnvId, mode, onIncompat, dryRun } = params;
  // 局部变量 srcMeta 用于当前步骤处理
  const srcMeta = getMetaOrThrow(sourceEnvId);
  // 局部变量 dstMeta 用于当前步骤处理
  const dstMeta = getMetaOrThrow(targetEnvId);
  // 局部变量 srcHome 用于当前步骤处理
  const srcHome = envHome(sourceEnvId);
  // 局部变量 dstHome 用于当前步骤处理
  const dstHome = envHome(targetEnvId);
  // 局部变量 srcM 用于当前步骤处理
  const srcM = readManifest(srcHome) || { dependencies: {} };
  // 局部变量 dstM 用于当前步骤处理
  const dstM = readManifest(dstHome) || { dependencies: {} };
  // 局部变量 srcDeps 用于当前步骤处理
  const srcDeps = srcM.dependencies || {};
  // 局部变量 dstDeps 用于当前步骤处理
  const dstDeps = dstM.dependencies || {};

  // 局部变量 plan 用于当前步骤处理
  const plan: { name: string; action: 'install' | 'update' | 'remove' | 'skip' | 'incompatible'; from?: string | null; to?: string | null; reason?: string }[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const [name] of Object.entries(srcDeps)) {
    // 局部变量 pjFile 用于当前步骤处理
    const pjFile = path.join(profileDirOf(srcHome), 'node_modules', name, 'package.json');
    // 局部变量 pj 用于当前步骤处理
    let pj: { version?: string; dsh?: { bundle?: unknown } } | null = null;
    // 尝试执行下方操作，异常时交由捕获块处理
    try { pj = JSON.parse(fs.readFileSync(pjFile, 'utf8')); } catch { }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!pj?.dsh?.bundle && !getBundles(srcM).includes(name)) {
      continue;
    }
    // 局部变量 ver 用于当前步骤处理
    const ver = pj?.version || String(srcDeps[name]).replace(/^[\^~]/, '');
    // 局部变量 curSpec 用于当前步骤处理
    const curSpec = dstDeps[name];
    // 局部变量 curVer 用于当前步骤处理
    const curVer = curSpec ? String(curSpec).replace(/^[\^~]/, '') : null;
    // 局部变量 c 用于当前步骤处理
    const c = classifyCompat(dstMeta.dshVersion, pj || {});
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!curVer) {
      plan.push({ name, action: c.status === 'incompatible' && onIncompat === 'skip' ? 'incompatible' : 'install', to: `${name}@${ver}`, from: null, reason: c.requirement });
    // 上方条件不满足时执行备选分支处理
    } else if (curVer !== ver) {
      plan.push({ name, action: c.status === 'incompatible' && onIncompat === 'skip' ? 'incompatible' : 'update', from: curSpec, to: `${name}@${ver}`, reason: c.requirement });
    // 上方条件不满足时执行备选分支处理
    } else {
      plan.push({ name, action: 'skip', to: curVer });
    }
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (mode === 'exact') {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const name of Object.keys(dstDeps)) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!Object.prototype.hasOwnProperty.call(srcDeps, name)) {
        plan.push({ name, action: 'remove', from: dstDeps[name] });
      }
    }
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (dryRun) {
    return { plan, sourceDshVersion: srcMeta.dshVersion, targetDshVersion: dstMeta.dshVersion };
  }

  return runEnvTask({ envId: targetEnvId, type: 'plugin-sync', label: `从环境 ${srcMeta.name} 同步插件`, lockEnvIds: [targetEnvId], runner: async (task) => {
    // 局部变量 succeeded 用于当前步骤处理
    const succeeded: string[] = [];
    // 局部变量 failed 用于当前步骤处理
    const failed: { name: string; reason: string }[] = [];
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const item of plan) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (item.action === 'skip' || item.action === 'incompatible') {
        continue;
      }
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (item.action === 'remove') {
          // 调用返回的结果对象，供后续处理使用
          const r = await removePluginsOnHome({ home: dstHome, dshVersion: dstMeta.dshVersion, names: [item.name], task: task });
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (r.failed.length) {
            failed.push({ name: item.name, reason: r.failed[0].reason });
          }
          else {
            succeeded.push(item.name);
          }
        // 上方条件不满足时执行备选分支处理
        } else {
          // 局部变量 specToInstall 用于当前步骤处理
          let specToInstall = item.to!;
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (item.reason) {
            // 局部变量 c 用于当前步骤处理
            const c = classifyCompat(dstMeta.dshVersion, JSON.parse(fs.readFileSync(path.join(profileDirOf(srcHome), 'node_modules', item.name, 'package.json'), 'utf8')) || {});
            // 条件满足时执行对应分支处理
            // 控制分支处理说明
            /** if  字段配置 */
            if (c.status === 'incompatible' && onIncompat === 'best') {
              // 局部变量 best 用于当前步骤处理
              const best = await findCompatiblePluginVersion(item.name, dstMeta.dshVersion);
              // 条件满足时执行对应分支处理
              // 控制分支处理说明
              /** if  字段配置 */
              if (best) {
                specToInstall = `${item.name}@${best}`;
              }
              else { failed.push({ name: item.name, reason: '无兼容当前目标版本的替代包' }); continue; }
            }
          }
          // 调用返回的结果对象，供后续处理使用
          const r = await installPluginOnHome({ home: dstHome, dshVersion: dstMeta.dshVersion, spec: specToInstall, task: task, opts: { saveExact: true } });
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (r.ok) {
            succeeded.push(item.name);
          }
          else {
            failed.push({ name: item.name, reason: r.error || '安装失败' });
          }
        }
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch (e) {
        failed.push({ name: item.name, reason: (e instanceof Error ? e.message : String(e)) });
      }
    }
    return { ok: true, total: succeeded.length + failed.length, succeeded, failed };
  } });
};

/** installProgramFlow 函数的业务处理逻辑。
 * @param version 版本号字符串
 * @returns 处理结果
 */
export const installProgramFlow = (version: string): Task => {
  return runEnvTask({ envId: null, type: 'dsh-install', label: `安装 DSH 程序 @${version}`, lockEnvIds: [], runner: async (task) => {
    // 局部变量 ver 用于当前步骤处理
    const ver = await installProgramInto(version, task);
    return { ok: true, version: ver };
  } });
};

/** pluginInstallBatchFlow 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param specs specs 入参
 * @returns 处理结果
 */
export const pluginInstallBatchFlow = (envId: string, specs: string[]): Task => {
  /** getMetaOrThrow 字段配置 */
  getMetaOrThrow(envId);
  // 局部变量 cleanList 用于当前步骤处理
  const cleanList = specs.map((s) => String(s).trim()).filter(Boolean);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!cleanList.length) {
    throw new HttpError(400, '安装清单为空');
  }
  return runEnvTask({ envId: envId, type: 'plugin-batch', label: `按清单批量安装插件 (${cleanList.length} 个)`, lockEnvIds: [envId], runner: async (task) => {
    // 元数据信息对象，供后续处理使用
    const meta = getMetaOrThrow(envId);
    // DSH 家目录路径，供后续处理使用
    const home = envHome(envId);
    // 局部变量 succeeded 用于当前步骤处理
    const succeeded: string[] = [];
    // 局部变量 failed 用于当前步骤处理
    const failed: { name: string; reason: string }[] = [];
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const spec of cleanList) {
      // 调用返回的结果对象，供后续处理使用
      const r = await installPluginOnHome({ home: home, dshVersion: meta.dshVersion, spec: spec, task: task, opts: { saveExact: true } });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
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

/** restoreBackupFlow 函数的业务处理逻辑。
 * @param backupDirName backupDirName 入参
 * @param newEnvName newEnvName 入参
 * @param dshVersionOverride dshVersionOverride 入参
 */
export const restoreBackupFlow = (backupDirName: string, newEnvName?: string, dshVersionOverride?: string): { envId: string } => {
  // 局部变量 srcDir 用于当前步骤处理
  const srcDir = path.join(paths.backupsDir, path.basename(backupDirName));
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    throw new HttpError(404, '备份不存在');
  }
  // 模块详情对象，供后续处理使用
  const info = readJsonSafe<{ sourceEnvId?: string; envName?: string; dshVersion?: string; workDir?: string }>(path.join(paths.backupsDir, `${path.basename(backupDirName)}.json`), {});
  // 局部变量 verOverride 用于当前步骤处理
  const verOverride = dshVersionOverride ? String(dshVersionOverride).trim() : '';
  // 覆盖版本同样做目录名安全校验，防止写入非法绑定
  // 控制分支处理说明
  /** if  字段配置 */
  if (verOverride && !isSafeSegment(verOverride)) {
    throw new HttpError(400, `非法 DSH 版本号: ${verOverride}`);
  }
  // 局部变量 restoredVersion 用于当前步骤处理
  const restoredVersion = verOverride || String(info.dshVersion || '').trim();
  // 局部变量 finalVersion 用于当前步骤处理
  const finalVersion = restoredVersion && isSafeSegment(restoredVersion) ? restoredVersion : presetVersion();
  // 唯一标识字符串，供后续处理使用
  const id = allocateEnvId(info.sourceEnvId || 'restored');
  // 目标完整路径，供后续处理使用
  const dest = envHome(id);
  /** moveDir 字段配置 */
  moveDir(srcDir, dest);
  fs.rmSync(path.join(paths.backupsDir, `${path.basename(backupDirName)}.json`), { force: true });
  // 元数据信息对象，供后续处理使用
  const meta: EnvMeta = {
    // 配置对象字段项
    /** name 字段配置 */
    name: newEnvName && newEnvName.trim() ? newEnvName.trim() : `${info.envName || '恢复的环境'}(恢复)`,
    // 配置对象字段项
    /** dshVersion 字段配置 */
    dshVersion: finalVersion,
    // 配置对象字段项
    /** workDir 字段配置 */
    workDir: info.workDir || paths.workDir,
    // 配置对象字段项
    /** note 字段配置 */
    note: `从备份 ${path.basename(backupDirName)} 恢复`,
    // 配置对象字段项
    /** createdAt 字段配置 */
    createdAt: new Date().toISOString(),
    // 配置对象字段项
    /** template 字段配置 */
    template: 'seed',
  };
  /** writeEnvMeta 字段配置 */
  writeEnvMeta(id, meta);
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
  return { envId: id };
};
