// 管理容器内 PTY 终端会话与 WebSocket 双向桥接（支持多会话与重连缓冲恢复）
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import type { Duplex } from 'node:stream';

import { WebSocket, WebSocketServer } from 'ws';

// 通过 createRequire 加载 CommonJS 版 node-pty，确保运行期稳定拿到 spawn 导出
const nodeRequire = createRequire(fs.existsSync('/app/package.json') ? '/app/package.json' : `${process.cwd()}/package.json`);
// 已加载的 node-pty 模块句柄
const pty = nodeRequire('node-pty') as typeof import('node-pty');

// 单个终端会话在内存中保留的最大输出字符数（用于断线重放）
const MAX_BUFFER_CHARS = 65536;
// 无客户端连接会话的最长保留时间（5 分钟无连接自动回收，减少闲置 Bash 进程占用）
const IDLE_TTL_MS = 5 * 60 * 1000;

interface TerminalSession {
  // 会话唯一标识
  id: string;
  // 底层伪终端实例
  term: import('node-pty').IPty;
  // 会话初始与当前工作目录记录
  cwd: string;
  // 输出环形缓冲用于新连接重放
  buffer: string;
  // 当前订阅此会话的 WebSocket 客户端集合
  clients: Set<WebSocket>;
  // 无连接空闲回收定时器
  idleTimer: NodeJS.Timeout | null;
}

const sessions = new Map<string, TerminalSession>();
const wss = new WebSocketServer({ noServer: true });

const sendJson = (ws: WebSocket, payload: Record<string, unknown>): void => {
  // 连接非打开状态时静默跳过避免写入异常
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(JSON.stringify(payload));
};

const destroySession = (id: string, notify: boolean): void => {
  const session = sessions.get(id);
  if (!session) {
    return;
  }
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
  }
  try { session.term.kill(); } catch { }
  sessions.delete(id);
  if (notify) {
    for (const ws of session.clients) {
      sendJson(ws, { type: 'exit', id, code: -1 });
    }
  }
};

const createSession = (cwd: string, cols: number, rows: number): TerminalSession => {
  // 校验目录存在且为目录，否则回退默认工作目录 /work
  const resolvedCwd = cwd && fs.existsSync(cwd) && fs.statSync(cwd).isDirectory() ? cwd : (fs.existsSync('/work') ? '/work' : '/');
  const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
  const term = pty.spawn(shell, ['--login'], {
    name: 'xterm-256color',
    cols: Math.max(20, Math.min(300, Math.floor(cols) || 80)),
    rows: Math.max(5, Math.min(100, Math.floor(rows) || 24)),
    cwd: resolvedCwd,
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'C.UTF-8' } as Record<string, string>,
  });
  const session: TerminalSession = {
    id: crypto.randomUUID(),
    term,
    cwd: resolvedCwd,
    buffer: '',
    clients: new Set(),
    idleTimer: null,
  };
  term.onData((data: string) => {
    session.buffer = (session.buffer + data).slice(-MAX_BUFFER_CHARS);
    for (const ws of session.clients) {
      sendJson(ws, { type: 'output', id: session.id, data });
    }
  });
  term.onExit(({ exitCode }: { exitCode: number }) => {
    const id = session.id;
    sessions.delete(id);
    for (const ws of session.clients) {
      sendJson(ws, { type: 'exit', id, code: exitCode });
    }
  });
  sessions.set(session.id, session);
  return session;
};

interface AttachClientOptions {
  ws: WebSocket;
  session: TerminalSession;
  cols: number;
  rows: number;
}

const attachClient = (params: AttachClientOptions): void => {
  const { ws, session, cols, rows } = params;
  if (session.idleTimer) { clearTimeout(session.idleTimer); session.idleTimer = null; }
  session.clients.add(ws);
  try { session.term.resize(Math.max(20, Math.min(300, cols)), Math.max(5, Math.min(100, rows))); } catch { }
  sendJson(ws, { type: 'ready', id: session.id, cwd: session.cwd });
  if (session.buffer) {
    sendJson(ws, { type: 'output', id: session.id, data: session.buffer, replay: true });
  }
  (ws as unknown as { sessionIds: Set<string> }).sessionIds ??= new Set();
  (ws as unknown as { sessionIds: Set<string> }).sessionIds.add(session.id);
};

const handleMessage = (ws: WebSocket, raw: string): void => {
  let msg: Record<string, unknown>;
  // JSON 解析失败时返回错误帧而不中断连接
  try { msg = JSON.parse(raw) as Record<string, unknown>; } catch { sendJson(ws, { type: 'error', message: '消息格式不是有效 JSON' }); return; }

  if (msg.type === 'attach') {
    const reqId = typeof msg.id === 'string' ? msg.id : '';
    const cols = Number(msg.cols) || 80;
    const rows = Number(msg.rows) || 24;
    const existing = reqId ? sessions.get(reqId) : undefined;
    // 指定会话存在则重连原会话，否则新建会话
    const session = existing || createSession(String(msg.cwd || '/work'), cols, rows);
    attachClient({ ws: ws, session: session, cols: cols, rows: rows });
    return;
  }

  if (msg.type === 'input') {
    const s = sessions.get(String(msg.id || ''));
    if (s) {
      s.term.write(String(msg.data ?? ''));
    }
    return;
  }

  if (msg.type === 'resize') {
    const s = sessions.get(String(msg.id || ''));
    const cols = Number(msg.cols) || 80;
    const rows = Number(msg.rows) || 24;
    if (s) { try { s.term.resize(Math.max(20, Math.min(300, cols)), Math.max(5, Math.min(100, rows))); } catch { } }
    return;
  }

  if (msg.type === 'kill') {
    destroySession(String(msg.id || ''), true);
    return;
  }

  if (msg.type === 'list') {
    sendJson(ws, {
      type: 'list',
      sessions: Array.from(sessions.values()).map((s) => ({ id: s.id, cwd: s.cwd, clients: s.clients.size })),
    });
  }
};

export const handleTerminalUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    (ws as unknown as { sessionIds: Set<string> }).sessionIds = new Set();
    ws.on('message', (data: Buffer | string) => {
      handleMessage(ws, data.toString());
    });
    ws.on('close', () => {
      const ids = (ws as unknown as { sessionIds: Set<string> }).sessionIds || new Set<string>();
      for (const id of ids) {
        const s = sessions.get(id);
        if (!s) {
          continue;
        }
        s.clients.delete(ws);
        // 没有其它客户端连接时安排空闲定时回收
        if (s.clients.size === 0 && !s.idleTimer) {
          s.idleTimer = setTimeout(() => destroySession(id, false), IDLE_TTL_MS);
          s.idleTimer.unref();
        }
      }
    });
  });
};

export const closeAllTerminals = (): void => {
  for (const id of Array.from(sessions.keys())) {
    destroySession(id, false);
  }
};
