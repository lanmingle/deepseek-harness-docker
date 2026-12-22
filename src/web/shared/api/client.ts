// 管理后端 HTTP 请求统一封装：处理 JSON 序列化、401 跳登录与统一错误对象
import { API_BASE } from '@/config/constants';

// 业务请求错误类，携带 HTTP 状态码与后端返回的扩展字段
/** handle 函数的业务处理逻辑。
 */
export class ApiError extends Error {
  // HTTP 状态码
  /** status 字段配置 */
  status: number;
  // 后端附加字段（如 pendingBuilds 等）
  /** data 字段配置 */
  data?: Record<string, unknown>;

  /** constructor 处理逻辑。
   * @param message 提示消息文本
   * @param status 任务目标状态
   * @param data 数据内容
   */
  constructor(message: string, status: number, data?: Record<string, unknown>) {
    /** super 字段配置 */
    super(message);
    this.status = status;
    this.data = data;
  }
}

// 配置对象字段项
interface RequestOptions {
  // HTTP 方法
  /** method 字段说明 */
  method?: string;
  // JSON 请求体
  /** body 字段说明 */
  body?: unknown;
  // multipart 表单数据
  /** form 字段说明 */
  form?: FormData;
}

/** request 处理逻辑。
 * @param path path 入参
 * @param options 可选配置对象
 * @returns 处理结果
 */
export const request = async <T = Record<string, unknown>>(path: string, options: RequestOptions = {}): Promise<T> => {
  // 组装请求头与请求体（multipart 不手工设置 Content-Type 由浏览器带 boundary）
  const headers: Record<string, string> = {};
  // 局部变量 init 用于当前步骤处理
  const init: RequestInit = { method: options.method || (options.body !== undefined || options.form ? 'POST' : 'GET'), credentials: 'same-origin' };
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  // 上方条件不满足时执行备选分支处理
  } else if (options.form) {
    init.body = options.form;
  }
  init.headers = headers;

  // 上游或文件系统响应对象，供后续处理使用
  const res = await fetch(`${API_BASE}${path}`, init);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') {
    // 会话过期时跳回登录页并保留当前完整地址供回跳
    window.location.assign(`/__admin/login?from=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
  // 返回或待写入的数据内容，供后续处理使用
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!res.ok) {
    throw new ApiError(String(data.error || `请求失败（HTTP ${res.status}）`), res.status, data);
  }
  return data as T;
};
