// 前端路由路径与后端接口前缀的集中常量定义

export const API_BASE = '/__admin/api';

// 前端路由 basename，必须与后端管理前缀保持一致
export const ROUTER_BASENAME = '/__admin';

// 站内路由路径表，各页面跳转统一引用以避免硬编码
export const ROUTES = {
  login: '/login',
  overview: '/overview',
  versions: '/versions',
  environments: '/environments',
  storage: '/storage',
  files: '/files',
  terminal: '/terminal',
  toolConfigs: '/tool-configs',
  plugins: '/plugins',
  logs: '/logs',
  settingsGeneral: '/settings/general',
  settingsCleanup: '/settings/cleanup',
  settingsAccount: '/settings/account',
} as const;

export const STORAGE_PREFIX = 'dsh-admin:';
