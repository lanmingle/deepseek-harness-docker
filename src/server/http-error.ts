// http-error.ts 模块：提供对应的类型、常量与函数封装
/** handle 函数的业务处理逻辑。
 */
// http-error.ts 模块：封装该文件相关的类型、常量与函数实现
/** handle 函数的业务处理逻辑。
 */
export class HttpError extends Error {
  // 构造带 HTTP 状态码与附加字段的错误实例
  /** constructor 处理逻辑。
   * @param public public 入参
   * @param message 提示消息文本
   * @param public public 入参
   */
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    /** super 字段配置 */
    super(message);
  }
}
