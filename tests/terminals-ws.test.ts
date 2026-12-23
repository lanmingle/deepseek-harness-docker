// 被测对象：src/server/terminal.ts 的 WebSocket 升级鉴权、畸形帧 error 隔离、超大帧关闭与 terminateSession 单次 exit 通知
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';
import { WebSocket } from 'ws';

import { checkSessionHeaders, clearAllSessions, createSession, SESSION_COOKIE } from '../src/server/auth';
import { closeAllTerminals, handleTerminalUpgrade, terminateSession } from '../src/server/terminal';

type JsonObject = Record<string, unknown>;

interface Probe {
  ws: WebSocket;
  frames: JsonObject[];
  getOutput: () => string;
  closed: Promise<number>;
  sendJson: (message: JsonObject) => void;
  sendRaw: (text: string) => void;
}

let tmpDir: string;
let workDir: string;
let previousWorkDir: string | undefined;
let server: http.Server | null = null;
let port = 0;
let activeClients: Set<WebSocket>;
let activeSockets: Set<Socket>;

const asObject = (value: unknown): JsonObject => {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};
};

const sleep = (ms: number): Promise<void> => {
  return new Promise((resolve) => setTimeout(resolve, ms));
};

const waitUntil = async (predicate: () => boolean, timeoutMs: number, label: string): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await sleep(20);
  }
  throw new Error(`等待超时: ${label}`);
};

const openProbe = (cookie: string): Promise<Probe> => {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/__admin/api/terminal/ws`, { headers: { cookie } });
    activeClients.add(ws);
    const frames: JsonObject[] = [];
    let output = '';
    let opened = false;
    const closed = new Promise<number>((resolveClose) => {
      ws.once('close', (code: number) => {
        resolveClose(code);
      });
    });
    const onEarlyError = (err: Error): void => {
      if (!opened) {
        reject(err);
      }
    };
    ws.once('error', onEarlyError);
    ws.on('message', (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(data)) as unknown;
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return;
      }
      const frame = parsed as JsonObject;
      frames.push(frame);
      if (frame.type === 'output' && typeof frame.data === 'string') {
        output += frame.data;
      }
    });
    ws.once('open', () => {
      opened = true;
      ws.off('error', onEarlyError);
      // 打开后的错误统一由 close 事件与断言处理，避免未监听的 error 事件导致进程退出
      ws.on('error', () => { });
      resolve({
        ws,
        frames,
        getOutput: () => output,
        closed,
        sendJson: (message: JsonObject) => {
          ws.send(JSON.stringify(message));
        },
        sendRaw: (text: string) => {
          ws.send(text);
        },
      });
    });
  });
};

const waitForClose = (probe: Probe, timeoutMs: number, label: string): Promise<number> => {
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => { reject(new Error(`等待超时: ${label}`)); }, timeoutMs);
    probe.closed.then((code) => {
      clearTimeout(timer);
      resolve(code);
    }, (err) => {
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    });
  });
};

const requestUpgradeStatus = (urlPath: string, headers: Record<string, string>): Promise<number> => {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: urlPath,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        ...headers,
      },
      timeout: 3000,
    });
    req.on('response', (res) => {
      const status = res.statusCode || 0;
      res.resume();
      resolve(status);
    });
    req.on('upgrade', (_res, socket) => {
      socket.destroy();
      reject(new Error('未携带有效会话时不应升级成功'));
    });
    req.on('error', (err) => reject(err));
    req.on('timeout', () => { req.destroy(new Error('升级请求超时')); });
    req.end();
  });
};

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-term-ws-'));
  workDir = path.join(tmpDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });
  previousWorkDir = process.env.WORK_DIR;
  process.env.WORK_DIR = workDir;
  clearAllSessions();
  activeClients = new Set();
  activeSockets = new Set();
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  srv.on('connection', (socket: Socket) => {
    activeSockets.add(socket);
    socket.on('close', () => { activeSockets.delete(socket); });
  });
  srv.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://admin.local').pathname;
    } catch {
      // 无法解析的 URL 保持未知路径并按 404 拒绝
    }
    if (pathname !== '/__admin/api/terminal/ws') {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (!checkSessionHeaders(req.headers)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    handleTerminalUpgrade(req, socket, head);
  });
  await new Promise<void>((resolve) => { srv.listen(0, '127.0.0.1', resolve); });
  const addr = srv.address() as AddressInfo | null;
  port = addr ? addr.port : 0;
  expect(port).toBeGreaterThan(0);
  server = srv;
});

afterEach(async () => {
  for (const ws of activeClients) {
    try { ws.terminate(); } catch { }
  }
  activeClients.clear();
  for (const socket of activeSockets) {
    try { socket.destroy(); } catch { }
  }
  activeSockets.clear();
  closeAllTerminals();
  clearAllSessions();
  const srv = server;
  server = null;
  if (srv) {
    srv.closeAllConnections();
    await new Promise<void>((resolve) => { srv.close(() => resolve()); });
  }
  if (previousWorkDir === undefined) {
    delete process.env.WORK_DIR;
  } else {
    process.env.WORK_DIR = previousWorkDir;
  }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
});

describe('终端 WebSocket 集成', () => {
  it('未携带或伪造会话 Cookie 的终端 WS 升级被 401 拒绝', async () => {
    const noCookie = await requestUpgradeStatus('/__admin/api/terminal/ws', {});
    expect(noCookie).toBe(401);
    const badCookie = await requestUpgradeStatus('/__admin/api/terminal/ws', { cookie: `${SESSION_COOKIE}=forged-token` });
    expect(badCookie).toBe(401);
  });

  it('畸形 JSON、null、字符串与数组帧返回 error 帧且连接与服务器保持存活', async () => {
    const token = createSession();
    const probe = await openProbe(`${SESSION_COOKIE}=${token}`);
    try {
      probe.sendJson({ type: 'attach', cwd: workDir, cols: 80, rows: 24 });
      await waitUntil(() => probe.frames.some((frame) => frame.type === 'ready' && typeof frame.id === 'string'), 4000, 'terminal ready');
      const ready = probe.frames.find((frame) => frame.type === 'ready');
      const sessionId = ready ? String(ready.id) : '';

      const cases: { raw: string; message: string }[] = [
        { raw: '{not-json', message: '消息格式不是有效 JSON' },
        { raw: 'null', message: '消息格式无效' },
        { raw: '"just-a-string"', message: '消息格式无效' },
        { raw: '[1,2,3]', message: '消息格式无效' },
      ];
      for (const item of cases) {
        const before = probe.frames.filter((frame) => frame.type === 'error').length;
        probe.sendRaw(item.raw);
        await waitUntil(() => probe.frames.filter((frame) => frame.type === 'error').length > before, 2000, `error frame ${item.raw}`);
        const errors = probe.frames.filter((frame) => frame.type === 'error');
        expect(errors[errors.length - 1].message).toBe(item.message);
      }
      expect(probe.ws.readyState).toBe(WebSocket.OPEN);

      probe.sendJson({ type: 'list' });
      await waitUntil(() => {
        const lists = probe.frames.filter((frame) => frame.type === 'list');
        const last = lists[lists.length - 1];
        if (!last || !Array.isArray(last.sessions)) {
          return false;
        }
        const sessions = last.sessions as unknown[];
        return sessions.some((entry) => asObject(entry).id === sessionId);
      }, 2000, 'terminal list');

      await sleep(400);
      probe.sendJson({ type: 'input', id: sessionId, data: 'echo TERM_WS_ALIVE_$((40+2))\n' });
      await waitUntil(() => probe.getOutput().includes('TERM_WS_ALIVE_42'), 4000, 'pty echo output');
      expect(probe.ws.readyState).toBe(WebSocket.OPEN);

      const health = await fetch(`http://127.0.0.1:${port}/__admin/healthz`);
      expect(health.status).toBe(200);
      expect(await health.text()).toContain('"ok":true');
      expect(terminateSession(sessionId)).toBe(true);
      await waitUntil(() => probe.frames.some((frame) => frame.type === 'exit' && frame.id === sessionId), 2000, 'session exit');
    } finally {
      probe.ws.terminate();
    }
  });

  it('超过 maxPayload 的帧关闭单连接且服务器存活，主动终止只发送一次 exit', async () => {
    const token = createSession();
    const probe = await openProbe(`${SESSION_COOKIE}=${token}`);
    try {
      probe.sendJson({ type: 'attach', cwd: workDir, cols: 80, rows: 20 });
      await waitUntil(() => probe.frames.some((frame) => frame.type === 'ready' && typeof frame.id === 'string'), 4000, 'terminal ready');
      const ready = probe.frames.find((frame) => frame.type === 'ready');
      const sessionId = ready ? String(ready.id) : '';

      probe.sendRaw('a'.repeat(1024 * 1024 + 512));
      const closeCode = await waitForClose(probe, 4000, 'oversize frame close');
      expect(closeCode).toBe(1009);

      const health = await fetch(`http://127.0.0.1:${port}/__admin/healthz`);
      expect(health.status).toBe(200);
      const healthBody: unknown = await health.json();
      expect(asObject(healthBody).ok).toBe(true);

      const resumed = await openProbe(`${SESSION_COOKIE}=${token}`);
      try {
        resumed.sendJson({ type: 'attach', id: sessionId, cwd: workDir, cols: 80, rows: 20 });
        await waitUntil(() => resumed.frames.some((frame) => frame.type === 'ready' && frame.id === sessionId), 4000, 're-attach existing session');
        expect(terminateSession(sessionId)).toBe(true);
        expect(terminateSession(sessionId)).toBe(false);
        await waitUntil(() => resumed.frames.filter((frame) => frame.type === 'exit' && frame.id === sessionId).length === 1, 3000, 'single exit frame');
        await sleep(300);
        const exits = resumed.frames.filter((frame) => frame.type === 'exit' && frame.id === sessionId);
        expect(exits.length).toBe(1);
        expect(exits[0].code).toBe(-1);
      } finally {
        resumed.ws.terminate();
      }
    } finally {
      probe.ws.terminate();
    }
  });
});
