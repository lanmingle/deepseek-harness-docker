// plugins.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import YAML from 'yaml';

import { classifyCompat, type CompatStatus, type PkgMetaLike } from './compat';
import { atomicWriteJson, readJsonSafe, effectiveRegistry } from './config';
import { HttpError } from './http-error';
import { paths } from './paths';
import { findCompatiblePluginVersion } from './registry';
import { runCommand, onTaskCancel, appendTaskLog, type Task } from './tasks';
import { dshEntryJs, dshPkgDir, profileDirOf } from './versions';

/** handle 函数的业务处理逻辑。
 */
export interface ProfileManifest {
  /** handle 函数的业务处理逻辑。
   */
  dependencies?: Record<string, string>;
  /** handle 函数的业务处理逻辑。
   */
  dsh?: {
    /** handle 函数的业务处理逻辑。
     */
    profile?: {
      /** handle 函数的业务处理逻辑。
       */
      bundles?: string[];
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** 读取并返回所需的getBundles数据结果。
 * @param m m 入参
 * @returns 处理结果
 */
export const getBundles = (m: ProfileManifest): string[] => {
  // 接口请求体解析出的 JSON 数据对象，供后续处理使用
  const b = m?.dsh?.profile?.bundles;
  return Array.isArray(b) ? b.filter((x): x is string => typeof x === 'string') : [];
};

/** 读取并返回所需的readManifest数据结果。
 * @param home DSH 环境数据目录路径
 * @returns 处理结果
 */
export const readManifest = (home: string): ProfileManifest | null => {
  // 局部变量 file 用于当前步骤处理
  const file = path.join(profileDirOf(home), 'package.json');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(file)) {
    return null;
  }
  return readJsonSafe<ProfileManifest>(file, { dependencies: {} });
};

/** 写入或更新对应的writeManifest配置与数据。
 * @param home DSH 环境数据目录路径
 * @param m m 入参
 */
export const writeManifest = (home: string, m: ProfileManifest): void => {
  /** atomicWriteJson 字段配置 */
  atomicWriteJson(path.join(profileDirOf(home), 'package.json'), m);
};

/** 写入或更新对应的writeBundles配置与数据。
 * @param home DSH 环境数据目录路径
 * @param bundles bundles 入参
 */
export const writeBundles = (home: string, bundles: string[]): void => {
  // 当前配置文件内容对象，供后续处理使用
  const m = readManifest(home) || { dependencies: {} };
  m.dsh = m.dsh || {};
  m.dsh.profile = m.dsh.profile || {};
  m.dsh.profile.bundles = Array.from(new Set(bundles));
  /** writeManifest 字段配置 */
  writeManifest(home, m);
};

/** extractPackageName 函数的业务处理逻辑。
 * @param spec 插件包名与版本范围
 * @returns 处理结果
 */
export const extractPackageName = (spec: string): string | null => {
  // 局部变量 s 用于当前步骤处理
  const s = String(spec || '').trim();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!s || /\s/.test(s)) {
    return null;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (s.startsWith('@')) {
    // 当前配置文件内容对象，供后续处理使用
    const m = s.match(/^(@[a-zA-Z0-9._~-]+\/[a-zA-Z0-9._~-]+)(?:@(.+))?$/);
    return m ? m[1] : null;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (/^(https?:|git|github:|file:|link:)/i.test(s)) {
    return null;
  }
  // 局部变量 idx 用于当前步骤处理
  const idx = s.indexOf('@');
  // 名称标识字符串，供后续处理使用
  const name = idx === -1 ? s : s.slice(0, idx);
  return /^[a-zA-Z0-9._~-]+$/.test(name) ? name : null;
};

/** analyzePluginError 函数的业务处理逻辑。
 * @param output output 入参
 */
export const analyzePluginError = (output: string): { kind: string; pendingBuilds?: string[] } => {
  // 文本内容字符串，供后续处理使用
  const text = output || '';
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (/incompatible[- ]version|incompatible with .*dsh|版本不兼容|engines\.dsh/i.test(text) && /refus|reject|denied|incompatib|不支持|不兼容/i.test(text)) {
    return { kind: 'incompatible-version' };
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (/Ignored build scripts|ERR_PNPM_IGNORED_BUILDS|ignored builds|build scripts.*not been run/i.test(text)) {
    // 局部变量 pkgs 用于当前步骤处理
    const pkgs = new Set<string>();
    // 局部变量 colonMatch 用于当前步骤处理
    const colonMatch = text.match(/Ignored build scripts:\s*([^\n]+)/i);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (colonMatch) {
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const part of colonMatch[1].split(/[,，]/)) {
        // 目标路径或参数对象，供后续处理使用
        const p = part.trim().replace(/["'`]/g, '');
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (extractPackageName(p) && !p.includes('/')) {
          pkgs.add(p);
        }
        else if (p.startsWith('@') && extractPackageName(p)) {
          pkgs.add(p);
        }
      }
    }
    // 局部变量 re 用于当前步骤处理
    const re = /["']((?:@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._-]+)?)["']/g;
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const line of text.split('\n')) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!/allowBuilds|onlyBuiltDependencies|Ignored build/i.test(line)) {
        continue;
      }
      // 当前配置文件内容对象，供后续处理使用
      let m: RegExpExecArray | null;
      // 条件满足时执行对应分支处理
      /** while  字段配置 */
      while ((m = re.exec(line)) !== null) {
        // 局部变量 candidate 用于当前步骤处理
        const candidate = m[1];
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (extractPackageName(candidate)) {
          pkgs.add(candidate);
        }
      }
    }
    return { kind: 'pending-builds', pendingBuilds: Array.from(pkgs) };
  }
  return { kind: 'other' };
};

/** 读取并返回所需的readExemptions数据结果。
 * @param home DSH 环境数据目录路径
 * @returns 处理结果
 */
export const readExemptions = (home: string): Record<string, string[]> => {
  // 局部变量 raw 用于当前步骤处理
  const raw = readJsonSafe<Record<string, unknown>>(path.join(profileDirOf(home), 'compatibility.json'), {});
  // 待输出或返回的数据，供后续处理使用
  const out: Record<string, string[]> = {};
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const [k, v] of Object.entries(raw || {})) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (Array.isArray(v)) {
      out[k] = v.filter((x): x is string => typeof x === 'string');
    }
  }
  return out;
};

/** setExemption 函数的具名参数选项。 */
interface SetExemptionOptions {
  /** home 参数值 */
  home: string;
  /** pkgVersionKey 参数值 */
  pkgVersionKey: string;
  /** dshVersions 参数值 */
  dshVersions: string[];
  /** grant 参数值 */
  grant: boolean;
}



/** 写入或更新对应的setExemption配置与数据。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
export const setExemption = (params: SetExemptionOptions): Record<string, string[]> => {
  // 从对象参数中解构业务入参
  const { home, pkgVersionKey, dshVersions, grant } = params;
  // 汇总结果对象，供后续处理使用
  const all = readExemptions(home);
  // 局部变量 cur 用于当前步骤处理
  const cur = new Set(all[pkgVersionKey] || []);
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const v of dshVersions) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (grant) {
      cur.add(v);
    // 当前语句或控制分支的作用说明
    } else {
      cur.delete(v);
    }
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (cur.size > 0) {
    all[pkgVersionKey] = Array.from(cur);
  }
  else {
    delete all[pkgVersionKey];
  }
  /** atomicWriteJson 字段配置 */
  atomicWriteJson(path.join(profileDirOf(home), 'compatibility.json'), all);
  return all;
};

// 局部变量 FALLBACK_PROTECTED 用于当前步骤处理
const FALLBACK_PROTECTED = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-app-boot']);
// 局部变量 officialCache 用于当前步骤处理
const officialCache = new Map<string, Promise<{ optionals: string[]; protectedPlugins: string[] }>>();

/** 读取并返回所需的loadOfficialMeta数据结果。
 * @param dshVersion 目标 DSH 版本号
 * @returns 处理结果
 */
const loadOfficialMeta = async (dshVersion: string): Promise<{ optionals: string[]; protectedPlugins: string[] }> => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (officialCache.has(dshVersion)) {
    return officialCache.get(dshVersion)!;
  }
  /** p 函数的业务处理逻辑。
   */
  const p = (async () => {
    // 当前声明或分支的作用说明
    try {
      // 局部变量 req 用于当前步骤处理
      const req = createRequire(path.join(dshPkgDir(dshVersion), 'package.json'));
      // 局部变量 mainPath 用于当前步骤处理
      let mainPath: string;
      // 尝试执行下方操作，异常时交由捕获块处理
      try { mainPath = req.resolve('@deepseek-ai/dsh-official-bundles'); }
      // 捕获并处理异常以保证整体流程稳定
      catch { mainPath = path.join(dshPkgDir(dshVersion), 'node_modules', '@deepseek-ai', 'dsh-official-bundles', 'package.json'); }
      // 局部变量 mod 用于当前步骤处理
      let mod: { OPTIONAL_BUNDLES?: unknown; PROTECTED_PLUGINS?: unknown };
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        mod = req('@deepseek-ai/dsh-official-bundles');
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch {
        mod = await import(/* rspackIgnore: true */ pathToFileURL(mainPath).href);
      }
      // 局部变量 optionals 用于当前步骤处理
      const optionals = Array.isArray(mod.OPTIONAL_BUNDLES) ? mod.OPTIONAL_BUNDLES.filter((x: unknown): x is string => typeof x === 'string') : [];
      // 局部变量 protectedPlugins 用于当前步骤处理
      const protectedPlugins = Array.isArray(mod.PROTECTED_PLUGINS) ? mod.PROTECTED_PLUGINS.filter((x: unknown): x is string => typeof x === 'string') : [];
      return { optionals, protectedPlugins };
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch {
      return { optionals: [], protectedPlugins: Array.from(FALLBACK_PROTECTED) };
    }
  })();
  officialCache.set(dshVersion, p);
  return p;
};

/** 读取并返回所需的readPkgJsonAt数据结果。
 * @param file file 参数（业务入参）
  * @returns 函数返回值结果
 */
/** 已安装包 package.json 中的业务字段结构 */
interface PackageJsonInfo extends PkgMetaLike {
  /** 包版本号 */
  version?: string;
  /** 包简介 */
  description?: string;
}

/** readPkgJsonAt 处理逻辑。
 * @param file 文件绝对路径
 * @returns 处理结果
 */
const readPkgJsonAt = (file: string): PackageJsonInfo | null => {
  return readJsonSafe<PackageJsonInfo | null>(file, null);
};

/** resolveOptionalVersion 函数的业务处理逻辑。
 * @param dshVersion 目标 DSH 版本号
 * @param name 名称标识
 * @returns 处理结果
 */
const resolveOptionalVersion = (dshVersion: string, name: string): string => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 req 用于当前步骤处理
    const req = createRequire(path.join(dshPkgDir(dshVersion), 'package.json'));
    // 目标路径或参数对象，供后续处理使用
    const p = req.resolve(`${name}/package.json`);
    // 局部变量 j 用于当前步骤处理
    const j = readPkgJsonAt(p);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (j?.version) {
      return j.version;
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
  // 局部变量 direct 用于当前步骤处理
  const direct = path.join(dshPkgDir(dshVersion), 'node_modules', name, 'package.json');
  return readPkgJsonAt(direct)?.version || '内置';
};

/** 读取并返回所需的listPluginsForHome数据结果。
 * @param home home 参数（业务入参）
 * @param dshVersion dshVersion 参数（业务入参）
 */
/** 插件列表条目信息 */
interface PluginListItem {
  /** 包名 */
  name: string;
  /** 当前版本号 */
  version: string;
  /** 版本范围声明 */
  spec?: string;
  /** 是否启用 */
  enabled: boolean;
  /** 插件来源分类 */
  kind: string;
  /** 兼容性状态 */
  compat?: CompatStatus | string;
  /** 兼容性要求文本 */
  requirement?: string;
  /** 是否包含 bundle 配置 */
  hasBundle?: boolean;
  /** 是否受保护不可卸载 */
  protected: boolean;
  /** 豁免版本列表 */
  exemptions?: string[];
  /** 该包全部豁免记录 */
  allExemptionsForPackage?: { key: string; versions: string[] }[];
  /** 是否有待审批构建脚本提示 */
  hasPendingBuildsHint?: boolean;
  /** 包简介 */
  description?: string;
}

/** listPluginsForHome 处理逻辑。
 * @param home DSH 环境数据目录路径
 * @param dshVersion 目标 DSH 版本号
 */
export const listPluginsForHome = async (home: string, dshVersion: string) => {
  // 当前配置文件内容对象，供后续处理使用
  const m = readManifest(home);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!m) {
    return { initialized: false, plugins: [] as PluginListItem[], optionals: [] as PluginListItem[], core: [] as PluginListItem[] };
  }
  // 局部变量 deps 用于当前步骤处理
  const deps = m.dependencies || {};
  // 局部变量 bundles 用于当前步骤处理
  const bundles = getBundles(m);
  // 局部变量 exemptions 用于当前步骤处理
  const exemptions = readExemptions(home);
  // 元数据信息对象，供后续处理使用
  const meta = await loadOfficialMeta(dshVersion);

  // 局部变量 plugins 用于当前步骤处理
  const plugins: PluginListItem[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const [name, spec] of Object.entries(deps)) {
    // 局部变量 pj 用于当前步骤处理
    const pj = readPkgJsonAt(path.join(profileDirOf(home), 'node_modules', name, 'package.json'));
    // 局部变量 isBundle 用于当前步骤处理
    const isBundle = Boolean(pj?.dsh?.bundle || pj?.dsh?.bundlePatch);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!bundles.includes(name) && !isBundle && !pj?.dsh?.client) {
      continue;
    }
    // 局部变量 version 用于当前步骤处理
    const version = pj?.version || String(spec).replace(/^[\^~]/, '');
    // 局部变量 c 用于当前步骤处理
    const c = classifyCompat(dshVersion, pj || {}, exemptions[`${name}@${version}`]);
    plugins.push({
      name,
      version,
      spec,
      // 配置对象字段项
      /** enabled 字段配置 */
      enabled: bundles.includes(name),
      // 配置对象字段项
      /** kind 字段配置 */
      kind: 'third-party',
      // 配置对象字段项
      /** compat 字段配置 */
      compat: c.status,
      // 配置对象字段项
      /** requirement 字段配置 */
      requirement: c.requirement,
      // 配置对象字段项
      /** hasBundle 字段配置 */
      hasBundle: isBundle,
      // 配置对象字段项
      /** protected 字段配置 */
      protected: false,
      // 配置对象字段项
      /** exemptions 字段配置 */
      exemptions: exemptions[`${name}@${version}`] || [],
      // 配置对象字段项
      /** allExemptionsForPackage 字段配置 */
      allExemptionsForPackage: Object.entries(exemptions).filter(([k]) => k.startsWith(`${name}@`)).map(([k, v]) => ({ key: k, versions: v })),
      // 配置对象字段项
      /** hasPendingBuildsHint 字段配置 */
      hasPendingBuildsHint: false,
    });
  }
  plugins.sort((a, b) => a.name.localeCompare(b.name));

  // 局部变量 thirdPartyNames 用于当前步骤处理
  const thirdPartyNames = new Set(plugins.map((p) => p.name));
  // 局部变量 optionals 用于当前步骤处理
  const optionals: PluginListItem[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const name of meta.optionals) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (thirdPartyNames.has(name)) {
      continue;
    }
    // 局部变量 pj 用于当前步骤处理
    const pj = readPkgJsonAt(path.join(dshPkgDir(dshVersion), 'node_modules', name, 'package.json'));
    optionals.push({
      name,
      // 配置对象字段项
      /** version 字段配置 */
      version: resolveOptionalVersion(dshVersion, name),
      // 配置对象字段项
      /** description 字段配置 */
      description: pj?.description || '',
      // 配置对象字段项
      /** enabled 字段配置 */
      enabled: bundles.includes(name),
      // 配置对象字段项
      /** kind 字段配置 */
      kind: 'official-optional',
      // 配置对象字段项
      /** compat 字段配置 */
      compat: 'compatible' as CompatStatus,
      // 配置对象字段项
      /** protected 字段配置 */
      protected: false,
    });
  }
  optionals.sort((a, b) => a.name.localeCompare(b.name));

  // 局部变量 listed 用于当前步骤处理
  const listed = new Set([...thirdPartyNames, ...optionals.map((o) => o.name)]);
  // 局部变量 protectedSet 用于当前步骤处理
  const protectedSet = new Set([...meta.protectedPlugins, ...FALLBACK_PROTECTED]);
  // 局部变量 core 用于当前步骤处理
  const core: PluginListItem[] = bundles
    .filter((b) => !listed.has(b))
    .map((name) => ({ name, version: dshVersion, enabled: true, kind: 'core', protected: true }));

  return { initialized: true, plugins, optionals, core, protectedSet: Array.from(protectedSet) };
};

/** pnpmTailArgs 函数的业务处理逻辑。
 * @returns 处理结果
 */
const pnpmTailArgs = (): string[] => {
  return [`--registry=${effectiveRegistry()}`, `--store-dir=${paths.pnpmStoreDir}`];
};

/** runOfficialCli 函数的具名参数选项。 */
interface RunOfficialCliOptions {
  /** home 参数值 */
  home: string;
  /** dshVersion 参数值 */
  dshVersion: string;
  /** tailArgs 参数值 */
  tailArgs: string[];
  /** task 参数值 */
  task: Task;
}



/** runOfficialCli 函数的业务处理逻辑。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
const runOfficialCli = async (params: RunOfficialCliOptions): Promise<{ code: number; output: string }> => {
  // 从对象参数中解构业务入参
  const { home, dshVersion, tailArgs, task } = params;
  // 目录中的单个条目信息，供后续处理使用
  const entry = dshEntryJs(dshVersion);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(entry)) {
    throw new HttpError(400, `DSH 程序不存在: ${entry}`);
  }
  // 局部变量 args 用于当前步骤处理
  const args = [entry, 'plugin', '--profile', 'web', ...tailArgs, ...pnpmTailArgs()];
  /** appendTaskLog 字段配置 */
  appendTaskLog(task, `> node ${args.join(' ')}`);
  // 文本按行拆分后的数组，供后续处理使用
  const lines: string[] = [];
  // 局部变量 code 用于当前步骤处理
  const code = await runCommand({ task: task, cmd: process.execPath, args: args, opts: {
    // 配置对象字段项
    /** env 字段配置 */
    env: {
      ...process.env,
      // 配置对象字段项
      /** DSH_HOME 字段配置 */
      DSH_HOME: home,
      // 配置对象字段项
      /** NPM_CONFIG_REGISTRY 字段配置 */
      NPM_CONFIG_REGISTRY: effectiveRegistry(),
      // 配置对象字段项
      /** npm_config_registry 字段配置 */
      npm_config_registry: effectiveRegistry(),
      // 配置对象字段项
      /** PATH 字段配置 */
      PATH: `${path.dirname(entry)}:${process.env.PATH || ''}`,
      // 配置对象字段项
      /** PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD 字段配置 */
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
      // 配置对象字段项
      /** PUPPETEER_SKIP_BROWSER_DOWNLOAD 字段配置 */
      PUPPETEER_SKIP_BROWSER_DOWNLOAD: 'true',
    },
    /** handle 函数的业务处理逻辑。
     * @param l l 入参
     */
    onLine: (l) => {
      lines.push(l);
      // 仅保留尾部输出，避免长时间安装任务的日志数组无限膨胀占用内存
      // 控制分支处理说明
      /** if  字段配置 */
      if (lines.length > 4000) {
        lines.splice(0, lines.length - 3000);
      }
    },
  } });
  return { code, output: lines.join('\n') };
};

/** snapshotFiles 函数的业务处理逻辑。
 * @param files files 入参
 * @returns 处理结果
 */
const snapshotFiles = (files: string[]): Map<string, string | null> => {
  // 局部变量 map 用于当前步骤处理
  const map = new Map<string, string | null>();
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const f of files) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { map.set(f, fs.readFileSync(f, 'utf8')); } catch { map.set(f, null); }
  }
  return map;
};

/** restoreSnapshot 函数的业务处理逻辑。
 * @param snap snap 入参
 */
const restoreSnapshot = (snap: Map<string, string | null>): void => {
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const [f, content] of snap) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (content === null) {
        fs.rmSync(f, { force: true });
      }
      else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content, 'utf8'); }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { }
  }
};

/** handle 函数的业务处理逻辑。
 */
export interface InstallOutcome {
  /** handle 函数的业务处理逻辑。
   */
  ok: boolean;
  /** handle 函数的业务处理逻辑。
   */
  code?: string;
  /** handle 函数的业务处理逻辑。
   */
  error?: string;
  /** handle 函数的业务处理逻辑。
   */
  analysis?: { kind: string; pendingBuilds?: string[] };
  /** handle 函数的业务处理逻辑。
   */
  outputTail?: string;
}

/** installPluginOnHome 函数的具名参数选项。 */
interface InstallPluginOnHomeOptions {
  /** home 参数值 */
  home: string;
  /** dshVersion 参数值 */
  dshVersion: string;
  /** spec 参数值 */
  spec: string;
  /** task 参数值 */
  task: Task;
  /** opts 参数值 */
  opts?: { saveExact?: boolean };
}



/** installPluginOnHome 函数的业务处理逻辑。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
export const installPluginOnHome = async (params: InstallPluginOnHomeOptions): Promise<InstallOutcome> => {
  // 从对象参数中解构业务入参
  const { home, dshVersion, spec, task, opts = {} } = params;
  // 局部变量 cleanSpec 用于当前步骤处理
  const cleanSpec = String(spec || '').trim();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!cleanSpec || cleanSpec.startsWith('-') || /\s/.test(cleanSpec) || cleanSpec.length > 300) {
    return { ok: false, error: `非法安装参数: ${spec}` };
  }
  fs.mkdirSync(profileDirOf(home), { recursive: true });
  // 局部变量 pkgJsonFile 用于当前步骤处理
  const pkgJsonFile = path.join(profileDirOf(home), 'package.json');
  // 局部变量 lockFile 用于当前步骤处理
  const lockFile = path.join(profileDirOf(home), 'pnpm-lock.yaml');
  // 局部变量 wsFile 用于当前步骤处理
  const wsFile = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
  // 局部变量 beforeFiles 用于当前步骤处理
  const beforeFiles = [pkgJsonFile, lockFile, wsFile];
  // 局部变量 snap 用于当前步骤处理
  const snap = snapshotFiles(beforeFiles);
  /** onTaskCancel 字段配置 */
  onTaskCancel(task, () => restoreSnapshot(snap));

  // 局部变量 beforeM 用于当前步骤处理
  const beforeM = readManifest(home) || { dependencies: {} };
  // 局部变量 beforeDeps 用于当前步骤处理
  const beforeDeps = new Set(Object.keys(beforeM.dependencies || {}));

  // 局部变量 tail 用于当前步骤处理
  const tail = ['add', cleanSpec];
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (opts.saveExact !== false) {
    tail.push('--save-exact');
  }
  /** isCancelled 函数的业务处理逻辑。
   */
  const isCancelled = () => task.status === 'cancelled';
  // 上游或文件系统响应对象，供后续处理使用
  let res: { code: number; output: string };
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    res = await runOfficialCli({ home: home, dshVersion: dshVersion, tailArgs: tail, task: task });
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    /** restoreSnapshot 字段配置 */
    restoreSnapshot(snap);
    return { ok: false, error: (e instanceof Error ? e.message : String(e)), outputTail: (e instanceof Error ? e.message : String(e)) };
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (isCancelled()) {
    /** restoreSnapshot 字段配置 */
    restoreSnapshot(snap);
    return { ok: false, code: 'cancelled', error: '任务已取消' };
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (res.code !== 0) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (isCancelled()) {
      /** restoreSnapshot 字段配置 */
      restoreSnapshot(snap);
    }
    // 局部变量 analysis 用于当前步骤处理
    const analysis = analyzePluginError(res.output);
    return { ok: false, code: analysis.kind, analysis, error: analysis.kind === 'incompatible-version' ? '插件声明的 DSH 版本范围与当前环境不兼容' : '安装失败，请查看任务输出日志', outputTail: res.output.slice(-3000) };
  }

  // 局部变量 afterM 用于当前步骤处理
  const afterM = readManifest(home) || { dependencies: {} };
  // 局部变量 newDeps 用于当前步骤处理
  const newDeps = Object.keys(afterM.dependencies || {}).filter((k) => !beforeDeps.has(k));
  // 局部变量 specName 用于当前步骤处理
  const specName = extractPackageName(cleanSpec);
  // 局部变量 targetNames 用于当前步骤处理
  const targetNames = Array.from(new Set([...newDeps, ...(specName && afterM.dependencies?.[specName] ? [specName] : [])]));
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (targetNames.length > 0) {
    // 局部变量 curBundles 用于当前步骤处理
    const curBundles = getBundles(afterM);
    // 局部变量 merged 用于当前步骤处理
    const merged = Array.from(new Set([...curBundles, ...targetNames]));
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (merged.length !== curBundles.length) {
      /** writeBundles 字段配置 */
      writeBundles(home, merged);
    }
  }
  return { ok: true };
};

/** removePluginsOnHome 函数的具名参数选项。 */
interface RemovePluginsOnHomeOptions {
  /** home 参数值 */
  home: string;
  /** dshVersion 参数值 */
  dshVersion: string;
  /** names 参数值 */
  names: string[];
  /** task 参数值 */
  task: Task;
}



/** 删除或移除指定的removePluginsOnHome目标项。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
export const removePluginsOnHome = async (params: RemovePluginsOnHomeOptions): Promise<{ succeeded: string[]; failed: { name: string; reason: string }[] }> => {
  // 从对象参数中解构业务入参
  const { home, dshVersion, names, task } = params;
  // 局部变量 succeeded 用于当前步骤处理
  const succeeded: string[] = [];
  // 局部变量 failed 用于当前步骤处理
  const failed: { name: string; reason: string }[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const name of names) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 cur 用于当前步骤处理
      const cur = getBundles(readManifest(home) || {});
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (cur.includes(name)) {
        /** writeBundles 字段配置 */
        writeBundles(home, cur.filter((b) => b !== name));
      }
      // 上游或文件系统响应对象，供后续处理使用
      const res = await runOfficialCli({ home: home, dshVersion: dshVersion, tailArgs: ['remove', name], task: task });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (res.code !== 0) {
        // 当前配置文件内容对象，供后续处理使用
        const m = readManifest(home);
        // 局部变量 stillDep 用于当前步骤处理
        const stillDep = Boolean(m?.dependencies && Object.prototype.hasOwnProperty.call(m.dependencies, name));
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (stillDep) {
          failed.push({ name, reason: `pnpm remove 退出码 ${res.code}` });
        }
        else {
          succeeded.push(name);
        }
      // 上方条件不满足时执行备选分支处理
      } else {
        succeeded.push(name);
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      failed.push({ name, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  return { succeeded, failed };
};

/** 写入或更新对应的setToggleBundles配置与数据。
 * @param home DSH 环境数据目录路径
 * @param changes changes 入参
 * @param protectedNames 服务端计算得到的受保护核心包名列表
 * @returns 处理结果
 */
export const setToggleBundles = (home: string, changes: { name: string; enabled: boolean; kind?: string }[], protectedNames: string[] = []): { rejected: string[] } => {
  // 当前配置文件内容对象，供后续处理使用
  const m = readManifest(home);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!m) {
    throw new HttpError(400, '该环境 profile 尚未初始化');
  }
  // 局部变量 rejected 用于当前步骤处理
  const rejected: string[] = [];
  // 局部变量 bundles 用于当前步骤处理
  let bundles = getBundles(m);
  // 局部变量 protectedSet 用于当前步骤处理
  const protectedSet = new Set([...protectedNames, ...FALLBACK_PROTECTED]);
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const ch of changes) {
    // 忽略结构无效的开关项，避免写入异常包名
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ch || typeof ch.name !== 'string' || !ch.name.trim()) {
      continue;
    }
    // 核心组件不可禁用：同时依据客户端 kind 与服务端保护集判定，不信任单一客户端字段
    // 控制分支处理说明
    /** if  字段配置 */
    if (ch.kind === 'core' || protectedSet.has(ch.name)) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!ch.enabled) {
        rejected.push(ch.name);
      }
      continue;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (ch.enabled) { if (!bundles.includes(ch.name)) {
      bundles.push(ch.name);
    } }
    else {
      bundles = bundles.filter((b) => b !== ch.name);
    }
  }
  /** writeBundles 字段配置 */
  writeBundles(home, bundles);
  return { rejected };
};

/** approveBuildScripts 函数的业务处理逻辑。
 * @param home DSH 环境数据目录路径
 * @param keys keys 入参
 */
export const approveBuildScripts = (home: string, keys: string[]): void => {
  // 局部变量 file 用于当前步骤处理
  const file = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
  // 局部变量 doc 用于当前步骤处理
  let doc: { allowBuilds?: Record<string, boolean> } & Record<string, unknown> = {};
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (fs.existsSync(file)) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { doc = YAML.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { doc = {}; }
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (typeof doc !== 'object' || Array.isArray(doc)) {
    doc = {};
  }
  // 条件满足时执行对应分支处理
  const existingBuilds = (doc.allowBuilds && typeof doc.allowBuilds === 'object' && !Array.isArray(doc.allowBuilds)) ? doc.allowBuilds : {};
// 汇总新的构建脚本允许表并回写 YAML 文档
const nextBuilds: Record<string, boolean> = { ...existingBuilds };
// 当前语句或控制分支的作用说明
for (const k of keys) {
  // 过滤非法包名后写入允许构建表
  // 控制分支处理说明
  /** if  字段配置 */
  if (typeof k === 'string' && k.trim() && !k.includes(':') && !k.includes('\n')) {
    nextBuilds[k.trim()] = true;
  }
}
doc.allowBuilds = nextBuilds;
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, YAML.stringify(doc), 'utf8');
};

/** addUserConfigOverrides 函数的业务处理逻辑。
 * @param home DSH 环境数据目录路径
 * @param overrides 用户覆盖配置项列表
 */
export const addUserConfigOverrides = (home: string, overrides: { id: string; config: Record<string, unknown> }[]): void => {
  // 局部变量 file 用于当前步骤处理
  const file = path.join(profileDirOf(home), 'cordis.patch.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 条目集合数组，供后续处理使用
  let items: Record<string, unknown>[] = [];
  // 局部变量 raw 用于当前步骤处理
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (raw.trim()) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 parsed 用于当前步骤处理
      const parsed = YAML.parse(raw);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (Array.isArray(parsed)) {
        items = parsed;
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { items = []; }
  }
  // 局部变量 targetIds 用于当前步骤处理
  const targetIds = new Set(overrides.map((o) => o.id));
  // 局部变量 kept 用于当前步骤处理
  const kept: Record<string, unknown>[] = items.filter((it) => !(it && typeof it.id === 'string' && targetIds.has(it.id)));
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const ov of overrides) {
    kept.push({ id: ov.id, config: ov.config });
  }
  fs.writeFileSync(file, YAML.stringify(kept), 'utf8');
};

/** 返回指定 DSH 版本受保护的核心 bundle 包名列表，供服务端禁用保护校验使用。
 * @param dshVersion 目标 DSH 版本号
 * @returns 受保护包名列表
 */
export const getProtectedBundleNames = async (dshVersion: string): Promise<string[]> => {
  // 局部变量 meta 用于当前步骤处理
  const meta = await loadOfficialMeta(dshVersion);
  return Array.from(new Set([...meta.protectedPlugins, ...FALLBACK_PROTECTED]));
};

/** applyStrategyOnHome 函数的具名参数选项。 */
interface ApplyStrategyOnHomeOptions {
  /** home 参数值 */
  home: string;
  /** targetDshVersion 参数值 */
  targetDshVersion: string;
  /** strategy 参数值 */
  strategy: 'disable' | 'replace' | 'keep' | 'exempt';
  /** task 参数值 */
  task: Task;
  /** exemptSpecs 参数值 */
  exemptSpecs?: string[];
}



/** applyStrategyOnHome 函数的业务处理逻辑。
 * @param params 函数具名参数选项对象
 * @returns 处理结果
 */
export const applyStrategyOnHome = async (params: ApplyStrategyOnHomeOptions): Promise<{ replaced: { name: string; from: string; to: string }[]; disabled: string[]; exempted: string[] }> => {
  // 从对象参数中解构业务入参
  const { home, targetDshVersion, strategy, task, exemptSpecs } = params;
  // 局部变量 report 用于当前步骤处理
  const report = { replaced: [] as { name: string; from: string; to: string }[], disabled: [] as string[], exempted: [] as string[] };
  // 返回或待写入的数据内容，供后续处理使用
  const data = await listPluginsForHome(home, targetDshVersion);
  // 局部变量 incompatible 用于当前步骤处理
  const incompatible = data.plugins.filter((p) => p.compat === 'incompatible');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (strategy === 'keep') {
    return report;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (strategy === 'exempt') {
    // 局部变量 set 用于当前步骤处理
    const set = new Set(exemptSpecs || incompatible.map((p) => `${p.name}@${p.version}`));
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const p of incompatible) {
      // 键名或索引标识，供后续处理使用
      const key = `${p.name}@${p.version}`;
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (set.has(key)) {
        /** setExemption 字段配置 */
        setExemption({ home: home, pkgVersionKey: key, dshVersions: [targetDshVersion], grant: true });
        report.exempted.push(p.name);
      }
    }
    return report;
  }

  // 局部变量 toDisable 用于当前步骤处理
  const toDisable: string[] = [];
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (strategy === 'replace') {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const p of incompatible) {
      /** appendTaskLog 字段配置 */
      appendTaskLog(task, `[manager] 尝试为 ${p.name}@${p.version} 寻找适配 DSH ${targetDshVersion} 的版本...`);
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 局部变量 candidate 用于当前步骤处理
        const candidate = await findCompatiblePluginVersion(p.name, targetDshVersion);
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (candidate) {
          // 调用返回的结果对象，供后续处理使用
          const r = await installPluginOnHome({ home: home, dshVersion: targetDshVersion, spec: `${p.name}@${candidate}`, task: task, opts: { saveExact: true } });
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (r.ok) {
            report.replaced.push({ name: p.name, from: p.version, to: candidate });
            continue;
          }
          /** appendTaskLog 字段配置 */
          appendTaskLog(task, `[manager] 安装替代版本 ${p.name}@${candidate} 失败，将暂时禁用`);
        }
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch (e) {
        /** appendTaskLog 字段配置 */
        appendTaskLog(task, `[manager] 查询 ${p.name} 兼容版本异常: ${(e instanceof Error ? e.message : String(e))}`);
      }
      toDisable.push(p.name);
    }
  // 上方条件不满足时执行备选分支处理
  } else {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const p of incompatible) {
      toDisable.push(p.name);
    }
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (toDisable.length > 0) {
    // 局部变量 cur 用于当前步骤处理
    const cur = getBundles(readManifest(home) || {});
    /** writeBundles 字段配置 */
    writeBundles(home, cur.filter((b) => !toDisable.includes(b)));
    report.disabled = toDisable;
    /** atomicWriteJson 字段配置 */
    atomicWriteJson(path.join(home, '.disabled-incompatible.json'), {
      targetDshVersion,
      // 配置对象字段项
      /** at 字段配置 */
      at: new Date().toISOString(),
      // 配置对象字段项
      /** packages 字段配置 */
      packages: toDisable,
    });
  }
  return report;
};
