// DSH 反向代理：launch token 自动换 Cookie、页面注入、响应头清洗与 WebSocket 转发
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import httpProxy from 'http-proxy';

import { injectIntoHead, replaceLoopback } from './compat';
import { getToken } from './dsh';
import { paths } from './paths';

export const proxyStats = {
  loopbackReplacedCount: 0,
  loopbackCheckedScripts: 0,
};

const cleanUpstreamHeaders = (raw: http.IncomingHttpHeaders | Headers, extraSkip: string[] = []): Record<string, string | string[]> => {
  // 清洗后的请求头集合
  const out: Record<string, string | string[]> = {};
  // 需要剔除的逐跳头与编码头名称集合
  const skip = new Set([
    'content-length', 'content-encoding', 'connection', 'keep-alive', 'transfer-encoding',
    'upgrade', 'proxy-connection', 'set-cookie', 'strict-transport-security', ...extraSkip.map((s) => s.toLowerCase()),
  ]);
  // 统一转成键值对数组并收窄取值类型
  const entries: [string, string | string[] | undefined][] = raw instanceof Headers
    ? Array.from(raw.entries()).map(([k, v]): [string, string] => [k, String(v)])
    : Object.entries(raw);
  // 遍历请求头并过滤跳转头字段
  for (const [k, v] of entries) {
    // 统一转成小写头名
    const lk = k.toLowerCase();
    // 跳过黑名单内或空值的头字段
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

const normalizeLocation = (loc: string | undefined): string | undefined => {
  if (!loc) {
    return loc;
  }
  if (loc.startsWith(paths.dshOrigin)) {
    return loc.slice(paths.dshOrigin.length) || '/';
  }
  return loc;
};

export const proxy = httpProxy.createProxyServer({
  target: paths.dshOrigin,
  ws: true,
  changeOrigin: true,
  autoRewrite: true,
  selfHandleResponse: true,
});

proxy.on('proxyReq', (proxyReq, req) => {
  proxyReq.setHeader('accept-encoding', 'identity');
  if (proxyReq.getHeader('origin') || req.headers.origin) {
    proxyReq.setHeader('origin', paths.dshOrigin);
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

  const ct = String(rawHeaders['content-type'] || '').toLowerCase();
  const encoding = String(rawHeaders['content-encoding'] || '').toLowerCase();
  const canTransform = !encoding || encoding === 'identity';
  const isHtml = ct.includes('text/html') && canTransform;
  const isJs = (ct.includes('javascript') || ct.includes('ecmascript')) && canTransform;

  if (!isHtml && !isJs) {
    const hs = cleanUpstreamHeaders(rawHeaders);
    if (setCookie) {
      hs['set-cookie'] = setCookie;
    }
    if (rawHeaders['content-length']) {
      hs['content-length'] = rawHeaders['content-length'];
    }
    res.writeHead(status, hs);
    proxyRes.pipe(res);
    return;
  }

  const chunks: Buffer[] = [];
  proxyRes.on('data', (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
  proxyRes.on('end', () => {
    let text = Buffer.concat(chunks).toString('utf8');
    let out: Buffer;
    if (isHtml) {
      text = injectIntoHead(text);
      out = Buffer.from(text, 'utf8');
    } else {
      const r = replaceLoopback(text);
      proxyStats.loopbackCheckedScripts += 1;
      proxyStats.loopbackReplacedCount += r.replaced;
      out = r.replaced > 0 ? Buffer.from(r.code, 'utf8') : Buffer.concat(chunks);
    }
    const hs = cleanUpstreamHeaders(rawHeaders);
    if (setCookie) {
      hs['set-cookie'] = setCookie;
    }
    hs['content-length'] = String(out.length);
    res.writeHead(status, hs);
    res.end(out);
  });
  proxyRes.on('error', () => { if (!res.headersSent) {
    res.writeHead(502);
  } res.end(); });
});

proxy.on('error', (err, req, res) => {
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
    h.cookie = String(req.headers.cookie);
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
    // 将 location 头统一收窄为单个字符串或空值
    const locHeader = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
    const loc = normalizeLocation(locHeader);
    if (loc) {
      try { hs['location'] = new URL(loc, paths.dshOrigin + reqUrl).pathname + new URL(loc, paths.dshOrigin + reqUrl).search; }
      catch { hs['location'] = loc; }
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
