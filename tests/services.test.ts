// services.test.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig } from '../src/server/config';
import { writeManifest, writeBundles, readManifest, getBundles } from '../src/server/plugins';
import { preflightPlugins, ensureDefaultEnvironment, pluginSafeModeFlow, deleteEnvironments, resetEnvironmentFlow, editEnvironment } from '../src/server/services';
import { profileDirOf } from '../src/server/versions';
import { envHome } from '../src/server/versions';

// 局部变量 root 用于当前步骤处理
let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-svc-'));
  process.env.DATA_DIR = path.join(root, 'data');
  process.env.APP_DIR = path.join(root, 'app');
  process.env.DSH_INSTALL_DIR = path.join(root, 'dsh-lib');
  // 局部变量 seedProf 用于当前步骤处理
  const seedProf = path.join(process.env.APP_DIR, 'seed', 'profiles', 'web');
  fs.mkdirSync(seedProf, { recursive: true });
  fs.writeFileSync(path.join(seedProf, 'package.json'), JSON.stringify({ dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'demo-plug'] } } }));
  fs.writeFileSync(path.join(process.env.APP_DIR, 'version'), '0.3.0-rc.4');
  // 局部变量 dshDir 用于当前步骤处理
  const dshDir = path.join(process.env.DSH_INSTALL_DIR, '0.3.0-rc.4');
  fs.mkdirSync(path.join(dshDir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dshDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dshDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), '');
  delete process.env.ADMIN_PASSWORD;
  /** reloadConfig 字段配置 */
  reloadConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.APP_DIR;
  delete process.env.DSH_INSTALL_DIR;
  delete process.env.ADMIN_PASSWORD;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { }
});

describe('services orchestration', () => {
  /** it 字段配置 */
  it('ensureDefaultEnvironment 创建默认环境与模板数据', () => {
    /** ensureDefaultEnvironment 字段配置 */
    ensureDefaultEnvironment();
    // 当前应用配置快照对象，供后续处理使用
    const cfg = getConfig();
    /** expect 字段配置 */
    expect(cfg.currentEnvId).toBe('default');
    /** expect 字段配置 */
    expect(cfg.environments.default.dshVersion).toBe('0.3.0-rc.4');
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(profileDirOf(envHome('default')), 'package.json'))).toBe(true);
  });

  /** it 字段配置 */
  it('preflightPlugins 对目标 DSH 版本准确评估插件兼容性', () => {
    /** ensureDefaultEnvironment 字段配置 */
    ensureDefaultEnvironment();
    // 局部变量 prof 用于当前步骤处理
    const prof = profileDirOf(envHome('default'));
    fs.mkdirSync(path.join(prof, 'node_modules', 'demo-plug'), { recursive: true });
    fs.writeFileSync(path.join(prof, 'node_modules', 'demo-plug', 'package.json'), JSON.stringify({ version: '1.0.0', engines: { dsh: '<0.3.0-0' } }));
    /** writeManifest 字段配置 */
    writeManifest(envHome('default'), { dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: ['demo-plug'] } } });

    // 局部变量 pf 用于当前步骤处理
    const pf = preflightPlugins('default', '0.3.0-rc.4');
    /** expect 字段配置 */
    expect(pf.summary.incompatible).toBe(1);
    /** expect 字段配置 */
    expect(pf.items[0].name).toBe('demo-plug');
  });

  /** it 字段配置 */
  it('安全模式只停用第三方插件并可以恢复', () => {
    /** ensureDefaultEnvironment 字段配置 */
    ensureDefaultEnvironment();
    /** writeManifest 字段配置 */
    writeManifest(envHome('default'), {
      // 配置对象字段项
      /** dependencies 字段配置 */
      dependencies: { 'third-a': '1.0.0' },
      // 配置对象字段项
      /** dsh 字段配置 */
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'third-a'] } },
    });
    // 调用返回的结果对象，供后续处理使用
    const r = pluginSafeModeFlow('default', 'disable');
    /** expect 字段配置 */
    expect(r.ok).toBe(true);
    /** expect 字段配置 */
    expect(r.count).toBe(1);
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    let b = getBundles(readManifest(envHome('default'))!);
    /** expect 字段配置 */
    expect(b).toContain('@deepseek-ai/dsh-base');
    /** expect 字段配置 */
    expect(b).not.toContain('third-a');

    /** pluginSafeModeFlow 字段配置 */
    pluginSafeModeFlow('default', 'restore');
    b = getBundles(readManifest(envHome('default'))!);
    /** expect 字段配置 */
    expect(b).toContain('third-a');
  });

  /** it 字段配置 */
  it('当前激活环境不可删除', () => {
    /** ensureDefaultEnvironment 字段配置 */
    ensureDefaultEnvironment();
    // 调用返回的结果对象，供后续处理使用
    const r = deleteEnvironments(['default'], true);
    /** expect 字段配置 */
    expect(r.succeeded.length).toBe(0);
    /** expect 字段配置 */
    expect(r.failed.length).toBe(1);
    /** expect 字段配置 */
    expect(getConfig().environments.default).toBeDefined();
  });

  /** it 字段配置 */
  it('重置环境拒绝自身克隆且编辑环境拒绝非法版本号', () => {
    /** ensureDefaultEnvironment 字段配置 */
    ensureDefaultEnvironment();
    /** expect 字段配置 */
    expect(() => resetEnvironmentFlow({ envId: 'default', mode: 'clone', sourceEnvId: 'default' })).toThrow(/不能与目标环境相同/);
    /** expect 字段配置 */
    expect(() => editEnvironment('default', { dshVersion: 'bad version' })).toThrow(/非法 DSH 版本号/);
  });
});
