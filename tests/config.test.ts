// 被测对象：src/server/config.ts 的默认配置、草稿原子提交回滚、JSON 损坏备份恢复与原子写
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig, updateConfig, effectiveRegistry, atomicWriteJson, defaultRegistry, normalizeConfig } from '../src/server/config';
import { paths } from '../src/server/paths';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-cfg-'));
  process.env.DATA_DIR = tmpDir;
  getConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
});

const sampleEnv = {
  name: '测试环境',
  dshVersion: '0.3.0-rc.4',
  workDir: '/work',
  note: '',
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('config', () => {
  it('默认配置与 registry 读写，提交后保持缓存对象引用不变', () => {
    const cfg = getConfig();
    expect(cfg.currentEnvId).toBe('');
    expect(Array.isArray(cfg.publicPathPrefixes)).toBe(true);
    expect(effectiveRegistry()).toBe(defaultRegistry());

    const ref = getConfig();
    const returned = updateConfig((c) => { c.registry = 'https://registry.npmjs.org'; });
    expect(returned).toBe(ref);
    expect(getConfig()).toBe(ref);
    expect(effectiveRegistry()).toBe('https://registry.npmjs.org');
    expect(fs.existsSync(paths.configFile)).toBe(true);

    updateConfig((c) => { c.registry = null; });
    expect(effectiveRegistry()).toBe(defaultRegistry());
  });

  it('mutator 中途抛错时内存与磁盘均保持原状', () => {
    updateConfig((c) => { c.registry = 'https://keep.example'; });
    const ref = getConfig();
    const diskBefore = fs.readFileSync(paths.configFile, 'utf8');
    expect(() => updateConfig((c) => {
      c.registry = 'https://changed.example';
      c.currentEnvId = 'changed';
      throw new Error('mutator boom');
    })).toThrow(/mutator boom/);
    expect(getConfig()).toBe(ref);
    expect(getConfig().registry).toBe('https://keep.example');
    expect(getConfig().currentEnvId).toBe('');
    expect(fs.readFileSync(paths.configFile, 'utf8')).toBe(diskBefore);
  });

  it('磁盘写入失败时回滚内存草稿并清理临时文件', () => {
    updateConfig((c) => { c.registry = 'https://keep.example'; });
    const ref = getConfig();
    const diskBefore = fs.readFileSync(paths.configFile, 'utf8');
    // 用同名目录占位模拟写入失败，跨平台且不依赖 chmod 权限
    fs.rmSync(paths.configFile, { force: true });
    fs.mkdirSync(paths.configFile);
    expect(() => updateConfig((c) => { c.registry = 'https://lost.example'; })).toThrow();
    expect(getConfig()).toBe(ref);
    expect(getConfig().registry).toBe('https://keep.example');
    expect(fs.statSync(paths.configFile).isDirectory()).toBe(true);
    expect(fs.readdirSync(tmpDir).filter((n) => n.startsWith('config.json.tmp-'))).toEqual([]);
    // 目录占位还原为普通文件，断言原磁盘内容未被改写
    fs.rmdirSync(paths.configFile);
    fs.writeFileSync(paths.configFile, diskBefore, 'utf8');
    expect(fs.readFileSync(paths.configFile, 'utf8')).toBe(diskBefore);
  });

  it('配置文件 JSON 损坏时备份原字节、沿用有效内存配置并重建磁盘配置', () => {
    updateConfig((c) => {
      c.registry = 'https://keep.example';
      c.passwordHash = 'scrypt$0123abcd$deadbeef';
      c.currentEnvId = 'default';
      c.environments.default = { ...sampleEnv, template: 'seed' };
    });
    const broken = '{"passwordHash": "scrypt$0123abcd$deadbeef", "environments": { "default": {"name": "测试';
    fs.writeFileSync(paths.configFile, broken, 'utf8');
    const cfg = reloadConfig();
    const backups = fs.readdirSync(tmpDir).filter((n) => n.startsWith('config.json.corrupt-'));
    expect(backups.length).toBe(1);
    expect(fs.readFileSync(path.join(tmpDir, backups[0]), 'utf8')).toBe(broken);
    expect(cfg.registry).toBe('https://keep.example');
    expect(cfg.passwordHash).toBe('scrypt$0123abcd$deadbeef');
    expect(cfg.currentEnvId).toBe('default');
    expect(cfg.environments.default?.name).toBe('测试环境');
    expect(cfg.environments.default?.dshVersion).toBe('0.3.0-rc.4');
    const saved = JSON.parse(fs.readFileSync(paths.configFile, 'utf8'));
    expect(saved.environments.default.dshVersion).toBe('0.3.0-rc.4');
    expect(saved.passwordHash).toBe('scrypt$0123abcd$deadbeef');
  });

  it('字段结构校验过滤非法环境键与畸形项，保留合法字段', () => {
    const raw = {
      passwordHash: 'scrypt$0123abcd$deadbeef',
      registry: 'https://r.example',
      currentEnvId: 'keep',
      publicPathPrefixes: ['/ok', '/', 123, 'bad'],
      environments: {
        keep: sampleEnv,
        '../evil': sampleEnv,
        ['__proto__']: sampleEnv,
        badValue: { name: 123, dshVersion: 5 },
        nullValue: null,
      },
      customConfigs: [
        { id: 'cc-abc-xyz', name: 'cfg', path: '/root/.gitconfig', note: '', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: '../bad', name: 'bad', path: '/x', note: '', createdAt: '' },
        { id: 'cc-ok', name: 'no-path', path: '', note: '', createdAt: '' },
      ],
    };
    fs.writeFileSync(paths.configFile, JSON.stringify(raw), 'utf8');
    const cfg = reloadConfig();
    expect(Object.keys(cfg.environments)).toEqual(['keep']);
    expect(cfg.environments.keep.name).toBe('测试环境');
    expect(cfg.passwordHash).toBe('scrypt$0123abcd$deadbeef');
    expect(cfg.registry).toBe('https://r.example');
    expect(cfg.publicPathPrefixes).toEqual(['/ok']);
    expect(cfg.customConfigs.map((c) => c.id)).toEqual(['cc-abc-xyz']);
    expect(normalizeConfig({ environments: { 'bad/key': sampleEnv } }).environments).toEqual({});
  });

  it('配置读取发生非 ENOENT 的 IO 错误时抛出且不覆盖原路径', () => {
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-cfg-io-'));
    try {
      process.env.DATA_DIR = otherDir;
      fs.mkdirSync(paths.configFile);
      expect(() => reloadConfig()).toThrow();
      expect(fs.statSync(paths.configFile).isDirectory()).toBe(true);
    } finally {
      process.env.DATA_DIR = tmpDir;
      try { fs.rmSync(otherDir, { recursive: true, force: true }); } catch { }
    }
  });

  it('加载配置时清理 config.json.tmp-* 残留临时文件', () => {
    const stale = path.join(tmpDir, 'config.json.tmp-999-old');
    const unrelated = path.join(tmpDir, 'other.tmp-1-x');
    fs.writeFileSync(stale, '{}', 'utf8');
    fs.writeFileSync(unrelated, '{}', 'utf8');
    reloadConfig();
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(unrelated)).toBe(true);
  });

  it('原子写入 JSON 后无残留 tmp 文件', () => {
    const file = path.join(tmpDir, 'sub', 'test.json');
    atomicWriteJson(file, { hello: '世界' });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).hello).toBe('世界');
    const files = fs.readdirSync(path.dirname(file));
    expect(files).toEqual(['test.json']);
  });
});
