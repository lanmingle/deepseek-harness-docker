// 被测对象：src/server/versions.ts 的程序列表、克隆、备份、迁移与目录统计
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig } from '../src/server/config';
import { envHome, profileDirOf, cloneHome, writeEnvMeta, dshBinPath, listPrograms, removePrograms, moveEnvToBackup, listBackups, removeBackups, allocateEnvId, dirSizeBytes, hasDshProgram, migrateDataLayout } from '../src/server/versions';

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

  it('cloneHome 可选择排除历史会话而保留配置与插件', () => {
    const src = envHome('src');
    const prof = profileDirOf(src);
    fs.mkdirSync(path.join(prof, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(prof, 'package.json'), '{"dependencies":{}}');
    fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), '- id: a\n');
    fs.writeFileSync(path.join(prof, 'node_modules', 'pkg', 'index.js'), 'ok');
    fs.mkdirSync(path.join(src, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(src, 'sessions', 'db.sqlite'), 'sqlite-data');
    fs.writeFileSync(path.join(src, 'dsh.log'), 'log-line');

    const dstNoSess = envHome('dst-nosess');
    cloneHome(src, dstNoSess, false);
    expect(fs.existsSync(path.join(profileDirOf(dstNoSess), 'node_modules', 'pkg', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(profileDirOf(dstNoSess), 'cordis.patch.yml'))).toBe(true);
    expect(fs.existsSync(path.join(dstNoSess, 'sessions'))).toBe(false);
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
    const list = await listBackups();
    expect(list.length).toBe(1);
    expect(list[0].envName).toBe('备份源');
    removeBackups([bn!]);
    expect((await listBackups()).length).toBe(0);
  });

  it('allocateEnvId 避开已存在环境 ID', () => {
    writeEnvMeta('0.3.0-rc.4', { name: 'a', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: '' });
    const id = allocateEnvId('0.3.0-rc.4');
    expect(id).not.toBe('0.3.0-rc.4');
    expect(getConfig().environments['0.3.0-rc.4']).toBeDefined();
  });

  it('hasDshProgram 对非法版本名返回 false 且预装版本不可删除', () => {
    expect(hasDshProgram('bad version')).toBe(false);
    expect(hasDshProgram('../escape')).toBe(false);
    const r = removePrograms(['0.3.0-rc.4']);
    expect(r.failed.length).toBe(1);
    expect(fs.existsSync(dshBinPath('0.3.0-rc.4'))).toBe(true);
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
