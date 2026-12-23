// 管理后端 HTTP 请求封装：JSON 与 multipart 序列化、401 单次跳登录与统一错误对象
import { API_BASE, ROUTER_BASENAME } from '@/config/constants';

/** 业务请求错误：携带 HTTP 状态码与后端附加字段（如 pendingBuilds）。 */
export class ApiError extends Error {
  status: number;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** 请求选项；signal 供页面丢弃过期请求。 */
interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
}

// 会话过期跳转登录页的单次标志，避免并发 401 重复跳转
let redirecting = false;

/**
 * 发送管理后端请求：未指定 method 且带 body/form 时默认使用 POST；
 * 除登录与 /auth/me 外，401 时单次跳转登录页并返回永不 settle 的 Promise，阻止调用方重复报错。
 */
export const request = async <T = Record<string, unknown>>(path: string, options: RequestOptions = {}): Promise<T> => {
  // multipart 请求不手工设置 Content-Type，交由浏览器自动生成 boundary
  const headers: Record<string, string> = {};
  const init: RequestInit = {
    method: options.method || (options.body !== undefined || options.form ? 'POST' : 'GET'),
    credentials: 'same-origin',
    signal: options.signal,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  } else if (options.form) {
    init.body = options.form;
  }
  init.headers = headers;

  const res = await fetch(`${API_BASE}${path}`, init);
  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') {
    if (!redirecting) {
      redirecting = true;
      // 记录当前完整站内地址作为 from，登录成功后原路回跳
      window.location.assign(`${ROUTER_BASENAME}/login?from=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    // 永不 settle 以阻断调用方 catch，避免跳转期间重复弹出错误提示
    return new Promise<T>(() => {});
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(String(data.error || `请求失败（HTTP ${res.status}）`), res.status, data);
  }
  return data as T;
};
