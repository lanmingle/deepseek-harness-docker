// config.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import path from 'node:path';

import { paths } from './paths';

/** handle 函数的业务处理逻辑。
 */
export interface EnvMeta {
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  /** handle 函数的业务处理逻辑。
   */
  dshVersion: string;
  /** handle 函数的业务处理逻辑。
   */
  workDir: string;
  /** handle 函数的业务处理逻辑。
   */
  note: string;
  /** handle 函数的业务处理逻辑。
   */
  createdAt: string;
  /** handle 函数的业务处理逻辑。
   */
  template?: 'seed' | 'official';
}

/** handle 函数的业务处理逻辑。
 */
export interface CustomConfigMeta {
  /** handle 函数的业务处理逻辑。
   */
  id: string;
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  /** handle 函数的业务处理逻辑。
   */
  path: string;
  /** 可选的多个候选路径（按顺序优先选用已存在的文件） */
  candidatePaths?: string[];
  /** handle 函数的业务处理逻辑。
   */
  note: string;
  /** handle 函数的业务处理逻辑。
   */
  createdAt: string;
}

/** handle 函数的业务处理逻辑。
 */
export interface AppConfig {
  /** handle 函数的业务处理逻辑。
   */
  passwordHash: string | null;
  /** handle 函数的业务处理逻辑。
   */
  registry: string | null;
  /** handle 函数的业务处理逻辑。
   */
  currentEnvId: string;
  /** handle 函数的业务处理逻辑。
   */
  publicPathPrefixes: string[];
  /** handle 函数的业务处理逻辑。
   */
  environments: Record<string, EnvMeta>;
  /** handle 函数的业务处理逻辑。
   */
  customConfigs: CustomConfigMeta[];
}

/** defaultRegistry 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const defaultRegistry = (): string => {
  return process.env.NPM_REGISTRY || process.env.NPM_CONFIG_REGISTRY || 'https://registry.npmmirror.com';
};

/** 创建并初始化所需的createDefaultConfig目标对象或实例。
 * @returns 处理结果
 */
export const createDefaultConfig = (): AppConfig => {
  return {
    // 配置对象字段项
    /** passwordHash 字段配置 */
    passwordHash: null,
    // 配置对象字段项
    /** registry 字段配置 */
    registry: null,
    // 配置对象字段项
    /** currentEnvId 字段配置 */
    currentEnvId: '',
    // 配置对象字段项
    /** publicPathPrefixes 字段配置 */
    publicPathPrefixes: [],
    // 配置对象字段项
    /** environments 字段配置 */
    environments: {},
    // 配置对象字段项
    /** customConfigs 字段配置 */
    customConfigs: [],
  };
};

/** atomicWriteJson 函数的业务处理逻辑。
 * @param file 文件绝对路径
 * @param data 数据内容
 */
export const atomicWriteJson = (file: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 局部变量 tmp 用于当前步骤处理
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
};

/** 读取并返回所需的readJsonSafe数据结果。
 * @param file 文件绝对路径
 * @param fallback fallback 入参
 * @returns 处理结果
 */
export const readJsonSafe = <T>(file: string, fallback: T): T => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 文本内容字符串，供后续处理使用
    const text = fs.readFileSync(file, 'utf8');
    return JSON.parse(text) as T;
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch {
    return fallback;
  }
};

// 局部变量 cached 用于当前步骤处理
let cached: { dir: string; config: AppConfig } | null = null;

/** normalizeConfig 函数的业务处理逻辑。
 * @param raw raw 入参
 * @returns 处理结果
 */
export const normalizeConfig = (raw: Partial<AppConfig>): AppConfig => {
  // 局部变量 base 用于当前步骤处理
  const base = createDefaultConfig();
  return {
    // 配置对象字段项
    /** passwordHash 字段配置 */
    passwordHash: typeof raw.passwordHash === 'string' ? raw.passwordHash : null,
    // 配置对象字段项
    /** registry 字段配置 */
    registry: typeof raw.registry === 'string' && raw.registry.trim() ? raw.registry.trim() : null,
    // 配置对象字段项
    /** currentEnvId 字段配置 */
    currentEnvId: typeof raw.currentEnvId === 'string' ? raw.currentEnvId : base.currentEnvId,
    // 配置对象字段项
    /** publicPathPrefixes 字段配置 */
    publicPathPrefixes: Array.isArray(raw.publicPathPrefixes)
      ? raw.publicPathPrefixes.filter((p): p is string => typeof p === 'string' && p.startsWith('/') && p !== '/')
      : [],
    // 配置对象字段项
    /** environments 字段配置 */
    environments: raw.environments && typeof raw.environments === 'object' && !Array.isArray(raw.environments)
      ? raw.environments
      : {},
    // 配置对象字段项
    /** customConfigs 字段配置 */
    customConfigs: Array.isArray(raw.customConfigs) ? raw.customConfigs : [],
  };
};

/** 读取并返回所需的getConfig数据结果。
 * @returns 处理结果
 */
export const getConfig = (): AppConfig => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!cached || cached.dir !== paths.dataDir) {
    /** reloadConfig 字段配置 */
    reloadConfig();
  }
  return cached!.config;
};

/** reloadConfig 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const reloadConfig = (): AppConfig => {
  fs.mkdirSync(paths.dataDir, { recursive: true });
  fs.mkdirSync(paths.envsDir, { recursive: true });
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  fs.mkdirSync(paths.toolBackupsDir, { recursive: true });
  fs.mkdirSync(paths.cacheDir, { recursive: true });
  fs.mkdirSync(paths.logsDir, { recursive: true });
  // 局部变量 file 用于当前步骤处理
  const file = paths.configFile;
  // 当前应用配置快照对象，供后续处理使用
  let cfg: AppConfig;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(file)) {
    cfg = createDefaultConfig();
    /** atomicWriteJson 字段配置 */
    atomicWriteJson(file, cfg);
  // 上方条件不满足时执行备选分支处理
  } else {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      cfg = normalizeConfig(JSON.parse(fs.readFileSync(file, 'utf8')));
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch {
      // 局部变量 backup 用于当前步骤处理
      const backup = `${file}.corrupt-${Date.now()}`;
      // 尝试执行下方操作，异常时交由捕获块处理
      try { fs.copyFileSync(file, backup); } catch { }
      cfg = createDefaultConfig();
      /** atomicWriteJson 字段配置 */
      atomicWriteJson(file, cfg);
    }
  }
  cached = { dir: paths.dataDir, config: cfg };
  return cfg;
};

/** 写入或更新对应的saveConfig配置与数据。
 */
export const saveConfig = (): void => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!cached) {
    return;
  }
  /** atomicWriteJson 字段配置 */
  atomicWriteJson(paths.configFile, cached.config);
};

/** 写入或更新对应的updateConfig配置与数据。
 * @param mutator mutator 入参
 * @returns 处理结果
 */
export const updateConfig = (mutator: (cfg: AppConfig) => void): AppConfig => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  /** mutator 字段配置 */
  mutator(cfg);
  /** saveConfig 字段配置 */
  saveConfig();
  return cfg;
};

/** effectiveRegistry 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const effectiveRegistry = (): string => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  return cfg.registry && cfg.registry.trim() ? cfg.registry.trim() : defaultRegistry();
};

/** registryInfo 函数的业务处理逻辑。
 */
export const registryInfo = () => {
  return { default: defaultRegistry(), saved: getConfig().registry, effective: effectiveRegistry() };
};
