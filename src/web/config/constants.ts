// 前端路由路径与接口前缀的集中常量配置

// 管理后端 API 根前缀
/** API_BASE 函数的业务处理逻辑。
 */
export const API_BASE = '/__admin/api';

// 应用路由 basename（与后端挂载前缀一致）
/** ROUTER_BASENAME 函数的业务处理逻辑。
 */
export const ROUTER_BASENAME = '/__admin';

// 应用内路由路径常量集合，组件跳转统一引用避免硬编码拼错
/** ROUTES 函数的业务处理逻辑。
 */
export const ROUTES = {
  // 登录页路径
  /** login 字段配置 */
  login: '/login',
  // 概览页路径
  /** overview 字段配置 */
  overview: '/overview',
  // 版本管理路径
  /** versions 字段配置 */
  versions: '/versions',
  // 环境管理路径
  /** environments 字段配置 */
  environments: '/environments',
  // 存储管理路径
  /** storage 字段配置 */
  storage: '/storage',
  // 文件管理路径
  /** files 字段配置 */
  files: '/files',
  // 终端 CLI 路径
  /** terminal 字段配置 */
  terminal: '/terminal',
  // 工具配置路径
  /** toolConfigs 字段配置 */
  toolConfigs: '/tool-configs',
  // 插件管理路径
  /** plugins 字段配置 */
  plugins: '/plugins',
  // 运行日志路径
  /** logs 字段配置 */
  logs: '/logs',
  // 设置常规页路径
  /** settingsGeneral 字段配置 */
  settingsGeneral: '/settings/general',
  // 设置数据清理页路径
  /** settingsCleanup 字段配置 */
  settingsCleanup: '/settings/cleanup',
  // 设置账号页路径
  /** settingsAccount 字段配置 */
  settingsAccount: '/settings/account',
} as const;

// 本地持久化 key 前缀（遵循项目前缀与模块段规范）
/** STORAGE_PREFIX 函数的业务处理逻辑。
 */
export const STORAGE_PREFIX = 'dsh-admin:';
