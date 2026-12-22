// 被测对象：src/server/auth.ts 的密码校验、会话生命周期与 Cookie 属性
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { hashPassword, verifyPassword, checkPassword, changePassword, isEnvManaged, createSession, validateSession, destroySession, clearAllSessions, parseCookies, buildSessionCookie, buildClearSessionCookie } from '../src/server/auth';
import { updateConfig, getConfig } from '../src/server/config';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-auth-'));
  process.env.DATA_DIR = tmpDir;
  delete process.env.ADMIN_PASSWORD;
  clearAllSessions();
  getConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.ADMIN_PASSWORD;
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
});

describe('auth', () => {
  it('scrypt hash 和校验正确密码通过、错误密码拒绝', () => {
    const h = hashPassword('my-secret-pass');
    expect(h.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('my-secret-pass', h)).toBe(true);
    expect(verifyPassword('wrong-pass', h)).toBe(false);
    expect(verifyPassword('my-secret-pass', 'invalid')).toBe(false);
    expect(hashPassword('my-secret-pass')).not.toBe(h);
  });

  it('环境变量 ADMIN_PASSWORD 优先并锁定改密', () => {
    updateConfig((c) => { c.passwordHash = hashPassword('local-pass'); });
    process.env.ADMIN_PASSWORD = 'env-pass';
    expect(isEnvManaged()).toBe(true);
    expect(checkPassword('env-pass')).toBe(true);
    expect(checkPassword('local-pass')).toBe(false);
    expect(() => changePassword('env-pass', 'new-pass')).toThrow(/环境变量/);
  });

  it('未设环境变量时可改密，改密后旧密码失效且 session 清空', () => {
    updateConfig((c) => { c.passwordHash = hashPassword('old-pass'); });
    expect(checkPassword('old-pass')).toBe(true);
    expect(() => changePassword('wrong', 'new-pass')).toThrow(/不正确/);
    const sid = createSession();
    changePassword('old-pass', 'new-pass');
    expect(checkPassword('new-pass')).toBe(true);
    expect(checkPassword('old-pass')).toBe(false);
    expect(validateSession(sid)).toBe(false);
  });

  it('session 生命周期与 cookie 属性正确', () => {
    const sid = createSession();
    expect(validateSession(sid)).toBe(true);
    destroySession(sid);
    expect(validateSession(sid)).toBe(false);

    const sid2 = createSession();
    const httpCookie = buildSessionCookie(sid2, { headers: {} } as unknown as IncomingMessage);
    expect(httpCookie).toContain('HttpOnly');
    expect(httpCookie).toContain('SameSite=Lax');
    expect(httpCookie).not.toContain('Secure');

    const httpsCookie = buildSessionCookie(sid2, { headers: { 'x-forwarded-proto': 'https' } } as unknown as IncomingMessage);
    expect(httpsCookie).toContain('Secure');
    expect(buildClearSessionCookie()).toContain('Max-Age=0');
    expect(parseCookies('a=1; b=hello%20world')).toEqual({ a: '1', b: 'hello world' });
  });
});
