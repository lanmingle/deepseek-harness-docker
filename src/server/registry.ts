// npm 源查询：获取 DSH 与插件版本元数据、缓存结果并筛选兼容版本
import fs from 'node:fs';

import semver from 'semver';

import { classifyCompat } from './compat';
import { effectiveRegistry } from './config';
import { HttpError } from './http-error';
import { paths } from './paths';

export interface PackVersion {
  version: string;
  engines?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  deprecated?: string;
  dist?: { tarball?: string };
}

export interface Packument {
  name?: string;
  'dist-tags'?: Record<string, string>;
  versions: Record<string, PackVersion>;
  time?: Record<string, string>;
}

const cache = new Map<string, { at: number; data: Packument }>();

export const registryUrlFor = (pkg: string, registry?: string): string => {
  const base = (registry || effectiveRegistry()).replace(/\/+$/, '');
  const encoded = pkg.startsWith('@')
    ? '@' + pkg.slice(1).split('/').map(encodeURIComponent).join('%2F')
    : encodeURIComponent(pkg);
  return `${base}/${encoded}`;
};

export const fetchPackument = async (pkg: string, registry?: string, force = false): Promise<Packument> => {
  const reg = (registry || effectiveRegistry()).replace(/\/+$/, '');
  const key = `${reg}|${pkg}`;
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < 180000) {
    return hit.data;
  }
  const res = await fetch(registryUrlFor(pkg, reg), {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 404) {
    throw new HttpError(404, `npm 源上不存在包 ${pkg}`);
  }
  if (!res.ok) {
    throw new HttpError(502, `查询 npm 源失败（HTTP ${res.status}）：${reg}`);
  }
  const data = (await res.json()) as Packument;
  if (!data || typeof data.versions !== 'object') {
    throw new HttpError(502, `npm 源返回数据格式异常：${pkg}`);
  }
  cache.set(key, { at: Date.now(), data });
  return data;
};

const sortVersionsDesc = (versions: string[]): string[] => {
  const valid = versions.filter((v) => semver.valid(v));
  const rest = versions.filter((v) => !semver.valid(v));
  return [...valid.sort((a, b) => semver.rcompare(a, b)), ...rest];
};

export const listDshRemoteVersions = async (force = false) => {
  // 非强制刷新时优先读取持久化缓存，容器重启后仍可直接复用
  if (!force) {
    try {
      const cached = JSON.parse(fs.readFileSync(paths.remoteVersionsCacheFile, 'utf8')) as { savedAt?: number; distTags?: Record<string, string>; versions?: { version: string; publishedAt: string | null; prerelease?: boolean }[] };
      // 缓存结构有效时直接返回，避免重复请求远端 registry
      if (cached && cached.distTags && Array.isArray(cached.versions)) {
        return { distTags: cached.distTags, versions: cached.versions, error: null, fromCache: true, cachedAt: cached.savedAt ? new Date(cached.savedAt).toISOString() : null };
      }
    } catch { }
  }
  try {
    const pack = await fetchPackument('@deepseek-ai/dsh', undefined, force);
    const tags = pack['dist-tags'] || {};
    const all = sortVersionsDesc(Object.keys(pack.versions)).slice(0, 120).map((v) => ({
      version: v,
      publishedAt: pack.time?.[v] || null,
      prerelease: Boolean(semver.prerelease(v)),
    }));
    const savedAt = Date.now();
    // 将拉取结果写入数据卷缓存文件，供后续默认读取与重启后复用
    try {
      fs.mkdirSync(paths.cacheDir, { recursive: true });
      fs.writeFileSync(paths.remoteVersionsCacheFile, JSON.stringify({ savedAt, distTags: tags, versions: all }, null, 2), 'utf8');
    } catch { }
    return { distTags: tags, versions: all, error: null, fromCache: false, cachedAt: new Date(savedAt).toISOString() };
  } catch (e) {
    return { distTags: null, versions: [], error: (e instanceof Error ? e.message : String(e)) || String(e) };
  }
};

export const listPluginVersions = async (pkg: string, targetDshVersion: string) => {
  const pack = await fetchPackument(pkg);
  const tags = pack['dist-tags'] || {};
  const sorted = sortVersionsDesc(Object.keys(pack.versions));
  const versions = sorted.slice(0, 80).map((v) => {
    const meta = pack.versions[v];
    const compat = classifyCompat(targetDshVersion, meta || {}).status;
    const tagNames = Object.keys(tags).filter((t) => tags[t] === v);
    return {
      version: v,
      publishedAt: pack.time?.[v] || null,
      compat,
      tags: tagNames,
      prerelease: Boolean(semver.prerelease(v)),
      deprecated: Boolean(meta?.deprecated),
    };
  });
  return { distTags: tags, versions };
};

export const findCompatiblePluginVersion = async (pkg: string, targetDshVersion: string): Promise<string | null> => {
  const pack = await fetchPackument(pkg);
  const all = sortVersionsDesc(Object.keys(pack.versions)).filter((v) => !pack.versions[v]?.deprecated);
  const stable = all.filter((v) => !semver.prerelease(v));
  for (const list of [stable, all]) {
    for (const v of list) {
      if (classifyCompat(targetDshVersion, pack.versions[v] || {}).status === 'compatible') {
        return v;
      }
    }
  }
  return null;
};
