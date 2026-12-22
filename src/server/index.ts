// index.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { getRequestListener } from '@hono/node-server';

import { createAdminApp } from './app';
import { checkSessionHeaders } from './auth';
import { getConfig } from './config';
import { isDshHttpReady, getDshStatus } from './dsh';
import { addSseClient } from './events';
import { resolveSafePath } from './files';
import { paths } from './paths';
import { proxy, handlePageRequest } from './proxy';
import { ensureDefaultEnvironment, startDshFlow, stopDshFlow } from './services';
import { handleTerminalUpgrade, closeAllTerminals } from './terminal';
import { initToolchains } from './toolchains';

// 局部变量 MIME 用于当前步骤处理
const MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/** sendJson 函数的业务处理逻辑。
 * @param res HTTP 响应对象
 * @param status 任务目标状态
 * @param data 数据内容
 */
const sendJson = (res: http.ServerResponse, status: number, data: unknown): void => {
  // 解析后的请求体数据，供后续处理使用
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
};

/** redirect 函数的业务处理逻辑。
 * @param res HTTP 响应对象
 * @param location location 入参
 */
const redirect = (res: http.ServerResponse, location: string): void => {
  res.writeHead(302, { Location: location, 'Content-Length': 0, 'Cache-Control': 'no-store' });
  res.end();
};

/** serveAsset 函数的业务处理逻辑。
 * @param res HTTP 响应对象
 * @param urlPath urlPath 入参
 */
const serveAsset = (res: http.ServerResponse, urlPath: string): void => {
  // 局部变量 rel 用于当前步骤处理
  let rel = '';
  // 路径解码失败时直接返回 400，避免异常穿透导致进程退出
  // 控制分支处理说明
  /** try  字段配置 */
  try {
    rel = decodeURIComponent(urlPath).replace(/^\/+/, '');
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  // 局部变量 base 用于当前步骤处理
  const base = path.resolve(paths.publicDir);
  // 文件或目录完整路径，供后续处理使用
  const full = path.resolve(base, rel);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (full !== base && !full.startsWith(base + path.sep)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(full, (err, st) => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (err || !st.isFile()) { res.writeHead(404); res.end('Not Found'); return; }
    // 局部变量 ext 用于当前步骤处理
    const ext = path.extname(full).toLowerCase();
    // 局部变量 cache 用于当前步骤处理
    const cache = rel.startsWith('static/') || rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache });
    // 局部变量 stream 用于当前步骤处理
    const stream = fs.createReadStream(full);
    // 读取流异常时结束响应，避免未监听的 error 事件使进程崩溃
    // 控制分支处理说明
    /** on  字段配置 */
    stream.on('error', () => { try { res.end(); } catch { } });
    /** pipe 字段配置 */
    stream.pipe(res);
  });
};

/** 渲染 serveStartingPage 对应的 React 界面组件。
 * @param res HTTP 响应对象
 */
const serveStartingPage = (res: http.ServerResponse): void => {
  // 文件或进程状态信息，供后续处理使用
  const st = getDshStatus();
  // 局部变量 html 用于当前步骤处理
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DSH 正在启动</title>
  <style>body{font-family:system-ui,"Microsoft YaHei",sans-serif;background:#f5f7fa;color:#222;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}.card{background:#fff;padding:36px 44px;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,.08);text-align:center}h2{margin:0 0 12px}p{color:#666;margin:8px 0}a{display:inline-block;margin-top:18px;color:#2563eb;text-decoration:none}</style></head>
  <body><div class="card"><h2>DSH 正在准备中</h2><p>当前状态：${st.state === 'starting' ? '正在启动' : st.state === 'error' ? '上次启动异常，请检查日志' : '已停止'}</p><p>本页每 3 秒自动刷新，就绪后自动进入工作台</p><a href="/__admin/">进入管理后台查看详情</a></div></body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
};

/** isPublicPrefix 函数的业务处理逻辑。
 * @param pathname pathname 入参
 * @returns 处理结果
 */
const isPublicPrefix = (pathname: string): boolean => {
  // 局部变量 prefixes 用于当前步骤处理
  const prefixes = getConfig().publicPathPrefixes || [];
  return prefixes.some((p) => {
    // 控制分支处理说明
    /** if  字段配置 */
    if (!p || p === '/') {
      return false;
    }
    // 局部变量 clean 用于当前步骤处理
    const clean = p.endsWith('/') ? p.slice(0, -1) : p;
    return pathname === clean || pathname.startsWith(clean + '/');
  });
};

// 局部变量 app 用于当前步骤处理
const app = createAdminApp();
// 局部变量 honoListener 用于当前步骤处理
const honoListener = getRequestListener(app.fetch);

/** handleHttpRequest 处理逻辑。
 * @param req HTTP 请求对象
 * @param res HTTP 响应对象
 * @returns 处理结果
 */
const handleHttpRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
  // 局部变量 u 用于当前步骤处理
  let u: URL;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { u = new URL(req.url || '/', 'http://admin.local'); } catch { res.writeHead(400); res.end(); return; }
  // 局部变量 pathname 用于当前步骤处理
  let pathname = u.pathname;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { pathname = decodeURIComponent(pathname); } catch { }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (pathname === '/__admin/healthz') {
    /** sendJson 字段配置 */
    sendJson(res, 200, { ok: true });
    return;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (pathname === '/__admin') {
    /** redirect 字段配置 */
    redirect(res, '/__admin/');
    return;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (pathname.startsWith('/__admin/')) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (pathname === '/__admin/api/events') {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!checkSessionHeaders(req.headers)) { sendJson(res, 401, { ok: false, error: '未登录' }); return; }
      /** addSseClient 字段配置 */
      addSseClient(res);
      return;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (pathname.startsWith('/__admin/assets/')) {
      /** serveAsset 字段配置 */
      serveAsset(res, pathname.slice('/__admin/assets'.length));
      return;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (pathname === '/__admin/api/files/download') {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!checkSessionHeaders(req.headers)) { sendJson(res, 401, { ok: false, error: '未登录' }); return; }
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 文件或目录完整路径，供后续处理使用
        const full = resolveSafePath(u.searchParams.get('path') || '');
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!fs.existsSync(full) || !fs.statSync(full).isFile()) { sendJson(res, 404, { ok: false, error: '文件不存在' }); return; }
        // 局部变量 base 用于当前步骤处理
        const base = path.basename(full);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': fs.statSync(full).size,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(base)}`,
        });
        // 局部变量 stream 用于当前步骤处理
        const stream = fs.createReadStream(full);
        /** on 字段配置 */
        stream.on('error', () => { try { res.end(); } catch { } });
        /** pipe 字段配置 */
        stream.pipe(res);
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch (e) {
        /** sendJson 字段配置 */
        sendJson(res, 500, { ok: false, error: (e instanceof Error ? e.message : String(e)) });
      }
      return;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (pathname === '/__admin/api/storage/download-log') {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!checkSessionHeaders(req.headers)) { sendJson(res, 401, { ok: false, error: '未登录' }); return; }
      // 日志下载整体包裹异常处理，避免文件轮转或读取失败导致未捕获异常
      // 控制分支处理说明
      /** try  字段配置 */
      try {
        // 局部变量 file 用于当前步骤处理
        const file = paths.dshLogFile;
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!fs.existsSync(file)) { sendJson(res, 404, { ok: false, error: '日志文件不存在' }); return; }
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': fs.statSync(file).size,
          'Content-Disposition': 'attachment; filename="dsh.log"',
        });
        // 局部变量 stream 用于当前步骤处理
        const stream = fs.createReadStream(file);
        /** on 字段配置 */
        stream.on('error', () => { try { res.end(); } catch { } });
        /** pipe 字段配置 */
        stream.pipe(res);
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch (e) {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!res.headersSent) {
          /** sendJson 字段配置 */
          sendJson(res, 500, { ok: false, error: (e instanceof Error ? e.message : String(e)) });
        }
        else {
          // 当前语句或控制分支的作用说明
          try { res.end(); } catch { }
        }
      }
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try { await honoListener(req, res); } catch (e) {
      console.error('[manager] 未处理请求错误:', (e instanceof Error ? e.message : String(e)) || e);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!res.headersSent) {
        /** sendJson 字段配置 */
        sendJson(res, 500, { ok: false, error: (e instanceof Error ? e.message : String(e)) || 'Internal Error' });
      }
      else {
        // 当前语句或控制分支的作用说明
        try { res.end(); } catch { }
      }
    }
    return;
  }

  // DSH 反代路由
  const pub = isPublicPrefix(pathname);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!pub && !checkSessionHeaders(req.headers)) {
    // 局部变量 wantsHtml 用于当前步骤处理
    const wantsHtml = req.method === 'GET' && String(req.headers.accept || '').includes('text/html');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (wantsHtml) {
      /** redirect 字段配置 */
      redirect(res, '/__admin/login?from=' + encodeURIComponent(req.url || '/'));
    }
    else {
      /** sendJson 字段配置 */
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    }
    return;
  }

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!isDshHttpReady()) {
    // 局部变量 wantsHtml 用于当前步骤处理
    const wantsHtml = req.method === 'GET' && String(req.headers.accept || '').includes('text/html');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (wantsHtml) {
      /** serveStartingPage 字段配置 */
      serveStartingPage(res);
    }
    else {
      /** sendJson 字段配置 */
      sendJson(res, 503, { ok: false, error: 'DSH 尚未就绪或已停止' });
    }
    return;
  }

  // 局部变量 wantsHtml 用于当前步骤处理
  const wantsHtml = req.method === 'GET' && String(req.headers.accept || '').includes('text/html');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (wantsHtml) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 handled 用于当前步骤处理
      const handled = await handlePageRequest(req, res);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (handled) {
        return;
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { }
  }
  proxy.web(req, res);
};

// 局部变量 server 用于当前步骤处理
const server = http.createServer((req, res) => {
  // 统一兜底捕获异步处理中的未预期异常，避免未处理拒绝导致管理进程退出
  // 控制分支处理说明
  /** catch 字段配置 */
  void handleHttpRequest(req, res).catch((e) => {
    console.error('[manager] 请求处理异常:', e instanceof Error ? e.message : String(e));
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!res.headersSent) {
      // 尝试补发 500 响应，发送失败时忽略
      try { sendJson(res, 500, { ok: false, error: '内部服务异常' }); } catch { }
    }
    else {
      // 当前语句或控制分支的作用说明
      try { res.end(); } catch { }
    }
  });
});

// 提高空闲长连接保活窗口，避免同步长任务阻塞事件循环期间连接被过早关闭
server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;

server.on('upgrade', (req, socket, head) => {
  // 局部变量 pathname 用于当前步骤处理
  let pathname = '/';
  // 尝试执行下方操作，异常时交由捕获块处理
  try { pathname = new URL(req.url || '/', 'http://admin.local').pathname; } catch { }
  /** fail 函数的业务处理逻辑。
   * @param code 状态码
   * @param text 文本字符串
   */
  const fail = (code: number, text: string) => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { try { socket.destroy(); } catch { } }
  };
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (pathname === '/__admin/api/terminal/ws') {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!checkSessionHeaders(req.headers)) {
      return fail(401, 'Unauthorized');
    }
    /** handleTerminalUpgrade 字段配置 */
    handleTerminalUpgrade(req, socket, head);
    return;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (pathname.startsWith('/__admin')) {
    return fail(404, 'Not Found');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!isPublicPrefix(pathname) && !checkSessionHeaders(req.headers)) {
    return fail(401, 'Unauthorized');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!isDshHttpReady()) {
    return fail(502, 'Bad Gateway');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (req.headers.origin) {
    req.headers.origin = paths.dshOrigin;
  }
  proxy.ws(req, socket, head);
});

// 局部变量 shuttingDown 用于当前步骤处理
let shuttingDown = false;
/** shutdown 函数的业务处理逻辑。
 * @param signal 终止信号名称
 * @returns 处理结果
 */
const shutdown = async (signal: string): Promise<void> => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`[manager] 收到 ${signal}，正在停止 DSH 子进程并退出...`);
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 待处理的值，供后续处理使用
    const { stopProcessNow } = await import('./dsh');
    /** closeAllTerminals 字段配置 */
    closeAllTerminals();
    await stopProcessNow();
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
  server.close(() => process.exit(0));
  /** setTimeout 字段配置 */
  setTimeout(() => process.exit(0), 3000).unref();
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

ensureDefaultEnvironment();
// 延迟 15 秒在低优先级后台探测工具链版本，避免与 DSH 启动争抢 CPU 和内存
setTimeout(() => initToolchains(), 15000).unref();

server.listen(paths.port, '0.0.0.0', () => {
  console.log(`[manager] 管理服务已启动，监听 0.0.0.0:${paths.port}`);
  console.log(`[manager] 管理后台: http://<host>:${paths.port}/__admin/`);
  console.log(`[manager] 数据目录: ${paths.dataDir}，工作目录: ${paths.workDir}，DSH 安装目录: ${paths.dshInstallDir}`);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (process.env.DSH_AUTO_START !== 'false') {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { startDshFlow(); } catch (e) { console.error('[manager] 自动启动 DSH 失败:', (e instanceof Error ? e.message : String(e))); }
  }
});
