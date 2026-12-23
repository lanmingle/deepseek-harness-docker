// 被测对象：src/server/proxy.ts 的跳转 Location 归一化与 SESSION_COOKIE 剔除纯函数
import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { SESSION_COOKIE } from '../src/server/auth';
import { normalizeLocation, stripSessionCookie } from '../src/server/proxy';

let previousDshPort: string | undefined;

beforeEach(() => {
  previousDshPort = process.env.DSH_PORT;
  process.env.DSH_PORT = '3079';
});

afterEach(() => {
  if (previousDshPort === undefined) {
    delete process.env.DSH_PORT;
  } else {
    process.env.DSH_PORT = previousDshPort;
  }
});

describe('proxy helpers', () => {
  it('normalizeLocation 将回环 DSH 跳转改写为相对路径并保留 query 与 hash', () => {
    expect(normalizeLocation('http://127.0.0.1:3079/')).toBe('/');
    expect(normalizeLocation('http://127.0.0.1:3079')).toBe('/');
    expect(normalizeLocation('http://127.0.0.1:3079/login?next=%2Ffiles&x=1#top')).toBe('/login?next=%2Ffiles&x=1#top');
    expect(normalizeLocation('http://localhost:3079/dashboard#section')).toBe('/dashboard#section');
    expect(normalizeLocation('http://LOCALHOST:3079/KeepPath?A=B')).toBe('/KeepPath?A=B');
  });

  it('normalizeLocation 对相对路径、协议相对与外部绝对 URL 保持原样', () => {
    expect(normalizeLocation(undefined)).toBeUndefined();
    expect(normalizeLocation('')).toBe('');
    expect(normalizeLocation('/relative/path?x=1')).toBe('/relative/path?x=1');
    expect(normalizeLocation('relative/path')).toBe('relative/path');
    expect(normalizeLocation('//cdn.example.com/asset.js')).toBe('//cdn.example.com/asset.js');
    expect(normalizeLocation('https://accounts.example.com/oauth/authorize?client_id=abc')).toBe('https://accounts.example.com/oauth/authorize?client_id=abc');
    expect(normalizeLocation('http://example.com:3079/x')).toBe('http://example.com:3079/x');
    expect(normalizeLocation('http://127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080/x');
    expect(normalizeLocation('https://127.0.0.1:3079/secure')).toBe('https://127.0.0.1:3079/secure');
  });

  it('normalizeLocation 跟随 DSH_PORT 环境变量识别上游端口', () => {
    process.env.DSH_PORT = '3999';
    expect(normalizeLocation('http://localhost:3999/session/abc?token=1')).toBe('/session/abc?token=1');
    expect(normalizeLocation('http://127.0.0.1:3079/x')).toBe('http://127.0.0.1:3079/x');
  });

  it('stripSessionCookie 仅剔除管理会话 Cookie 并保留其他 Cookie', () => {
    expect(SESSION_COOKIE).toBe('dsh_admin_session');
    expect(stripSessionCookie(undefined)).toBe('');
    expect(stripSessionCookie('')).toBe('');
    expect(stripSessionCookie(`${SESSION_COOKIE}=abc`)).toBe('');
    expect(stripSessionCookie(`${SESSION_COOKIE}=abc; other=1; dsh_other=2`)).toBe('other=1; dsh_other=2');
    expect(stripSessionCookie(`foo=1;${SESSION_COOKIE}=abc;bar=2`)).toBe('foo=1; bar=2');
    expect(stripSessionCookie(`${SESSION_COOKIE}_x=1; ${SESSION_COOKIE}=2; x=y`)).toBe(`${SESSION_COOKIE}_x=1; x=y`);
    expect(stripSessionCookie(` ; ${SESSION_COOKIE}=abc ; `)).toBe('');
    expect(stripSessionCookie('plain; a=b')).toBe('plain; a=b');
  });
});
