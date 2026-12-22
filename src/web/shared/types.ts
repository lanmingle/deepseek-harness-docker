// 管理后台前后端共享数据结构类型声明

// DSH 进程运行状态快照
export interface DshStatus {
  // 生命周期状态
  state: 'stopped' | 'starting' | 'running' | 'error';
  // HTTP 是否已就绪
  httpReady: boolean;
  // 当前运行进程所属环境 ID
  runningEnvId: string | null;
  // 当前运行 DSH 版本
  runningDshVersion: string | null;
  // 进程 PID（未运行时空）
  pid: number | null;
  // 启动时间戳毫秒
  startedAt: number | null;
  // 运行秒数
  uptimeSec: number;
  // 上次退出信息
  lastExit: string | null;
}

// 运行环境视图对象
export interface EnvInfo {
  // 环境唯一 ID
  id: string;
  // 环境显示名称
  name: string;
  // 绑定的 DSH 版本目录名
  dshVersion: string;
  // 工作目录路径
  workDir: string;
  // 备注文本
  note: string;
  // 创建时间 ISO
  createdAt: string;
  // 数据目录是否存在
  dirExists: boolean;
  // 绑定的程序是否存在
  programExists: boolean;
  // 进程是否在运行
  running: boolean;
  // HTTP 是否已就绪
  httpReady?: boolean;
  // 是否当前激活环境
  isCurrent: boolean;
  // 数据占用字节数
  size: number;
}

// DSH 程序库条目
export interface ProgramInfo {
  // 安装目录名
  dirName: string;
  // 包内真实版本号
  version: string;
  // 是否镜像预装版本
  isPreset: boolean;
  // 引用该版本的环境列表
  usedBy: { id: string; name: string }[];
  // 引用数量
  usedByCount: number;
  // 目录大小字节数
  size: number;
}

// 插件条目
export interface PluginItem {
  // 插件包名
  name: string;
  // 已装版本
  version: string;
  // 依赖声明 spec
  spec?: string;
  // 是否在启用列表
  enabled: boolean;
  // 插件类别
  kind: 'third-party' | 'official-optional' | 'core';
  // 与目标 DSH 版本兼容状态
  compat: string;
  // 声明的版本要求文本
  requirement?: string;
  // 是否受核心保护
  protected: boolean;
  // 当前版本的豁免 DSH 版本列表
  exemptions?: string[];
  // 该包全部豁免记录
  allExemptionsForPackage?: { key: string; versions: string[] }[];
  // 官方可选包描述
  description?: string;
}

// 任务状态类型
export type TaskStatus = 'running' | 'success' | 'error' | 'cancelled';

// 后台任务摘要
export interface TaskInfo {
  // 任务 ID
  id: string;
  // 任务类型
  type: string;
  // 任务显示名称
  label: string;
  // 所属环境 ID
  envId?: string;
  // 任务状态
  status: TaskStatus;
  // 开始时间 ISO
  startedAt: string;
  // 结束时间 ISO
  endedAt?: string;
  // 错误摘要文本
  error?: string;
  // 任务结构化结果（可能包含业务失败码、失败列表等）
  result?: Record<string, unknown>;
}

// 聚合状态接口返回结构
export interface SystemState {
  // 请求成功标志
  ok: boolean;
  // DSH 运行状态
  dsh: DshStatus;
  // 镜像预装版本
  presetVersion: string;
  // 认证托管信息
  auth: { envManaged: boolean };
  // 环境列表
  environments: EnvInfo[];
  // 当前激活环境 ID
  currentEnvId: string;
  // 程序缺失回退信息
  runtimeFallback: { from: string; to: string } | null;
  // token 状态
  token: { present: boolean; source: string | null };
  // loopback 替换统计
  loopback: { replacedCount: number; checkedScripts: number };
  // npm 源信息
  registry: { default: string; saved: string | null; effective: string };
  // 公开路径前缀
  publicPathPrefixes: string[];
  // 工具链版本状态
  toolchains: { loading: boolean; items: { name: string; version: string }[] };
  // 宿主环境摘要
  envInfo: Record<string, string | number | boolean>;
  // 最近任务
  tasks: TaskInfo[];
}

// 插件列表接口返回结构
export interface PluginsPayload {
  // 当前操作目标环境摘要
  env: { id: string; name: string; dshVersion: string; running: boolean };
  // 第三方插件列表
  plugins: PluginItem[];
  // 官方可选 bundle 列表
  optionals: PluginItem[];
  // 核心只读列表
  core: PluginItem[];
  // 镜像默认预装插件清单
  defaultPlugins: string[];
}

// 文件条目信息
export interface FileEntry {
  // 文件名
  name: string;
  // 完整路径
  path: string;
  // 是否目录
  isDir: boolean;
  // 是否软链
  isSymlink: boolean;
  // 字节大小
  size: number;
  // 修改时间 ISO
  mtime: string;
  // 八进制权限字符串
  mode: string;
  // 是否可在线编辑
  editable: boolean;
}

// 目录列表响应
export interface FileListPayload {
  // 当前目录路径
  path: string;
  // 父目录路径
  parent: string;
  // 子项列表
  entries: FileEntry[];
}

// 存储总览响应
export interface StorageOverview {
  // 磁盘总量与余量
  disk: { total: number; avail: number; used: number; freeRatio: number };
  // 各环境占用
  envs: { id: string; name: string; running: boolean; size: number; pluginDirSize: number; otherSize: number }[];
  // 程序目录占用
  programs: { dirName: string; version: string; size: number; isPreset: boolean; usedByCount: number }[];
  // 临时残留统计
  tempDirs: { size: number; count: number };
  // pnpm store 缓存统计
  pnpmStore: { path: string; size: number };
  // 日志大小统计
  log: { path: string; size: number };
  // 备份汇总统计
  backups: { count: number; size: number };
  // 三方对账异常项
  orphans: {
    envDirs: { id: string; size: number; running: boolean }[];
    missingEnvData: { id: string; name: string; isCurrent: boolean }[];
    missingPrograms: { id: string; name: string; dshVersion: string }[];
  };
}

// 备份条目
export interface BackupItem {
  // 备份目录名
  dirName: string;
  // 原环境名
  envName: string;
  // 原 DSH 版本
  dshVersion: string;
  // 创建时间
  createdAt: string;
  // 备份原因
  reason: string;
  // 大小字节数
  size: number;
}

// 工具配置档案摘要
export interface ToolProfileMeta {
  // 配置标识 key
  key: string;
  // 所属工具分组
  group: string;
  // 显示名称
  name: string;
  // 文件路径
  path: string;
  // 可选候选路径列表（多候选档案）
  /** 候选路径列表 */
  candidates?: string[];
  // 自定义档案的候选路径配置
  /** 自定义候选路径配置 */
  candidatePaths?: string[];
  // 语法类型
  syntax: string;
  // 提示说明
  hint: string;
  // 文件是否存在
  exists: boolean;
  // 字节大小
  size: number;
  // 修改时间
  mtime: string | null;
  // 自定义项 ID（仅自定义项有）
  id?: string;
  // 备注（仅自定义项有）
  note?: string;
}

// 工具配置详情
export interface ToolProfileDetail extends ToolProfileMeta {
  // 文件文本内容
  content: string;
  // SSH 公钥附加列表
  sshPublicKeys?: { file: string; publicKey: string; fingerprint: string; privateExists: boolean }[];
  // 授权公钥非空行列表
  authorizedLines?: string[];
}

// 单进程内存占用条目
export interface MemoryProcessItem {
  /** 进程 PID */
  pid: number;
  /** 进程归属类型 */
  kind: 'management' | 'dsh-main' | 'plugin' | 'terminal' | 'other';
  /** 可读来源标签 */
  label: string;
  /** 常驻内存字节数 */
  rssBytes: number;
}

// 内存分解汇总数据
export interface MemoryBreakdown {
  /** 管理后端常驻内存 */
  managementRss: number;
  /** 管理后端 V8 堆内存 */
  managementHeap: number;
  /** DSH 主进程常驻内存 */
  dshMainRss: number;
  /** 插件子进程合计常驻内存 */
  pluginTotalRss: number;
  /** 终端会话合计常驻内存 */
  terminalTotalRss: number;
  /** 其他辅助进程合计常驻内存 */
  otherTotalRss: number;
  /** 可见进程合计常驻内存 */
  totalRss: number;
  /** 按内存倒序排列的主要进程列表 */
  topProcesses: MemoryProcessItem[];
  /** 采样时间戳 */
  updatedAt: number;
}
