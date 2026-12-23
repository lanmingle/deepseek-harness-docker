// 构建期运行依赖裁剪：从根 package.json 声明的后端运行包出发计算依赖闭包，删除 react、xterm、zustand 等前端打包库与无关条目，
// 保留条目沿用 npm ci 与 package-lock 的安装版本
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const keepRoots = ['hono', '@hono/node-server', 'http-proxy', 'ws', 'semver', 'yaml'];
const rootDir = process.cwd();
const modulesDir = path.join(rootDir, 'node_modules');

const log = (msg) => { console.log(`[runtime-deps] ${msg}`); };

const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const rootDeps = rootPkg.dependencies || {};
for (const name of keepRoots) {
  if (typeof rootDeps[name] !== 'string') {
    throw new Error(`根 package.json 未声明运行时依赖: ${name}`);
  }
}

// 广度优先计算需保留的顶层 node_modules 闭包；传递依赖未提升到顶层直接失败，避免误删后运行时缺包
const needed = new Set();
const pending = [...keepRoots];
while (pending.length > 0) {
  const name = pending.shift();
  if (needed.has(name)) {
    continue;
  }
  const pjFile = path.join(modulesDir, name, 'package.json');
  if (!fs.existsSync(pjFile)) {
    throw new Error(`运行时依赖未安装在顶层 node_modules: ${name}`);
  }
  needed.add(name);
  const pj = JSON.parse(fs.readFileSync(pjFile, 'utf8'));
  for (const dep of Object.keys(pj.dependencies || {})) {
    if (!needed.has(dep)) {
      pending.push(dep);
    }
  }
}

// 删除闭包外的顶层条目，包括未使用的 @scope 子包、.bin 与锁元数据文件
let removed = 0;
for (const entry of fs.readdirSync(modulesDir, { withFileTypes: true })) {
  const name = entry.name;
  const full = path.join(modulesDir, name);
  if (entry.isDirectory() && name.startsWith('@')) {
    for (const sub of fs.readdirSync(full)) {
      if (!needed.has(`${name}/${sub}`)) {
        fs.rmSync(path.join(full, sub), { recursive: true, force: true });
        removed += 1;
      }
    }
    if (fs.readdirSync(full).length === 0) {
      fs.rmSync(full, { recursive: true, force: true });
    }
    continue;
  }
  if (needed.has(name)) {
    continue;
  }
  fs.rmSync(full, { recursive: true, force: true });
  removed += 1;
}

for (const name of needed) {
  if (!fs.existsSync(path.join(modulesDir, name, 'package.json'))) {
    throw new Error(`裁剪后缺少运行时依赖: ${name}`);
  }
}

// 逐个真实加载运行包，确认裁剪后的依赖闭包可加载可用
const requireFromRoot = createRequire(path.join(rootDir, 'package.json'));
for (const name of keepRoots) {
  try {
    requireFromRoot(name);
  } catch (e) {
    throw new Error(`运行时依赖加载失败 ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

log(`保留 ${needed.size} 个运行时包（${Array.from(needed).sort().join(', ')}），移除 ${removed} 个非运行时条目`);
