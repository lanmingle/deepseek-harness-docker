// 登录鉴权：scrypt 密码校验、内存会话表与 Cookie 签发
import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import { getConfig, updateConfig } from './config';
import { HttpError } from './http-error';

export const SESSION_COOKIE = 'dsh_admin_session';
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;
const sessions = new Map<string, number>();

export const safeEqual = (a: string, b: string): boolean => {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};

export const hashPassword = (password: string): string => {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
};

const scryptAsync = (password: string, salt: Buffer, keylen: number): Promise<Buffer> => {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, (err, derivedKey) => {
      if (err) {
        reject(err);
      } else {
        resolve(derivedKey);
      }
    });
  });
};

const hashPasswordAsync = async (password: string): Promise<string> => {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
};

export const verifyPassword = (password: string, stored: string | null | undefined): boolean => {
  if (!stored) {
    return false;
  }
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (!salt.length || !expected.length) {
    return false;
  }
  const actual = crypto.scryptSync(password, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
};

export const verifyPasswordAsync = async (password: string, stored: string | null | undefined): Promise<boolean> => {
  if (!stored) {
    return false;
  }
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (!salt.length || !expected.length) {
    return false;
  }
  try {
    const actual = await scryptAsync(password, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
};

export const isEnvManaged = (): boolean => {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length > 0);
};

export const ensurePasswordInitialized = (): void => {
  if (isEnvManaged()) {
    return;
  }
  const cfg = getConfig();
  if (cfg.passwordHash) {
    return;
  }
  const generated = crypto.randomBytes(12).toString('base64url');
  updateConfig((c) => { c.passwordHash = hashPassword(generated); });
  console.log('============================================================');
  console.log(`[manager] 未设置 ADMIN_PASSWORD，已生成随机管理密码（仅此一次明文显示）: ${generated}`);
  console.log('[manager] 登录后可在「系统设置 → 账号安全」中修改密码；该密码已加盐哈希持久化到 /data。');
  console.log('============================================================');
};

export const checkPassword = async (input: string): Promise<boolean> => {
  if (typeof input !== 'string') {
    return false;
  }
  if (isEnvManaged()) {
    return safeEqual(input, process.env.ADMIN_PASSWORD!);
  }
  return verifyPasswordAsync(input, getConfig().passwordHash);
};

export const changePassword = async (oldPassword: string, newPassword: string): Promise<void> => {
  if (isEnvManaged()) {
    throw new HttpError(403, '密码由环境变量 ADMIN_PASSWORD 托管，不能在页面修改');
  }
  if (!(await checkPassword(oldPassword))) {
    throw new HttpError(400, '当前密码不正确');
  }
  if (!newPassword || !newPassword.trim()) {
    throw new HttpError(400, '新密码不能为空');
  }
  const nextHash = await hashPasswordAsync(newPassword);
  updateConfig((c) => { c.passwordHash = nextHash; });
  clearAllSessions();
};

export const createSession = (): string => {
  const now = Date.now();
  // 会话数量较多时批量清理已过期条目，避免长期运行下 Map 无限增长
  if (sessions.size > 200) {
    for (const [t, exp] of sessions) {
      // 过期令牌移除
      if (exp < now) {
        sessions.delete(t);
      }
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, now + SESSION_TTL_MS);
  return token;
};

export const validateSession = (token: string | undefined): boolean => {
  if (!token) {
    return false;
  }
  const exp = sessions.get(token);
  if (!exp) {
    return false;
  }
  if (exp < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
};

export const destroySession = (token: string): void => {
  sessions.delete(token);
};

export const clearAllSessions = (): void => {
  sessions.clear();
};

export const parseCookies = (header?: string): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!header) {
    return out;
  }
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) {
      continue;
    }
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
};

export const getSessionTokenFromHeaders = (headers: { cookie?: string | string[] }): string | undefined => {
  const raw = Array.isArray(headers.cookie) ? headers.cookie.join('; ') : headers.cookie;
  const cookies = parseCookies(raw);
  return cookies[SESSION_COOKIE];
};

export const checkSessionHeaders = (headers: { cookie?: string | string[] }): boolean => {
  return validateSession(getSessionTokenFromHeaders(headers));
};

/** 按转发协议生成会话 Cookie 响应头。
 * @param token 会话令牌字符串
 * @param forwardedProto 反向代理传入的 X-Forwarded-Proto 头
 * @returns 可直接写入 Set-Cookie 的响应头值
 */
export const buildSessionCookieForProto = (token: string, forwardedProto: string | string[] | undefined): string => {
  // 取代理链中首个协议值并归一化为小写，用于判断是否附加 Secure
  const raw = Array.isArray(forwardedProto) ? forwardedProto.join(',') : (forwardedProto || '');
  const proto = raw.split(',')[0].trim().toLowerCase();
  // HTTPS 终止时附加 Secure，避免 Cookie 明文回传
  const secure = proto === 'https' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`;
};

export const buildSessionCookie = (token: string, req: IncomingMessage): string => {
  return buildSessionCookieForProto(token, req.headers['x-forwarded-proto']);
};

export const buildClearSessionCookie = (): string => {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
};
