// auth.ts 模块：封装该文件相关的类型、常量与函数实现
import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import { getConfig, updateConfig } from './config';
import { HttpError } from './http-error';

/** SESSION_COOKIE 函数的业务处理逻辑。
 */
export const SESSION_COOKIE = 'dsh_admin_session';
// 局部变量 SESSION_TTL_MS 用于当前步骤处理
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
// 局部变量 sessions 用于当前步骤处理
const sessions = new Map<string, number>();

/** safeEqual 函数的业务处理逻辑。
 * @param a a 入参
 * @param b b 入参
 * @returns 处理结果
 */
export const safeEqual = (a: string, b: string): boolean => {
  // 局部变量 ba 用于当前步骤处理
  const ba = Buffer.from(String(a));
  // 局部变量 bb 用于当前步骤处理
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};

/** hashPassword 函数的业务处理逻辑。
 * @param password 密码字符串
 * @returns 处理结果
 */
export const hashPassword = (password: string): string => {
  // 局部变量 salt 用于当前步骤处理
  const salt = crypto.randomBytes(16);
  // 局部变量 hash 用于当前步骤处理
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
};

/** verifyPassword 函数的业务处理逻辑。
 * @param password 密码字符串
 * @param stored stored 入参
 * @returns 处理结果
 */
export const verifyPassword = (password: string, stored: string | null | undefined): boolean => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!stored) {
    return false;
  }
  // 局部变量 parts 用于当前步骤处理
  const parts = stored.split('$');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  // 局部变量 salt 用于当前步骤处理
  const salt = Buffer.from(parts[1], 'hex');
  // 局部变量 expected 用于当前步骤处理
  const expected = Buffer.from(parts[2], 'hex');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!salt.length || !expected.length) {
    return false;
  }
  // 局部变量 actual 用于当前步骤处理
  const actual = crypto.scryptSync(password, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
};

/** isEnvManaged 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const isEnvManaged = (): boolean => {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length > 0);
};

/** ensurePasswordInitialized 函数的业务处理逻辑。
 */
export const ensurePasswordInitialized = (): void => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (isEnvManaged()) {
    return;
  }
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (cfg.passwordHash) {
    return;
  }
  // 局部变量 generated 用于当前步骤处理
  const generated = crypto.randomBytes(12).toString('base64url');
  /** updateConfig 字段配置 */
  updateConfig((c) => { c.passwordHash = hashPassword(generated); });
  console.log('============================================================');
  console.log(`[manager] 未设置 ADMIN_PASSWORD，已生成随机管理密码（仅此一次明文显示）: ${generated}`);
  console.log('[manager] 登录后可在「设置」中修改密码；该密码已加盐哈希持久化到 /data。');
  console.log('============================================================');
};

/** checkPassword 函数的业务处理逻辑。
 * @param input input 入参
 * @returns 处理结果
 */
export const checkPassword = (input: string): boolean => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (typeof input !== 'string') {
    return false;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (isEnvManaged()) {
    return safeEqual(input, process.env.ADMIN_PASSWORD!);
  }
  return verifyPassword(input, getConfig().passwordHash);
};

/** changePassword 函数的业务处理逻辑。
 * @param oldPassword 原密码
 * @param newPassword 新密码
 */
export const changePassword = (oldPassword: string, newPassword: string): void => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (isEnvManaged()) {
    throw new HttpError(403, '密码由环境变量 ADMIN_PASSWORD 托管，不能在页面修改');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!checkPassword(oldPassword)) {
    throw new HttpError(400, '当前密码不正确');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!newPassword || !newPassword.trim()) {
    throw new HttpError(400, '新密码不能为空');
  }
  /** updateConfig 字段配置 */
  updateConfig((c) => { c.passwordHash = hashPassword(newPassword); });
  /** clearAllSessions 字段配置 */
  clearAllSessions();
};

/** 创建并初始化所需的createSession目标对象或实例。
 * @returns 处理结果
 */
export const createSession = (): string => {
  // 局部变量 now 用于当前步骤处理
  const now = Date.now();
  // 会话数量较多时批量清理已过期条目，避免长期运行下 Map 无限增长
  // 控制分支处理说明
  /** if  字段配置 */
  if (sessions.size > 200) {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const [t, exp] of sessions) {
      // 过期令牌移除
      // 控制分支处理说明
      /** if  字段配置 */
      if (exp < now) {
        sessions.delete(t);
      }
    }
  }
  // 会话或认证令牌字符串，供后续处理使用
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, now + SESSION_TTL_MS);
  return token;
};

/** validateSession 函数的业务处理逻辑。
 * @param token 会话令牌字符串
 * @returns 处理结果
 */
export const validateSession = (token: string | undefined): boolean => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!token) {
    return false;
  }
  // 局部变量 exp 用于当前步骤处理
  const exp = sessions.get(token);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!exp) {
    return false;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (exp < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
};

/** destroySession 函数的业务处理逻辑。
 * @param token 会话令牌字符串
 */
export const destroySession = (token: string): void => {
  sessions.delete(token);
};

/** clearAllSessions 函数的业务处理逻辑。
 */
export const clearAllSessions = (): void => {
  sessions.clear();
};

/** parseCookies 函数的业务处理逻辑。
 * @param header header 入参
 * @returns 处理结果
 */
export const parseCookies = (header?: string): Record<string, string> => {
  // 待输出或返回的数据，供后续处理使用
  const out: Record<string, string> = {};
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!header) {
    return out;
  }
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const part of header.split(';')) {
    // 局部变量 i 用于当前步骤处理
    const i = part.indexOf('=');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (i === -1) {
      continue;
    }
    // 局部变量 k 用于当前步骤处理
    const k = part.slice(0, i).trim();
    // 局部变量 v 用于当前步骤处理
    const v = part.slice(i + 1).trim();
    // 尝试执行下方操作，异常时交由捕获块处理
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
};

/** 读取并返回所需的getSessionTokenFromHeaders数据结果。
 * @param headers headers 入参
 * @returns 处理结果
 */
export const getSessionTokenFromHeaders = (headers: { cookie?: string | string[] }): string | undefined => {
  // 局部变量 raw 用于当前步骤处理
  const raw = Array.isArray(headers.cookie) ? headers.cookie.join('; ') : headers.cookie;
  // 局部变量 cookies 用于当前步骤处理
  const cookies = parseCookies(raw);
  return cookies[SESSION_COOKIE];
};

/** checkSessionHeaders 函数的业务处理逻辑。
 * @param headers headers 入参
 * @returns 处理结果
 */
export const checkSessionHeaders = (headers: { cookie?: string | string[] }): boolean => {
  return validateSession(getSessionTokenFromHeaders(headers));
};

/** 创建并初始化所需的buildSessionCookie目标对象或实例。
 * @param token 会话令牌字符串
 * @param req HTTP 请求对象
 * @returns 处理结果
 */
export const buildSessionCookie = (token: string, req: IncomingMessage): string => {
  // 局部变量 proto 用于当前步骤处理
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  // 局部变量 secure 用于当前步骤处理
  const secure = proto === 'https' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`;
};

/** 创建并初始化所需的buildClearSessionCookie目标对象或实例。
 * @returns 处理结果
 */
export const buildClearSessionCookie = (): string => {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
};
