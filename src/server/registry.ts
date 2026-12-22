// registry.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';

import semver from 'semver';

import { classifyCompat } from './compat';
import { effectiveRegistry } from './config';
import { HttpError } from './http-error';
import { paths } from './paths';

/** handle 函数的业务处理逻辑。
 */
export interface PackVersion {
  /** handle 函数的业务处理逻辑。
   */
  version: string;
  /** handle 函数的业务处理逻辑。
   */
  engines?: Record<string, string>;
  /** handle 函数的业务处理逻辑。
   */
  peerDependencies?: Record<string, string>;
  /** handle 函数的业务处理逻辑。
   */
  deprecated?: string;
  /** handle 函数的业务处理逻辑。
   */
  dist?: { tarball?: string };
}

/** handle 函数的业务处理逻辑。
 */
export interface Packument {
  /** handle 函数的业务处理逻辑。
   */
  name?: string;
  'dist-tags'?: Record<string, string>;
  /** handle 函数的业务处理逻辑。
   */
  versions: Record<string, PackVersion>;
  /** handle 函数的业务处理逻辑。
   */
  time?: Record<string, string>;
}

// 局部变量 cache 用于当前步骤处理
const cache = new Map<string, { at: number; data: Packument }>();

/** registryUrlFor 函数的业务处理逻辑。
 * @param pkg pkg 入参
 * @param registry npm 镜像源地址
 * @returns 处理结果
 */
export const registryUrlFor = (pkg: string, registry?: string): string => {
  // 局部变量 base 用于当前步骤处理
  const base = (registry || effectiveRegistry()).replace(/\/+$/, '');
  // 局部变量 encoded 用于当前步骤处理
  const encoded = pkg.startsWith('@')
    ? '@' + pkg.slice(1).split('/').map(encodeURIComponent).join('%2F')
    : encodeURIComponent(pkg);
  return `${base}/${encoded}`;
};

/** 读取并返回所需的fetchPackument数据结果。
 * @param pkg pkg 入参
 * @param registry npm 镜像源地址
 * @param force force 入参
 * @returns 处理结果
 */
export const fetchPackument = async (pkg: string, registry?: string, force = false): Promise<Packument> => {
  // 局部变量 reg 用于当前步骤处理
  const reg = (registry || effectiveRegistry()).replace(/\/+$/, '');
  // 键名或索引标识，供后续处理使用
  const key = `${reg}|${pkg}`;
  // 局部变量 hit 用于当前步骤处理
  const hit = cache.get(key);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!force && hit && Date.now() - hit.at < 180000) {
    return hit.data;
  }
  // 上游或文件系统响应对象，供后续处理使用
  const res = await fetch(registryUrlFor(pkg, reg), {
    // 配置对象字段项
    /** headers 字段配置 */
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    // 配置对象字段项
    /** signal 字段配置 */
    signal: AbortSignal.timeout(20000),
  });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (res.status === 404) {
    throw new HttpError(404, `npm 源上不存在包 ${pkg}`);
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!res.ok) {
    throw new HttpError(502, `查询 npm 源失败（HTTP ${res.status}）：${reg}`);
  }
  // 返回或待写入的数据内容，供后续处理使用
  const data = (await res.json()) as Packument;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!data || typeof data.versions !== 'object') {
    throw new HttpError(502, `npm 源返回数据格式异常：${pkg}`);
  }
  cache.set(key, { at: Date.now(), data });
  return data;
};

/** sortVersionsDesc 函数的业务处理逻辑。
 * @param versions versions 入参
 * @returns 处理结果
 */
const sortVersionsDesc = (versions: string[]): string[] => {
  // 局部变量 valid 用于当前步骤处理
  const valid = versions.filter((v) => semver.valid(v));
  // 局部变量 rest 用于当前步骤处理
  const rest = versions.filter((v) => !semver.valid(v));
  return [...valid.sort((a, b) => semver.rcompare(a, b)), ...rest];
};

/** 读取并返回所需的listDshRemoteVersions数据结果。
 * @param force 是否强制刷新远端数据
 */
export const listDshRemoteVersions = async (force = false) => {
  // 非强制刷新时优先读取持久化缓存，容器重启后仍可直接复用
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!force) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 cached 用于当前步骤处理
      const cached = JSON.parse(fs.readFileSync(paths.remoteVersionsCacheFile, 'utf8')) as { savedAt?: number; distTags?: Record<string, string>; versions?: { version: string; publishedAt: string | null; prerelease?: boolean }[] };
      // 缓存结构有效时直接返回，避免重复请求远端 registry
      // 控制分支处理说明
      /** if  字段配置 */
      if (cached && cached.distTags && Array.isArray(cached.versions)) {
        return { distTags: cached.distTags, versions: cached.versions, error: null, fromCache: true, cachedAt: cached.savedAt ? new Date(cached.savedAt).toISOString() : null };
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { }
  }
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // npm 包元数据 packument 对象，供后续处理使用
    const pack = await fetchPackument('@deepseek-ai/dsh', undefined, force);
    // 局部变量 tags 用于当前步骤处理
    const tags = pack['dist-tags'] || {};
    // 汇总结果对象，供后续处理使用
    const all = sortVersionsDesc(Object.keys(pack.versions)).slice(0, 120).map((v) => ({
      // 配置对象字段项
      /** version 字段配置 */
      version: v,
      // 配置对象字段项
      /** publishedAt 字段配置 */
      publishedAt: pack.time?.[v] || null,
      // 配置对象字段项
      /** prerelease 字段配置 */
      prerelease: Boolean(semver.prerelease(v)),
    }));
    // 局部变量 savedAt 用于当前步骤处理
    const savedAt = Date.now();
    // 将拉取结果写入数据卷缓存文件，供后续默认读取与重启后复用
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      fs.mkdirSync(paths.cacheDir, { recursive: true });
      fs.writeFileSync(paths.remoteVersionsCacheFile, JSON.stringify({ savedAt, distTags: tags, versions: all }, null, 2), 'utf8');
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { }
    return { distTags: tags, versions: all, error: null, fromCache: false, cachedAt: new Date(savedAt).toISOString() };
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    return { distTags: null, versions: [], error: (e instanceof Error ? e.message : String(e)) || String(e) };
  }
};

/** 读取并返回所需的listPluginVersions数据结果。
 * @param pkg pkg 入参
 * @param targetDshVersion targetDshVersion 入参
 */
export const listPluginVersions = async (pkg: string, targetDshVersion: string) => {
  // npm 包元数据 packument 对象，供后续处理使用
  const pack = await fetchPackument(pkg);
  // 局部变量 tags 用于当前步骤处理
  const tags = pack['dist-tags'] || {};
  // 局部变量 sorted 用于当前步骤处理
  const sorted = sortVersionsDesc(Object.keys(pack.versions));
  // 局部变量 versions 用于当前步骤处理
  const versions = sorted.slice(0, 80).map((v) => {
    // 元数据信息对象，供后续处理使用
    const meta = pack.versions[v];
    // 局部变量 compat 用于当前步骤处理
    const compat = classifyCompat(targetDshVersion, meta || {}).status;
    // 局部变量 tagNames 用于当前步骤处理
    const tagNames = Object.keys(tags).filter((t) => tags[t] === v);
    return {
      // 配置对象字段项
      /** version 字段配置 */
      version: v,
      // 配置对象字段项
      /** publishedAt 字段配置 */
      publishedAt: pack.time?.[v] || null,
      compat,
      // 配置对象字段项
      /** tags 字段配置 */
      tags: tagNames,
      // 配置对象字段项
      /** prerelease 字段配置 */
      prerelease: Boolean(semver.prerelease(v)),
      // 配置对象字段项
      /** deprecated 字段配置 */
      deprecated: Boolean(meta?.deprecated),
    };
  });
  return { distTags: tags, versions };
};

/** findCompatiblePluginVersion 函数的业务处理逻辑。
 * @param pkg pkg 入参
 * @param targetDshVersion targetDshVersion 入参
 * @returns 处理结果
 */
export const findCompatiblePluginVersion = async (pkg: string, targetDshVersion: string): Promise<string | null> => {
  // npm 包元数据 packument 对象，供后续处理使用
  const pack = await fetchPackument(pkg);
  // 汇总结果对象，供后续处理使用
  const all = sortVersionsDesc(Object.keys(pack.versions)).filter((v) => !pack.versions[v]?.deprecated);
  // 局部变量 stable 用于当前步骤处理
  const stable = all.filter((v) => !semver.prerelease(v));
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const list of [stable, all]) {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const v of list) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (classifyCompat(targetDshVersion, pack.versions[v] || {}).status === 'compatible') {
        return v;
      }
    }
  }
  return null;
};
