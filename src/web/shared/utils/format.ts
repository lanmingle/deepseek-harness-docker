// 字节、时间与运行时长等格式化纯函数工具集

/** formatBytes 处理逻辑。
 * @param bytes bytes 入参
 * @returns 处理结果
 */
export const formatBytes = (bytes: number | null | undefined): string => {
  // 空值统一显示占位横线
  // 控制分支处理说明
  /** if  字段配置 */
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) {
    return '-';
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (bytes < 1024 ** 2) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (bytes < 1024 ** 3) {
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  }
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
};

/** formatTime 处理逻辑。
 * @param value 目标值
 * @param lang 界面语言代码
 * @returns 处理结果
 */
export const formatTime = (value: string | number | null | undefined, lang: 'zh' | 'en'): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!value) {
    return '-';
  }
  // 数据对象，供后续处理使用
  const d = new Date(value);
  // 非法日期输入安全回退占位
  // 控制分支处理说明
  /** if  字段配置 */
  if (Number.isNaN(d.getTime())) {
    return '-';
  }
  return d.toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', { hour12: false });
};

/** formatUptime 处理逻辑。
 * @param seconds seconds 入参
 * @returns 处理结果
 */
export const formatUptime = (seconds: number): string => {
  // 局部变量 sec 用于当前步骤处理
  const sec = Math.max(0, Math.floor(seconds || 0));
  // 局部变量 h 用于当前步骤处理
  const h = Math.floor(sec / 3600);
  // 当前配置文件内容对象，供后续处理使用
  const m = Math.floor((sec % 3600) / 60);
  // 局部变量 s 用于当前步骤处理
  const s = sec % 60;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (h > 0) {
    return `${h}h ${m}m ${s}s`;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (m > 0) {
    return `${m}m ${s}s`;
  }
  return `${s}s`;
};
