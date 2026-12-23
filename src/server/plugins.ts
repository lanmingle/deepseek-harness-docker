// 插件管理：封装官方 CLI 安装卸载、启用开关、兼容性判定、版本豁免与补丁合并
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import semver from 'semver';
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

/** 读取环境 profile 的 package.json。
 * 文件不存在返回 null；文件存在但读取或 JSON 解析失败时抛出 400，绝不返回空 dependencies 覆盖原清单。
 * @param home 环境目录
 * @returns 解析后的清单对象或 null
 */
export const readManifest = (home: string): ProfileManifest | null => {
  const file = path.join(profileDirOf(home), 'package.json');
  if (!fs.existsSync(file)) {
    return null;
  }
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    throw new HttpError(400, '该环境 profile 的 package.json 格式损坏，已拒绝覆盖，请先修复或从备份恢复');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, '该环境 profile 的 package.json 格式损坏，已拒绝覆盖，请先修复或从备份恢复');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, '该环境 profile 的 package.json 格式损坏，已拒绝覆盖，请先修复或从备份恢复');
  }
  return parsed as ProfileManifest;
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

const stripBoxLine = (line: string): string => {
  return line
    .replace(/\u00a0/g, ' ')
    .replace(/[│┃]/g, ' ')
    .replace(/[╭╮╰╯─━═]/g, ' ')
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '');
};

const isBoxedRawLine = (line: string): boolean => {
  return /[│┃]/.test(line) || /^\s*\|.*\|\s*$/.test(line);
};

/** 规范化 Ignored build scripts 输出中的单个候选包名，剥离引号、句尾标点与附带说明。
 * @param raw 原始片段
 * @returns 规范化后的包名或 null
 */
const normalizePendingPkgToken = (raw: string): string | null => {
  let s = String(raw || '').trim();
  s = s.replace(/^["'`]+/, '').replace(/["'`]+$/, '');
  if (!s) {
    return null;
  }
  // 截断附着的中文或全角说明文本
  s = s.replace(/[\u3000-\u303f\uff00-\uffef\u4e00-\u9fff].*$/u, '');
  s = s.replace(/[.。;；,，、:：!！?？]+$/g, '');
  if (!s) {
    return null;
  }
  const name = extractPackageName(s);
  if (!name || name.startsWith('-')) {
    return null;
  }
  return name;
};

const trimInstructionTail = (segment: string): string => {
  return segment.replace(/(?:[.。;；!！]\s*|\s{2,})(?:Run\b|To approve\b|Use\b|Hint\b|pnpm\b|运行|执行|请).*$/i, '');
};

/** 分析插件安装输出，识别版本不兼容与待审批构建脚本。
 * @param output CLI 输出文本
 * @returns 分析结果，kind 为 incompatible-version、pending-builds 或 other
 */
export const analyzePluginError = (output: string): { kind: string; pendingBuilds?: string[] } => {
  const text = output || '';
  if (/incompatible[- ]version|incompatible with .*dsh|版本不兼容|engines\.dsh/i.test(text) && /refus|reject|denied|incompatib|不支持|不兼容/i.test(text)) {
    return { kind: 'incompatible-version' };
  }
  if (/Ignored build scripts|ERR_PNPM_IGNORED_BUILDS|ignored builds|build scripts.*not been run/i.test(text)) {
    const pkgs = new Set<string>();
    const lines = text.replace(/\r/g, '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const cleaned = stripBoxLine(lines[i]);
      const header = cleaned.match(/Ignored build scripts\s*[:：]\s*(.*)$/i);
      if (!header) {
        continue;
      }
      const segments: string[] = [];
      const inline = trimInstructionTail(header[1] || '').trim();
      if (inline) {
        segments.push(inline);
      }
      // 收集后续缩进或位于边框内的续行，遇到空行/非缩进行/操作说明行即停止
      for (let j = i + 1; j < lines.length; j++) {
        const rawNext = lines[j];
        if (!rawNext.trim()) {
          break;
        }
        const boxed = isBoxedRawLine(rawNext);
        if (!boxed && !/^\s+\S/.test(rawNext)) {
          break;
        }
        const nextContent = stripBoxLine(rawNext).trim();
        if (!nextContent) {
          break;
        }
        if (/^(?:Run\b|To approve\b|Use\b|Hint\b|pnpm\b|运行|执行|请)/i.test(nextContent)) {
          break;
        }
        if (/ignored build scripts/i.test(nextContent)) {
          break;
        }
        segments.push(trimInstructionTail(nextContent).trim());
      }
      for (const seg of segments) {
        if (!seg) {
          continue;
        }
        for (const part of seg.split(/[,，]+/)) {
          for (const token of part.split(/\s+/)) {
            const name = normalizePendingPkgToken(token);
            if (name) {
              pkgs.add(name);
            }
          }
        }
      }
    }
    const re = /["']((?:@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._-]+)?)["']/g;
    for (const line of lines) {
      if (!/allowBuilds|onlyBuiltDependencies|Ignored build/i.test(line)) {
        continue;
      }
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(line)) !== null) {
        const name = normalizePendingPkgToken(m[1]);
        if (name) {
          pkgs.add(name);
        }
      }
    }
    return { kind: 'pending-builds', pendingBuilds: Array.from(pkgs) };
  }
  return { kind: 'other' };
};

const RESERVED_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const readExemptions = (home: string): Record<string, string[]> => {
  const raw = readJsonSafe<Record<string, unknown>>(path.join(profileDirOf(home), 'compatibility.json'), {});
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (RESERVED_OBJECT_KEYS.has(k)) {
      continue;
    }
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

const validateExemptionKey = (raw: string): { name: string; version: string } => {
  const key = typeof raw === 'string' ? raw : '';
  if (!key || /[\s\u0000-\u001f\u007f]/.test(key) || key.length > 500) {
    throw new HttpError(400, '豁免键必须是非空且不含空白或控制字符的「包名@精确版本」');
  }
  const at = key.lastIndexOf('@');
  if (at <= 0) {
    throw new HttpError(400, '豁免键必须包含精确版本号，格式为「包名@精确版本」');
  }
  const name = key.slice(0, at);
  const version = key.slice(at + 1);
  if (RESERVED_OBJECT_KEYS.has(key) || RESERVED_OBJECT_KEYS.has(name) || extractPackageName(name) !== name) {
    throw new HttpError(400, `非法豁免键包名: ${name}`);
  }
  if (!semver.valid(version)) {
    throw new HttpError(400, `豁免键必须使用精确版本号: ${version || '(空)'}`);
  }
  return { name, version };
};

const validateDshVersions = (dshVersions: string[]): string[] => {
  const list = Array.isArray(dshVersions) ? dshVersions : [];
  const out: string[] = [];
  for (const raw of list) {
    const v = typeof raw === 'string' ? raw.trim() : '';
    if (!v) {
      continue;
    }
    if (/[\s\u0000-\u001f\u007f]/.test(v) || v.length > 128 || (!semver.valid(v) && !/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(v))) {
      throw new HttpError(400, `非法的 DSH 版本号: ${v}`);
    }
    if (!out.includes(v)) {
      out.push(v);
    }
  }
  if (out.length === 0) {
    throw new HttpError(400, '至少需要提供一个有效的 DSH 版本号');
  }
  return out;
};

export const setExemption = (params: SetExemptionOptions): Record<string, string[]> => {
  const { home, pkgVersionKey, dshVersions, grant } = params;
  validateExemptionKey(pkgVersionKey);
  const versions = validateDshVersions(dshVersions);
  const all = readExemptions(home);
  const cur = new Set(all[pkgVersionKey] || []);
  for (const v of versions) {
    if (grant) {
      cur.add(v);
    } else {
      cur.delete(v);
    }
  }
  if (cur.size > 0) {
    all[pkgVersionKey] = Array.from(cur);
  } else {
    delete all[pkgVersionKey];
  }
  atomicWriteJson(path.join(profileDirOf(home), 'compatibility.json'), all);
  return all;
};

const FALLBACK_PROTECTED = new Set(['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-app-boot']);

interface OfficialMeta {
  optionals: string[];
  protectedPlugins: string[];
}

// 仅缓存成功解析结果，失败兜底结果不长期缓存以便程序目录恢复后可重试
const officialCache = new Map<string, Promise<OfficialMeta>>();

const pickExportEntry = (exportsField: unknown): string | null => {
  if (typeof exportsField === 'string') {
    return exportsField;
  }
  if (!exportsField || typeof exportsField !== 'object' || Array.isArray(exportsField)) {
    return null;
  }
  const obj = exportsField as Record<string, unknown>;
  const preferredKeys = ['.', 'import', 'node', 'default', 'require'];
  for (const key of preferredKeys) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      const found = pickExportEntry(obj[key]);
      if (found) {
        return found;
      }
    }
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key === './package.json') {
      continue;
    }
    const found = pickExportEntry(value);
    if (found) {
      return found;
    }
  }
  return null;
};

const resolveOfficialEntryFromPkg = (dshVersion: string): string | null => {
  try {
    const pkgRoot = path.join(dshPkgDir(dshVersion), 'node_modules', '@deepseek-ai', 'dsh-official-bundles');
    const pkg = readJsonSafe<{ main?: unknown; module?: unknown; exports?: unknown }>(path.join(pkgRoot, 'package.json'), {});
    const candidates: string[] = [];
    if (typeof pkg.main === 'string' && pkg.main.trim()) {
      candidates.push(pkg.main);
    }
    const exportEntry = pickExportEntry(pkg.exports);
    if (exportEntry) {
      candidates.push(exportEntry);
    }
    if (typeof pkg.module === 'string' && pkg.module.trim()) {
      candidates.push(pkg.module);
    }
    for (const rel of ['index.js', 'index.mjs', 'index.cjs', 'dist/index.js', 'dist/index.mjs', 'lib/index.js']) {
      candidates.push(rel);
    }
    for (const rel of candidates) {
      const resolved = path.resolve(pkgRoot, rel);
      try {
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          continue;
        }
      } catch {
        continue;
      }
      if (path.basename(resolved) === 'package.json' || /\.json$/i.test(resolved)) {
        continue;
      }
      return resolved;
    }
  } catch { }
  return null;
};

const asStringArray = (v: unknown): string[] | null => {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
};

const parseOfficialMetaModule = (mod: unknown): OfficialMeta | null => {
  if (!mod || (typeof mod !== 'object' && typeof mod !== 'function')) {
    return null;
  }
  const root = mod as Record<string, unknown>;
  const candidates: Record<string, unknown>[] = [];
  const def = root.default;
  if (def && typeof def === 'object') {
    candidates.push(def as Record<string, unknown>);
  }
  candidates.push(root);
  let optionals: string[] | null = null;
  let protectedPlugins: string[] | null = null;
  for (const c of candidates) {
    if (!optionals) {
      optionals = asStringArray(c.OPTIONAL_BUNDLES);
    }
    if (!protectedPlugins) {
      protectedPlugins = asStringArray(c.PROTECTED_PLUGINS);
    }
  }
  if (!optionals && !protectedPlugins) {
    return null;
  }
  return { optionals: optionals || [], protectedPlugins: protectedPlugins || [] };
};

const loadOfficialMeta = async (dshVersion: string): Promise<OfficialMeta> => {
  const cached = officialCache.get(dshVersion);
  if (cached) {
    return cached;
  }
  const fallback: OfficialMeta = { optionals: [], protectedPlugins: Array.from(FALLBACK_PROTECTED) };
  try {
    const req = createRequire(path.join(dshPkgDir(dshVersion), 'package.json'));
    let mainPath: string | null = null;
    try {
      const resolved = req.resolve('@deepseek-ai/dsh-official-bundles');
      if (path.basename(resolved) !== 'package.json') {
        mainPath = resolved;
      }
    } catch { }
    if (!mainPath) {
      mainPath = resolveOfficialEntryFromPkg(dshVersion);
    }
    if (!mainPath) {
      return fallback;
    }
    let mod: unknown;
    try {
      mod = req('@deepseek-ai/dsh-official-bundles');
    } catch {
      mod = await import(/* rspackIgnore: true */ pathToFileURL(mainPath).href);
    }
    const parsed = parseOfficialMetaModule(mod);
    if (!parsed) {
      return fallback;
    }
    const success = Promise.resolve(parsed);
    officialCache.set(dshVersion, success);
    return parsed;
  } catch {
    return fallback;
  }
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
  /** 依赖目录缺失或 package.json 损坏时标记，供前端提示 */
  missing?: boolean;
}

export const listPluginsForHome = async (home: string, dshVersion: string) => {
  const m = readManifest(home);
  if (!m) {
    return { initialized: false, plugins: [] as PluginListItem[], optionals: [] as PluginListItem[], core: [] as PluginListItem[], protectedSet: [] as string[] };
  }
  const deps = m.dependencies || {};
  const bundles = getBundles(m);
  const exemptions = readExemptions(home);
  const meta = await loadOfficialMeta(dshVersion);

  const plugins: PluginListItem[] = [];
  for (const [name, spec] of Object.entries(deps)) {
    const pj = readPkgJsonAt(path.join(profileDirOf(home), 'node_modules', name, 'package.json'));
    const isBundle = Boolean(pj?.dsh?.bundle || pj?.dsh?.bundlePatch);
    // 正常读取到 package.json 时才按 bundle/client 过滤普通依赖；缺失项必须展示以便排查与卸载
    if (pj && !bundles.includes(name) && !isBundle && !pj.dsh?.client) {
      continue;
    }
    const version = pj?.version || String(spec ?? '').replace(/^[\^~]/, '');
    const exemptionKey = `${name}@${version}`;
    const c = pj ? classifyCompat(dshVersion, pj, exemptions[exemptionKey]) : classifyCompat(dshVersion, {});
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
      exemptions: exemptions[exemptionKey] || [],
      allExemptionsForPackage: Object.entries(exemptions).filter(([k]) => k.startsWith(`${name}@`)).map(([k, v]) => ({ key: k, versions: v })),
      hasPendingBuildsHint: false,
      description: pj?.description || '',
      missing: pj ? undefined : true,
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
    .map((name) => ({
      name,
      version: resolveOptionalVersion(dshVersion, name),
      enabled: true,
      kind: 'core',
      protected: protectedSet.has(name),
    }));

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

/** 读取指定文件列表的快照；仅 ENOENT 记为不存在，其它读取异常直接抛出中止操作。
 * @param files 文件绝对路径列表
 * @returns 文件路径到文本内容的映射（不存在为 null）
 */
export const snapshotFiles = (files: string[]): Map<string, string | null> => {
  const map = new Map<string, string | null>();
  for (const f of files) {
    try {
      map.set(f, fs.readFileSync(f, 'utf8'));
    } catch (e) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        map.set(f, null);
      } else {
        throw e;
      }
    }
  }
  return map;
};

/** 按快照原子恢复文件（同目录临时文件 + renameSync），并汇总所有失败项。
 * @param snap snapshotFiles 生成的快照映射
 * @returns 恢复失败说明列表，空数组表示全部成功
 */
export const restoreSnapshot = (snap: Map<string, string | null>): string[] => {
  const failures: string[] = [];
  for (const [f, content] of snap) {
    let tmp: string | null = null;
    try {
      if (content === null) {
        fs.rmSync(f, { force: true });
      } else {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        tmp = `${f}.restore-tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
        fs.writeFileSync(tmp, content, 'utf8');
        fs.renameSync(tmp, f);
        tmp = null;
      }
    } catch (e) {
      if (tmp) {
        try { fs.rmSync(tmp, { force: true }); } catch { }
      }
      failures.push(`${path.basename(f)}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return failures;
};

interface RollbackSnapshotParams {
  snap: Map<string, string | null>;
  task: Task;
  logPrefix: string;
}

const rollbackSnapshotForTask = (params: RollbackSnapshotParams): string => {
  const { snap, task, logPrefix } = params;
  const failures = restoreSnapshot(snap);
  if (failures.length > 0) {
    const detail = `回滚未完全成功: ${failures.join('; ')}`;
    appendTaskLog(task, `${logPrefix}，但${detail}`);
    return `；${detail}`;
  }
  appendTaskLog(task, `${logPrefix}完成`);
  return '';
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
  // 清单损坏时 readManifest 抛出 400，拒绝在坏清单上继续安装覆盖
  const beforeM = readManifest(home) || { dependencies: {} };
  const beforeDeps = new Set(Object.keys(beforeM.dependencies || {}));
  let snap: Map<string, string | null>;
  try {
    snap = snapshotFiles(beforeFiles);
  } catch (e) {
    return { ok: false, code: 'snapshot-failed', error: `读取 profile 文件快照失败，已中止安装: ${e instanceof Error ? e.message : String(e)}` };
  }

  const tail = ['add', cleanSpec];
  if (opts.saveExact !== false) {
    tail.push('--save-exact');
  }

  let res: { code: number; output: string };
  try {
    res = await runOfficialCli({ home: home, dshVersion: dshVersion, tailArgs: tail, task: task });
  } catch (e) {
    const rollbackNote = rollbackSnapshotForTask({ snap, task, logPrefix: '[manager] 安装异常中止，已回滚 profile 快照' });
    const reason = e instanceof Error ? e.message : String(e);
    if (task.status === 'cancelled') {
      return { ok: false, code: 'cancelled', error: `任务已取消${rollbackNote}` };
    }
    return { ok: false, code: 'cli-error', error: `${reason}${rollbackNote}`, outputTail: reason };
  }
  // 子进程已结束退出后再按任务状态统一回滚，不在取消钩子里执行文件恢复
  if (task.status === 'cancelled') {
    const rollbackNote = rollbackSnapshotForTask({ snap, task, logPrefix: '[manager] 安装已取消，已回滚 profile 快照' });
    return { ok: false, code: 'cancelled', error: `任务已取消${rollbackNote}` };
  }
  if (res.code !== 0) {
    const rollbackNote = rollbackSnapshotForTask({ snap, task, logPrefix: '[manager] 安装失败，已回滚 profile 快照' });
    const analysis = analyzePluginError(res.output);
    const baseError = analysis.kind === 'incompatible-version'
      ? '插件声明的 DSH 版本范围与当前环境不兼容'
      : '安装失败，请查看任务输出日志';
    return {
      ok: false,
      code: analysis.kind,
      analysis,
      error: `${baseError}${rollbackNote}`,
      outputTail: res.output.slice(-3000),
    };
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
  protectedNames?: string[];
}

interface RemoveRecoveryParams {
  home: string;
  name: string;
  wasEnabled: boolean;
  snap: Map<string, string | null>;
  task: Task;
}

interface RemoveRecoveryResult {
  /** 依赖是否已经不存在（视为卸载成功） */
  removed: boolean;
  /** 回滚异常说明，成功恢复时为空串 */
  reasonSuffix: string;
}

/** 卸载失败或取消后的统一恢复：依赖仍在时回滚快照，快照回滚失败则尽量恢复 bundles 启用记录。
 * @param params 恢复所需上下文
 * @returns 是否已移除以及回滚异常说明
 */
const recoverFailedRemove = (params: RemoveRecoveryParams): RemoveRecoveryResult => {
  const { home, name, wasEnabled, snap, task } = params;
  let stillDep = true;
  try {
    const m = readManifest(home);
    stillDep = Boolean(m?.dependencies && Object.prototype.hasOwnProperty.call(m.dependencies, name));
  } catch {
    stillDep = true;
  }
  if (!stillDep) {
    return { removed: true, reasonSuffix: '' };
  }
  const failures = restoreSnapshot(snap);
  const notes: string[] = [];
  if (failures.length > 0) {
    notes.push(`回滚未完全成功: ${failures.join('; ')}`);
    if (wasEnabled) {
      try {
        const m = readManifest(home);
        if (m) {
          const cur = getBundles(m);
          if (!cur.includes(name)) {
            writeBundles(home, [...cur, name]);
            notes.push('已尽量恢复 bundles 启用记录');
          }
        }
      } catch (e) {
        notes.push(`恢复启用记录失败: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  if (notes.length > 0) {
    appendTaskLog(task, `[manager] 卸载 ${name} 失败后的恢复异常: ${notes.join('；')}`);
    return { removed: false, reasonSuffix: `（${notes.join('；')}）` };
  }
  appendTaskLog(task, `[manager] 卸载 ${name} 失败，已回滚 profile 快照与启用状态`);
  return { removed: false, reasonSuffix: '' };
};

// 任务状态在 await 期间可能被取消，用辅助函数读取避免 TS 控制流窄化误判
const isTaskCancelled = (task: { status: string }): boolean => task.status === 'cancelled';

export const removePluginsOnHome = async (params: RemovePluginsOnHomeOptions): Promise<{ succeeded: string[]; failed: { name: string; reason: string }[] }> => {
  const { home, dshVersion, names, task } = params;
  const succeeded: string[] = [];
  const failed: { name: string; reason: string }[] = [];
  const meta = await loadOfficialMeta(dshVersion);
  const protectedSet = new Set([...FALLBACK_PROTECTED, ...meta.protectedPlugins, ...(params.protectedNames || [])]);
  const pkgJsonFile = path.join(profileDirOf(home), 'package.json');
  const lockFile = path.join(profileDirOf(home), 'pnpm-lock.yaml');
  const wsFile = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
  const snapFiles = [pkgJsonFile, lockFile, wsFile];

  for (const rawName of names) {
    if (isTaskCancelled(task)) {
      break;
    }
    const name = String(rawName ?? '').trim();
    if (!name || name.startsWith('-') || /\s/.test(name) || name.length > 300 || extractPackageName(name) !== name) {
      failed.push({ name: name || String(rawName ?? ''), reason: '非法插件包名' });
      continue;
    }
    if (protectedSet.has(name)) {
      failed.push({ name, reason: '受保护的核心组件不可卸载' });
      continue;
    }
    let snap: Map<string, string | null> = new Map<string, string | null>();
    let wasEnabled = false;
    try {
      const mBefore = readManifest(home);
      const cur = getBundles(mBefore || {});
      wasEnabled = cur.includes(name);
      const depExists = Boolean(mBefore?.dependencies && Object.prototype.hasOwnProperty.call(mBefore.dependencies, name));
      if (!depExists) {
        if (wasEnabled && mBefore) {
          // 依赖已不存在但 bundles 仍有残留引用，仅清理启用记录
          writeBundles(home, cur.filter((b) => b !== name));
          succeeded.push(name);
        } else {
          failed.push({ name, reason: '插件未安装或不存在' });
        }
        continue;
      }
      snap = snapshotFiles(snapFiles);
    } catch (e) {
      failed.push({ name, reason: e instanceof Error ? e.message : String(e) });
      continue;
    }

    let unregisterCancel: (() => void) | null = null;
    const cancelHook = () => {
      if (task.endedAt) {
        return;
      }
      const fails = restoreSnapshot(snap);
      if (fails.length > 0) {
        appendTaskLog(task, `[manager] 取消卸载 ${name} 时回滚快照未完全成功: ${fails.join('; ')}`);
      }
    };
    const hookRet: unknown = onTaskCancel(task, cancelHook);
    if (typeof hookRet === 'function') {
      const unregister = hookRet as () => void;
      unregisterCancel = () => {
        unregister();
        unregisterCancel = null;
      };
    }
    try {
      if (wasEnabled) {
        const mNow = readManifest(home);
        if (mNow) {
          writeBundles(home, getBundles(mNow).filter((b) => b !== name));
        }
      }
      const res = await runOfficialCli({ home: home, dshVersion: dshVersion, tailArgs: ['remove', name], task: task });
      if (unregisterCancel) {
        unregisterCancel();
      }
      if (isTaskCancelled(task)) {
        const rec = recoverFailedRemove({ home, name, wasEnabled, snap, task });
        failed.push({ name, reason: `任务已取消${rec.removed ? '（依赖已被移除）' : rec.reasonSuffix}` });
        break;
      }
      if (res.code !== 0) {
        const rec = recoverFailedRemove({ home, name, wasEnabled, snap, task });
        if (rec.removed) {
          succeeded.push(name);
        } else {
          failed.push({ name, reason: `pnpm remove 退出码 ${res.code}${rec.reasonSuffix}` });
        }
      } else {
        succeeded.push(name);
      }
    } catch (e) {
      if (unregisterCancel) {
        unregisterCancel();
      }
      if (isTaskCancelled(task)) {
        const rec = recoverFailedRemove({ home, name, wasEnabled, snap, task });
        failed.push({ name, reason: `任务已取消${rec.removed ? '（依赖已被移除）' : rec.reasonSuffix}` });
        break;
      }
      const rec = recoverFailedRemove({ home, name, wasEnabled, snap, task });
      if (rec.removed) {
        succeeded.push(name);
      } else {
        failed.push({ name, reason: `${e instanceof Error ? e.message : String(e)}${rec.reasonSuffix}` });
      }
    } finally {
      if (unregisterCancel) {
        unregisterCancel();
      }
    }
  }
  return { succeeded, failed };
};

export interface ToggleBundlesResult {
  rejected: string[];
  reasons: Record<string, string>;
}

interface SetToggleBundlesParams {
  home: string;
  changes: { name: string; enabled: boolean; kind?: string }[];
  /** 服务端受保护核心包名 */
  protectedNames?: string[];
  /** 可启用的合法插件包名集合（不传时按环境依赖与现有 bundles 判定） */
  availableNames?: string[];
}

/** 批量启用/停用 profile bundles。
 * @param params 开关变更与校验上下文
 * @returns 被拒绝的包名列表及对应原因
 */
export const setToggleBundles = (params: SetToggleBundlesParams): ToggleBundlesResult => {
  const { home, changes, protectedNames = [], availableNames } = params;
  const m = readManifest(home);
  if (!m) {
    throw new HttpError(400, '该环境 profile 尚未初始化');
  }
  const rejected: string[] = [];
  const reasons: Record<string, string> = {};
  const reject = (name: string, reason: string): void => {
    if (!rejected.includes(name)) {
      rejected.push(name);
    }
    reasons[name] = reason;
  };
  const beforeBundles = getBundles(m);
  let bundles = beforeBundles.slice();
  const protectedSet = new Set([...protectedNames, ...FALLBACK_PROTECTED]);
  const deps = m.dependencies || {};
  const availableSet = availableNames ? new Set(availableNames) : null;
  for (const ch of changes) {
    // 忽略结构无效的开关项，避免写入异常包名
    if (!ch || typeof ch.name !== 'string' || !ch.name.trim()) {
      continue;
    }
    const name = ch.name.trim();
    if (protectedSet.has(name)) {
      if (!ch.enabled) {
        reject(name, '受保护的核心组件不可禁用');
      } else if (!bundles.includes(name)) {
        bundles.push(name);
      }
      continue;
    }
    if (ch.enabled) {
      const exists = bundles.includes(name) || (availableSet ? availableSet.has(name) : Object.prototype.hasOwnProperty.call(deps, name));
      if (!exists) {
        reject(name, '插件未安装或不存在');
        continue;
      }
      if (!bundles.includes(name)) {
        bundles.push(name);
      }
    } else {
      bundles = bundles.filter((b) => b !== name);
    }
  }
  const changed = bundles.length !== beforeBundles.length || bundles.some((b, i) => b !== beforeBundles[i]);
  if (changed) {
    writeBundles(home, bundles);
  }
  return { rejected, reasons };
};

/** 将构建脚本许可写入 pnpm-workspace.yaml 的 allowBuilds 映射，保留其它字段。
 * YAML 解析失败时抛出 400 拒绝覆盖。
 */
export const approveBuildScripts = (home: string, keys: string[]): void => {
  const file = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
  let doc: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.trim()) {
      let parsed: unknown;
      try {
        parsed = YAML.parse(raw);
      } catch (e) {
        throw new HttpError(400, `pnpm-workspace.yaml 解析失败，已拒绝覆盖: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (parsed !== null && parsed !== undefined) {
        if (typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new HttpError(400, 'pnpm-workspace.yaml 内容不是映射结构，已拒绝覆盖');
        }
        doc = parsed as Record<string, unknown>;
      }
    }
  }
  const existingBuilds = (doc.allowBuilds && typeof doc.allowBuilds === 'object' && !Array.isArray(doc.allowBuilds))
    ? (doc.allowBuilds as Record<string, unknown>)
    : {};
  const nextBuilds: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(existingBuilds)) {
    if (RESERVED_OBJECT_KEYS.has(k) || typeof v !== 'boolean') {
      continue;
    }
    nextBuilds[k] = v;
  }
  for (const k of keys) {
    if (typeof k !== 'string') {
      continue;
    }
    const clean = k.trim();
    // 过滤非法包名后写入允许构建表，拒绝换行、冒号与控制字符
    if (clean && !clean.includes(':') && !/[\r\n\u0000-\u001f\u007f]/.test(clean) && !RESERVED_OBJECT_KEYS.has(clean)) {
      nextBuilds[clean] = true;
    }
  }
  doc.allowBuilds = nextBuilds;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, YAML.stringify(doc), 'utf8');
  fs.renameSync(tmp, file);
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
  }
  return report;
};
