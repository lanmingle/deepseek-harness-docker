// 管理服务入口：原生 HTTP 负责路由分流（管理接口、静态资源、SSE、下载、终端 WebSocket）与 DSH 反向代理
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { getRequestListener } from '@hono/node-server';

import { createAdminApp } from './app';
import { checkSessionHeaders } from './auth';
import { getConfig } from './config';
import { isDshHttpReady, getDshStatus, stopProcessNow } from './dsh';
import { addSseClient } from './events';
import { resolveSafePath } from './files';
import { paths } from './paths';
import { proxy, handlePageRequest } from './proxy';
import { ensureDefaultEnvironment, startDshFlow } from './services';
import { handleTerminalUpgrade, closeAllTerminals } from './terminal';
import { initToolchains } from './toolchains';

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

const sendJson = (res: http.ServerResponse, status: number, data: unknown): void => {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
};

const redirect = (res: http.ServerResponse, location: string): void => {
  res.writeHead(302, { Location: location, 'Content-Length': 0, 'Cache-Control': 'no-store' });
  res.end();
};

/** 转义 HTML 文本特殊字符，防止日志摘要注入页面结构。 */
const escapeHtml = (text: string): string => {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

/** 返回 SPA 静态资源；urlPath 由调用方单次解码后传入，并校验解析后路径不越出 publicDir。 */
const serveAsset = (res: http.ServerResponse, urlPath: string): void => {
  const rel = urlPath.replace(/^\/+/, '');
  const base = path.resolve(paths.publicDir);
  const full = path.resolve(base, rel);
  if (full !== base && !full.startsWith(base + path.sep)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); res.end('Not Found'); return; }
    const ext = path.extname(full).toLowerCase();
    const cache = rel.startsWith('static/') || rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': cache });
    const stream = fs.createReadStream(full);
    // 读取流 error 时结束响应，避免未监听 error 事件使进程崩溃
    stream.on('error', () => { try { res.end(); } catch { } });
    stream.pipe(res);
  });
};

/** 返回非就绪引导页：starting 状态 3 秒自动刷新，error/stopped 展示中文状态与转义后的退出摘要且不刷新。 */
const serveStartingPage = (res: http.ServerResponse): void => {
  const st = getDshStatus();
  const isStarting = st.state === 'starting';
  const isError = st.state === 'error';
  const title = isStarting ? 'DSH 正在启动' : isError ? 'DSH 启动异常' : 'DSH 已停止';
  const heading = isStarting ? 'DSH 正在准备中' : isError ? 'DSH 启动异常' : 'DSH 已停止';
  let statusLine = '当前状态：正在启动';
  if (isError) {
    statusLine = `当前状态：上次启动异常${st.lastExit ? '（' + escapeHtml(String(st.lastExit)) + '）' : ''}，请检查日志`;
  } else if (!isStarting) {
    statusLine = '当前状态：已停止';
  }
  const refreshMeta = isStarting ? '<meta http-equiv="refresh" content="3">' : '';
  const hint = isStarting
    ? '<p>本页每 3 秒自动刷新，就绪后自动进入工作台</p>'
    : '<p>请进入管理后台查看日志并手动启动，本页不会自动刷新</p>';
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">${refreshMeta}<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
  <style>body{font-family:system-ui,"Microsoft YaHei",sans-serif;background:#f5f7fa;color:#222;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}.card{background:#fff;padding:36px 44px;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,.08);text-align:center}h2{margin:0 0 12px}p{color:#666;margin:8px 0}a{display:inline-block;margin-top:18px;color:#2563eb;text-decoration:none}</style></head>
  <body><div class="card"><h2>${heading}</h2><p>${statusLine}</p>${hint}<a href="/__admin/">进入管理后台查看详情</a></div></body></html>`;
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
};

/** 判断路径是否命中免登录公开前缀；含编码斜杠、反斜杠或 .. 段的路径一律不豁免。 */
const isPublicPrefix = (pathname: string): boolean => {
  if (!pathname || /\\/.test(pathname) || /%2f|%5c/i.test(pathname) || pathname.split('/').includes('..')) {
    return false;
  }
  const prefixes = getConfig().publicPathPrefixes || [];
  return prefixes.some((p) => {
    if (!p || p === '/') {
      return false;
    }
    const clean = p.endsWith('/') ? p.slice(0, -1) : p;
    return pathname === clean || pathname.startsWith(clean + '/');
  });
};

/** HTTP 与 WebSocket 共用的公开路径判断：原始路径含编码斜杠或反斜杠时不免登录。 */
const isPublicPath = (rawPathname: string, decodedPathname: string): boolean => {
  if (/%2f|%5c/i.test(rawPathname) || /\\/.test(rawPathname)) {
    return false;
  }
  return isPublicPrefix(decodedPathname);
};

const app = createAdminApp();
const honoListener = getRequestListener(app.fetch);

const handleHttpRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
  let u: URL;
  try { u = new URL(req.url || '/', 'http://admin.local'); } catch { res.writeHead(400); res.end(); return; }
  const rawPathname = u.pathname;
  let pathname = rawPathname;
  // 仅在此处解码一次，后续路由判断与静态资源都使用解码后的路径
  try { pathname = decodeURIComponent(pathname); } catch { }

  if (pathname === '/__admin/healthz') {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/__admin') {
    redirect(res, '/__admin/');
    return;
  }

  if (pathname.startsWith('/__admin/')) {
    if (pathname === '/__admin/api/events') {
      if (!checkSessionHeaders(req.headers)) { sendJson(res, 401, { ok: false, error: '未登录或会话已过期' }); return; }
      addSseClient(res);
      return;
    }
    if (pathname.startsWith('/__admin/assets/')) {
      serveAsset(res, pathname.slice('/__admin/assets'.length));
      return;
    }
    if (pathname === '/__admin/api/files/download') {
      if (!checkSessionHeaders(req.headers)) { sendJson(res, 401, { ok: false, error: '未登录或会话已过期' }); return; }
      try {
        const full = resolveSafePath(u.searchParams.get('path') || '');
        let st: fs.Stats;
        try {
          st = fs.statSync(full);
        } catch {
          sendJson(res, 404, { ok: false, error: '文件不存在' });
          return;
        }
        if (!st.isFile()) { sendJson(res, 404, { ok: false, error: '文件不存在' }); return; }
        const base = path.basename(full);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': st.size,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(base)}`,
        });
        if (st.size === 0) {
          res.end();
          return;
        }
        const stream = fs.createReadStream(full);
        stream.on('error', () => { try { res.end(); } catch { } });
        stream.pipe(res);
      } catch (e) {
        sendJson(res, 500, { ok: false, error: (e instanceof Error ? e.message : String(e)) });
      }
      return;
    }
    if (pathname === '/__admin/api/storage/download-log') {
      if (!checkSessionHeaders(req.headers)) { sendJson(res, 401, { ok: false, error: '未登录或会话已过期' }); return; }
      // 日志下载整体包裹异常处理，避免文件轮转或读取失败导致未捕获异常
      try {
        const file = paths.dshLogFile;
        if (!fs.existsSync(file)) { sendJson(res, 404, { ok: false, error: '日志文件不存在' }); return; }
        // 不预设 Content-Length，按 chunked 流式输出以兼容日志并发追加与轮转
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="dsh.log"',
        });
        const stream = fs.createReadStream(file);
        stream.on('error', () => { try { res.end(); } catch { } });
        stream.pipe(res);
      } catch (e) {
        if (!res.headersSent) {
          sendJson(res, 500, { ok: false, error: (e instanceof Error ? e.message : String(e)) });
        }
        else {
          try { res.end(); } catch { }
        }
      }
      return;
    }
    try { await honoListener(req, res); } catch (e) {
      console.error('[manager] 未处理请求错误:', (e instanceof Error ? e.message : String(e)) || e);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: (e instanceof Error ? e.message : String(e)) || 'Internal Error' });
      }
      else {
        try { res.end(); } catch { }
      }
    }
    return;
  }

  // DSH 反代路由：公开前缀或已登录会话才放行
  const pub = isPublicPath(rawPathname, pathname);
  if (!pub && !checkSessionHeaders(req.headers)) {
    const wantsHtml = req.method === 'GET' && String(req.headers.accept || '').includes('text/html');
    if (wantsHtml) {
      redirect(res, '/__admin/login?from=' + encodeURIComponent(req.url || '/'));
    }
    else {
      sendJson(res, 401, { ok: false, error: '未登录或会话已过期' });
    }
    return;
  }

  if (!isDshHttpReady()) {
    const wantsHtml = req.method === 'GET' && String(req.headers.accept || '').includes('text/html');
    if (wantsHtml) {
      serveStartingPage(res);
    }
    else {
      sendJson(res, 503, { ok: false, error: 'DSH 尚未就绪或已停止' });
    }
    return;
  }

  const wantsHtml = req.method === 'GET' && String(req.headers.accept || '').includes('text/html');
  if (wantsHtml) {
    try {
      const handled = await handlePageRequest(req, res);
      if (handled) {
        return;
      }
    } catch { }
  }
  proxy.web(req, res);
};

const server = http.createServer((req, res) => {
  // 统一兜底捕获异步处理中的未预期异常，避免未处理拒绝使管理进程退出
  void handleHttpRequest(req, res).catch((e) => {
    console.error('[manager] 请求处理异常:', e instanceof Error ? e.message : String(e));
    if (!res.headersSent) {
      try { sendJson(res, 500, { ok: false, error: '内部服务异常' }); } catch { }
    }
    else {
      try { res.end(); } catch { }
    }
  });
});

// 提高空闲长连接保活窗口，避免同步长任务阻塞事件循环期间连接被过早关闭
server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;

server.on('upgrade', (req, socket, head) => {
  let rawPathname = '/';
  try { rawPathname = new URL(req.url || '/', 'http://admin.local').pathname; } catch { }
  let pathname = rawPathname;
  try { pathname = decodeURIComponent(rawPathname); } catch { }
  const fail = (code: number, text: string) => {
    try {
      socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    } catch { try { socket.destroy(); } catch { } }
  };
  if (pathname === '/__admin/api/terminal/ws') {
    if (!checkSessionHeaders(req.headers)) {
      return fail(401, 'Unauthorized');
    }
    handleTerminalUpgrade(req, socket, head);
    return;
  }
  if (pathname.startsWith('/__admin') || rawPathname.startsWith('/__admin')) {
    return fail(404, 'Not Found');
  }
  if (!isPublicPath(rawPathname, pathname) && !checkSessionHeaders(req.headers)) {
    return fail(401, 'Unauthorized');
  }
  if (!isDshHttpReady()) {
    return fail(502, 'Bad Gateway');
  }
  if (req.headers.origin) {
    req.headers.origin = paths.dshOrigin;
  }
  proxy.ws(req, socket, head);
});

let shuttingDown = false;
const shutdown = async (signal: string): Promise<void> => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`[manager] 收到 ${signal}，正在停止 DSH 子进程并退出...`);
  try {
    closeAllTerminals();
    await stopProcessNow();
  } catch { }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

ensureDefaultEnvironment();
// 延迟 15 秒在低优先级后台探测工具链版本，避免与 DSH 启动争抢 CPU 与内存
setTimeout(() => initToolchains(), 15000).unref();

server.listen(paths.port, '0.0.0.0', () => {
  console.log(`[manager] 管理服务已启动，监听 0.0.0.0:${paths.port}`);
  console.log(`[manager] 管理后台: http://<host>:${paths.port}/__admin/`);
  console.log(`[manager] 数据目录: ${paths.dataDir}，工作目录: ${paths.workDir}，DSH 安装目录: ${paths.dshInstallDir}`);
  // 默认不自动启动 DSH，仅当 DSH_AUTO_START 严格等于 true 时拉起
  if (process.env.DSH_AUTO_START === 'true') {
    try { startDshFlow(); } catch (e) { console.error('[manager] 自动启动 DSH 失败:', (e instanceof Error ? e.message : String(e))); }
  }
});
