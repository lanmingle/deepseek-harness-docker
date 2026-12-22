// 管理容器内 PTY 终端会话与 WebSocket 双向桥接（支持多会话与重连缓冲恢复）
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

// 通过 createRequire 加载 CommonJS 版 node-pty，确保运行期稳定拿到 spawn 导出
const nodeRequire = createRequire(fs.existsSync('/app/package.json') ? '/app/package.json' : `${process.cwd()}/package.json`);
// 已加载的 node-pty 模块句柄
const pty = nodeRequire('node-pty') as typeof import('node-pty');
import { WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

// 单个终端会话在内存中保留的最大输出字符数（用于断线重放）
const MAX_BUFFER_CHARS = 65536;
// 无客户端连接会话的最长保留时间（5 分钟无连接自动回收，减少闲置 Bash 进程占用）
const IDLE_TTL_MS = 5 * 60 * 1000;

// 配置对象字段项
interface TerminalSession {
  // 会话唯一标识
  /** id 字段说明 */
  id: string;
  // 底层伪终端实例
  /** term 字段说明 */
  term: import('node-pty').IPty;
  // 会话初始与当前工作目录记录
  /** cwd 字段说明 */
  cwd: string;
  // 输出环形缓冲用于新连接重放
  /** buffer 字段说明 */
  buffer: string;
  // 当前订阅此会话的 WebSocket 客户端集合
  /** clients 字段说明 */
  clients: Set<WebSocket>;
  // 无连接空闲回收定时器
  /** idleTimer 字段说明 */
  idleTimer: NodeJS.Timeout | null;
}

// 局部变量 sessions 用于当前步骤处理
const sessions = new Map<string, TerminalSession>();
// 局部变量 wss 用于当前步骤处理
const wss = new WebSocketServer({ noServer: true });

/** sendJson 处理逻辑。
 * @param ws WebSocket 连接对象
 * @param payload payload 入参
 */
const sendJson = (ws: WebSocket, payload: Record<string, unknown>): void => {
  // 连接非打开状态时静默跳过避免写入异常
  // 控制分支处理说明
  /** if  字段配置 */
  if (ws.readyState !== WebSocket.OPEN) {
    return;
  }
  ws.send(JSON.stringify(payload));
};

/** destroySession 处理逻辑。
 * @param id id 入参
 * @param notify notify 入参
 */
const destroySession = (id: string, notify: boolean): void => {
  // 局部变量 session 用于当前步骤处理
  const session = sessions.get(id);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!session) {
    return;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (session.idleTimer) {
    /** clearTimeout 字段配置 */
    clearTimeout(session.idleTimer);
  }
  // 尝试执行下方操作，异常时交由捕获块处理
  try { session.term.kill(); } catch { }
  sessions.delete(id);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (notify) {
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const ws of session.clients) {
      /** sendJson 字段配置 */
      sendJson(ws, { type: 'exit', id, code: -1 });
    }
  }
};

/** createSession 处理逻辑。
 * @param cwd 工作目录路径
 * @param cols 列数
 * @param rows 行数
 * @returns 处理结果
 */
const createSession = (cwd: string, cols: number, rows: number): TerminalSession => {
  // 校验目录存在且为目录，否则回退默认工作目录 /work
  const resolvedCwd = cwd && fs.existsSync(cwd) && fs.statSync(cwd).isDirectory() ? cwd : (fs.existsSync('/work') ? '/work' : '/');
  // 局部变量 shell 用于当前步骤处理
  const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
  // 局部变量 term 用于当前步骤处理
  const term = pty.spawn(shell, ['--login'], {
    // 配置对象字段项
    /** name 字段配置 */
    name: 'xterm-256color',
    // 配置对象字段项
    /** cols 字段配置 */
    cols: Math.max(20, Math.min(300, Math.floor(cols) || 80)),
    // 配置对象字段项
    /** rows 字段配置 */
    rows: Math.max(5, Math.min(100, Math.floor(rows) || 24)),
    // 配置对象字段项
    /** cwd 字段配置 */
    cwd: resolvedCwd,
    // 配置对象字段项
    /** env 字段配置 */
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'C.UTF-8' } as Record<string, string>,
  });
  // 局部变量 session 用于当前步骤处理
  const session: TerminalSession = {
    // 配置对象字段项
    /** id 字段配置 */
    id: crypto.randomUUID(),
    term,
    // 配置对象字段项
    /** cwd 字段配置 */
    cwd: resolvedCwd,
    // 配置对象字段项
    /** buffer 字段配置 */
    buffer: '',
    // 配置对象字段项
    /** clients 字段配置 */
    clients: new Set(),
    // 配置对象字段项
    /** idleTimer 字段配置 */
    idleTimer: null,
  };
  term.onData((data: string) => {
    session.buffer = (session.buffer + data).slice(-MAX_BUFFER_CHARS);
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const ws of session.clients) {
      /** sendJson 字段配置 */
      sendJson(ws, { type: 'output', id: session.id, data });
    }
  });
  term.onExit(({ exitCode }: { exitCode: number }) => {
    // 唯一标识字符串，供后续处理使用
    const id = session.id;
    sessions.delete(id);
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const ws of session.clients) {
      /** sendJson 字段配置 */
      sendJson(ws, { type: 'exit', id, code: exitCode });
    }
  });
  sessions.set(session.id, session);
  return session;
};

/** attachClient 函数的具名参数选项。 */
interface AttachClientOptions {
  /** ws 参数值 */
  ws: WebSocket;
  /** session 参数值 */
  session: TerminalSession;
  /** cols 参数值 */
  cols: number;
  /** rows 参数值 */
  rows: number;
}



/** attachClient 处理逻辑。
 * @param params 函数具名参数选项对象
 */
const attachClient = (params: AttachClientOptions): void => {
  // 从对象参数中解构业务入参
  const { ws, session, cols, rows } = params;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (session.idleTimer) { clearTimeout(session.idleTimer); session.idleTimer = null; }
  session.clients.add(ws);
  // 尝试执行下方操作，异常时交由捕获块处理
  try { session.term.resize(Math.max(20, Math.min(300, cols)), Math.max(5, Math.min(100, rows))); } catch { }
  /** sendJson 字段配置 */
  sendJson(ws, { type: 'ready', id: session.id, cwd: session.cwd });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (session.buffer) {
    /** sendJson 字段配置 */
    sendJson(ws, { type: 'output', id: session.id, data: session.buffer, replay: true });
  }
  (ws as unknown as { sessionIds: Set<string> }).sessionIds ??= new Set();
  (ws as unknown as { sessionIds: Set<string> }).sessionIds.add(session.id);
};

/** handleMessage 处理逻辑。
 * @param ws WebSocket 连接对象
 * @param raw raw 入参
 */
const handleMessage = (ws: WebSocket, raw: string): void => {
  // 消息解析对象，供后续处理使用
  let msg: Record<string, unknown>;
  // JSON 解析失败时返回错误帧而不中断连接
  try { msg = JSON.parse(raw) as Record<string, unknown>; } catch { sendJson(ws, { type: 'error', message: '消息格式不是有效 JSON' }); return; }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (msg.type === 'attach') {
    // 局部变量 reqId 用于当前步骤处理
    const reqId = typeof msg.id === 'string' ? msg.id : '';
    // 局部变量 cols 用于当前步骤处理
    const cols = Number(msg.cols) || 80;
    // 局部变量 rows 用于当前步骤处理
    const rows = Number(msg.rows) || 24;
    // 局部变量 existing 用于当前步骤处理
    const existing = reqId ? sessions.get(reqId) : undefined;
    // 指定会话存在则重连原会话，否则新建会话
    const session = existing || createSession(String(msg.cwd || '/work'), cols, rows);
    /** attachClient 字段配置 */
    attachClient({ ws: ws, session: session, cols: cols, rows: rows });
    return;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (msg.type === 'input') {
    // 局部变量 s 用于当前步骤处理
    const s = sessions.get(String(msg.id || ''));
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (s) {
      s.term.write(String(msg.data ?? ''));
    }
    return;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (msg.type === 'resize') {
    // 局部变量 s 用于当前步骤处理
    const s = sessions.get(String(msg.id || ''));
    // 局部变量 cols 用于当前步骤处理
    const cols = Number(msg.cols) || 80;
    // 局部变量 rows 用于当前步骤处理
    const rows = Number(msg.rows) || 24;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (s) { try { s.term.resize(Math.max(20, Math.min(300, cols)), Math.max(5, Math.min(100, rows))); } catch { } }
    return;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (msg.type === 'kill') {
    /** destroySession 字段配置 */
    destroySession(String(msg.id || ''), true);
    return;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (msg.type === 'list') {
    /** sendJson 字段配置 */
    sendJson(ws, {
      // 配置对象字段项
      /** type 字段配置 */
      type: 'list',
      // 配置对象字段项
      /** sessions 字段配置 */
      sessions: Array.from(sessions.values()).map((s) => ({ id: s.id, cwd: s.cwd, clients: s.clients.size })),
    });
  }
};

/** handleTerminalUpgrade 处理逻辑。
 * @param req HTTP 请求对象
 * @param socket socket 入参
 * @param head head 入参
 */
export const handleTerminalUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    (ws as unknown as { sessionIds: Set<string> }).sessionIds = new Set();
    ws.on('message', (data: Buffer | string) => {
      /** handleMessage 字段配置 */
      handleMessage(ws, data.toString());
    });
    ws.on('close', () => {
      // 局部变量 ids 用于当前步骤处理
      const ids = (ws as unknown as { sessionIds: Set<string> }).sessionIds || new Set<string>();
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const id of ids) {
        // 局部变量 s 用于当前步骤处理
        const s = sessions.get(id);
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!s) {
          continue;
        }
        s.clients.delete(ws);
        // 没有其它客户端连接时安排空闲定时回收
        // 控制分支处理说明
        /** if  字段配置 */
        if (s.clients.size === 0 && !s.idleTimer) {
          s.idleTimer = setTimeout(() => destroySession(id, false), IDLE_TTL_MS);
          s.idleTimer.unref();
        }
      }
    });
  });
};

/** closeAllTerminals 处理逻辑。
 */
export const closeAllTerminals = (): void => {
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const id of Array.from(sessions.keys())) {
    /** destroySession 字段配置 */
    destroySession(id, false);
  }
};
