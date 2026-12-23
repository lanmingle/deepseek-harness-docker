// 管理后端 HTTP 请求统一封装：处理 JSON 序列化、401 单次跳登录与统一错误对象
import { API_BASE, ROUTER_BASENAME } from '@/config/constants';

// 业务请求错误类，携带 HTTP 状态码与后端返回的扩展字段
export class ApiError extends Error {
  // HTTP 状态码
  status: number;
  // 后端附加字段（如 pendingBuilds 等）
  data?: Record<string, unknown>;

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

interface RequestOptions {
  // HTTP 方法
  method?: string;
  // JSON 请求体
  body?: unknown;
  // multipart 表单数据
  form?: FormData;
  // 中断信号，供页面丢弃过期请求
  signal?: AbortSignal;
}

// 会话过期跳转登录页的单次标志，避免并发 401 重复跳转
let redirecting = false;

export const request = async <T = Record<string, unknown>>(path: string, options: RequestOptions = {}): Promise<T> => {
  // 组装请求头与请求体（multipart 不手工设置 Content-Type 由浏览器带 boundary）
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
      // 会话过期时跳回登录页并保留当前完整地址供回跳
      window.location.assign(`${ROUTER_BASENAME}/login?from=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    // 返回永不 settle 的 Promise 阻断调用方 catch，避免跳转期间重复弹出错误提示
    return new Promise<T>(() => {});
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(String(data.error || `请求失败（HTTP ${res.status}）`), res.status, data);
  }
  return data as T;
};
