// 固定中文界面文案字典与无订阅的文案查询 Hook

// 中文界面文案表，键名供组件通过 t() 引用
export const MESSAGES: Record<string, string> = {
  appName: 'DSH 管理后台',
  loginTitle: '登录管理后台',
  loginSubtitle: 'DeepSeek Harness 工作台与运行环境管理',
  password: '管理密码',
  passwordPlaceholder: '请输入管理密码',
  loginAction: '登录',
  loggingIn: '登录中…',
  openDsh: '打开工作台',
  restart: '重启',
  start: '启动',
  stop: '停止',
  logout: '退出登录',
  overview: '运行概览',
  versions: '版本管理',
  environments: '环境管理',
  storage: '存储管理',
  files: '文件管理',
  terminal: '终端命令',
  toolConfigs: '工具配置',
  plugins: '插件管理',
  logs: '运行日志',
  settings: '系统设置',
  settingsGeneral: '常规设置',
  settingsCleanup: '数据清理',
  settingsAccount: '账号安全',
  cancel: '取消',
  confirm: '确认',
  close: '关闭',
  running: '运行中',
  starting: '启动中',
  stopped: '已停止',
  error: '异常',
  loading: '加载中…',
  compatible: '兼容',
  incompatible: '不兼容',
  exempted: '已豁免',
};

// 缺少键时回退键名，避免界面渲染空白
const t = (key: string): string => MESSAGES[key] || key;

// 固定语言与查询函数的常量对象，保证 useI18n() 每次返回同一引用且不触发订阅
const I18N = { lang: 'zh' as const, t };

export const useI18n = () => I18N;
