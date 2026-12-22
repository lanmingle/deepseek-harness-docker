// 固定中文界面文案字典与查询 Hook（本系统仅提供中文界面）
import { create } from 'zustand';

// 只读中文语言状态结构
type I18nState = {
  /** 当前固定语言为 zh */
  lang: 'zh';
};

// 语言状态 store（固定中文，不提供多语言切换）
export const useI18nStore = create<I18nState>(() => ({
  /** lang 字段值 */
  lang: 'zh',
}));

// 中文界面字典表
const MESSAGES: Record<string, string> = {
  appName: 'DSH 管理后台',
  loginTitle: '登录管理后台',
  loginSubtitle: 'DeepSeek Harness 工作台与运行环境管理',
  password: '管理密码',
  passwordPlaceholder: '请输入管理密码',
  loginAction: '登录',
  loggingIn: '登录中…',
  wrongPassword: '密码错误',
  openDsh: '打开工作台',
  restart: '重启',
  start: '启动',
  stop: '停止',
  changePassword: '修改密码',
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
  refresh: '刷新',
  save: '保存',
  cancel: '取消',
  confirm: '确认',
  close: '关闭',
  delete: '删除',
  edit: '编辑',
  running: '运行中',
  starting: '启动中',
  stopped: '已停止',
  error: '异常',
  loading: '加载中…',
  retry: '重试',
};

/** 返回固定中文界面翻译函数，t(key) 按字典键名取中文文案。
 */
export const useI18n = () => {
  const lang = useI18nStore((s) => s.lang);
  const t = (key: string): string => {
    return MESSAGES[key] || key;
  };
  return { lang, t };
};
