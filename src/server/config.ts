// 全局配置读写：管理 /data/config.json、默认值合并、损坏恢复与原子持久化
import fs from 'node:fs';
import path from 'node:path';

import { paths, isSafeSegment } from './paths';

export interface EnvMeta {
  name: string;
  dshVersion: string;
  workDir: string;
  note: string;
  createdAt: string;
  template?: 'seed' | 'official';
}

export interface CustomConfigMeta {
  id: string;
  name: string;
  path: string;
  /** 可选的多个候选路径（按顺序优先选用已存在的文件） */
  candidatePaths?: string[];
  note: string;
  createdAt: string;
}

export interface AppConfig {
  passwordHash: string | null;
  registry: string | null;
  currentEnvId: string;
  publicPathPrefixes: string[];
  environments: Record<string, EnvMeta>;
  customConfigs: CustomConfigMeta[];
}

export const defaultRegistry = (): string => {
  return process.env.NPM_REGISTRY || process.env.NPM_CONFIG_REGISTRY || 'https://registry.npmmirror.com';
};

export const createDefaultConfig = (): AppConfig => {
  return {
    passwordHash: null,
    registry: null,
    currentEnvId: '',
    publicPathPrefixes: [],
    environments: {},
    customConfigs: [],
  };
};

export const atomicWriteJson = (file: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { }
    throw e;
  }
};

export const readJsonSafe = <T>(file: string, fallback: T): T => {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

let cached: { dir: string; config: AppConfig } | null = null;

// 校验加密哈希格式，避免损坏或伪造的字段被当作有效密码哈希保留
const isValidPasswordHash = (value: unknown): value is string => {
  if (typeof value !== 'string') {
    return false;
  }
  const parts = value.split('$');
  return parts.length === 3 && parts[0] === 'scrypt' && /^[0-9a-f]+$/i.test(parts[1]) && /^[0-9a-f]+$/i.test(parts[2]);
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
};

const normalizeEnvMeta = (id: string, value: unknown): EnvMeta | null => {
  if (!isRecord(value) || typeof value.dshVersion !== 'string') {
    return null;
  }
  const meta: EnvMeta = {
    name: typeof value.name === 'string' && value.name ? value.name : id,
    dshVersion: value.dshVersion,
    workDir: typeof value.workDir === 'string' ? value.workDir : '',
    note: typeof value.note === 'string' ? value.note : '',
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  };
  const template = value.template;
  if (template === 'seed' || template === 'official') {
    meta.template = template;
  }
  return meta;
};

const normalizeCustomConfig = (value: unknown): CustomConfigMeta | null => {
  if (!isRecord(value)) {
    return null;
  }
  if (typeof value.id !== 'string' || !isSafeSegment(value.id) || typeof value.path !== 'string' || !value.path.trim()) {
    return null;
  }
  const item: CustomConfigMeta = {
    id: value.id,
    name: typeof value.name === 'string' && value.name.trim() ? value.name : value.path,
    path: value.path,
    note: typeof value.note === 'string' ? value.note : '',
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
  };
  if (Array.isArray(value.candidatePaths)) {
    const candidates = value.candidatePaths.filter((x): x is string => typeof x === 'string' && Boolean(x.trim()));
    if (candidates.length > 1) {
      item.candidatePaths = candidates;
    }
  }
  return item;
};

export const normalizeConfig = (raw: Partial<AppConfig>): AppConfig => {
  const src: Record<string, unknown> = isRecord(raw) ? raw : {};
  const environments: Record<string, EnvMeta> = {};
  if (isRecord(src.environments)) {
    for (const [key, value] of Object.entries(src.environments)) {
      if (!isSafeSegment(key)) {
        continue;
      }
      const meta = normalizeEnvMeta(key, value);
      if (meta) {
        environments[key] = meta;
      }
    }
  }
  const customConfigs: CustomConfigMeta[] = [];
  if (Array.isArray(src.customConfigs)) {
    for (const item of src.customConfigs) {
      const normalized = normalizeCustomConfig(item);
      if (normalized) {
        customConfigs.push(normalized);
      }
    }
  }
  const rawPrefixes = Array.isArray(src.publicPathPrefixes) ? src.publicPathPrefixes : [];
  const currentEnvId = typeof src.currentEnvId === 'string' && (src.currentEnvId === '' || isSafeSegment(src.currentEnvId))
    ? src.currentEnvId
    : '';
  return {
    passwordHash: isValidPasswordHash(src.passwordHash) ? src.passwordHash : null,
    registry: typeof src.registry === 'string' && src.registry.trim() ? src.registry.trim() : null,
    currentEnvId,
    publicPathPrefixes: rawPrefixes.filter((p): p is string => typeof p === 'string' && p.startsWith('/') && p !== '/'),
    environments,
    customConfigs,
  };
};

const cleanupStaleConfigTmpFiles = (): void => {
  let names: string[] = [];
  try {
    names = fs.readdirSync(paths.dataDir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith('config.json.tmp-')) {
      continue;
    }
    try {
      fs.rmSync(path.join(paths.dataDir, name), { force: true });
    } catch { }
  }
};

// 落盘损坏备份并回读校验，备份失败时抛错由上层保持原文件不动
const backupCorruptConfig = (file: string, text: string): string => {
  const backup = `${file}.corrupt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(backup, text, { encoding: 'utf8', flag: 'wx' });
  const written = fs.readFileSync(backup, 'utf8');
  if (written !== text) {
    throw new Error(`损坏配置备份校验失败: ${backup}`);
  }
  return backup;
};

export const getConfig = (): AppConfig => {
  if (!cached || cached.dir !== paths.dataDir) {
    reloadConfig();
  }
  return cached!.config;
};

export const reloadConfig = (): AppConfig => {
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.envsDir, { recursive: true });
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  fs.mkdirSync(paths.toolBackupsDir, { recursive: true });
  fs.mkdirSync(paths.cacheDir, { recursive: true });
  fs.mkdirSync(paths.logsDir, { recursive: true });
  cleanupStaleConfigTmpFiles();
  const file = paths.configFile;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      const cfg = createDefaultConfig();
      atomicWriteJson(file, cfg);
      cached = { dir: paths.dataDir, config: cfg };
      return cfg;
    }
    // 读取 IO 异常（如 EACCES/EISDIR）不覆盖原文件，直接向上抛出
    throw e;
  }
  let cfg: AppConfig;
  let parsed: unknown;
  let parseFailed = false;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    parseFailed = true;
  }
  if (!parseFailed && !isRecord(parsed)) {
    parseFailed = true;
  }
  if (!parseFailed) {
    cfg = normalizeConfig(parsed as Partial<AppConfig>);
  } else {
    // 损坏文件先可靠备份，备份失败会抛错且不触碰原文件
    backupCorruptConfig(file, text);
    // 解析失败时沿用同目录上次有效内存配置，避免环境元数据被直接清空
    const base = cached && cached.dir === paths.dataDir ? structuredClone(cached.config) : createDefaultConfig();
    cfg = normalizeConfig(base);
    atomicWriteJson(file, cfg);
  }
  cached = { dir: paths.dataDir, config: cfg };
  return cfg;
};

export const saveConfig = (): void => {
  if (!cached) {
    return;
  }
  atomicWriteJson(paths.configFile, cached.config);
};

export const updateConfig = (mutator: (cfg: AppConfig) => void): AppConfig => {
  const current = getConfig();
  // 在草稿副本上执行修改，写盘成功后再一次性回写缓存对象，失败时内存与磁盘保持一致
  const draft = structuredClone(current);
  mutator(draft);
  const next = normalizeConfig(draft);
  atomicWriteJson(paths.configFile, next);
  Object.assign(current, next);
  return current;
};

export const effectiveRegistry = (): string => {
  const cfg = getConfig();
  return cfg.registry && cfg.registry.trim() ? cfg.registry.trim() : defaultRegistry();
};

export const registryInfo = () => {
  return { default: defaultRegistry(), saved: getConfig().registry, effective: effectiveRegistry() };
};
