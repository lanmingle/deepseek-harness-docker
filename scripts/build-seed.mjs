// 构建期种子生成：安装预装 DSH 与默认插件，默认启用官方可选内置组件（排除 6 个停用项），并产出与 /app/pnpm-store 共享硬链接的初始 web profile
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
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

// 默认停用的 6 个官方内置组件：朗读、插件市场、实验性 forge/inspector-profile 与 codex/claude-code 子智能体
const DISABLED_BUILTIN_BUNDLES = new Set([
  '@deepseek-ai/dsh-read-aloud-bundle',
  '@deepseek-ai/dsh-experimental-plugin-market-bundle',
  '@deepseek-ai/dsh-experimental-forge-bundle',
  '@deepseek-ai/dsh-experimental-inspector-profile',
  '@deepseek-ai/dsh-subagent-codex',
  '@deepseek-ai/dsh-subagent-claude-code',
]);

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
    // pnpm 的 Ignored build scripts 可能是缩进续行或多行列表，向下拼接直到非缩进正文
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

// 从已安装的 DSH 依赖解析 YAML 并以顶层 await 读取 @deepseek-ai/dsh-official-bundles 的 OPTIONAL_BUNDLES，供 allowBuilds、cordis.patch.yml 与默认内置组件启用共用
const dshRequire = createRequire(path.join(finalDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
const YAML = dshRequire('yaml');
let officialOptionalBundles = [];
try {
  const officialEntry = dshRequire.resolve('@deepseek-ai/dsh-official-bundles');
  const officialMod = await import(pathToFileURL(officialEntry).href);
  officialOptionalBundles = Array.isArray(officialMod.OPTIONAL_BUNDLES)
    ? officialMod.OPTIONAL_BUNDLES.filter((name) => typeof name === 'string')
    : [];
} catch (e) {
  console.error(`[build-seed] 读取官方内置组件清单失败: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
// 官方内置组件清单缺失时直接中止构建，避免默认内置组件被静默跳过
if (officialOptionalBundles.length === 0) {
  console.error('[build-seed] 未读取到 OPTIONAL_BUNDLES，无法启用默认官方内置组件');
  process.exit(1);
}

// 以 YAML 库结构化读写 pnpm-workspace.yaml 的 allowBuilds，确保 @scope 键加引号等序列化合法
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

// 获取本机空闲回环端口，供短暂启动的初始化进程使用，避免端口冲突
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

// 终止短暂启动的 dsh web：先向进程组发 SIGTERM 等最多 4 秒，仍存活再 SIGKILL 等最多 2 秒，超时即失败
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

// 初始化官方 web profile：先用 dsh plugin 触发 base-backed profile 初始化，仍未生成 package.json 时短暂启动 web 由原生初始化
log('初始化官方 web profile ...');
let initRes = runPnpmPlugin(dshBin, baseEnv, ['list'], registry);
if (!fs.existsSync(path.join(profileDir, 'package.json'))) {
  log('dsh plugin 未直接生成 package.json，使用 --from-default-profile web 或短暂启动初始化');
  const boot = spawnSync(process.execPath, [dshBin, '--profile', 'web', '--from-default-profile', 'web', '--help'], { env: baseEnv, encoding: 'utf8', timeout: 60000 });
  process.stdout.write(`${boot.stdout || ''}${boot.stderr || ''}\n`);
}
if (!fs.existsSync(path.join(profileDir, 'package.json'))) {
  // 兜底：短暂启动 dsh web 触发 shipped profile 自动初始化，package.json 出现后立即终止子进程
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

  // 幂等补齐默认插件到 profile 的 dsh.profile.bundles 选择列表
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

// 默认启用常用官方内置组件：把 OPTIONAL_BUNDLES 中未停用的项追加到 web profile bundles
const profilePkgFile = path.join(profileDir, 'package.json');
const profilePkg = JSON.parse(fs.readFileSync(profilePkgFile, 'utf8'));
profilePkg.dsh = profilePkg.dsh || {};
profilePkg.dsh.profile = profilePkg.dsh.profile || {};
const defaultBundles = (Array.isArray(profilePkg.dsh.profile.bundles) ? profilePkg.dsh.profile.bundles : [])
  .filter((name) => typeof name === 'string' && !DISABLED_BUILTIN_BUNDLES.has(name));
let enabledBuiltinCount = 0;
for (const name of officialOptionalBundles) {
  if (DISABLED_BUILTIN_BUNDLES.has(name) || defaultBundles.includes(name)) {
    continue;
  }
  defaultBundles.push(name);
  enabledBuiltinCount += 1;
}
profilePkg.dsh.profile.bundles = defaultBundles;
fs.writeFileSync(profilePkgFile, JSON.stringify(profilePkg, null, 2), 'utf8');
log(`已默认启用官方内置组件 ${enabledBuiltinCount} 个，排除内置组件 ${DISABLED_BUILTIN_BUNDLES.size} 个`);

// 预置 dsh-browser 指向系统 Chromium 包装脚本：已有 browser 条目仅浅合并 config，保留其它字段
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

// 清理插件管理器日志、锁记录与运行时日志/缓存，避免种子夹带临时状态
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
// 用 rename/move 而非 cpSync 落盘种子，保留 node_modules 与 /app/pnpm-store 的硬链接，避免镜像内双份占用
moveDir(seedHome, path.join(outDir, 'seed'));
fs.writeFileSync(path.join(outDir, 'version'), realVersion, 'utf8');
log(`种子生成完成: ${outDir}/seed，预装 DSH 版本 ${realVersion}，默认插件 ${plugins.length} 个`);

try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch { }
