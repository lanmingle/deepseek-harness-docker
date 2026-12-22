// versions.test.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig } from '../src/server/config';
import { envHome, profileDirOf, cloneHome, writeEnvMeta, dshBinPath, listPrograms, removePrograms, moveEnvToBackup, listBackups, removeBackups, allocateEnvId, dirSizeBytes, hasDshProgram, migrateDataLayout } from '../src/server/versions';

// 局部变量 root 用于当前步骤处理
let root: string;

/** 创建并初始化所需的makeFakeDshVersion目标对象或实例。
 * @param ver ver 入参
 */
const makeFakeDshVersion = (ver: string): void => {
  // 目录完整路径，供后续处理使用
  const dir = path.join(process.env.DSH_INSTALL_DIR!, ver);
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin', 'dsh'), '#!/usr/bin/env node\n');
  // 局部变量 pkgDir 用于当前步骤处理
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
  /** makeFakeDshVersion 字段配置 */
  makeFakeDshVersion('0.3.0-rc.4');
  /** makeFakeDshVersion 字段配置 */
  makeFakeDshVersion('0.2.9');
  /** reloadConfig 字段配置 */
  reloadConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.DSH_INSTALL_DIR;
  delete process.env.APP_DIR;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { }
});

describe('versions & programs', () => {
  /** it 字段配置 */
  it('程序列表标注引用关系，被引用版本不可删除', async () => {
    /** writeEnvMeta 字段配置 */
    writeEnvMeta('env-a', { name: '环境A', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: new Date().toISOString() });
    // 局部变量 progs 用于当前步骤处理
    const progs = await listPrograms();
    /** expect 字段配置 */
    expect(progs.length).toBe(2);
    // 目标路径或参数对象，供后续处理使用
    const p = progs.find((x) => x.dirName === '0.3.0-rc.4')!;
    /** expect 字段配置 */
    expect(p.isPreset).toBe(true);
    /** expect 字段配置 */
    expect(p.usedByCount).toBe(1);

    // 局部变量 del 用于当前步骤处理
    const del = removePrograms(['0.3.0-rc.4', '0.2.9']);
    /** expect 字段配置 */
    expect(del.succeeded).toEqual(['0.2.9']);
    /** expect 字段配置 */
    expect(del.failed.length).toBe(1);
    /** expect 字段配置 */
    expect(fs.existsSync(dshBinPath('0.3.0-rc.4'))).toBe(true);
    /** expect 字段配置 */
    expect(fs.existsSync(dshBinPath('0.2.9'))).toBe(false);
  });

  /** it 字段配置 */
  it('cloneHome 可选择排除历史会话而保留配置与插件', () => {
    // 源路径或源对象，供后续处理使用
    const src = envHome('src');
    // 局部变量 prof 用于当前步骤处理
    const prof = profileDirOf(src);
    fs.mkdirSync(path.join(prof, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(prof, 'package.json'), '{"dependencies":{}}');
    fs.writeFileSync(path.join(prof, 'cordis.patch.yml'), '- id: a\n');
    fs.writeFileSync(path.join(prof, 'node_modules', 'pkg', 'index.js'), 'ok');
    fs.mkdirSync(path.join(src, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(src, 'sessions', 'db.sqlite'), 'sqlite-data');
    fs.writeFileSync(path.join(src, 'dsh.log'), 'log-line');

    // 局部变量 dstNoSess 用于当前步骤处理
    const dstNoSess = envHome('dst-nosess');
    /** cloneHome 字段配置 */
    cloneHome(src, dstNoSess, false);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(profileDirOf(dstNoSess), 'node_modules', 'pkg', 'index.js'))).toBe(true);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(profileDirOf(dstNoSess), 'cordis.patch.yml'))).toBe(true);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(dstNoSess, 'sessions'))).toBe(false);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(dstNoSess, 'dsh.log'))).toBe(false);

    // 局部变量 dstFull 用于当前步骤处理
    const dstFull = envHome('dst-full');
    /** cloneHome 字段配置 */
    cloneHome(src, dstFull, true);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(dstFull, 'sessions', 'db.sqlite'))).toBe(true);
  });

  /** it 字段配置 */
  it('环境备份使用移动或复制，列表与删除正常', async () => {
    // DSH 家目录路径，供后续处理使用
    const home = envHome('backup-test');
    fs.mkdirSync(path.join(home, 'profiles', 'web'), { recursive: true });
    fs.writeFileSync(path.join(home, 'profiles', 'web', 'package.json'), '{}');
    /** writeEnvMeta 字段配置 */
    writeEnvMeta('backup-test', { name: '备份源', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: new Date().toISOString() });

    // 局部变量 bn 用于当前步骤处理
    const bn = moveEnvToBackup('backup-test', 'test');
    /** expect 字段配置 */
    expect(bn).toBeTruthy();
    /** expect 字段配置 */
    expect(fs.existsSync(home)).toBe(false);
    // 列表数据集合，供后续处理使用
    const list = await listBackups();
    /** expect 字段配置 */
    expect(list.length).toBe(1);
    /** expect 字段配置 */
    expect(list[0].envName).toBe('备份源');
    /** removeBackups 字段配置 */
    removeBackups([bn!]);
    /** expect 字段配置 */
    expect((await listBackups()).length).toBe(0);
  });

  /** it 字段配置 */
  it('allocateEnvId 避开已存在环境 ID', () => {
    /** writeEnvMeta 字段配置 */
    writeEnvMeta('0.3.0-rc.4', { name: 'a', dshVersion: '0.3.0-rc.4', workDir: '/work', note: '', createdAt: '' });
    // 唯一标识字符串，供后续处理使用
    const id = allocateEnvId('0.3.0-rc.4');
    /** expect 字段配置 */
    expect(id).not.toBe('0.3.0-rc.4');
    /** expect 字段配置 */
    expect(getConfig().environments['0.3.0-rc.4']).toBeDefined();
  });

  /** it 字段配置 */
  it('hasDshProgram 对非法版本名返回 false 且预装版本不可删除', () => {
    /** expect 字段配置 */
    expect(hasDshProgram('bad version')).toBe(false);
    /** expect 字段配置 */
    expect(hasDshProgram('../escape')).toBe(false);
    // 局部变量 r 用于当前步骤处理
    const r = removePrograms(['0.3.0-rc.4']);
    /** expect 字段配置 */
    expect(r.failed.length).toBe(1);
    /** expect 字段配置 */
    expect(fs.existsSync(dshBinPath('0.3.0-rc.4'))).toBe(true);
  });

  /** it 字段配置 */
  it('migrateDataLayout 迁移旧版日志、环境备份与工具配置备份目录', () => {
    // 局部变量 dataDir 用于当前步骤处理
    const dataDir = process.env.DATA_DIR!;
    fs.writeFileSync(path.join(dataDir, 'dsh.log'), 'old-log', 'utf8');
    fs.mkdirSync(path.join(dataDir, 'config-backups', 'npm-user'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'config-backups', 'npm-user', 'a.bak'), 'bak', 'utf8');
    fs.mkdirSync(path.join(dataDir, 'backups', 'old-env'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'backups', 'old-env', 'x.txt'), 'x', 'utf8');
    fs.writeFileSync(path.join(dataDir, 'backups', 'old-env.json'), '{}', 'utf8');
    /** migrateDataLayout 字段配置 */
    migrateDataLayout();
    /** expect 字段配置 */
    expect(fs.readFileSync(path.join(dataDir, 'logs', 'dsh.log'), 'utf8')).toBe('old-log');
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(dataDir, 'backups', 'tool-configs', 'npm-user', 'a.bak'))).toBe(true);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(dataDir, 'backups', 'envs', 'old-env', 'x.txt'))).toBe(true);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(dataDir, 'backups', 'envs', 'old-env.json'))).toBe(true);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(dataDir, 'config-backups'))).toBe(false);
  });

  /** it 字段配置 */
  it('dirSizeBytes 并发递归累加精确无覆盖', async () => {
    // 局部变量 base 用于当前步骤处理
    const base = path.join(root, 'size-test');
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (let i = 0; i < 10; i++) {
      // 局部变量 sub 用于当前步骤处理
      const sub = path.join(base, `sub-${i}`, 'deep');
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, 'a.bin'), Buffer.alloc(1000));
      fs.writeFileSync(path.join(sub, 'b.bin'), Buffer.alloc(500));
    }
    // 局部变量 size 用于当前步骤处理
    const size = await dirSizeBytes(base);
    /** expect 字段配置 */
    expect(size).toBe(10 * (1000 + 500));
  });
});
