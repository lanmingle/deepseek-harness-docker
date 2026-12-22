// 全局配置读写：管理 /data/config.json、默认值合并与原子持久化
import fs from 'node:fs';
import path from 'node:path';

import { paths } from './paths';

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
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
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

export const normalizeConfig = (raw: Partial<AppConfig>): AppConfig => {
  const base = createDefaultConfig();
  return {
    passwordHash: typeof raw.passwordHash === 'string' ? raw.passwordHash : null,
    registry: typeof raw.registry === 'string' && raw.registry.trim() ? raw.registry.trim() : null,
    currentEnvId: typeof raw.currentEnvId === 'string' ? raw.currentEnvId : base.currentEnvId,
    publicPathPrefixes: Array.isArray(raw.publicPathPrefixes)
      ? raw.publicPathPrefixes.filter((p): p is string => typeof p === 'string' && p.startsWith('/') && p !== '/')
      : [],
    environments: raw.environments && typeof raw.environments === 'object' && !Array.isArray(raw.environments)
      ? raw.environments
      : {},
    customConfigs: Array.isArray(raw.customConfigs) ? raw.customConfigs : [],
  };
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
  const file = paths.configFile;
  let cfg: AppConfig;
  if (!fs.existsSync(file)) {
    cfg = createDefaultConfig();
    atomicWriteJson(file, cfg);
  } else {
    try {
      cfg = normalizeConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch {
      const backup = `${file}.corrupt-${Date.now()}`;
      try { fs.copyFileSync(file, backup); } catch { }
      cfg = createDefaultConfig();
      atomicWriteJson(file, cfg);
    }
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
  const cfg = getConfig();
  mutator(cfg);
  saveConfig();
  return cfg;
};

export const effectiveRegistry = (): string => {
  const cfg = getConfig();
  return cfg.registry && cfg.registry.trim() ? cfg.registry.trim() : defaultRegistry();
};

export const registryInfo = () => {
  return { default: defaultRegistry(), saved: getConfig().registry, effective: effectiveRegistry() };
};
