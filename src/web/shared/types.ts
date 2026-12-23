// 管理后台前后端共享的数据结构类型声明

/** DSH 进程运行状态快照（时间戳为毫秒，运行时长单位为秒）。 */
export interface DshStatus {
  state: 'stopped' | 'starting' | 'running' | 'error';
  httpReady: boolean;
  runningEnvId: string | null;
  runningDshVersion: string | null;
  pid: number | null;
  startedAt: number | null;
  uptimeSec: number;
  lastExit: string | null;
}

/** 运行环境视图对象；id 为环境配置键（环境接口路径参数），dshVersion 为绑定版本的目录名。 */
export interface EnvInfo {
  id: string;
  name: string;
  dshVersion: string;
  workDir: string;
  note: string;
  createdAt: string;
  dirExists: boolean;
  programExists: boolean;
  running: boolean;
  httpReady?: boolean;
  procState?: 'running' | 'starting' | 'error' | 'stopped';
  template?: 'seed' | 'official';
  isCurrent: boolean;
  size: number;
}

/** DSH 程序库条目；dirName 为安装目录名，version 为包内真实版本号。 */
export interface ProgramInfo {
  dirName: string;
  version: string;
  isPreset: boolean;
  usedBy: { id: string; name: string }[];
  usedByCount: number;
  size: number;
}

/** 插件条目；allExemptionsForPackage 汇总该包各精确版本键下的全部豁免记录。 */
export interface PluginItem {
  name: string;
  version: string;
  spec?: string;
  enabled: boolean;
  kind: 'third-party' | 'official-optional' | 'core';
  compat: string;
  requirement?: string;
  protected: boolean;
  exemptions?: string[];
  allExemptionsForPackage?: { key: string; versions: string[] }[];
  description?: string;
}

/** 后台任务状态：running 为进行中，其余均为终态。 */
export type TaskStatus = 'running' | 'success' | 'error' | 'cancelled';

/** 后台任务摘要；result 携带业务失败码、失败列表、待批准构建与重试上下文等结构化结果。 */
export interface TaskInfo {
  id: string;
  type: string;
  label: string;
  envId?: string;
  status: TaskStatus;
  startedAt: string;
  endedAt?: string;
  error?: string;
  result?: Record<string, unknown>;
}

/** /state 聚合状态响应；runtimeFallback 仅在绑定版本缺失并回退预装版本时非空。 */
export interface SystemState {
  ok: boolean;
  dsh: DshStatus;
  presetVersion: string;
  auth: { envManaged: boolean };
  environments: EnvInfo[];
  currentEnvId: string;
  runtimeFallback: { from: string; to: string } | null;
  token: { present: boolean; source: string | null };
  loopback: { replacedCount: number; checkedScripts: number };
  registry: { default: string; saved: string | null; effective: string };
  publicPathPrefixes: string[];
  toolchains: { loading: boolean; items: { name: string; version: string }[] };
  envInfo: Record<string, string | number | boolean>;
  tasks: TaskInfo[];
}

/** 插件列表响应；plugins 为第三方插件，optionals 为官方可选包，core 为只读核心组件。 */
export interface PluginsPayload {
  env: { id: string; name: string; dshVersion: string; running: boolean };
  initialized: boolean;
  plugins: PluginItem[];
  optionals: PluginItem[];
  core: PluginItem[];
  defaultPlugins: string[];
  protectedSet?: string[];
}

/** 文件或目录条目；protected 为 true 时禁止重命名与删除。 */
export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mtime: string;
  mode: string;
  editable: boolean;
  protected?: boolean;
}

/** 目录列表响应。 */
export interface FileListPayload {
  path: string;
  parent: string;
  entries: FileEntry[];
}

/** 存储总览响应：磁盘容量、环境与程序目录占用、缓存、日志和备份统计。 */
export interface StorageOverview {
  disk: { total: number; avail: number; used: number; freeRatio: number };
  envs: { id: string; name: string; running: boolean; size: number; pluginDirSize: number; otherSize: number }[];
  programs: { dirName: string; version: string; size: number; isPreset: boolean; usedByCount: number }[];
  tempDirs: { count: number };
  pnpmStore: { path: string; size: number };
  log: { path: string; size: number };
  backups: { count: number; size: number };
}

/** 备份条目；reason 为 delete-env、reset-data 或 inplace-version-change 等原因码。 */
export interface BackupItem {
  dirName: string;
  envName: string;
  dshVersion: string;
  createdAt: string;
  reason: string;
  size: number;
}

/** 工具配置档案摘要；candidates 为后端解析出的候选路径，candidatePaths 为自定义项登记的原始候选路径。 */
export interface ToolProfileMeta {
  key: string;
  group: string;
  name: string;
  path: string;
  candidates?: string[];
  candidatePaths?: string[];
  syntax: string;
  hint: string;
  exists: boolean;
  size: number;
  mtime: string | null;
  id?: string;
  note?: string;
}

/** 工具配置详情；SSH 档案额外返回公钥列表与去掉空行、注释行后的 authorized_keys 内容。 */
export interface ToolProfileDetail extends ToolProfileMeta {
  content: string;
  sshPublicKeys?: { file: string; publicKey: string; fingerprint: string; privateExists: boolean }[];
  authorizedLines?: string[];
}

/** 单进程内存采样；kind 用于区分管理服务、DSH 主进程、插件派生、终端与其他进程。 */
export interface MemoryProcessItem {
  pid: number;
  kind: 'management' | 'dsh-main' | 'plugin' | 'terminal' | 'other';
  label: string;
  rssBytes: number;
}

/** 内存分解汇总；totalRss 为可见进程 RSS 直接相加（共享页未去重），topProcesses 按内存倒序。 */
export interface MemoryBreakdown {
  managementRss: number;
  managementHeap: number;
  dshMainRss: number;
  pluginTotalRss: number;
  terminalTotalRss: number;
  otherTotalRss: number;
  totalRss: number;
  topProcesses: MemoryProcessItem[];
  updatedAt: number;
}
