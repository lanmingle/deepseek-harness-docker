// 被测对象：src/server/services.ts 的默认环境、预检、安全模式、删除与重置编排
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig } from '../src/server/config';
import { writeManifest, writeBundles, readManifest, getBundles } from '../src/server/plugins';
import { preflightPlugins, ensureDefaultEnvironment, pluginSafeModeFlow, deleteEnvironments, resetEnvironmentFlow, editEnvironment } from '../src/server/services';
import { profileDirOf } from '../src/server/versions';
import { envHome } from '../src/server/versions';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-svc-'));
  process.env.DATA_DIR = path.join(root, 'data');
  process.env.APP_DIR = path.join(root, 'app');
  process.env.DSH_INSTALL_DIR = path.join(root, 'dsh-lib');
  const seedProf = path.join(process.env.APP_DIR, 'seed', 'profiles', 'web');
  fs.mkdirSync(seedProf, { recursive: true });
  fs.writeFileSync(path.join(seedProf, 'package.json'), JSON.stringify({ dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'demo-plug'] } } }));
  fs.writeFileSync(path.join(process.env.APP_DIR, 'version'), '0.3.0-rc.4');
  const dshDir = path.join(process.env.DSH_INSTALL_DIR, '0.3.0-rc.4');
  fs.mkdirSync(path.join(dshDir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dshDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dshDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), '');
  delete process.env.ADMIN_PASSWORD;
  reloadConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.APP_DIR;
  delete process.env.DSH_INSTALL_DIR;
  delete process.env.ADMIN_PASSWORD;
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { }
});

describe('services orchestration', () => {
  it('ensureDefaultEnvironment 创建默认环境与模板数据', () => {
    ensureDefaultEnvironment();
    const cfg = getConfig();
    expect(cfg.currentEnvId).toBe('default');
    expect(cfg.environments.default.dshVersion).toBe('0.3.0-rc.4');
    expect(fs.existsSync(path.join(profileDirOf(envHome('default')), 'package.json'))).toBe(true);
  });

  it('preflightPlugins 对目标 DSH 版本准确评估插件兼容性', () => {
    ensureDefaultEnvironment();
    const prof = profileDirOf(envHome('default'));
    fs.mkdirSync(path.join(prof, 'node_modules', 'demo-plug'), { recursive: true });
    fs.writeFileSync(path.join(prof, 'node_modules', 'demo-plug', 'package.json'), JSON.stringify({ version: '1.0.0', engines: { dsh: '<0.3.0-0' } }));
    writeManifest(envHome('default'), { dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: ['demo-plug'] } } });

    const pf = preflightPlugins('default', '0.3.0-rc.4');
    expect(pf.summary.incompatible).toBe(1);
    expect(pf.items[0].name).toBe('demo-plug');
  });

  it('安全模式只停用第三方插件并可以恢复', () => {
    ensureDefaultEnvironment();
    writeManifest(envHome('default'), {
      dependencies: { 'third-a': '1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'third-a'] } },
    });
    const r = pluginSafeModeFlow('default', 'disable');
    expect(r.ok).toBe(true);
    expect(r.count).toBe(1);
    let b = getBundles(readManifest(envHome('default'))!);
    expect(b).toContain('@deepseek-ai/dsh-base');
    expect(b).not.toContain('third-a');

    pluginSafeModeFlow('default', 'restore');
    b = getBundles(readManifest(envHome('default'))!);
    expect(b).toContain('third-a');
  });

  it('当前激活环境不可删除', () => {
    ensureDefaultEnvironment();
    const r = deleteEnvironments(['default'], true);
    expect(r.succeeded.length).toBe(0);
    expect(r.failed.length).toBe(1);
    expect(getConfig().environments.default).toBeDefined();
  });

  it('重置环境拒绝自身克隆且编辑环境拒绝非法版本号', () => {
    ensureDefaultEnvironment();
    expect(() => resetEnvironmentFlow({ envId: 'default', mode: 'clone', sourceEnvId: 'default' })).toThrow(/不能与目标环境相同/);
    expect(() => editEnvironment('default', { dshVersion: 'bad version' })).toThrow(/非法 DSH 版本号/);
  });
});
