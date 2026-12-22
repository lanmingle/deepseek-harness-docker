// 管理后台前后端共享数据结构类型声明

// DSH 进程运行状态快照
/** handle 函数的业务处理逻辑。
 */
export interface DshStatus {
  // 生命周期状态
  /** handle 函数的业务处理逻辑。
   */
  state: 'stopped' | 'starting' | 'running' | 'error';
  // HTTP 是否已就绪
  /** handle 函数的业务处理逻辑。
   */
  httpReady: boolean;
  // 当前运行进程所属环境 ID
  /** handle 函数的业务处理逻辑。
   */
  runningEnvId: string | null;
  // 当前运行 DSH 版本
  /** handle 函数的业务处理逻辑。
   */
  runningDshVersion: string | null;
  // 进程 PID（未运行时空）
  /** handle 函数的业务处理逻辑。
   */
  pid: number | null;
  // 启动时间戳毫秒
  /** handle 函数的业务处理逻辑。
   */
  startedAt: number | null;
  // 运行秒数
  /** handle 函数的业务处理逻辑。
   */
  uptimeSec: number;
  // 上次退出信息
  /** handle 函数的业务处理逻辑。
   */
  lastExit: string | null;
}

// 运行环境视图对象
/** handle 函数的业务处理逻辑。
 */
export interface EnvInfo {
  // 环境唯一 ID
  /** handle 函数的业务处理逻辑。
   */
  id: string;
  // 环境显示名称
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  // 绑定的 DSH 版本目录名
  /** handle 函数的业务处理逻辑。
   */
  dshVersion: string;
  // 工作目录路径
  /** handle 函数的业务处理逻辑。
   */
  workDir: string;
  // 备注文本
  /** handle 函数的业务处理逻辑。
   */
  note: string;
  // 创建时间 ISO
  /** handle 函数的业务处理逻辑。
   */
  createdAt: string;
  // 数据目录是否存在
  /** handle 函数的业务处理逻辑。
   */
  dirExists: boolean;
  // 绑定的程序是否存在
  /** handle 函数的业务处理逻辑。
   */
  programExists: boolean;
  // 进程是否在运行
  /** handle 函数的业务处理逻辑。
   */
  running: boolean;
  // HTTP 是否已就绪
  /** handle 函数的业务处理逻辑。
   */
  httpReady?: boolean;
  // 是否当前激活环境
  /** handle 函数的业务处理逻辑。
   */
  isCurrent: boolean;
  // 数据占用字节数
  /** handle 函数的业务处理逻辑。
   */
  size: number;
}

// DSH 程序库条目
/** handle 函数的业务处理逻辑。
 */
export interface ProgramInfo {
  // 安装目录名
  /** handle 函数的业务处理逻辑。
   */
  dirName: string;
  // 包内真实版本号
  /** handle 函数的业务处理逻辑。
   */
  version: string;
  // 是否镜像预装版本
  /** handle 函数的业务处理逻辑。
   */
  isPreset: boolean;
  // 引用该版本的环境列表
  /** handle 函数的业务处理逻辑。
   */
  usedBy: { id: string; name: string }[];
  // 引用数量
  /** handle 函数的业务处理逻辑。
   */
  usedByCount: number;
  // 目录大小字节数
  /** handle 函数的业务处理逻辑。
   */
  size: number;
}

// 插件条目
/** handle 函数的业务处理逻辑。
 */
export interface PluginItem {
  // 插件包名
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  // 已装版本
  /** handle 函数的业务处理逻辑。
   */
  version: string;
  // 依赖声明 spec
  /** handle 函数的业务处理逻辑。
   */
  spec?: string;
  // 是否在启用列表
  /** handle 函数的业务处理逻辑。
   */
  enabled: boolean;
  // 插件类别
  /** handle 函数的业务处理逻辑。
   */
  kind: 'third-party' | 'official-optional' | 'core';
  // 与目标 DSH 版本兼容状态
  /** handle 函数的业务处理逻辑。
   */
  compat: string;
  // 声明的版本要求文本
  /** handle 函数的业务处理逻辑。
   */
  requirement?: string;
  // 是否受核心保护
  /** handle 函数的业务处理逻辑。
   */
  protected: boolean;
  // 当前版本的豁免 DSH 版本列表
  /** handle 函数的业务处理逻辑。
   */
  exemptions?: string[];
  // 该包全部豁免记录
  /** handle 函数的业务处理逻辑。
   */
  allExemptionsForPackage?: { key: string; versions: string[] }[];
  // 官方可选包描述
  /** handle 函数的业务处理逻辑。
   */
  description?: string;
}

// 任务状态类型
/** handle 函数的业务处理逻辑。
 */
export type TaskStatus = 'running' | 'success' | 'error' | 'cancelled';

// 后台任务摘要
/** handle 函数的业务处理逻辑。
 */
export interface TaskInfo {
  // 任务 ID
  /** handle 函数的业务处理逻辑。
   */
  id: string;
  // 任务类型
  /** handle 函数的业务处理逻辑。
   */
  type: string;
  // 任务显示名称
  /** handle 函数的业务处理逻辑。
   */
  label: string;
  // 所属环境 ID
  /** handle 函数的业务处理逻辑。
   */
  envId?: string;
  // 任务状态
  /** handle 函数的业务处理逻辑。
   */
  status: TaskStatus;
  // 开始时间 ISO
  /** handle 函数的业务处理逻辑。
   */
  startedAt: string;
  // 结束时间 ISO
  /** handle 函数的业务处理逻辑。
   */
  endedAt?: string;
  // 错误摘要文本
  /** handle 函数的业务处理逻辑。
   */
  error?: string;
  // 任务结构化结果（可能包含业务失败码、失败列表等）
  /** handle 函数的业务处理逻辑。
   */
  result?: Record<string, unknown>;
}

// 聚合状态接口返回结构
/** handle 函数的业务处理逻辑。
 */
export interface SystemState {
  // 请求成功标志
  /** handle 函数的业务处理逻辑。
   */
  ok: boolean;
  // DSH 运行状态
  /** handle 函数的业务处理逻辑。
   */
  dsh: DshStatus;
  // 镜像预装版本
  /** handle 函数的业务处理逻辑。
   */
  presetVersion: string;
  // 认证托管信息
  /** handle 函数的业务处理逻辑。
   */
  auth: { envManaged: boolean };
  // 环境列表
  /** handle 函数的业务处理逻辑。
   */
  environments: EnvInfo[];
  // 当前激活环境 ID
  /** handle 函数的业务处理逻辑。
   */
  currentEnvId: string;
  // 程序缺失回退信息
  /** handle 函数的业务处理逻辑。
   */
  runtimeFallback: { from: string; to: string } | null;
  // token 状态
  /** handle 函数的业务处理逻辑。
   */
  token: { present: boolean; source: string | null };
  // loopback 替换统计
  /** handle 函数的业务处理逻辑。
   */
  loopback: { replacedCount: number; checkedScripts: number };
  // npm 源信息
  /** handle 函数的业务处理逻辑。
   */
  registry: { default: string; saved: string | null; effective: string };
  // 公开路径前缀
  /** handle 函数的业务处理逻辑。
   */
  publicPathPrefixes: string[];
  // 工具链版本状态
  /** handle 函数的业务处理逻辑。
   */
  toolchains: { loading: boolean; items: { name: string; version: string }[] };
  // 宿主环境摘要
  /** handle 函数的业务处理逻辑。
   */
  envInfo: Record<string, string | number | boolean>;
  // 最近任务
  /** handle 函数的业务处理逻辑。
   */
  tasks: TaskInfo[];
}

// 插件列表接口返回结构
/** handle 函数的业务处理逻辑。
 */
export interface PluginsPayload {
  // 当前操作目标环境摘要
  /** handle 函数的业务处理逻辑。
   */
  env: { id: string; name: string; dshVersion: string; running: boolean };
  // 第三方插件列表
  /** handle 函数的业务处理逻辑。
   */
  plugins: PluginItem[];
  // 官方可选 bundle 列表
  /** handle 函数的业务处理逻辑。
   */
  optionals: PluginItem[];
  // 核心只读列表
  /** handle 函数的业务处理逻辑。
   */
  core: PluginItem[];
  // 镜像默认预装插件清单
  /** handle 函数的业务处理逻辑。
   */
  defaultPlugins: string[];
}

// 文件条目信息
/** handle 函数的业务处理逻辑。
 */
export interface FileEntry {
  // 文件名
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  // 完整路径
  /** handle 函数的业务处理逻辑。
   */
  path: string;
  // 是否目录
  /** handle 函数的业务处理逻辑。
   */
  isDir: boolean;
  // 是否软链
  /** handle 函数的业务处理逻辑。
   */
  isSymlink: boolean;
  // 字节大小
  /** handle 函数的业务处理逻辑。
   */
  size: number;
  // 修改时间 ISO
  /** handle 函数的业务处理逻辑。
   */
  mtime: string;
  // 八进制权限字符串
  /** handle 函数的业务处理逻辑。
   */
  mode: string;
  // 是否可在线编辑
  /** handle 函数的业务处理逻辑。
   */
  editable: boolean;
}

// 目录列表响应
/** handle 函数的业务处理逻辑。
 */
export interface FileListPayload {
  // 当前目录路径
  /** handle 函数的业务处理逻辑。
   */
  path: string;
  // 父目录路径
  /** handle 函数的业务处理逻辑。
   */
  parent: string;
  // 子项列表
  /** handle 函数的业务处理逻辑。
   */
  entries: FileEntry[];
}

// 存储总览响应
/** handle 函数的业务处理逻辑。
 */
export interface StorageOverview {
  // 磁盘总量与余量
  /** handle 函数的业务处理逻辑。
   */
  disk: { total: number; avail: number; used: number; freeRatio: number };
  // 各环境占用
  /** handle 函数的业务处理逻辑。
   */
  envs: { id: string; name: string; running: boolean; size: number; pluginDirSize: number; otherSize: number }[];
  // 程序目录占用
  /** handle 函数的业务处理逻辑。
   */
  programs: { dirName: string; version: string; size: number; isPreset: boolean; usedByCount: number }[];
  // 临时残留统计
  /** handle 函数的业务处理逻辑。
   */
  tempDirs: { size: number; count: number };
  // pnpm store 缓存统计
  /** handle 函数的业务处理逻辑。
   */
  pnpmStore: { path: string; size: number };
  // 日志大小统计
  /** handle 函数的业务处理逻辑。
   */
  log: { path: string; size: number };
  // 备份汇总统计
  /** handle 函数的业务处理逻辑。
   */
  backups: { count: number; size: number };
  // 三方对账异常项
  /** handle 函数的业务处理逻辑。
   */
  orphans: {
    /** handle 函数的业务处理逻辑。
     */
    envDirs: { id: string; size: number; running: boolean }[];
    /** handle 函数的业务处理逻辑。
     */
    missingEnvData: { id: string; name: string; isCurrent: boolean }[];
    /** handle 函数的业务处理逻辑。
     */
    missingPrograms: { id: string; name: string; dshVersion: string }[];
  };
}

// 备份条目
/** handle 函数的业务处理逻辑。
 */
export interface BackupItem {
  // 备份目录名
  /** handle 函数的业务处理逻辑。
   */
  dirName: string;
  // 原环境名
  /** handle 函数的业务处理逻辑。
   */
  envName: string;
  // 原 DSH 版本
  /** handle 函数的业务处理逻辑。
   */
  dshVersion: string;
  // 创建时间
  /** handle 函数的业务处理逻辑。
   */
  createdAt: string;
  // 备份原因
  /** handle 函数的业务处理逻辑。
   */
  reason: string;
  // 大小字节数
  /** handle 函数的业务处理逻辑。
   */
  size: number;
}

// 工具配置档案摘要
/** handle 函数的业务处理逻辑。
 */
export interface ToolProfileMeta {
  // 配置标识 key
  /** handle 函数的业务处理逻辑。
   */
  key: string;
  // 所属工具分组
  /** handle 函数的业务处理逻辑。
   */
  group: string;
  // 显示名称
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  // 文件路径
  /** handle 函数的业务处理逻辑。
   */
  path: string;
  // 可选候选路径列表（多候选档案）
  /** 候选路径列表 */
  candidates?: string[];
  // 自定义档案的候选路径配置
  /** 自定义候选路径配置 */
  candidatePaths?: string[];
  // 语法类型
  /** handle 函数的业务处理逻辑。
   */
  syntax: string;
  // 提示说明
  /** handle 函数的业务处理逻辑。
   */
  hint: string;
  // 文件是否存在
  /** handle 函数的业务处理逻辑。
   */
  exists: boolean;
  // 字节大小
  /** handle 函数的业务处理逻辑。
   */
  size: number;
  // 修改时间
  /** handle 函数的业务处理逻辑。
   */
  mtime: string | null;
  // 自定义项 ID（仅自定义项有）
  /** handle 函数的业务处理逻辑。
   */
  id?: string;
  // 备注（仅自定义项有）
  /** handle 函数的业务处理逻辑。
   */
  note?: string;
}

// 工具配置详情
/** handle 函数的业务处理逻辑。
 */
export interface ToolProfileDetail extends ToolProfileMeta {
  // 文件文本内容
  /** handle 函数的业务处理逻辑。
   */
  content: string;
  // SSH 公钥附加列表
  /** handle 函数的业务处理逻辑。
   */
  sshPublicKeys?: { file: string; publicKey: string; fingerprint: string; privateExists: boolean }[];
  // 授权公钥非空行列表
  /** handle 函数的业务处理逻辑。
   */
  authorizedLines?: string[];
}

// 单进程内存占用条目
/** 执行对应的处理逻辑。
 */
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
/** 执行对应的处理逻辑。
 */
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
