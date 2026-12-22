// 插件管理：封装官方 CLI 安装卸载、启用开关、兼容性判定、版本豁免与补丁合并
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

export interface ProfileManifest {
  dependencies?: Record<string, string>;
  dsh?: {
    profile?: {
      bundles?: string[];
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export const getBundles = (m: ProfileManifest): string[] => {
  const b = m?.dsh?.profile?.bundles;
  return Array.isArray(b) ? b.filter((x): x is string => typeof x === 'string') : [];
};

export const readManifest = (home: string): ProfileManifest | null => {
  const file = path.join(profileDirOf(home), 'package.json');
  if (!fs.existsSync(file)) {
    return null;
  }
  return readJsonSafe<ProfileManifest>(file, { dependencies: {} });
};

export const writeManifest = (home: string, m: ProfileManifest): void => {
  atomicWriteJson(path.join(profileDirOf(home), 'package.json'), m);
};

export const writeBundles = (home: string, bundles: string[]): void => {
  const m = readManifest(home) || { dependencies: {} };
  m.dsh = m.dsh || {};
  m.dsh.profile = m.dsh.profile || {};
  m.dsh.profile.bundles = Array.from(new Set(bundles));
  writeManifest(home, m);
};

export const extractPackageName = (spec: string): string | null => {
  const s = String(spec || '').trim();
  if (!s || /\s/.test(s)) {
    return null;
  }
  if (s.startsWith('@')) {
    const m = s.match(/^(@[a-zA-Z0-9._~-]+\/[a-zA-Z0-9._~-]+)(?:@(.+))?$/);
    return m ? m[1] : null;
  }
  if (/^(https?:|git|github:|file:|link:)/i.test(s)) {
    return null;
  }
  const idx = s.indexOf('@');
  const name = idx === -1 ? s : s.slice(0, idx);
  return /^[a-zA-Z0-9._~-]+$/.test(name) ? name : null;
};

export const analyzePluginError = (output: string): { kind: string; pendingBuilds?: string[] } => {
  const text = output || '';
  if (/incompatible[- ]version|incompatible with .*dsh|版本不兼容|engines\.dsh/i.test(text) && /refus|reject|denied|incompatib|不支持|不兼容/i.test(text)) {
    return { kind: 'incompatible-version' };
  }
  if (/Ignored build scripts|ERR_PNPM_IGNORED_BUILDS|ignored builds|build scripts.*not been run/i.test(text)) {
    const pkgs = new Set<string>();
    const colonMatch = text.match(/Ignored build scripts:\s*([^\n]+)/i);
    if (colonMatch) {
      for (const part of colonMatch[1].split(/[,，]/)) {
        const p = part.trim().replace(/["'`]/g, '');
        if (extractPackageName(p) && !p.includes('/')) {
          pkgs.add(p);
        }
        else if (p.startsWith('@') && extractPackageName(p)) {
          pkgs.add(p);
        }
      }
    }
    const re = /["']((?:@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._-]+)?)["']/g;
    for (const line of text.split('\n')) {
      if (!/allowBuilds|onlyBuiltDependencies|Ignored build/i.test(line)) {
        continue;
      }
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        const candidate = m[1];
        if (extractPackageName(candidate)) {
          pkgs.add(candidate);
        }
      }
    }
    return { kind: 'pending-builds', pendingBuilds: Array.from(pkgs) };
  }
  return { kind: 'other' };
};

export const readExemptions = (home: string): Record<string, string[]> => {
  const raw = readJsonSafe<Record<string, unknown>>(path.join(profileDirOf(home), 'compatibility.json'), {});
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (Array.isArray(v)) {
      out[k] = v.filter((x): x is string => typeof x === 'string');
    }
  }
  return out;
};

interface SetExemptionOptions {
  home: string;
  pkgVersionKey: string;
  dshVersions: string[];
  grant: boolean;
}

export const setExemption = (params: SetExemptionOptions): Record<string, string[]> => {
  const { home, pkgVersionKey, dshVersions, grant } = params;
  const all = readExemptions(home);
  const cur = new Set(all[pkgVersionKey] || []);
  for (const v of dshVersions) {
    if (grant) {
      cur.add(v);
    } else {
      cur.delete(v);
    }
  }
  if (cur.size > 0) {
    all[pkgVersionKey] = Array.from(cur);
  }
  else {
    delete all[pkgVersionKey];
  }
  atomicWriteJson(path.join(profileDirOf(home), 'compatibility.json'), all);
  return all;
};

const FALLBACK_PROTECTED = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-app-boot']);
const officialCache = new Map<string, Promise<{ optionals: string[]; protectedPlugins: string[] }>>();

const loadOfficialMeta = async (dshVersion: string): Promise<{ optionals: string[]; protectedPlugins: string[] }> => {
  if (officialCache.has(dshVersion)) {
    return officialCache.get(dshVersion)!;
  }
  const p = (async () => {
    try {
      const req = createRequire(path.join(dshPkgDir(dshVersion), 'package.json'));
      let mainPath: string;
      try { mainPath = req.resolve('@deepseek-ai/dsh-official-bundles'); }
      catch { mainPath = path.join(dshPkgDir(dshVersion), 'node_modules', '@deepseek-ai', 'dsh-official-bundles', 'package.json'); }
      let mod: { OPTIONAL_BUNDLES?: unknown; PROTECTED_PLUGINS?: unknown };
      try {
        mod = req('@deepseek-ai/dsh-official-bundles');
      } catch {
        mod = await import(/* rspackIgnore: true */ pathToFileURL(mainPath).href);
      }
      const optionals = Array.isArray(mod.OPTIONAL_BUNDLES) ? mod.OPTIONAL_BUNDLES.filter((x: unknown): x is string => typeof x === 'string') : [];
      const protectedPlugins = Array.isArray(mod.PROTECTED_PLUGINS) ? mod.PROTECTED_PLUGINS.filter((x: unknown): x is string => typeof x === 'string') : [];
      return { optionals, protectedPlugins };
    } catch {
      return { optionals: [], protectedPlugins: Array.from(FALLBACK_PROTECTED) };
    }
  })();
  officialCache.set(dshVersion, p);
  return p;
};

/** 已安装包 package.json 中的业务字段结构 */
interface PackageJsonInfo extends PkgMetaLike {
  /** 包版本号 */
  version?: string;
  /** 包简介 */
  description?: string;
}

const readPkgJsonAt = (file: string): PackageJsonInfo | null => {
  return readJsonSafe<PackageJsonInfo | null>(file, null);
};

const resolveOptionalVersion = (dshVersion: string, name: string): string => {
  try {
    const req = createRequire(path.join(dshPkgDir(dshVersion), 'package.json'));
    const p = req.resolve(`${name}/package.json`);
    const j = readPkgJsonAt(p);
    if (j?.version) {
      return j.version;
    }
  } catch { }
  const direct = path.join(dshPkgDir(dshVersion), 'node_modules', name, 'package.json');
  return readPkgJsonAt(direct)?.version || '内置';
};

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

export const listPluginsForHome = async (home: string, dshVersion: string) => {
  const m = readManifest(home);
  if (!m) {
    return { initialized: false, plugins: [] as PluginListItem[], optionals: [] as PluginListItem[], core: [] as PluginListItem[] };
  }
  const deps = m.dependencies || {};
  const bundles = getBundles(m);
  const exemptions = readExemptions(home);
  const meta = await loadOfficialMeta(dshVersion);

  const plugins: PluginListItem[] = [];
  for (const [name, spec] of Object.entries(deps)) {
    const pj = readPkgJsonAt(path.join(profileDirOf(home), 'node_modules', name, 'package.json'));
    const isBundle = Boolean(pj?.dsh?.bundle || pj?.dsh?.bundlePatch);
    if (!bundles.includes(name) && !isBundle && !pj?.dsh?.client) {
      continue;
    }
    const version = pj?.version || String(spec).replace(/^[\^~]/, '');
    const c = classifyCompat(dshVersion, pj || {}, exemptions[`${name}@${version}`]);
    plugins.push({
      name,
      version,
      spec,
      enabled: bundles.includes(name),
      kind: 'third-party',
      compat: c.status,
      requirement: c.requirement,
      hasBundle: isBundle,
      protected: false,
      exemptions: exemptions[`${name}@${version}`] || [],
      allExemptionsForPackage: Object.entries(exemptions).filter(([k]) => k.startsWith(`${name}@`)).map(([k, v]) => ({ key: k, versions: v })),
      hasPendingBuildsHint: false,
    });
  }
  plugins.sort((a, b) => a.name.localeCompare(b.name));

  const thirdPartyNames = new Set(plugins.map((p) => p.name));
  const optionals: PluginListItem[] = [];
  for (const name of meta.optionals) {
    if (thirdPartyNames.has(name)) {
      continue;
    }
    const pj = readPkgJsonAt(path.join(dshPkgDir(dshVersion), 'node_modules', name, 'package.json'));
    optionals.push({
      name,
      version: resolveOptionalVersion(dshVersion, name),
      description: pj?.description || '',
      enabled: bundles.includes(name),
      kind: 'official-optional',
      compat: 'compatible' as CompatStatus,
      protected: false,
    });
  }
  optionals.sort((a, b) => a.name.localeCompare(b.name));

  const listed = new Set([...thirdPartyNames, ...optionals.map((o) => o.name)]);
  const protectedSet = new Set([...meta.protectedPlugins, ...FALLBACK_PROTECTED]);
  const core: PluginListItem[] = bundles
    .filter((b) => !listed.has(b))
    .map((name) => ({ name, version: dshVersion, enabled: true, kind: 'core', protected: true }));

  return { initialized: true, plugins, optionals, core, protectedSet: Array.from(protectedSet) };
};

const pnpmTailArgs = (): string[] => {
  return [`--registry=${effectiveRegistry()}`, `--store-dir=${paths.pnpmStoreDir}`];
};

interface RunOfficialCliOptions {
  home: string;
  dshVersion: string;
  tailArgs: string[];
  task: Task;
}

const runOfficialCli = async (params: RunOfficialCliOptions): Promise<{ code: number; output: string }> => {
  const { home, dshVersion, tailArgs, task } = params;
  const entry = dshEntryJs(dshVersion);
  if (!fs.existsSync(entry)) {
    throw new HttpError(400, `DSH 程序不存在: ${entry}`);
  }
  const args = [entry, 'plugin', '--profile', 'web', ...tailArgs, ...pnpmTailArgs()];
  appendTaskLog(task, `> node ${args.join(' ')}`);
  const lines: string[] = [];
  const code = await runCommand({ task: task, cmd: process.execPath, args: args, opts: {
    env: {
      ...process.env,
      DSH_HOME: home,
      NPM_CONFIG_REGISTRY: effectiveRegistry(),
      npm_config_registry: effectiveRegistry(),
      PATH: `${path.dirname(entry)}:${process.env.PATH || ''}`,
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
      PUPPETEER_SKIP_BROWSER_DOWNLOAD: 'true',
    },
    onLine: (l) => {
      lines.push(l);
      // 仅保留尾部输出，避免长时间安装任务的日志数组无限膨胀占用内存
      if (lines.length > 4000) {
        lines.splice(0, lines.length - 3000);
      }
    },
  } });
  return { code, output: lines.join('\n') };
};

const snapshotFiles = (files: string[]): Map<string, string | null> => {
  const map = new Map<string, string | null>();
  for (const f of files) {
    try { map.set(f, fs.readFileSync(f, 'utf8')); } catch { map.set(f, null); }
  }
  return map;
};

const restoreSnapshot = (snap: Map<string, string | null>): void => {
  for (const [f, content] of snap) {
    try {
      if (content === null) {
        fs.rmSync(f, { force: true });
      }
      else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content, 'utf8'); }
    } catch { }
  }
};

export interface InstallOutcome {
  ok: boolean;
  code?: string;
  error?: string;
  analysis?: { kind: string; pendingBuilds?: string[] };
  outputTail?: string;
}

interface InstallPluginOnHomeOptions {
  home: string;
  dshVersion: string;
  spec: string;
  task: Task;
  opts?: { saveExact?: boolean };
}

export const installPluginOnHome = async (params: InstallPluginOnHomeOptions): Promise<InstallOutcome> => {
  const { home, dshVersion, spec, task, opts = {} } = params;
  const cleanSpec = String(spec || '').trim();
  if (!cleanSpec || cleanSpec.startsWith('-') || /\s/.test(cleanSpec) || cleanSpec.length > 300) {
    return { ok: false, error: `非法安装参数: ${spec}` };
  }
  fs.mkdirSync(profileDirOf(home), { recursive: true });
  const pkgJsonFile = path.join(profileDirOf(home), 'package.json');
  const lockFile = path.join(profileDirOf(home), 'pnpm-lock.yaml');
  const wsFile = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
  const beforeFiles = [pkgJsonFile, lockFile, wsFile];
  const snap = snapshotFiles(beforeFiles);
  onTaskCancel(task, () => restoreSnapshot(snap));

  const beforeM = readManifest(home) || { dependencies: {} };
  const beforeDeps = new Set(Object.keys(beforeM.dependencies || {}));

  const tail = ['add', cleanSpec];
  if (opts.saveExact !== false) {
    tail.push('--save-exact');
  }
  const isCancelled = () => task.status === 'cancelled';
  let res: { code: number; output: string };
  try {
    res = await runOfficialCli({ home: home, dshVersion: dshVersion, tailArgs: tail, task: task });
  } catch (e) {
    restoreSnapshot(snap);
    return { ok: false, error: (e instanceof Error ? e.message : String(e)), outputTail: (e instanceof Error ? e.message : String(e)) };
  }
  if (isCancelled()) {
    restoreSnapshot(snap);
    return { ok: false, code: 'cancelled', error: '任务已取消' };
  }
  if (res.code !== 0) {
    if (isCancelled()) {
      restoreSnapshot(snap);
    }
    const analysis = analyzePluginError(res.output);
    return { ok: false, code: analysis.kind, analysis, error: analysis.kind === 'incompatible-version' ? '插件声明的 DSH 版本范围与当前环境不兼容' : '安装失败，请查看任务输出日志', outputTail: res.output.slice(-3000) };
  }

  const afterM = readManifest(home) || { dependencies: {} };
  const newDeps = Object.keys(afterM.dependencies || {}).filter((k) => !beforeDeps.has(k));
  const specName = extractPackageName(cleanSpec);
  const targetNames = Array.from(new Set([...newDeps, ...(specName && afterM.dependencies?.[specName] ? [specName] : [])]));
  if (targetNames.length > 0) {
    const curBundles = getBundles(afterM);
    const merged = Array.from(new Set([...curBundles, ...targetNames]));
    if (merged.length !== curBundles.length) {
      writeBundles(home, merged);
    }
  }
  return { ok: true };
};

interface RemovePluginsOnHomeOptions {
  home: string;
  dshVersion: string;
  names: string[];
  task: Task;
}

export const removePluginsOnHome = async (params: RemovePluginsOnHomeOptions): Promise<{ succeeded: string[]; failed: { name: string; reason: string }[] }> => {
  const { home, dshVersion, names, task } = params;
  const succeeded: string[] = [];
  const failed: { name: string; reason: string }[] = [];
  for (const name of names) {
    try {
      const cur = getBundles(readManifest(home) || {});
      const wasEnabled = cur.includes(name);
      if (wasEnabled) {
        writeBundles(home, cur.filter((b) => b !== name));
      }
      const res = await runOfficialCli({ home: home, dshVersion: dshVersion, tailArgs: ['remove', name], task: task });
      if (res.code !== 0) {
        const m = readManifest(home);
        const stillDep = Boolean(m?.dependencies && Object.prototype.hasOwnProperty.call(m.dependencies, name));
        if (stillDep) {
          // 卸载失败且依赖仍存在时恢复原启用状态，避免插件被意外停用
          if (wasEnabled && m) {
            writeBundles(home, Array.from(new Set([...getBundles(m), name])));
          }
          failed.push({ name, reason: `pnpm remove 退出码 ${res.code}` });
        }
        else {
          succeeded.push(name);
        }
      } else {
        succeeded.push(name);
      }
    } catch (e) {
      failed.push({ name, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  return { succeeded, failed };
};

export const setToggleBundles = (home: string, changes: { name: string; enabled: boolean; kind?: string }[], protectedNames: string[] = []): { rejected: string[] } => {
  const m = readManifest(home);
  if (!m) {
    throw new HttpError(400, '该环境 profile 尚未初始化');
  }
  const rejected: string[] = [];
  let bundles = getBundles(m);
  const protectedSet = new Set([...protectedNames, ...FALLBACK_PROTECTED]);
  for (const ch of changes) {
    // 忽略结构无效的开关项，避免写入异常包名
    if (!ch || typeof ch.name !== 'string' || !ch.name.trim()) {
      continue;
    }
    // 核心组件不可禁用：同时依据客户端 kind 与服务端保护集判定，不信任单一客户端字段
    if (ch.kind === 'core' || protectedSet.has(ch.name)) {
      if (!ch.enabled) {
        rejected.push(ch.name);
      }
      continue;
    }
    if (ch.enabled) {
      if (!bundles.includes(ch.name)) {
        bundles.push(ch.name);
      }
    } else {
      bundles = bundles.filter((b) => b !== ch.name);
    }
  }
  writeBundles(home, bundles);
  return { rejected };
};

export const approveBuildScripts = (home: string, keys: string[]): void => {
  const file = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
  let doc: { allowBuilds?: Record<string, boolean> } & Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try { doc = YAML.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { doc = {}; }
  }
  if (typeof doc !== 'object' || Array.isArray(doc)) {
    doc = {};
  }
  const existingBuilds = (doc.allowBuilds && typeof doc.allowBuilds === 'object' && !Array.isArray(doc.allowBuilds)) ? doc.allowBuilds : {};
// 汇总新的构建脚本允许表并回写 YAML 文档
const nextBuilds: Record<string, boolean> = { ...existingBuilds };
for (const k of keys) {
  // 过滤非法包名后写入允许构建表
  if (typeof k === 'string' && k.trim() && !k.includes(':') && !k.includes('\n')) {
    nextBuilds[k.trim()] = true;
  }
}
doc.allowBuilds = nextBuilds;
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, YAML.stringify(doc), 'utf8');
};

export const addUserConfigOverrides = (home: string, overrides: { id: string; config: Record<string, unknown> }[]): void => {
  const file = path.join(profileDirOf(home), 'cordis.patch.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let items: Record<string, unknown>[] = [];
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (raw.trim()) {
    try {
      const parsed = YAML.parse(raw);
      if (Array.isArray(parsed)) {
        items = parsed;
      }
    } catch { items = []; }
  }
  const targetIds = new Set(overrides.map((o) => o.id));
  const kept: Record<string, unknown>[] = items.filter((it) => !(it && typeof it.id === 'string' && targetIds.has(it.id)));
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
  const meta = await loadOfficialMeta(dshVersion);
  return Array.from(new Set([...meta.protectedPlugins, ...FALLBACK_PROTECTED]));
};

interface ApplyStrategyOnHomeOptions {
  home: string;
  targetDshVersion: string;
  strategy: 'disable' | 'replace' | 'keep' | 'exempt';
  task: Task;
  exemptSpecs?: string[];
}

export const applyStrategyOnHome = async (params: ApplyStrategyOnHomeOptions): Promise<{ replaced: { name: string; from: string; to: string }[]; disabled: string[]; exempted: string[] }> => {
  const { home, targetDshVersion, strategy, task, exemptSpecs } = params;
  const report = { replaced: [] as { name: string; from: string; to: string }[], disabled: [] as string[], exempted: [] as string[] };
  const data = await listPluginsForHome(home, targetDshVersion);
  const incompatible = data.plugins.filter((p) => p.compat === 'incompatible');
  if (strategy === 'keep') {
    return report;
  }

  if (strategy === 'exempt') {
    const set = new Set(exemptSpecs || incompatible.map((p) => `${p.name}@${p.version}`));
    for (const p of incompatible) {
      const key = `${p.name}@${p.version}`;
      if (set.has(key)) {
        setExemption({ home: home, pkgVersionKey: key, dshVersions: [targetDshVersion], grant: true });
        report.exempted.push(p.name);
      }
    }
    return report;
  }

  const toDisable: string[] = [];
  if (strategy === 'replace') {
    for (const p of incompatible) {
      appendTaskLog(task, `[manager] 尝试为 ${p.name}@${p.version} 寻找适配 DSH ${targetDshVersion} 的版本...`);
      try {
        const candidate = await findCompatiblePluginVersion(p.name, targetDshVersion);
        if (candidate) {
          const r = await installPluginOnHome({ home: home, dshVersion: targetDshVersion, spec: `${p.name}@${candidate}`, task: task, opts: { saveExact: true } });
          if (r.ok) {
            report.replaced.push({ name: p.name, from: p.version, to: candidate });
            continue;
          }
          appendTaskLog(task, `[manager] 安装替代版本 ${p.name}@${candidate} 失败，将暂时禁用`);
        }
      } catch (e) {
        appendTaskLog(task, `[manager] 查询 ${p.name} 兼容版本异常: ${(e instanceof Error ? e.message : String(e))}`);
      }
      toDisable.push(p.name);
    }
  } else {
    for (const p of incompatible) {
      toDisable.push(p.name);
    }
  }

  if (toDisable.length > 0) {
    const cur = getBundles(readManifest(home) || {});
    writeBundles(home, cur.filter((b) => !toDisable.includes(b)));
    report.disabled = toDisable;
    atomicWriteJson(path.join(home, '.disabled-incompatible.json'), {
      targetDshVersion,
      at: new Date().toISOString(),
      packages: toDisable,
    });
  }
  return report;
};
