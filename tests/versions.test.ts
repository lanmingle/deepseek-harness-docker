// 被测对象：src/server/versions.ts 的程序清单/删除、环境克隆/备份、预装自愈、布局迁移与目录大小统计
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig } from '../src/server/config';
import { createTask, finishTask } from '../src/server/tasks';
import { envHome, profileDirOf, cloneHome, writeEnvMeta, dshBinPath, dshVersionDir, listPrograms, removePrograms, moveEnvToBackup, copyEnvToBackup, listBackups, removeBackups, allocateEnvId, dirSizeBytes, hasDshProgram, migrateDataLayout, ensurePresetProgram } from '../src/server/versions';

let root: string;

const makeFakeDshVersion = (ver: string): void => {
  const dir = path.join(process.env.DSH_INSTALL_DIR!, ver);
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin', 'dsh'), '#!/usr/bin/env node\n');
  const pkgDir = path.join(dir, 'lib', 'node_modules', '@deepseek-ai', 'dsh');
  fs.mkdirSync(path.join(pkgDir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ version: ver }));
  fs.writeFileSync(path.join(pkgDir, 'lib', 'bin.js'), 'console.log("fake");');
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ver-'));
  process.env.DATA_DIR = path.join(root, 'data');
  process.env.DSH_INSTALL_DIR = path.join(root, 'dsh-lib');
  process.env.APP_DIR = path.join(root, 'app');
  fs.mkdirSync(process.env.APP_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.APP_DIR, 'version'), '0.3.0-rc.4');
  makeFakeDshVersion('0.3.0-rc.4');
  makeFakeDshVersion('0.2.9');
  reloadConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.DSH_INSTALL_DIR;
  delete process.env.APP_DIR;
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { }
});

describe('versions & programs', () => {
  it('程序列表标注引用关系，被引用版本不可删除', async () => {
    writeEnvMeta('env-a', { name: '环境A', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: new Date().toISOString() });
    const progs = await listPrograms();
    expect(progs.length).toBe(2);
    const p = progs.find((x) => x.dirName === '0.3.0-rc.4')!;
    expect(p.isPreset).toBe(true);
    expect(p.usedByCount).toBe(1);

    const del = removePrograms(['0.3.0-rc.4', '0.2.9']);
    expect(del.succeeded).toEqual(['0.2.9']);
    expect(del.failed.length).toBe(1);
    expect(fs.existsSync(dshBinPath('0.3.0-rc.4'))).toBe(true);
    expect(fs.existsSync(dshBinPath('0.2.9'))).toBe(false);
  });

  it('cloneHome 可选择排除历史会话而保留配置、插件与 storages 数据', () => {
    const src = envHome('src');
    const prof = profileDirOf(src);
    fs.mkdirSync(path.join(prof, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(prof, 'package.json'), '{"dependencies":{}}');
    fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), '- id: a\n');
    fs.writeFileSync(path.join(prof, 'node_modules', 'pkg', 'index.js'), 'ok');
    fs.mkdirSync(path.join(src, 'storages'), { recursive: true });
    fs.writeFileSync(path.join(src, 'storages', 'pricing.json'), '{"model":1}');
    fs.mkdirSync(path.join(src, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(src, 'sessions', 'db.sqlite'), 'sqlite-data');
    fs.mkdirSync(path.join(src, 'cache'), { recursive: true });
    fs.writeFileSync(path.join(src, 'cache', 'tmp.bin'), 'cache-data');
    fs.writeFileSync(path.join(src, 'dsh.log'), 'log-line');

    const dstNoSess = envHome('dst-nosess');
    cloneHome(src, dstNoSess, false);
    expect(fs.existsSync(path.join(profileDirOf(dstNoSess), 'node_modules', 'pkg', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(profileDirOf(dstNoSess), 'cordis.patch.yml'))).toBe(true);
    expect(fs.readFileSync(path.join(dstNoSess, 'storages', 'pricing.json'), 'utf8')).toBe('{"model":1}');
    expect(fs.existsSync(path.join(dstNoSess, 'sessions'))).toBe(false);
    expect(fs.existsSync(path.join(dstNoSess, 'cache'))).toBe(false);
    expect(fs.existsSync(path.join(dstNoSess, 'dsh.log'))).toBe(false);

    const dstFull = envHome('dst-full');
    cloneHome(src, dstFull, true);
    expect(fs.existsSync(path.join(dstFull, 'sessions', 'db.sqlite'))).toBe(true);
  });

  it('环境备份使用移动或复制，列表与删除正常', async () => {
    const home = envHome('backup-test');
    fs.mkdirSync(path.join(home, 'profiles', 'web'), { recursive: true });
    fs.writeFileSync(path.join(home, 'profiles', 'web', 'package.json'), '{}');
    writeEnvMeta('backup-test', { name: '备份源', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: new Date().toISOString() });

    const bn = moveEnvToBackup('backup-test', 'test');
    expect(bn).toBeTruthy();
    expect(fs.existsSync(home)).toBe(false);
    const meta = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR!, 'backups', 'envs', `${bn!}.json`), 'utf8')) as { template?: string; reason?: string };
    expect(meta.template).toBe('seed');
    expect(meta.reason).toBe('test');
    const list = await listBackups();
    expect(list.length).toBe(1);
    expect(list[0].envName).toBe('备份源');
    removeBackups([bn!]);
    expect((await listBackups()).length).toBe(0);
  });

  it('copyEnvToBackup 保留 template 字段且 listBackups 跳过悬空软链坏条目', async () => {
    const home = envHome('bk-good');
    fs.mkdirSync(path.join(home, 'profiles', 'web'), { recursive: true });
    fs.writeFileSync(path.join(home, 'profiles', 'web', 'package.json'), '{}');
    writeEnvMeta('bk-good', { name: '正常备份', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: new Date().toISOString(), template: 'official' });

    const bn = copyEnvToBackup('bk-good', 'copy-test');
    expect(bn).toBeTruthy();
    // 复制备份后源环境保持不变
    expect(fs.existsSync(path.join(home, 'profiles', 'web', 'package.json'))).toBe(true);
    const backupsDir = path.join(process.env.DATA_DIR!, 'backups', 'envs');
    fs.symlinkSync(path.join(backupsDir, 'missing-target'), path.join(backupsDir, 'dangling-backup'));

    const list = await listBackups();
    expect(list.length).toBe(1);
    expect(list[0].dirName).toBe(bn);
    expect(list[0].template).toBe('official');
  });

  it('allocateEnvId 避开已存在环境 ID', () => {
    writeEnvMeta('0.3.0-rc.4', { name: 'a', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: '' });
    const id = allocateEnvId('0.3.0-rc.4');
    expect(id).not.toBe('0.3.0-rc.4');
    expect(getConfig().environments['0.3.0-rc.4']).toBeDefined();
  });

  it('hasDshProgram 校验包清单完整性且预装版本不可删除', () => {
    expect(hasDshProgram('bad version')).toBe(false);
    expect(hasDshProgram('../escape')).toBe(false);
    expect(hasDshProgram('0.3.0-rc.4')).toBe(true);

    // 缺 package.json 的半残目录不算已安装
    const broken = path.join(process.env.DSH_INSTALL_DIR!, '0.1.0-broken');
    fs.mkdirSync(path.join(broken, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(broken, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), '');
    expect(hasDshProgram('0.1.0-broken')).toBe(false);

    const r = removePrograms(['0.3.0-rc.4']);
    expect(r.failed.length).toBe(1);
    expect(fs.existsSync(dshBinPath('0.3.0-rc.4'))).toBe(true);
  });

  it('环境变版任务运行时拒绝删除程序版本', () => {
    const task = createTask('env-version-change', '测试变版');
    try {
      const blocked = removePrograms(['0.2.9']);
      expect(blocked.succeeded).toEqual([]);
      expect(blocked.failed.length).toBe(1);
      expect(blocked.failed[0].reason).toMatch(/任务/);
      expect(fs.existsSync(dshVersionDir('0.2.9'))).toBe(true);
    } finally {
      finishTask({ task, status: 'success' });
    }
    const ok = removePrograms(['0.2.9']);
    expect(ok.succeeded).toEqual(['0.2.9']);
  });

  it('ensurePresetProgram 原子恢复残缺的预装目录', () => {
    const pv = '0.3.0-rc.4';
    const preset = path.join(process.env.APP_DIR!, 'preset-dsh', pv);
    const presetPkg = path.join(preset, 'lib', 'node_modules', '@deepseek-ai', 'dsh');
    fs.mkdirSync(path.join(presetPkg, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(presetPkg, 'package.json'), JSON.stringify({ version: pv, name: '@deepseek-ai/dsh' }));
    fs.writeFileSync(path.join(presetPkg, 'lib', 'bin.js'), 'console.log("preset");');
    fs.writeFileSync(path.join(preset, 'marker.txt'), 'from-preset');

    // 运行目录预置仅含 bin.js 的残缺版本，触发原子恢复
    const dest = path.join(process.env.DSH_INSTALL_DIR!, pv);
    fs.rmSync(dest, { recursive: true, force: true });
    const brokenPkg = path.join(dest, 'lib', 'node_modules', '@deepseek-ai', 'dsh');
    fs.mkdirSync(path.join(brokenPkg, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(brokenPkg, 'lib', 'bin.js'), 'broken');
    fs.writeFileSync(path.join(dest, 'stale.txt'), 'stale');
    expect(hasDshProgram(pv)).toBe(false);

    ensurePresetProgram();
    expect(hasDshProgram(pv)).toBe(true);
    expect(fs.readFileSync(path.join(dest, 'marker.txt'), 'utf8')).toBe('from-preset');
    expect(fs.existsSync(path.join(dest, 'stale.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(presetPkg, 'lib', 'bin.js'), 'utf8')).toBe('console.log("preset");');
    // 恢复后不残留 .preset-restore-* 临时目录
    const leftover = fs.readdirSync(process.env.DSH_INSTALL_DIR!).filter((n) => n.startsWith('.preset-restore-'));
    expect(leftover.length).toBe(0);
    // 已健康时重复调用不破坏现有目录
    ensurePresetProgram();
    expect(hasDshProgram(pv)).toBe(true);
    expect(fs.readFileSync(path.join(dest, 'marker.txt'), 'utf8')).toBe('from-preset');
  });

  it('migrateDataLayout 迁移旧版日志、环境备份与工具配置备份目录', () => {
    const dataDir = process.env.DATA_DIR!;
    fs.writeFileSync(path.join(dataDir, 'dsh.log'), 'old-log', 'utf8');
    fs.mkdirSync(path.join(dataDir, 'config-backups', 'npm-user'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'config-backups', 'npm-user', 'a.bak'), 'bak', 'utf8');
    fs.mkdirSync(path.join(dataDir, 'backups', 'old-env'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'backups', 'old-env', 'x.txt'), 'x', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'backups', 'old-env.json'), '{}', 'utf8');
    migrateDataLayout();
    expect(fs.readFileSync(path.join(dataDir, 'logs', 'dsh.log'), 'utf8')).toBe('old-log');
    expect(fs.existsSync(path.join(dataDir, 'backups', 'tool-configs', 'npm-user', 'a.bak'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'backups', 'envs', 'old-env', 'x.txt'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'backups', 'envs', 'old-env.json'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'config-backups'))).toBe(false);
  });

  it('dirSizeBytes 并发递归累加精确无覆盖', async () => {
    const base = path.join(root, 'size-test');
    for (let i = 0; i < 10; i++) {
      const sub = path.join(base, `sub-${i}`, 'deep');
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, 'a.bin'), Buffer.alloc(1000));
      fs.writeFileSync(path.join(sub, 'b.bin'), Buffer.alloc(500));
    }
    const size = await dirSizeBytes(base);
    expect(size).toBe(10 * (1000 + 500));
  });
});
