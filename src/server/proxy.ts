// DSH 反向代理：清理上游响应头、注入页面脚本、替换 loopback 判断、launch token 自动换 Cookie 与 WebSocket 转发
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import httpProxy from 'http-proxy';

import { SESSION_COOKIE } from './auth';
import { injectIntoHead, replaceLoopback } from './compat';
import { getToken } from './dsh';
import { paths } from './paths';

// 改写 HTML/JS 响应时允许缓冲的最大字节数，超出直接返回 502 并终结上游流
const MAX_BUFFER_BYTES = 30 * 1024 * 1024;

export const proxyStats = {
  loopbackReplacedCount: 0,
  loopbackCheckedScripts: 0,
};

/** 清洗上游响应头：剔除逐跳头、set-cookie、HSTS 与 content-length，必要时同时剔除 content-encoding。
 * @param raw 上游响应头集合
 * @param extraSkip 额外需要剔除的头名
 * @param stripEncoding 为 true 时同时剔除 content-encoding（仅响应体被改写时使用）
 * @returns 清洗后的响应头对象
 */
const cleanUpstreamHeaders = (raw: http.IncomingHttpHeaders | Headers, extraSkip: string[] = [], stripEncoding = true): Record<string, string | string[]> => {
  const out: Record<string, string | string[]> = {};
  // 剔除逐跳头、set-cookie、HSTS 与 content-length；响应体被改写时再去掉 content-encoding
  const skip = new Set([
    'content-length', 'connection', 'keep-alive', 'transfer-encoding',
    'upgrade', 'proxy-connection', 'set-cookie', 'strict-transport-security', ...extraSkip.map((s) => s.toLowerCase()),
  ]);
  if (stripEncoding) {
    skip.add('content-encoding');
  }
  const entries: [string, string | string[] | undefined][] = raw instanceof Headers
    ? Array.from(raw.entries()).map(([k, v]): [string, string] => [k, String(v)])
    : Object.entries(raw);
  for (const [k, v] of entries) {
    const lk = k.toLowerCase();
    if (skip.has(lk) || v === undefined) {
      continue;
    }
    out[lk] = v;
  }
  return out;
};

const sanitizeCookies = (setCookies: string[]): string[] => {
  return setCookies.map((sc) => sc.replace(/;\s*Domain=[^;]+/gi, ''));
};

/** 将指向上游 DSH 回环源的同源跳转改写为相对路径；相对路径、协议相对 URL 与外部绝对 URL 原样保留。
 * @param loc 上游返回的 Location 头
 * @returns 规范化后的 Location 头
 */
export const normalizeLocation = (loc: string | undefined): string | undefined => {
  if (!loc) {
    return loc;
  }
  if (loc.startsWith('//') || !/^https?:\/\//i.test(loc)) {
    return loc;
  }
  try {
    const u = new URL(loc);
    const isLoopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    if (u.protocol === 'http:' && isLoopback && (u.port || '80') === String(paths.dshPort)) {
      return (u.pathname || '/') + u.search + u.hash;
    }
  } catch {
  }
  return loc;
};

/** 从 Cookie 头中剔除管理后台会话 Cookie，保留 DSH 自身 Cookie。
 * @param cookieHeader 原始 Cookie 头
 * @returns 过滤后的 Cookie 头，全部被剔除时返回空串
 */
export const stripSessionCookie = (cookieHeader: string | undefined): string => {
  if (!cookieHeader) {
    return '';
  }
  const kept: string[] = [];
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const eq = trimmed.indexOf('=');
    const name = eq === -1 ? trimmed : trimmed.slice(0, eq).trim();
    if (name === SESSION_COOKIE) {
      continue;
    }
    kept.push(trimmed);
  }
  return kept.join('; ');
};

/** 上游响应中断时的统一收尾：未发响应头时补 502，已发头时结束响应。 */
const finishUpstreamFailure = (res: ServerResponse, message: string): void => {
  if (res.headersSent) {
    if (!res.writableEnded) {
      try { res.end(); } catch { }
    }
    return;
  }
  res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
};

export const proxy = httpProxy.createProxyServer({
  target: paths.dshOrigin,
  ws: true,
  changeOrigin: true,
  selfHandleResponse: true,
});

proxy.on('proxyReq', (proxyReq, req) => {
  proxyReq.setHeader('accept-encoding', 'identity');
  if (proxyReq.getHeader('origin') || req.headers.origin) {
    proxyReq.setHeader('origin', paths.dshOrigin);
  }
  // 转发给 DSH 时仅剔除管理后台会话 Cookie，保留上游自身 Cookie
  const headerCookie = proxyReq.getHeader('cookie');
  const rawCookie = headerCookie !== undefined ? headerCookie : req.headers.cookie;
  const cookieValue = Array.isArray(rawCookie) ? rawCookie.join('; ') : String(rawCookie || '');
  const filteredCookie = stripSessionCookie(cookieValue);
  if (filteredCookie) {
    proxyReq.setHeader('cookie', filteredCookie);
  } else {
    proxyReq.removeHeader('cookie');
  }
});

proxy.on('proxyRes', (proxyRes, req, res) => {
  const status = proxyRes.statusCode || 502;
  const rawHeaders = { ...proxyRes.headers };
  const loc = normalizeLocation(rawHeaders.location as string | undefined);
  if (loc) {
    rawHeaders.location = loc;
  }
  const setCookie = rawHeaders['set-cookie'] ? sanitizeCookies(rawHeaders['set-cookie'] as string[]) : undefined;

  // 204/304 与 HEAD 响应不写 body，只回写响应头并排空上游流
  const isHead = String(req.method || '').toUpperCase() === 'HEAD';
  if (status === 204 || status === 304 || isHead) {
    const hs = cleanUpstreamHeaders(rawHeaders, [], false);
    if (setCookie) {
      hs['set-cookie'] = setCookie;
    }
    if (isHead && rawHeaders['content-length']) {
      hs['content-length'] = String(rawHeaders['content-length']);
    }
    proxyRes.on('error', () => { });
    res.writeHead(status, hs);
    res.end();
    proxyRes.resume();
    return;
  }

  const ct = String(rawHeaders['content-type'] || '').toLowerCase();
  const encoding = String(rawHeaders['content-encoding'] || '').toLowerCase();
  const canTransform = !encoding || encoding === 'identity';
  const isHtml = ct.includes('text/html') && canTransform;
  const isJs = (ct.includes('javascript') || ct.includes('ecmascript')) && canTransform;

  if (!isHtml && !isJs) {
    const hs = cleanUpstreamHeaders(rawHeaders, [], false);
    if (setCookie) {
      hs['set-cookie'] = setCookie;
    }
    if (rawHeaders['content-length']) {
      hs['content-length'] = String(rawHeaders['content-length']);
    }
    proxyRes.on('error', () => finishUpstreamFailure(res, '502 Bad Gateway: 上游响应中断'));
    res.on('close', () => {
      if (!res.writableEnded) {
        proxyRes.destroy();
      }
    });
    res.writeHead(status, hs);
    proxyRes.pipe(res);
    return;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let overflowed = false;
  proxyRes.on('data', (c: Buffer) => {
    if (overflowed) {
      return;
    }
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    totalBytes += buf.length;
    if (totalBytes > MAX_BUFFER_BYTES) {
      overflowed = true;
      chunks.length = 0;
      finishUpstreamFailure(res, '502 Bad Gateway: 上游响应体过大');
      proxyRes.destroy();
      return;
    }
    chunks.push(buf);
  });
  proxyRes.on('error', () => finishUpstreamFailure(res, '502 Bad Gateway: 上游响应中断'));
  res.on('close', () => {
    if (!res.writableEnded) {
      proxyRes.destroy();
    }
  });
  proxyRes.on('end', () => {
    if (overflowed || res.destroyed) {
      return;
    }
    const joined = Buffer.concat(chunks);
    let out: Buffer;
    if (isHtml) {
      out = Buffer.from(injectIntoHead(joined.toString('utf8')), 'utf8');
    } else {
      const r = replaceLoopback(joined.toString('utf8'));
      proxyStats.loopbackCheckedScripts += 1;
      proxyStats.loopbackReplacedCount += r.replaced;
      out = r.replaced > 0 ? Buffer.from(r.code, 'utf8') : joined;
    }
    // 响应体已解码为明文，剔除 content-encoding 并回写新的 content-length
    const hs = cleanUpstreamHeaders(rawHeaders);
    if (setCookie) {
      hs['set-cookie'] = setCookie;
    }
    hs['content-length'] = String(out.length);
    if (!res.headersSent) {
      res.writeHead(status, hs);
    }
    res.end(out);
  });
});

proxy.on('error', (err, _req, res) => {
  console.error(`[proxy] 上游错误: ${(err as NodeJS.ErrnoException).code || err.message}`);
  const target = res as ServerResponse | import('net').Socket | undefined;
  if (!target) {
    return;
  }
  if ('writeHead' in target && typeof (target as ServerResponse).writeHead === 'function') {
    const r = target as ServerResponse;
    if (r.headersSent) { try { r.end(); } catch { } }
    else {
      r.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      r.end('502 Bad Gateway: 无法连接上游 DSH');
    }
  } else if ('destroy' in target) {
    (target as import('net').Socket).destroy();
  }
});

const buildPageFetchHeaders = (req: IncomingMessage, dropCookie: boolean): Record<string, string> => {
  const h: Record<string, string> = {
    accept: String(req.headers.accept || 'text/html,application/xhtml+xml,*/*'),
    'accept-encoding': 'identity',
  };
  for (const k of ['user-agent', 'accept-language']) {
    if (req.headers[k]) {
      h[k] = String(req.headers[k]);
    }
  }
  if (!dropCookie && req.headers.cookie) {
    const filtered = stripSessionCookie(String(req.headers.cookie));
    if (filtered) {
      h.cookie = filtered;
    }
  }
  return h;
};

/** 处理页面 GET 请求：向上游换取 DSH 会话、注入兼容脚本并回写 Cookie 与 Location。
 * @param req HTTP 请求对象
 * @param res HTTP 响应对象
 * @returns 已接管并完成响应时为 true
 */
export const handlePageRequest = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
  const reqUrl = req.url || '/';
  const fetchUrl = (withToken: boolean): string => {
    if (!withToken) {
      return paths.dshOrigin + (reqUrl.startsWith('/') ? reqUrl : '/' + reqUrl);
    }
    const u = new URL(reqUrl.startsWith('/') ? reqUrl : '/' + reqUrl, paths.dshOrigin);
    const token = getToken().token || '';
    u.searchParams.set(process.env.DSH_TOKEN_QUERY_KEY || 'token', token);
    return u.toString();
  };

  let first: Response;
  try {
    first = await fetch(fetchUrl(false), { method: 'GET', headers: buildPageFetchHeaders(req, false), redirect: 'manual', signal: AbortSignal.timeout(20000) });
  } catch {
    return false;
  }

  let finalRes = first;
  if (first.status === 401) {
    // 401 时等待 launch token 写入日志，再携带 token 重试一次以换取 DSH 会话 Cookie
    let tokenInfo = getToken();
    if (!tokenInfo.token) {
      const waitDeadline = Date.now() + 6000;
      while (!tokenInfo.token && Date.now() < waitDeadline) {
        await new Promise((r) => setTimeout(r, 400));
        tokenInfo = getToken();
      }
    }
    if (tokenInfo.token) {
      try {
        const retry = await fetch(fetchUrl(true), { method: 'GET', headers: buildPageFetchHeaders(req, true), redirect: 'manual', signal: AbortSignal.timeout(20000) });
        finalRes = retry;
      } catch { }
    }
    if (finalRes.status === 401) {
      const body = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>正在建立 DSH 会话</title></head><body style="font-family:sans-serif;text-align:center;padding:60px"><h3>正在建立 DSH 会话...</h3><p>DSH 会话凭据准备中，页面将在 3 秒后自动重试。</p><p><a href="/__admin/">进入管理后台</a></p></body></html>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return true;
    }
  }

  try {
    const raw = Buffer.from(await finalRes.arrayBuffer());
    const ct = String(finalRes.headers.get('content-type') || '').toLowerCase();
    const out = ct.includes('text/html') ? Buffer.from(injectIntoHead(raw.toString('utf8')), 'utf8') : raw;
    const hs = cleanUpstreamHeaders(finalRes.headers);
    const setCookies = finalRes.headers.getSetCookie ? finalRes.headers.getSetCookie() : [];
    if (setCookies.length) {
      hs['set-cookie'] = sanitizeCookies(setCookies);
    }
    const rawLoc = hs['location'];
    // 将 location 头收窄为单个字符串或空值，再按与 proxyRes 相同的规则规范化
    const locHeader = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
    const loc = normalizeLocation(locHeader);
    if (loc) {
      hs['location'] = loc;
    }
    hs['content-length'] = String(out.length);
    hs['cache-control'] = hs['cache-control'] || 'no-store';
    res.writeHead(finalRes.status, hs);
    res.end(out);
    return true;
  } catch {
    return false;
  }
};
