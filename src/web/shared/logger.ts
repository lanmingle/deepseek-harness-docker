// 前端统一日志封装入口：避免组件中直接散落裸控制台输出

/** logClientError 处理逻辑。
 * @param message 提示消息文本
 */
export const logClientError = (message: string): void => {
  // 仅在开发或错误排查场景向控制台写入一次封装日志
  // 控制分支处理说明
  /** if  字段配置 */
  if (typeof window !== 'undefined' && window.console) {
    window.console.info(`[dsh-admin] ${message}`);
  }
};
