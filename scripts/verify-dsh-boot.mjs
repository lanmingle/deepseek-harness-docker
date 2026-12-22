// 构建期 DSH 启动自检：核对 loopback 适配、种子启动、launch token 换 Cookie 与运行稳定性
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const dshBin = process.env.DSH_BIN || process.env.DSH_ENTRY;
const seedDir = process.env.DSH_SEED_DIR;
const needle = process.env.LOOPBACK_NEEDLE || 'isLoopbackHostname(pageLocation.hostname)';
const port = Number(process.env.VERIFY_PORT) || 39179;
const origin = `http://127.0.0.1:${port}`;

if (!dshBin || !fs.existsSync(dshBin)) { console.error(`DSH_BIN 不存在: ${dshBin}`); process.exit(1); }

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

const dshPkgRoot = path.resolve(path.dirname(dshBin), '..');
const installRoot = path.resolve(dshPkgRoot, '..', '..');
console.log(`[verify-boot] 在 ${installRoot} 内搜索 loopback 目标字符串: ${needle}`);
const hits = searchNeedle(installRoot);
if (hits.length === 0) {
  console.error(`[verify-boot] 未在 DSH 前端产物中找到目标字符串 ${needle}，非本机访问适配会失效，构建终止！`);
  process.exit(1);
}
console.log(`[verify-boot] loopback 字符串命中 ${hits.length} 个文件（示例: ${hits[0]}）`);

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-verify-home-'));
fs.cpSync(seedDir, home, { recursive: true, dereference: false });

const env = {
  ...process.env,
  DSH_HOME: home,
  PATH: `${path.dirname(dshBin)}:${process.env.PATH || ''}`,
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
  PUPPETEER_SKIP_DOWNLOAD: 'true',
};

console.log(`[verify-boot] 在新拷贝的种子目录启动 DSH: node ${dshBin} web --no-open --port ${port}`);
const child = spawn(process.execPath, [dshBin, 'web', '--no-open', '--port', String(port)], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
child.on('error', err => { console.error('[verify-boot] spawn error:', err.message); });
let logs = '';
child.stdout.on('data', d => { logs += d.toString('utf8'); if (logs.length > 500000) logs = logs.slice(-300000); process.stdout.write(d); });
child.stderr.on('data', d => { logs += d.toString('utf8'); if (logs.length > 500000) logs = logs.slice(-300000); process.stderr.write(d); });

const cleanup = async () => {
  try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { } }
  await new Promise(r => setTimeout(r, 5000));
  try { if (child.exitCode === null) process.kill(-child.pid, 'SIGKILL'); } catch { }
  try { fs.rmSync(home, { recursive: true, force: true }); } catch { }
};

let lastStatus = null;
const deadline = Date.now() + 240000;
while (Date.now() < deadline) {
  if (child.exitCode !== null) {
    console.error(`[verify-boot] DSH 启动过程中提前退出，exitCode=${child.exitCode}\n最近日志:\n${logs.slice(-8000)}`);
    await cleanup();
    process.exit(1);
  }
  try {
    const r = await fetch(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
    lastStatus = r.status;
    if (r.status < 500) break;
  } catch { }
  await new Promise(r => setTimeout(r, 1500));
}

if (lastStatus === null) {
  console.error(`[verify-boot] DSH 240 秒内未响应 HTTP\n最近日志:\n${logs.slice(-8000)}`);
  await cleanup();
  process.exit(1);
}

console.log(`[verify-boot] DSH 已响应 HTTP ${lastStatus}，开始验证 token 登录换 Cookie 流程...`);
await new Promise(r => setTimeout(r, 2000));

const tokenMatch = Array.from(logs.matchAll(/(?:[?&,]|^)token[=:]\s*["']?([A-Za-z0-9._~-]{16,})/gi)).pop();
const token = tokenMatch ? tokenMatch[1] : '';

if (lastStatus === 401) {
  if (!token) {
    console.error(`[verify-boot] 首页返回 401 但未在启动日志捕获 launch token\n最近日志:\n${logs.slice(-8000)}`);
    await cleanup();
    process.exit(1);
  }
  const retry = await fetch(`${origin}/?token=${encodeURIComponent(token)}`, {
    redirect: 'manual',
    headers: { 'accept-encoding': 'identity' },
    signal: AbortSignal.timeout(15000),
  });
  const retryCookies = retry.headers.getSetCookie();
  console.log(`[verify-boot] 携带 token 重发返回 ${retry.status}，Set-Cookie 数量 ${retryCookies.length}`);
  if (retry.status === 401 || retry.status >= 500) {
    console.error('[verify-boot] 携带 token 登录仍失败，构建终止');
    await cleanup();
    process.exit(1);
  }
  if (retryCookies.length === 0) {
    console.error('[verify-boot] 携带 token 登录未返回 Set-Cookie，换 Cookie 链路异常，构建终止');
    await cleanup();
    process.exit(1);
  }
} else {
  console.log(`[verify-boot] 首页直接返回 ${lastStatus}（非 401，无需 token 重发）`);
}

await new Promise(r => setTimeout(r, 5000));
if (child.exitCode !== null) {
  console.error(`[verify-boot] DSH 登录成功后 5 秒内异常退出 code=${child.exitCode}\n${logs.slice(-5000)}`);
  await cleanup();
  process.exit(1);
}

await cleanup();
console.log('[verify-boot] 种子在新路径启动、登录及稳定性自检全部通过！');
process.exit(0);
