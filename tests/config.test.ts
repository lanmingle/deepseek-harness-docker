// 被测对象：src/server/config.ts 的默认配置、损坏恢复与原子写入
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig, updateConfig, effectiveRegistry, atomicWriteJson, defaultRegistry } from '../src/server/config';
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

describe('config', () => {
  it('默认配置与 registry 读写', () => {
    const cfg = getConfig();
    expect(cfg.currentEnvId).toBe('');
    expect(Array.isArray(cfg.publicPathPrefixes)).toBe(true);
    expect(effectiveRegistry()).toBe(defaultRegistry());

    updateConfig((c) => { c.registry = 'https://registry.npmjs.org'; });
    expect(effectiveRegistry()).toBe('https://registry.npmjs.org');
    expect(fs.existsSync(paths.configFile)).toBe(true);

    updateConfig((c) => { c.registry = null; });
    expect(effectiveRegistry()).toBe(defaultRegistry());
  });

  it('配置文件损坏时备份损坏文件并重建有效配置', () => {
    fs.writeFileSync(paths.configFile, '{broken json', 'utf8');
    const cfg = reloadConfig();
    expect(cfg.environments).toEqual({});
    const saved = JSON.parse(fs.readFileSync(paths.configFile, 'utf8'));
    expect(saved).toHaveProperty('environments');
  });

  it('原子写入 JSON 后无残留 tmp 文件', () => {
    const file = path.join(tmpDir, 'sub', 'test.json');
    atomicWriteJson(file, { hello: '世界' });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).hello).toBe('世界');
    const files = fs.readdirSync(path.dirname(file));
    expect(files).toEqual(['test.json']);
  });
});
