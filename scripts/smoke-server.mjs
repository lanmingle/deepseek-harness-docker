// 构建期管理服务冒烟测试：校验打包产物、SPA 静态资源、登录鉴权、核心 API 与真实 PTY WebSocket
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';

const port = Number(process.env.SMOKE_PORT) || 39080;
const tmpRoot = fs.mkdtempSync('/tmp/smoke-server-');
const appDir = path.join(tmpRoot, 'app');
fs.mkdirSync(appDir, { recursive: true });
fs.writeFileSync(path.join(appDir, 'version'), '0.3.0-rc.4');

const publicDir = path.resolve('dist/public');
const env = {
  ...process.env,
  APP_DIR: appDir,
  DATA_DIR: path.join(tmpRoot, 'data'),
  PUBLIC_DIR: publicDir,
  PORT: String(port),
  DSH_PORT: '39979',
  DSH_AUTO_START: 'false',
  ADMIN_PASSWORD: 'smoke-test-pass',
};

const serverFile = path.resolve('dist/server/server.js');
if (!fs.existsSync(serverFile)) { console.error('缺少打包产物', serverFile); process.exit(1); }

const child = spawn(process.execPath, [serverFile], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
child.stdout.on('data', d => { logs += d.toString(); process.stdout.write(d); });
child.stderr.on('data', d => { logs += d.toString(); process.stderr.write(d); });

const stop = (code) => {
  try { child.kill('SIGKILL'); } catch { }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { }
  process.exit(code);
};

const base = `http://127.0.0.1:${port}`;
const deadline = Date.now() + 20000;
let ready = false;
while (Date.now() < deadline) {
  try {
    const r = await fetch(`${base}/__admin/healthz`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) { ready = true; break; }
  } catch { }
  await new Promise(r => setTimeout(r, 300));
}
if (!ready) { console.error('服务健康检查失败\n' + logs); await stop(1); }

try {
  // SPA 入口与静态 JS/CSS 资源必须真实可达（防 assetPrefix 或静态映射错误导致白屏）
  const indexRes = await fetch(`${base}/__admin/`);
  const indexHtml = await indexRes.text();
  if (!indexRes.ok || !indexHtml.includes('id="root"')) throw new Error(`SPA index.html 异常: ${indexRes.status}`);
  const scriptSrcs = [...indexHtml.matchAll(/src="(\/__admin\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
  if (!scriptSrcs.length) throw new Error('index.html 中未找到打包后的入口 JS 引用: ' + indexHtml.slice(0, 300));
  for (const src of scriptSrcs) {
    const jsRes = await fetch(base + src);
    if (!jsRes.ok) throw new Error('入口 JS 静态资源返回非 200: ' + jsRes.status + ' url=' + src);
    const jsText = await jsRes.text();
    if (jsText.length < 100) throw new Error('入口 JS 内容异常过短: ' + src);
  }
  const cssMatch = indexHtml.match(/href="(\/__admin\/assets\/[^"]+\.css)"/);
  if (cssMatch) {
    const cssRes = await fetch(base + cssMatch[1]);
    if (!cssRes.ok) throw new Error('CSS 静态资源返回非 200: ' + cssRes.status + ' url=' + cssMatch[1]);
  }

  for (const route of ['/login', '/versions', '/environments', '/files', '/terminal', '/tool-configs']) {
    const spaRoute = await fetch(`${base}/__admin${route}`);
    const spaHtml = await spaRoute.text();
    if (spaRoute.status !== 200 || !spaHtml.includes('id="root"')) throw new Error(`/__admin${route} 应返回 SPA index.html，实际 ${spaRoute.status}`);
  }

  const unauth = await fetch(`${base}/__admin/api/state`, { redirect: 'manual' });
  if (unauth.status !== 401) throw new Error('未登录访问 /api/state 应返回 401，实际 ' + unauth.status);

  const bad = await fetch(`${base}/__admin/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'wrong' }),
  });
  if (bad.status !== 401) throw new Error('错误密码应返回 401，实际 ' + bad.status);

  const login = await fetch(`${base}/__admin/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'smoke-test-pass' }),
  });
  if (!login.ok) throw new Error('正确密码登录失败: ' + login.status);
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  if (!cookie.startsWith('dsh_admin_session=')) throw new Error('登录未返回 session cookie');

  const state = await (await fetch(`${base}/__admin/api/state`, { headers: { cookie } })).json();
  if (!state.ok || !state.environments || state.environments.length === 0) throw new Error('state 接口返回异常');

  const filesList = await (await fetch(`${base}/__admin/api/files/list?path=${encodeURIComponent(tmpRoot)}`, { headers: { cookie } })).json();
  if (!filesList.ok || !Array.isArray(filesList.entries)) throw new Error('文件列表接口异常');

  const termTools = await (await fetch(`${base}/__admin/api/tool-configs`, { headers: { cookie } })).json();
  if (!termTools.ok || !Array.isArray(termTools.builtins) || termTools.builtins.length === 0) throw new Error('工具配置接口异常');

  // 真实 PTY 终端端到端冒烟：建立 WebSocket -> attach -> 执行 echo -> 校验输出 -> kill 会话
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/__admin/api/terminal/ws`, { headers: { cookie } });
    let sid = '';
    let out = '';
    let inputSent = false;
    const timer = setTimeout(() => {
      try { ws.close(); } catch { }
      reject(new Error('PTY 终端冒烟超时，当前输出: ' + JSON.stringify(out.slice(-200))));
    }, 15000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'attach', cwd: '/tmp', cols: 80, rows: 24 })));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ready' && msg.id) {
          sid = msg.id;
          if (!inputSent) {
            inputSent = true;
            setTimeout(() => {
              if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', id: sid, data: 'echo SMOKE_PTY_$((20+22))\n' }));
            }, 400);
          }
        } else if (msg.type === 'output' && msg.data) {
          out += msg.data;
          if (out.includes('SMOKE_PTY_42')) {
            clearTimeout(timer);
            if (sid) ws.send(JSON.stringify({ type: 'kill', id: sid }));
            ws.close();
            resolve();
          }
        }
      } catch { }
    });
    ws.on('error', (err) => { clearTimeout(timer); reject(err); });
  });

  console.log('[smoke-server] 后端打包产物、SPA 页面与静态资源路由、文件与配置 API 冒烟测试全部通过');
  await stop(0);
} catch (e) {
  console.error('[smoke-server] 冒烟测试失败:', e.message);
  await stop(1);
}
