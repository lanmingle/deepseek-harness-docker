// 固定中文界面文案字典与查询 Hook（本系统仅提供中文界面）
import { create } from 'zustand';

// 只读中文语言状态结构
type I18nState = {
  /** 当前固定语言为 zh */
  lang: 'zh';
};

// 语言状态 store（固定中文，不提供多语言切换）
/** useI18nStore 处理逻辑。
 */
export const useI18nStore = create<I18nState>(() => ({
  /** lang 字段值 */
  lang: 'zh',
}));

// 中文界面字典表
const MESSAGES: Record<string, string> = {
  /** appName 字段配置 */
  appName: 'DSH 管理后台',
  /** loginTitle 字段配置 */
  loginTitle: '登录管理后台',
  /** loginSubtitle 字段配置 */
  loginSubtitle: 'DeepSeek Harness Web 管理与转发服务',
  /** password 字段配置 */
  password: '管理密码',
  /** passwordPlaceholder 字段配置 */
  passwordPlaceholder: '请输入管理密码',
  /** loginAction 字段配置 */
  loginAction: '登 录',
  /** loggingIn 字段配置 */
  loggingIn: '登录中...',
  /** wrongPassword 字段配置 */
  wrongPassword: '密码错误',
  /** openDsh 字段配置 */
  openDsh: '打开 DSH',
  /** restart 字段配置 */
  restart: '重启',
  /** start 字段配置 */
  start: '启动',
  /** stop 字段配置 */
  stop: '停止',
  /** changePassword 字段配置 */
  changePassword: '修改密码',
  /** logout 字段配置 */
  logout: '退出登录',
  /** overview 字段配置 */
  overview: '运行概览',
  /** versions 字段配置 */
  versions: '版本管理',
  /** environments 字段配置 */
  environments: '环境管理',
  /** storage 字段配置 */
  storage: '存储管理',
  /** files 字段配置 */
  files: '文件管理',
  /** terminal 字段配置 */
  terminal: '终端命令',
  /** toolConfigs 字段配置 */
  toolConfigs: '工具配置',
  /** plugins 字段配置 */
  plugins: '插件管理',
  /** logs 字段配置 */
  logs: '运行日志',
  /** settings 字段配置 */
  settings: '系统设置',
  /** settingsGeneral 字段配置 */
  settingsGeneral: '常规设置',
  /** settingsCleanup 字段配置 */
  settingsCleanup: '数据清理',
  /** settingsAccount 字段配置 */
  settingsAccount: '账号安全',
  /** refresh 字段配置 */
  refresh: '刷新',
  /** save 字段配置 */
  save: '保存',
  /** cancel 字段配置 */
  cancel: '取消',
  /** confirm 字段配置 */
  confirm: '确认',
  /** close 字段配置 */
  close: '关闭',
  /** delete 字段配置 */
  delete: '删除',
  /** edit 字段配置 */
  edit: '编辑',
  /** running 字段配置 */
  running: '运行中',
  /** starting 字段配置 */
  starting: '启动中',
  /** stopped 字段配置 */
  stopped: '已停止',
  /** error 字段配置 */
  error: '异常',
  /** loading 字段配置 */
  loading: '加载中...',
  /** retry 字段配置 */
  retry: '重试',
};

/** 返回固定中文界面翻译函数，t(key) 按字典键名取中文文案。
 */
export const useI18n = () => {
  // 当前语句或控制分支的作用说明
  const lang = useI18nStore((s) => s.lang);
  /** t 处理逻辑。
   * @param key 键名标识
   * @returns 处理结果
   */
  const t = (key: string): string => {
    return MESSAGES[key] || key;
  };
  return { lang, t };
};
