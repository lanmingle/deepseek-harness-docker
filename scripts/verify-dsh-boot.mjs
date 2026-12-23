// 构建期 DSH 启动门禁：确认 @deepseek-ai/dsh 前端产物含 loopback 适配串，并从种子副本启动 DSH 验证 HTTP 200 或 launch token 换 Cookie 后会话生效
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';

const dshBin = process.env.DSH_BIN || process.env.DSH_ENTRY;
const seedDir = process.env.DSH_SEED_DIR;
const needle = process.env.LOOPBACK_NEEDLE || 'isLoopbackHostname(pageLocation.hostname)';

const log = (msg) => { console.log(`[verify-boot] ${msg}`); };

const searchNeedle = (dir) => {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const found = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...searchNeedle(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      try {
        const txt = fs.readFileSync(full, 'utf8');
        if (txt.includes(needle)) found.push(full);
      } catch { }
    }
  }
  return found;
};

const getFreePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const addr = srv.address();
    const port = addr && typeof addr === 'object' ? addr.port : 0;
    srv.close(() => {
      if (port > 0) {
        resolve(port);
      } else {
        reject(new Error('无法分配空闲端口'));
      }
    });
  });
});

const main = async () => {
  if (!dshBin || !fs.existsSync(dshBin)) {
    throw new Error(`DSH_BIN 不存在: ${dshBin}`);
  }
  if (!seedDir || !fs.existsSync(seedDir)) {
    throw new Error(`DSH_SEED_DIR 不存在: ${seedDir}`);
  }

  // loopback 搜索仅限 @deepseek-ai/dsh 包目录（优先 dist），避免误扫整个 lib/node_modules
  const dshPkgRoot = path.resolve(path.dirname(dshBin), '..');
  const distDir = path.join(dshPkgRoot, 'dist');
  const installRoot = fs.existsSync(distDir) ? distDir : dshPkgRoot;
  log(`在 ${installRoot} 内搜索 loopback 目标字符串: ${needle}`);
  const hits = searchNeedle(installRoot);
  if (hits.length === 0) {
    throw new Error(`未在 DSH 前端产物中找到目标字符串 ${needle}，非本机访问适配会失效，构建终止！`);
  }
  log(`loopback 字符串命中 ${hits.length} 个文件（示例: ${hits[0]}）`);

  const port = Number(process.env.VERIFY_PORT) || await getFreePort();
  const origin = `http://127.0.0.1:${port}`;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-verify-home-'));
  let child = null;
  let spawnError = null;
  let logs = '';

  const waitExit = (ms) => new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      resolve(true);
      return;
    }
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit);
      resolve(false);
    }, ms);
    child.once('exit', onExit);
  });

  const cleanup = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { } }
      if (!(await waitExit(5000))) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { } }
        if (!(await waitExit(2000))) {
          console.error('[verify-boot] DSH 子进程在 SIGKILL 后仍未退出');
        }
      }
    }
    if (child) {
      try { child.stdout?.destroy(); } catch { }
      try { child.stderr?.destroy(); } catch { }
    }
    try { fs.rmSync(home, { recursive: true, force: true }); } catch { }
  };

  try {
    fs.cpSync(seedDir, home, { recursive: true, dereference: false });

    const env = {
      ...process.env,
      DSH_HOME: home,
      PATH: `${path.dirname(dshBin)}:${process.env.PATH || ''}`,
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
      PUPPETEER_SKIP_DOWNLOAD: 'true',
    };

    log(`在新拷贝的种子目录启动 DSH: node ${dshBin} web --no-open --port ${port}`);
    child = spawn(process.execPath, [dshBin, 'web', '--no-open', '--port', String(port)], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.on('error', (err) => { spawnError = err; console.error('[verify-boot] spawn error:', err.message); });
    child.stdout.on('data', (d) => { logs += d.toString('utf8'); if (logs.length > 500000) logs = logs.slice(-300000); process.stdout.write(d); });
    child.stderr.on('data', (d) => { logs += d.toString('utf8'); if (logs.length > 500000) logs = logs.slice(-300000); process.stderr.write(d); });

    // 轮询首页直到 200（直出）或 401（待 token 换 Cookie）；404/5xx/连接异常继续轮询直至超时
    let ready = false;
    let readyStatus = 0;
    const deadline = Date.now() + 240000;
    while (Date.now() < deadline) {
      if (spawnError) {
        throw new Error(`DSH 进程启动失败: ${spawnError.message}`);
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`DSH 启动过程中提前退出，exitCode=${child.exitCode} signal=${child.signalCode}\n最近日志:\n${logs.slice(-8000)}`);
      }
      try {
        const r = await fetch(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
        try { await r.body?.cancel(); } catch { }
        if (r.status === 200 || r.status === 401) {
          ready = true;
          readyStatus = r.status;
          break;
        }
      } catch { }
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (!ready) {
      throw new Error(`DSH 未在 240 秒内返回可识别的 HTTP 200/401 状态\n最近日志:\n${logs.slice(-8000)}`);
    }
    log(`DSH 已响应 HTTP ${readyStatus}`);
    await new Promise((r) => setTimeout(r, 2000));

    if (readyStatus === 401) {
      log('首页返回 401，开始验证 token 登录换 Cookie 流程...');
      const tokenMatches = Array.from(logs.matchAll(/(?:[?&,\s]|^)token[=:]\s*["']?([A-Za-z0-9._~-]{16,})/gim));
      const token = tokenMatches.length > 0 ? tokenMatches[tokenMatches.length - 1][1] : '';
      if (!token) {
        throw new Error(`首页返回 401 但未在启动日志捕获 launch token\n最近日志:\n${logs.slice(-8000)}`);
      }
      const retry = await fetch(`${origin}/?token=${encodeURIComponent(token)}`, {
        redirect: 'manual',
        headers: { 'accept-encoding': 'identity' },
        signal: AbortSignal.timeout(15000),
      });
      try { await retry.body?.cancel(); } catch { }
      const retryCookies = retry.headers.getSetCookie();
      log(`携带 token 重发返回 ${retry.status}，Set-Cookie 数量 ${retryCookies.length}`);
      if (retry.status === 401 || retry.status >= 500) {
        throw new Error('携带 token 登录仍失败，构建终止');
      }
      if (retryCookies.length === 0) {
        throw new Error('携带 token 登录未返回 Set-Cookie，换 Cookie 链路异常，构建终止');
      }
      // 携带换得的 Cookie 回请首页，确认会话真实生效而不是仍落入未授权响应
      const cookieHeader = retryCookies.map((c) => c.split(';')[0].trim()).filter(Boolean).join('; ');
      const authed = await fetch(`${origin}/`, {
        redirect: 'manual',
        headers: { cookie: cookieHeader, 'accept-encoding': 'identity' },
        signal: AbortSignal.timeout(15000),
      });
      try { await authed.body?.cancel(); } catch { }
      log(`携带 Cookie 回请首页返回 ${authed.status}`);
      if (authed.status === 401 || authed.status >= 500) {
        throw new Error(`携带登录 Cookie 回请首页仍返回 ${authed.status}，Cookie 会话未生效，构建终止`);
      }
    } else {
      log('首页直接返回 200（无需 token 重发）');
    }

    await new Promise((r) => setTimeout(r, 5000));
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`DSH 登录校验后 5 秒内异常退出 code=${child.exitCode} signal=${child.signalCode}\n${logs.slice(-5000)}`);
    }
  } finally {
    await cleanup();
  }
};

try {
  await main();
  log('种子在新路径启动、登录及稳定性自检全部通过！');
  process.exit(0);
} catch (e) {
  console.error(`[verify-boot] 自检失败: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
