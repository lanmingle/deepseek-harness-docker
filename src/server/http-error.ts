// 业务错误类型：封装 HTTP 状态码、错误消息与可选附加字段，供接口层统一转换为 JSON 响应
export class HttpError extends Error {
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}
