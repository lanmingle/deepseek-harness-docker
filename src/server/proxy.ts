// proxy.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import httpProxy from 'http-proxy';

import { injectIntoHead, replaceLoopback } from './compat';
import { getToken } from './dsh';
import { paths } from './paths';

/** proxyStats 函数的业务处理逻辑。
 */
export const proxyStats = {
  // 配置对象字段项
  /** loopbackReplacedCount 字段配置 */
  loopbackReplacedCount: 0,
  // 配置对象字段项
  /** loopbackCheckedScripts 字段配置 */
  loopbackCheckedScripts: 0,
};

/** cleanUpstreamHeaders 函数的业务处理逻辑。
 * @param raw raw 入参
 * @param extraSkip extraSkip 入参
 * @returns 处理结果
 */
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
  /** for  字段配置 */
  for (const [k, v] of entries) {
    // 统一转成小写头名
    const lk = k.toLowerCase();
    // 跳过黑名单内或空值的头字段
    /** if  字段配置 */
    if (skip.has(lk) || v === undefined) {
      continue;
    }
    out[lk] = v;
  }
  return out;
};

/** sanitizeCookies 函数的业务处理逻辑。
 * @param setCookies setCookies 入参
 * @returns 处理结果
 */
const sanitizeCookies = (setCookies: string[]): string[] => {
  return setCookies.map((sc) => sc.replace(/;\s*Domain=[^;]+/gi, ''));
};

/** normalizeLocation 函数的业务处理逻辑。
 * @param loc loc 入参
 * @returns 处理结果
 */
const normalizeLocation = (loc: string | undefined): string | undefined => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!loc) {
    return loc;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (loc.startsWith(paths.dshOrigin)) {
    return loc.slice(paths.dshOrigin.length) || '/';
  }
  return loc;
};

/** proxy 函数的业务处理逻辑。
 */
export const proxy = httpProxy.createProxyServer({
  // 当前声明或分支的作用说明
  /** target 字段配置 */
  target: paths.dshOrigin,
  // 当前声明或分支的作用说明
  /** ws 字段配置 */
  ws: true,
  // 当前声明或分支的作用说明
  /** changeOrigin 字段配置 */
  changeOrigin: true,
  // 当前声明或分支的作用说明
  /** autoRewrite 字段配置 */
  autoRewrite: true,
  // 当前声明或分支的作用说明
  /** selfHandleResponse 字段配置 */
  selfHandleResponse: true,
});

proxy.on('proxyReq', (proxyReq, req) => {
  proxyReq.setHeader('accept-encoding', 'identity');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (proxyReq.getHeader('origin') || req.headers.origin) {
    proxyReq.setHeader('origin', paths.dshOrigin);
  }
});

proxy.on('proxyRes', (proxyRes, req, res) => {
  // 局部变量 status 用于当前步骤处理
  const status = proxyRes.statusCode || 502;
  // 局部变量 rawHeaders 用于当前步骤处理
  const rawHeaders = { ...proxyRes.headers };
  // 局部变量 loc 用于当前步骤处理
  const loc = normalizeLocation(rawHeaders.location as string | undefined);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (loc) {
    rawHeaders.location = loc;
  }
  // 局部变量 setCookie 用于当前步骤处理
  const setCookie = rawHeaders['set-cookie'] ? sanitizeCookies(rawHeaders['set-cookie'] as string[]) : undefined;

  // 局部变量 ct 用于当前步骤处理
  const ct = String(rawHeaders['content-type'] || '').toLowerCase();
  // 局部变量 encoding 用于当前步骤处理
  const encoding = String(rawHeaders['content-encoding'] || '').toLowerCase();
  // 局部变量 canTransform 用于当前步骤处理
  const canTransform = !encoding || encoding === 'identity';
  // 局部变量 isHtml 用于当前步骤处理
  const isHtml = ct.includes('text/html') && canTransform;
  // 局部变量 isJs 用于当前步骤处理
  const isJs = (ct.includes('javascript') || ct.includes('ecmascript')) && canTransform;

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!isHtml && !isJs) {
    // 局部变量 hs 用于当前步骤处理
    const hs = cleanUpstreamHeaders(rawHeaders);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (setCookie) {
      hs['set-cookie'] = setCookie;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (rawHeaders['content-length']) {
      hs['content-length'] = rawHeaders['content-length'];
    }
    res.writeHead(status, hs);
    proxyRes.pipe(res);
    return;
  }

  // 局部变量 chunks 用于当前步骤处理
  const chunks: Buffer[] = [];
  proxyRes.on('data', (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
  proxyRes.on('end', () => {
    // 文本内容字符串，供后续处理使用
    let text = Buffer.concat(chunks).toString('utf8');
    // 待输出或返回的数据，供后续处理使用
    let out: Buffer;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (isHtml) {
      text = injectIntoHead(text);
      out = Buffer.from(text, 'utf8');
    // 上方条件不满足时执行备选分支处理
    } else {
      // 调用返回的结果对象，供后续处理使用
      const r = replaceLoopback(text);
      proxyStats.loopbackCheckedScripts += 1;
      proxyStats.loopbackReplacedCount += r.replaced;
      out = r.replaced > 0 ? Buffer.from(r.code, 'utf8') : Buffer.concat(chunks);
    }
    // 局部变量 hs 用于当前步骤处理
    const hs = cleanUpstreamHeaders(rawHeaders);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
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
  // 目标对象或路径，供后续处理使用
  const target = res as ServerResponse | import('net').Socket | undefined;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!target) {
    return;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if ('writeHead' in target && typeof (target as ServerResponse).writeHead === 'function') {
    // 调用返回的结果对象，供后续处理使用
    const r = target as ServerResponse;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (r.headersSent) { try { r.end(); } catch { } }
    else {
      r.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      r.end('502 Bad Gateway: 无法连接上游 DSH');
    }
  // 上方条件不满足时执行备选分支处理
  } else if ('destroy' in target) {
    (target as import('net').Socket).destroy();
  }
});

/** 创建并初始化所需的buildPageFetchHeaders目标对象或实例。
 * @param req HTTP 请求对象
 * @param dropCookie dropCookie 入参
 * @returns 处理结果
 */
const buildPageFetchHeaders = (req: IncomingMessage, dropCookie: boolean): Record<string, string> => {
  // 局部变量 h 用于当前步骤处理
  const h: Record<string, string> = {
    // 配置对象字段项
    /** accept 字段配置 */
    accept: String(req.headers.accept || 'text/html,application/xhtml+xml,*/*'),
    'accept-encoding': 'identity',
  };
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const k of ['user-agent', 'accept-language']) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (req.headers[k]) {
      h[k] = String(req.headers[k]);
    }
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!dropCookie && req.headers.cookie) {
    h.cookie = String(req.headers.cookie);
  }
  return h;
};

/** 处理 PageRequest 相关的事件或操作请求。
 * @param req HTTP 请求对象
 * @param res HTTP 响应对象
 * @returns 处理结果
 */
export const handlePageRequest = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
  // 局部变量 reqUrl 用于当前步骤处理
  const reqUrl = req.url || '/';
  /** 读取并返回所需的fetchUrl数据结果。
   * @param withToken withToken 入参
   * @returns 处理结果
   */
  const fetchUrl = (withToken: boolean): string => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!withToken) {
      return paths.dshOrigin + (reqUrl.startsWith('/') ? reqUrl : '/' + reqUrl);
    }
    // 局部变量 u 用于当前步骤处理
    const u = new URL(reqUrl.startsWith('/') ? reqUrl : '/' + reqUrl, paths.dshOrigin);
    // 会话或认证令牌字符串，供后续处理使用
    const token = getToken().token || '';
    u.searchParams.set(process.env.DSH_TOKEN_QUERY_KEY || 'token', token);
    return u.toString();
  };

  // 局部变量 first 用于当前步骤处理
  let first: Response;
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    first = await fetch(fetchUrl(false), { method: 'GET', headers: buildPageFetchHeaders(req, false), redirect: 'manual', signal: AbortSignal.timeout(20000) });
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch {
    return false;
  }

  // 局部变量 finalRes 用于当前步骤处理
  let finalRes = first;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (first.status === 401) {
    // 局部变量 tokenInfo 用于当前步骤处理
    let tokenInfo = getToken();
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!tokenInfo.token) {
      // 局部变量 waitDeadline 用于当前步骤处理
      const waitDeadline = Date.now() + 6000;
      // 条件满足时执行对应分支处理
      /** while  字段配置 */
      while (!tokenInfo.token && Date.now() < waitDeadline) {
        await new Promise((r) => setTimeout(r, 400));
        tokenInfo = getToken();
      }
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (tokenInfo.token) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 局部变量 retry 用于当前步骤处理
        const retry = await fetch(fetchUrl(true), { method: 'GET', headers: buildPageFetchHeaders(req, true), redirect: 'manual', signal: AbortSignal.timeout(20000) });
        finalRes = retry;
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch { }
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (finalRes.status === 401) {
      // 解析后的请求体数据，供后续处理使用
      const body = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>正在建立 DSH 会话</title></head><body style="font-family:sans-serif;text-align:center;padding:60px"><h3>正在建立 DSH 会话...</h3><p>DSH 会话凭据准备中，页面将在 3 秒后自动重试。</p><p><a href="/__admin/">进入管理后台</a></p></body></html>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return true;
    }
  }

  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 raw 用于当前步骤处理
    const raw = Buffer.from(await finalRes.arrayBuffer());
    // 局部变量 ct 用于当前步骤处理
    const ct = String(finalRes.headers.get('content-type') || '').toLowerCase();
    // 待输出或返回的数据，供后续处理使用
    const out = ct.includes('text/html') ? Buffer.from(injectIntoHead(raw.toString('utf8')), 'utf8') : raw;
    // 局部变量 hs 用于当前步骤处理
    const hs = cleanUpstreamHeaders(finalRes.headers);
    // 局部变量 setCookies 用于当前步骤处理
    const setCookies = finalRes.headers.getSetCookie ? finalRes.headers.getSetCookie() : [];
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (setCookies.length) {
      hs['set-cookie'] = sanitizeCookies(setCookies);
    }
    // 局部变量 loc 用于当前步骤处理
    const rawLoc = hs['location'];
    // 将 location 头统一收窄为单个字符串或空值
    const locHeader = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
    // 当前语句或控制分支的作用说明
    const loc = normalizeLocation(locHeader);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (loc) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try { hs['location'] = new URL(loc, paths.dshOrigin + reqUrl).pathname + new URL(loc, paths.dshOrigin + reqUrl).search; }
      // 捕获并处理异常以保证整体流程稳定
      catch { hs['location'] = loc; }
    }
    hs['content-length'] = String(out.length);
    hs['cache-control'] = hs['cache-control'] || 'no-store';
    res.writeHead(finalRes.status, hs);
    res.end(out);
    return true;
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch {
    return false;
  }
};

/** hasLogFile 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const hasLogFile = (): boolean => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try { return fs.existsSync(paths.dshLogFile) && fs.statSync(paths.dshLogFile).size > 0; } catch { return false; }
};
