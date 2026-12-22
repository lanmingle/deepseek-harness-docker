// config.test.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig, updateConfig, effectiveRegistry, atomicWriteJson, defaultRegistry } from '../src/server/config';
import { paths } from '../src/server/paths';

// 局部变量 tmpDir 用于当前步骤处理
let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-cfg-'));
  process.env.DATA_DIR = tmpDir;
  /** getConfig 字段配置 */
  getConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
});

describe('config', () => {
  /** it 字段配置 */
  it('默认配置与 registry 读写', () => {
    // 当前应用配置快照对象，供后续处理使用
    const cfg = getConfig();
    /** expect 字段配置 */
    expect(cfg.currentEnvId).toBe('');
    /** expect 字段配置 */
    expect(Array.isArray(cfg.publicPathPrefixes)).toBe(true);
    /** expect 字段配置 */
    expect(effectiveRegistry()).toBe(defaultRegistry());

    /** updateConfig 字段配置 */
    updateConfig((c) => { c.registry = 'https://registry.npmjs.org'; });
    /** expect 字段配置 */
    expect(effectiveRegistry()).toBe('https://registry.npmjs.org');
    /** expect 字段配置 */
    expect(fs.existsSync(paths.configFile)).toBe(true);

    /** updateConfig 字段配置 */
    updateConfig((c) => { c.registry = null; });
    /** expect 字段配置 */
    expect(effectiveRegistry()).toBe(defaultRegistry());
  });

  /** it 字段配置 */
  it('配置文件损坏时备份损坏文件并重建有效配置', () => {
    fs.writeFileSync(paths.configFile, '{broken json', 'utf8');
    // 当前应用配置快照对象，供后续处理使用
    const cfg = reloadConfig();
    /** expect 字段配置 */
    expect(cfg.environments).toEqual({});
    // 局部变量 saved 用于当前步骤处理
    const saved = JSON.parse(fs.readFileSync(paths.configFile, 'utf8'));
    /** expect 字段配置 */
    expect(saved).toHaveProperty('environments');
  });

  /** it 字段配置 */
  it('原子写入 JSON 后无残留 tmp 文件', () => {
    // 局部变量 file 用于当前步骤处理
    const file = path.join(tmpDir, 'sub', 'test.json');
    /** atomicWriteJson 字段配置 */
    atomicWriteJson(file, { hello: '世界' });
    /** expect 字段配置 */
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).hello).toBe('世界');
    // 文件项集合，供后续处理使用
    const files = fs.readdirSync(path.dirname(file));
    /** expect 字段配置 */
    expect(files).toEqual(['test.json']);
  });
});
