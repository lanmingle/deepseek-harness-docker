// 前端路由路径与接口前缀的集中常量配置

// 管理后端 API 根前缀
export const API_BASE = '/__admin/api';

// 应用路由 basename（与后端挂载前缀一致）
export const ROUTER_BASENAME = '/__admin';

// 应用内路由路径常量集合，组件跳转统一引用避免硬编码拼错
export const ROUTES = {
  // 登录页路径
  login: '/login',
  // 概览页路径
  overview: '/overview',
  // 版本管理路径
  versions: '/versions',
  // 环境管理路径
  environments: '/environments',
  // 存储管理路径
  storage: '/storage',
  // 文件管理路径
  files: '/files',
  // 终端 CLI 路径
  terminal: '/terminal',
  // 工具配置路径
  toolConfigs: '/tool-configs',
  // 插件管理路径
  plugins: '/plugins',
  // 运行日志路径
  logs: '/logs',
  // 设置常规页路径
  settingsGeneral: '/settings/general',
  // 设置数据清理页路径
  settingsCleanup: '/settings/cleanup',
  // 设置账号页路径
  settingsAccount: '/settings/account',
} as const;

// 本地持久化 key 前缀（遵循项目前缀与模块段规范）
export const STORAGE_PREFIX = 'dsh-admin:';
