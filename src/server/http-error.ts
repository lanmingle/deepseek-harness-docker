// 业务错误类型：携带 HTTP 状态码与可选附加字段
export class HttpError extends Error {
  // 构造带 HTTP 状态码与附加字段的错误实例
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}
