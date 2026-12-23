// 管理容器内 PTY 终端会话与 WebSocket 双向桥接（支持多会话与重连缓冲恢复）
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Duplex } from 'node:stream';

import { WebSocket, WebSocketServer } from 'ws';

import { paths } from './paths';

// 通过 createRequire 加载 CommonJS 版 node-pty，确保运行期稳定拿到 spawn 导出
const nodeRequire = createRequire(fs.existsSync('/app/package.json') ? '/app/package.json' : `${process.cwd()}/package.json`);
// 已加载的 node-pty 模块句柄
const pty = nodeRequire('node-pty') as typeof import('node-pty');

// 单个终端会话在内存中保留的最大输出字符数（用于断线重放）
const MAX_BUFFER_CHARS = 65536;
// 无客户端连接会话的最长保留时间（5 分钟无连接自动回收，减少闲置 Bash 进程占用）
const IDLE_TTL_MS = 5 * 60 * 1000;
// 单帧 WebSocket 消息最大负载字节数，防止超大帧耗尽内存
const MAX_WS_PAYLOAD = 1024 * 1024;
// 终端行列数的合法范围
const MIN_COLS = 20;
const MAX_COLS = 300;
const MIN_ROWS = 5;
const MAX_ROWS = 100;
const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;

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
  clients: Set<SessionWebSocket>;
  // 无连接空闲回收定时器
  idleTimer: NodeJS.Timeout | null;
  // 是否已发送过退出通知，保证销毁与进程退出只通知一次
  exitNotified: boolean;
}

// 附带已订阅会话集合的连接对象，避免多处强制类型断言
interface SessionWebSocket extends WebSocket {
  sessionIds: Set<string>;
}

const sessions = new Map<string, TerminalSession>();
const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_WS_PAYLOAD });
wss.on('error', (err: Error) => {
  console.error('[manager] 终端 WSS 异常:', err.message);
});

const sendJson = (ws: WebSocket, payload: Record<string, unknown>): void => {
  // 连接非打开状态时静默跳过避免写入异常
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  try {
    ws.send(JSON.stringify(payload));
  } catch (e) {
    console.error('[manager] 终端 WS 发送失败:', e instanceof Error ? e.message : String(e));
  }
};

/** 归一化终端列数：有限数向下取整并限制在 20..300，非法值回退默认 80。 */
const normalizeCols = (value: unknown): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return DEFAULT_COLS;
  }
  return Math.max(MIN_COLS, Math.min(MAX_COLS, Math.floor(n)));
};

/** 归一化终端行数：有限数向下取整并限制在 5..100，非法值回退默认 24。 */
const normalizeRows = (value: unknown): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return DEFAULT_ROWS;
  }
  return Math.max(MIN_ROWS, Math.min(MAX_ROWS, Math.floor(n)));
};

/** 解析会话工作目录：非绝对路径或不存在/非目录时回退到配置的工作目录或根目录。 */
const resolveSessionCwd = (cwd: string): string => {
  const fallback = fs.existsSync(paths.workDir) ? paths.workDir : '/';
  if (!cwd || !path.isAbsolute(cwd)) {
    return fallback;
  }
  try {
    const resolved = path.resolve(cwd);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return resolved;
    }
  } catch {
    // 路径无效时按回退目录处理
  }
  return fallback;
};

/** 向会话订阅者发送一次 exit 通知，同时清理客户端订阅关系，避免重复通知。 */
const notifyExitOnce = (session: TerminalSession, code: number): void => {
  if (session.exitNotified) {
    return;
  }
  session.exitNotified = true;
  const id = session.id;
  for (const ws of session.clients) {
    sendJson(ws, { type: 'exit', id, code });
    ws.sessionIds.delete(id);
  }
  session.clients.clear();
};

const destroySession = (id: string, notify: boolean): void => {
  const session = sessions.get(id);
  if (!session) {
    return;
  }
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }
  sessions.delete(id);
  try { session.term.kill(); } catch { }
  if (notify) {
    notifyExitOnce(session, -1);
  }
};

const createSession = (cwd: string, cols: number, rows: number): TerminalSession => {
  const resolvedCwd = resolveSessionCwd(cwd);
  const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
  const term = pty.spawn(shell, ['--login'], {
    name: 'xterm-256color',
    cols: normalizeCols(cols),
    rows: normalizeRows(rows),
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
    exitNotified: false,
  };
  term.onData((data: string) => {
    session.buffer = (session.buffer + data).slice(-MAX_BUFFER_CHARS);
    for (const ws of session.clients) {
      sendJson(ws, { type: 'output', id: session.id, data });
    }
  });
  term.onExit(({ exitCode }: { exitCode: number }) => {
    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
    sessions.delete(session.id);
    notifyExitOnce(session, exitCode);
  });
  sessions.set(session.id, session);
  return session;
};

interface AttachClientOptions {
  ws: SessionWebSocket;
  session: TerminalSession;
  cols: number;
  rows: number;
}

const attachClient = (params: AttachClientOptions): void => {
  const { ws, session, cols, rows } = params;
  if (session.idleTimer) {
    clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }
  session.clients.add(ws);
  try { session.term.resize(normalizeCols(cols), normalizeRows(rows)); } catch { }
  sendJson(ws, { type: 'ready', id: session.id, cwd: session.cwd });
  if (session.buffer) {
    sendJson(ws, { type: 'output', id: session.id, data: session.buffer, replay: true });
  }
  ws.sessionIds.add(session.id);
};

const handleMessage = (ws: SessionWebSocket, raw: string): void => {
  let parsed: unknown;
  // JSON 解析失败时返回错误帧而不中断连接
  try {
    parsed = JSON.parse(raw);
  } catch {
    sendJson(ws, { type: 'error', message: '消息格式不是有效 JSON' });
    return;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    sendJson(ws, { type: 'error', message: '消息格式无效' });
    return;
  }
  const msg = parsed as Record<string, unknown>;

  if (msg.type === 'attach') {
    const reqId = typeof msg.id === 'string' ? msg.id : '';
    const cols = normalizeCols(msg.cols);
    const rows = normalizeRows(msg.rows);
    const existing = reqId ? sessions.get(reqId) : undefined;
    // 指定会话存在则重连原会话，否则新建会话
    const session = existing || createSession(typeof msg.cwd === 'string' ? msg.cwd : '', cols, rows);
    attachClient({ ws: ws, session: session, cols: cols, rows: rows });
    return;
  }

  if (msg.type === 'input') {
    const id = String(msg.id || '');
    // 仅允许操作本连接已订阅的会话，防止跨连接写入
    if (!ws.sessionIds.has(id)) {
      return;
    }
    const s = sessions.get(id);
    if (s) {
      s.term.write(String(msg.data ?? ''));
    }
    return;
  }

  if (msg.type === 'resize') {
    const id = String(msg.id || '');
    if (!ws.sessionIds.has(id)) {
      return;
    }
    const s = sessions.get(id);
    if (s) {
      try { s.term.resize(normalizeCols(msg.cols), normalizeRows(msg.rows)); } catch { }
    }
    return;
  }

  if (msg.type === 'kill') {
    const id = String(msg.id || '');
    if (!ws.sessionIds.has(id)) {
      return;
    }
    destroySession(id, true);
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
    const conn = ws as SessionWebSocket;
    conn.sessionIds = new Set();
    // 先注册错误监听再处理业务消息，防止异常帧触发未处理 error 使进程退出
    conn.on('error', (err: Error) => {
      console.error('[manager] 终端 WS 错误:', err.message);
      try { conn.close(); } catch { }
    });
    conn.on('message', (data: Buffer | string) => {
      try {
        handleMessage(conn, data.toString());
      } catch (e) {
        console.error('[manager] 终端消息处理异常:', e instanceof Error ? e.message : String(e));
        sendJson(conn, { type: 'error', message: '消息处理失败' });
      }
    });
    conn.on('close', () => {
      const ids = conn.sessionIds || new Set<string>();
      for (const id of ids) {
        const s = sessions.get(id);
        if (!s) {
          continue;
        }
        s.clients.delete(conn);
        // 没有其它客户端连接时安排空闲定时回收
        if (s.clients.size === 0 && !s.idleTimer) {
          s.idleTimer = setTimeout(() => {
            s.idleTimer = null;
            destroySession(id, false);
          }, IDLE_TTL_MS);
          s.idleTimer.unref();
        }
      }
    });
  });
};

/** 主动终止指定终端会话；会话不存在时返回 false。 */
export const terminateSession = (id: string): boolean => {
  if (!sessions.has(id)) {
    return false;
  }
  destroySession(id, true);
  return true;
};

/** 返回当前所有终端 PTY 进程 PID，供内存统计按进程树归类。 */
export const getTerminalPtyPids = (): number[] => {
  return Array.from(sessions.values())
    .map((s) => s.term.pid)
    .filter((p): p is number => typeof p === 'number' && p > 0);
};

export const closeAllTerminals = (): void => {
  for (const id of Array.from(sessions.keys())) {
    destroySession(id, false);
  }
};
