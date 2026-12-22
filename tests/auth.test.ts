// auth.test.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { hashPassword, verifyPassword, checkPassword, changePassword, isEnvManaged, createSession, validateSession, destroySession, clearAllSessions, parseCookies, buildSessionCookie, buildClearSessionCookie } from '../src/server/auth';
import { updateConfig, getConfig } from '../src/server/config';

// 局部变量 tmpDir 用于当前步骤处理
let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-auth-'));
  process.env.DATA_DIR = tmpDir;
  delete process.env.ADMIN_PASSWORD;
  /** clearAllSessions 字段配置 */
  clearAllSessions();
  /** getConfig 字段配置 */
  getConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.ADMIN_PASSWORD;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
});

describe('auth', () => {
  /** it 字段配置 */
  it('scrypt hash 和校验正确密码通过、错误密码拒绝', () => {
    // 局部变量 h 用于当前步骤处理
    const h = hashPassword('my-secret-pass');
    /** expect 字段配置 */
    expect(h.startsWith('scrypt$')).toBe(true);
    /** expect 字段配置 */
    expect(verifyPassword('my-secret-pass', h)).toBe(true);
    /** expect 字段配置 */
    expect(verifyPassword('wrong-pass', h)).toBe(false);
    /** expect 字段配置 */
    expect(verifyPassword('my-secret-pass', 'invalid')).toBe(false);
    /** expect 字段配置 */
    expect(hashPassword('my-secret-pass')).not.toBe(h);
  });

  /** it 字段配置 */
  it('环境变量 ADMIN_PASSWORD 优先并锁定改密', () => {
    /** updateConfig 字段配置 */
    updateConfig((c) => { c.passwordHash = hashPassword('local-pass'); });
    process.env.ADMIN_PASSWORD = 'env-pass';
    /** expect 字段配置 */
    expect(isEnvManaged()).toBe(true);
    /** expect 字段配置 */
    expect(checkPassword('env-pass')).toBe(true);
    /** expect 字段配置 */
    expect(checkPassword('local-pass')).toBe(false);
    /** expect 字段配置 */
    expect(() => changePassword('env-pass', 'new-pass')).toThrow(/环境变量/);
  });

  /** it 字段配置 */
  it('未设环境变量时可改密，改密后旧密码失效且 session 清空', () => {
    /** updateConfig 字段配置 */
    updateConfig((c) => { c.passwordHash = hashPassword('old-pass'); });
    /** expect 字段配置 */
    expect(checkPassword('old-pass')).toBe(true);
    /** expect 字段配置 */
    expect(() => changePassword('wrong', 'new-pass')).toThrow(/不正确/);
    // 局部变量 sid 用于当前步骤处理
    const sid = createSession();
    /** changePassword 字段配置 */
    changePassword('old-pass', 'new-pass');
    /** expect 字段配置 */
    expect(checkPassword('new-pass')).toBe(true);
    /** expect 字段配置 */
    expect(checkPassword('old-pass')).toBe(false);
    /** expect 字段配置 */
    expect(validateSession(sid)).toBe(false);
  });

  /** it 字段配置 */
  it('session 生命周期与 cookie 属性正确', () => {
    // 局部变量 sid 用于当前步骤处理
    const sid = createSession();
    /** expect 字段配置 */
    expect(validateSession(sid)).toBe(true);
    /** destroySession 字段配置 */
    destroySession(sid);
    /** expect 字段配置 */
    expect(validateSession(sid)).toBe(false);

    // 局部变量 sid2 用于当前步骤处理
    const sid2 = createSession();
    // 局部变量 httpCookie 用于当前步骤处理
    const httpCookie = buildSessionCookie(sid2, { headers: {} } as unknown as IncomingMessage);
    /** expect 字段配置 */
    expect(httpCookie).toContain('HttpOnly');
    /** expect 字段配置 */
    expect(httpCookie).toContain('SameSite=Lax');
    /** expect 字段配置 */
    expect(httpCookie).not.toContain('Secure');

    // 局部变量 httpsCookie 用于当前步骤处理
    const httpsCookie = buildSessionCookie(sid2, { headers: { 'x-forwarded-proto': 'https' } } as unknown as IncomingMessage);
    /** expect 字段配置 */
    expect(httpsCookie).toContain('Secure');
    /** expect 字段配置 */
    expect(buildClearSessionCookie()).toContain('Max-Age=0');
    /** expect 字段配置 */
    expect(parseCookies('a=1; b=hello%20world')).toEqual({ a: '1', b: 'hello world' });
  });
});
