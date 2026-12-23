// 构建期种子生成：安装预装 DSH 与默认插件，并组装与 pnpm store 共享硬链接的初始 profile
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';

const registry = (process.env.NPM_REGISTRY || 'https://registry.npmmirror.com').replace(/\/+$/, '');
const fallbackRegistry = 'https://registry.npmjs.org';
const dshInstallDir = process.env.DSH_INSTALL_DIR || '/usr/local/opt/dsh';
const presetPrefix = process.env.DSH_PRESET_PREFIX || '/tmp/dsh-preset';
const outDir = process.env.OUT_DIR || '/out';
const pluginsRaw = process.env.DSH_PLUGINS || '';
const plugins = pluginsRaw.split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
const storeDir = process.env.PNPM_STORE_DIR || '/app/pnpm-store';
fs.mkdirSync(storeDir, { recursive: true });

const log = (msg) => { console.log(`[build-seed] ${msg}`); };

const moveDir = (src, dest) => {
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e && e.code === 'EXDEV') {
      fs.cpSync(src, dest, { recursive: true, dereference: false });
      fs.rmSync(src, { recursive: true, force: true });
    } else {
      throw e;
    }
  }
};

const getDshRealVersion = (prefix) => {
  const p = path.join(prefix, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
  return JSON.parse(fs.readFileSync(p, 'utf8')).version;
};

const extractIgnoredBuilds = (output) => {
  const set = new Set();
  const lines = String(output || '').split('\n');
  const collect = (text) => {
    for (let part of text.split(/[,\n]/)) {
      part = part.trim().replace(/^[-*]\s+/, '').replace(/["'`]/g, '').replace(/[.;。；]+$/, '');
      if (/^(@[a-zA-Z0-9._-]+\/)?[a-zA-Z0-9._-]+(@[a-zA-Z0-9._-]+)?$/.test(part)) {
        set.add(part);
      }
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/Ignored build scripts:\s*(.*)$/i);
    if (!m) {
      continue;
    }
    let acc = m[1];
    // pnpm 可能以缩进续行或多行列表展示被忽略的包名，向下合并直到遇到非缩进正文
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (next.trim() === '') {
        break;
      }
      if (!/^\s/.test(next) && !/^[-,]/.test(next)) {
        break;
      }
      acc += '\n' + next.trim();
    }
    collect(acc);
  }
  return Array.from(set);
};

const runPnpmPlugin = (dshEntry, env, args, registryUrl) => {
  const fullArgs = [dshEntry, 'plugin', '--profile', 'web', ...args, `--registry=${registryUrl}`, `--store-dir=${storeDir}`];
  log(`运行: node ${fullArgs.join(' ')}`);
  const res = spawnSync(process.execPath, fullArgs, { env, encoding: 'utf8', timeout: 600000, maxBuffer: 20 * 1024 * 1024 });
  const out = `${res.stdout || ''}\n${res.stderr || ''}${res.error ? '\n[spawn-error] ' + res.error.message : ''}`;
  process.stdout.write(out + '\n');
  return { code: res.status ?? 1, output: out };
};

fs.mkdirSync(dshInstallDir, { recursive: true });
const realVersion = getDshRealVersion(presetPrefix);
const finalDir = path.join(dshInstallDir, realVersion);
if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
moveDir(presetPrefix, finalDir);
log(`DSH 已安装到版本目录: ${finalDir}`);

const dshBin = path.join(finalDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
if (!fs.existsSync(dshBin)) { console.error(`入口不存在: ${dshBin}`); process.exit(1); }
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-seed-home-'));
const seedHome = path.join(tmpHome, 'home');
fs.mkdirSync(seedHome, { recursive: true });
const profileDir = path.join(seedHome, 'profiles', 'web');

const baseEnv = {
  ...process.env,
  DSH_HOME: seedHome,
  PATH: `${path.join(finalDir, 'bin')}:${process.env.PATH || ''}`,
  NPM_CONFIG_REGISTRY: registry,
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
  PUPPETEER_SKIP_DOWNLOAD: 'true',
};

// 提前从已安装的 DSH 包解析 YAML 库，供 allowBuilds 结构化读写与 cordis.patch.yml 共用
const dshRequire = createRequire(path.join(finalDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
const YAML = dshRequire('yaml');

// 结构化读写 pnpm-workspace.yaml 的 allowBuilds：由 YAML 库负责 @scope 键加引号等合法序列化
const mergeAllowBuilds = (file, keys) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let doc = {};
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.trim() !== '') {
      const parsed = YAML.parse(text);
      if (parsed !== null && parsed !== undefined) {
        if (typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error(`pnpm-workspace.yaml 顶层结构不是对象: ${file}`);
        }
        doc = parsed;
      }
    }
  }
  const existing = doc.allowBuilds;
  const allow = existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...existing } : {};
  for (const raw of keys) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name || name.includes(':') || /[\r\n]/.test(name)) {
      continue;
    }
    allow[name] = true;
  }
  doc.allowBuilds = allow;
  fs.writeFileSync(file, YAML.stringify(doc), 'utf8');
};

// 获取本机空闲回环端口，避免短暂启动的初始化进程与其它服务端口冲突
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

// 可靠终止短暂启动的 dsh web：先 SIGTERM 进程组等退出最多 4 秒，仍存活再 SIGKILL 等最多 2 秒
const stopChild = async (child) => {
  const isAlive = () => child.exitCode === null && child.signalCode === null;
  const signalGroup = (sig) => {
    try {
      process.kill(-child.pid, sig);
      return;
    } catch { }
    try {
      child.kill(sig);
    } catch { }
  };
  const waitExit = (ms) => new Promise((resolve) => {
    if (!isAlive()) {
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
  if (isAlive()) {
    signalGroup('SIGTERM');
    if (!(await waitExit(4000)) && isAlive()) {
      signalGroup('SIGKILL');
      if (!(await waitExit(2000)) && isAlive()) {
        throw new Error('初始化 dsh web 子进程在 SIGKILL 后仍未退出');
      }
    }
  }
};

// 初始化官方 web profile（先通过 dsh plugin 触发 base-backed profile 初始化，若尚未创建则短暂启动 web 让它原生初始化）
log('初始化官方 web profile ...');
let initRes = runPnpmPlugin(dshBin, baseEnv, ['list'], registry);
if (!fs.existsSync(path.join(profileDir, 'package.json'))) {
  log('dsh plugin 未直接生成 package.json，使用 --from-default-profile web 或短暂启动初始化');
  const boot = spawnSync(process.execPath, [dshBin, '--profile', 'web', '--from-default-profile', 'web', '--help'], { env: baseEnv, encoding: 'utf8', timeout: 60000 });
  process.stdout.write(`${boot.stdout || ''}${boot.stderr || ''}\n`);
}
if (!fs.existsSync(path.join(profileDir, 'package.json'))) {
  // 最后兜底：短暂启动 dsh web 让其自动初始化 shipped profile，生成后立即终止
  log('通过短暂启动 dsh web 触发官方 profile 自动初始化...');
  const port = await getFreePort();
  const child = spawn(process.execPath, [dshBin, 'web', '--no-open', '--port', String(port)], { env: baseEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.on('error', err => console.error('[init-dsh] spawn error:', err.message));
  child.stdout.on('data', d => process.stdout.write(`[init-dsh] ${d}`));
  child.stderr.on('data', d => process.stderr.write(`[init-dsh] ${d}`));
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null && !fs.existsSync(path.join(profileDir, 'package.json'))) {
    await new Promise(r => setTimeout(r, 1000));
  }
  try {
    await stopChild(child);
  } catch (e) {
    console.error(`[build-seed] ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
  try { child.stdout.destroy(); } catch { }
  try { child.stderr.destroy(); } catch { }
}

if (!fs.existsSync(path.join(profileDir, 'package.json'))) {
  console.error('[build-seed] 无法初始化官方 profile');
  process.exit(1);
}
log('官方 profile package.json 已就绪');

for (const spec of plugins) {
  log(`安装默认插件: ${spec}`);
  let r = runPnpmPlugin(dshBin, baseEnv, ['add', spec, '--save-exact'], registry);
  if (r.code !== 0) {
    const builds = extractIgnoredBuilds(r.output);
    if (builds.length > 0 || /Ignored build scripts|ERR_PNPM_IGNORED_BUILDS/i.test(r.output)) {
      log(`批准依赖构建脚本并重试: ${builds.join(', ')}`);
      mergeAllowBuilds(path.join(profileDir, 'pnpm-workspace.yaml'), builds.length ? builds : ['cpu-features']);
      r = runPnpmPlugin(dshBin, baseEnv, ['add', spec, '--save-exact'], registry);
    }
  }
  if (r.code !== 0 && registry !== fallbackRegistry) {
    log(`当前源安装失败，回退官方源 ${fallbackRegistry} 重试 ${spec}`);
    r = runPnpmPlugin(dshBin, baseEnv, ['add', spec, '--save-exact'], fallbackRegistry);
    if (r.code !== 0) {
      const builds = extractIgnoredBuilds(r.output);
      if (builds.length) {
        mergeAllowBuilds(path.join(profileDir, 'pnpm-workspace.yaml'), builds);
        r = runPnpmPlugin(dshBin, baseEnv, ['add', spec, '--save-exact'], fallbackRegistry);
      }
    }
  }
  if (r.code !== 0) {
    console.error(`[build-seed] 默认插件安装失败: ${spec}`);
    process.exit(1);
  }

  // 幂等兜底 bundles 选择列表
  const pkgName = spec.startsWith('@') ? spec.match(/^(@[^/]+\/[^@]+)/)?.[1] : spec.split('@')[0];
  const pjFile = path.join(profileDir, 'package.json');
  const pj = JSON.parse(fs.readFileSync(pjFile, 'utf8'));
  pj.dsh = pj.dsh || {};
  pj.dsh.profile = pj.dsh.profile || {};
  const bundles = Array.isArray(pj.dsh.profile.bundles) ? pj.dsh.profile.bundles : [];
  if (pkgName && !bundles.includes(pkgName)) bundles.push(pkgName);
  pj.dsh.profile.bundles = bundles;
  fs.writeFileSync(pjFile, JSON.stringify(pj, null, 2), 'utf8');
}

// 预置 dsh-browser 使用系统 Chromium 包装脚本：保留已有 browser 覆盖项的其它字段，仅浅合并 config
const patchFile = path.join(profileDir, 'cordis.patch.yml');
let patchItems = [];
if (fs.existsSync(patchFile)) {
  try {
    const parsed = YAML.parse(fs.readFileSync(patchFile, 'utf8'));
    if (Array.isArray(parsed)) patchItems = parsed;
  } catch (e) {
    log(`原 cordis.patch.yml 解析异常，将以空覆盖列表重写: ${e.message}`);
  }
}
const browserItem = patchItems.find(x => x && typeof x === 'object' && x.id === 'browser');
if (browserItem) {
  browserItem.config = { ...(browserItem.config && typeof browserItem.config === 'object' && !Array.isArray(browserItem.config) ? browserItem.config : {}), executablePath: '/usr/local/bin/chromium' };
} else {
  patchItems.push({ id: 'browser', config: { executablePath: '/usr/local/bin/chromium' } });
}
fs.writeFileSync(patchFile, YAML.stringify(patchItems), 'utf8');
log('已预置 dsh-browser executablePath=/usr/local/bin/chromium');

// 清理运行时临时文件与锁记录
const cleanTargets = [
  path.join(profileDir, '.plugin-manager', 'logs'),
  path.join(profileDir, '.plugin-manager', 'run.json'),
  path.join(seedHome, 'logs'),
  path.join(seedHome, 'cache'),
];
for (const t of cleanTargets) { try { fs.rmSync(t, { recursive: true, force: true }); } catch { } }
for (const f of fs.readdirSync(seedHome)) {
  if (f.endsWith('.log')) { try { fs.rmSync(path.join(seedHome, f), { force: true }); } catch { } }
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
// 使用 rename/move 而非 cpSync，保留 node_modules 与 /app/pnpm-store 之间的硬链接，避免镜像内双份占用
moveDir(seedHome, path.join(outDir, 'seed'));
fs.writeFileSync(path.join(outDir, 'version'), realVersion, 'utf8');
log(`种子生成完成: ${outDir}/seed，预装 DSH 版本 ${realVersion}，默认插件 ${plugins.length} 个`);

try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch { }
