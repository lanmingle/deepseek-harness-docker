// 被测对象：src/server/services.ts 的默认环境、预检、安全模式、环境删除/编辑/重置与备份恢复编排
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { getConfig, reloadConfig, updateConfig } from '../src/server/config';
import { paths } from '../src/server/paths';
import { writeManifest, readManifest, getBundles } from '../src/server/plugins';
import { preflightPlugins, ensureDefaultEnvironment, pluginSafeModeFlow, pluginToggleFlow, deleteEnvironments, resetEnvironmentFlow, editEnvironment, restoreBackupFlow } from '../src/server/services';
import { getTask, type Task } from '../src/server/tasks';
import { profileDirOf, envHome } from '../src/server/versions';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-svc-'));
  process.env.DATA_DIR = path.join(root, 'data');
  process.env.APP_DIR = path.join(root, 'app');
  process.env.DSH_INSTALL_DIR = path.join(root, 'dsh-lib');
  const seedProf = path.join(process.env.APP_DIR, 'seed', 'profiles', 'web');
  fs.mkdirSync(seedProf, { recursive: true });
  fs.mkdirSync(path.join(seedProf, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(seedProf, 'package.json'), JSON.stringify({ dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'demo-plug'] } } }));
  fs.writeFileSync(path.join(process.env.APP_DIR, 'version'), '0.3.0-rc.4');
  const dshDir = path.join(process.env.DSH_INSTALL_DIR, '0.3.0-rc.4');
  fs.mkdirSync(path.join(dshDir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dshDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dshDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0-rc.4', main: 'lib/bin.js' }));
  fs.writeFileSync(path.join(dshDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), '');
  process.env.ADMIN_PASSWORD = 'test-password';
  reloadConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  delete process.env.APP_DIR;
  delete process.env.DSH_INSTALL_DIR;
  delete process.env.ADMIN_PASSWORD;
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { }
});

const waitTask = async (id: string): Promise<Task> => {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const found = getTask(id);
    if (found && found.task.status !== 'running') {
      return found.task;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('任务未在预期时间内结束');
};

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
    fs.writeFileSync(path.join(prof, 'node_modules', 'demo-plug', 'package.json'), JSON.stringify({ version: '1.0.0', engines: { dsh: '<0.2.0' } }));
    writeManifest(envHome('default'), { dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: ['demo-plug'] } } });

    const pf = preflightPlugins('default', '0.3.0-rc.4');
    expect(pf.sourceMode).toBe('env');
    expect(pf.summary.incompatible).toBe(1);
    expect(pf.summary.total).toBe(1);
    expect(pf.summary.disabled).toBe(0);
    expect(pf.items[0].name).toBe('demo-plug');
  });

  it('preflightPlugins 支持 template 与 blank 来源模式', () => {
    const seedProf = path.join(root, 'app', 'seed', 'profiles', 'web');
    fs.mkdirSync(path.join(seedProf, 'node_modules', 'demo-plug'), { recursive: true });
    fs.writeFileSync(path.join(seedProf, 'node_modules', 'demo-plug', 'package.json'), JSON.stringify({ version: '1.0.0', engines: { dsh: '^0.3.0-0' } }));

    const tpl = preflightPlugins('', '0.3.0-rc.4', 'template');
    expect(tpl.sourceMode).toBe('template');
    expect(tpl.summary.total).toBe(1);
    expect(tpl.summary.compatible).toBe(1);
    expect(tpl.summary.disabled).toBe(0);
    expect(tpl.items[0].name).toBe('demo-plug');
    expect(tpl.items[0].compat).toBe('compatible');

    const blank = preflightPlugins('not-exist-env', '0.3.0-rc.4', 'blank');
    expect(blank.sourceMode).toBe('blank');
    expect(blank.items).toEqual([]);
    expect(blank.summary).toEqual({ total: 0, compatible: 0, incompatible: 0, unknown: 0, disabled: 0 });
  });

  it('preflightPlugins 统计 disabled 并应用环境豁免表', () => {
    ensureDefaultEnvironment();
    const prof = profileDirOf(envHome('default'));
    fs.mkdirSync(path.join(prof, 'node_modules', 'demo-plug'), { recursive: true });
    fs.writeFileSync(path.join(prof, 'node_modules', 'demo-plug', 'package.json'), JSON.stringify({ version: '1.0.0', engines: { dsh: '<0.3.0-0' } }));
    writeManifest(envHome('default'), { dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: [] } } });

    const disabledPf = preflightPlugins('default', '0.3.0-rc.4');
    expect(disabledPf.items[0].compat).toBe('disabled');
    expect(disabledPf.summary.disabled).toBe(1);
    expect(disabledPf.summary.total).toBe(1);
    expect(disabledPf.summary.incompatible).toBe(0);

    fs.writeFileSync(path.join(prof, 'compatibility.json'), JSON.stringify({ 'demo-plug@1.0.0': ['0.3.0-rc.4'] }), 'utf8');
    writeManifest(envHome('default'), { dependencies: { 'demo-plug': '1.0.0' }, dsh: { profile: { bundles: ['demo-plug'] } } });
    const exemptPf = preflightPlugins('default', '0.3.0-rc.4');
    expect(exemptPf.items[0].compat).toBe('exempted');
    expect(exemptPf.summary.compatible).toBe(1);
    expect(exemptPf.summary.total).toBe(1);
    expect(exemptPf.summary.disabled).toBe(0);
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

  it('安全模式 restore 在没有停用备份时抛出 400', () => {
    ensureDefaultEnvironment();
    writeManifest(envHome('default'), {
      dependencies: { 'third-a': '1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'third-a'] } },
    });
    expect(() => pluginSafeModeFlow('default', 'restore')).toThrow(/没有可恢复的插件停用备份/);
    expect(getBundles(readManifest(envHome('default'))!)).toContain('third-a');
  });

  it('pluginToggleFlow 拒绝启用未安装插件并返回原因', async () => {
    ensureDefaultEnvironment();
    writeManifest(envHome('default'), {
      dependencies: { 'third-a': '1.0.0' },
      dsh: { profile: { bundles: ['third-a'] } },
    });
    const r = await pluginToggleFlow('default', [{ name: 'ghost-plugin', enabled: true, kind: 'third-party' }]);
    expect(r.rejected).toContain('ghost-plugin');
    expect(r.reasons['ghost-plugin']).toContain('未安装');

    const r2 = await pluginToggleFlow('default', [{ name: 'third-a', enabled: false, kind: 'third-party' }]);
    expect(r2.rejected).toEqual([]);
    expect(getBundles(readManifest(envHome('default'))!)).not.toContain('third-a');

    let invalidErr: unknown = null;
    try {
      await pluginToggleFlow('default', []);
    } catch (e) {
      invalidErr = e;
    }
    expect(invalidErr instanceof Error).toBe(true);
  });

  it('当前激活环境不可删除', async () => {
    ensureDefaultEnvironment();
    const r = await deleteEnvironments(['default'], true);
    expect(r.succeeded.length).toBe(0);
    expect(r.failed.length).toBe(1);
    expect(getConfig().environments.default).toBeDefined();
  });

  it('deleteEnvironments 异步删除非当前环境', async () => {
    ensureDefaultEnvironment();
    updateConfig((c) => {
      c.environments['old-env'] = {
        name: '旧环境',
        dshVersion: '0.3.0-rc.4',
        workDir: '/work',
        note: '',
        createdAt: new Date().toISOString(),
        template: 'seed',
      };
    });
    const oldHome = envHome('old-env');
    fs.mkdirSync(oldHome, { recursive: true });
    fs.writeFileSync(path.join(oldHome, 'marker.txt'), 'x');
    const r = await deleteEnvironments(['old-env'], false);
    expect(r.succeeded).toEqual(['old-env']);
    expect(r.failed).toEqual([]);
    expect(fs.existsSync(oldHome)).toBe(false);
    expect(getConfig().environments['old-env']).toBeUndefined();
  });

  it('重置环境拒绝自身克隆且编辑环境拒绝非法版本号', () => {
    ensureDefaultEnvironment();
    expect(() => resetEnvironmentFlow({ envId: 'default', mode: 'clone', sourceEnvId: 'default' })).toThrow(/不能与目标环境相同/);
    expect(() => editEnvironment('default', { dshVersion: 'bad version' })).toThrow(/非法 DSH 版本号/);
  });

  it('编辑环境时仅改备注不触发运行占用检查且校验工作目录绝对路径', () => {
    ensureDefaultEnvironment();
    expect(() => editEnvironment('default', { note: '仅改备注' })).not.toThrow();
    expect(getConfig().environments.default.note).toBe('仅改备注');
    expect(() => editEnvironment('default', { workDir: 'relative/path' })).toThrow(/非法工作目录/);
  });

  it('restoreBackupFlow 同步校验备份目录与覆盖版本', () => {
    ensureDefaultEnvironment();
    expect(() => restoreBackupFlow('..')).toThrow(/非法备份目录名/);
    expect(() => restoreBackupFlow('.')).toThrow(/非法备份目录名/);
    expect(() => restoreBackupFlow('a/b')).toThrow(/非法备份目录名/);
    expect(() => restoreBackupFlow('a\\b')).toThrow(/非法备份目录名/);
    expect(() => restoreBackupFlow('no-such-backup')).toThrow(/备份不存在/);

    const backupDir = path.join(paths.backupsDir, 'bk-one');
    fs.mkdirSync(backupDir, { recursive: true });
    expect(() => restoreBackupFlow('bk-one', undefined, 'bad version')).toThrow(/非法 DSH 版本号/);
  });

  it('restoreBackupFlow 异步复制恢复并保留原备份，重置空白官方环境不铺种子', async () => {
    ensureDefaultEnvironment();
    const backupName = 'bk-copy';
    const backupDir = path.join(paths.backupsDir, backupName);
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'data.txt'), 'hello');
    fs.writeFileSync(
      path.join(paths.backupsDir, `${backupName}.json`),
      JSON.stringify({ sourceEnvId: 'old-env', envName: '旧环境', dshVersion: '0.3.0-rc.4', workDir: '/work', template: 'official' }),
      'utf8',
    );

    const task = restoreBackupFlow(backupName, '恢复环境');
    const finished = await waitTask(task.id);
    expect(finished.status).toBe('success');
    const result = finished.result as { envId: string; backup: string; template: string };
    expect(result.backup).toBe(backupName);
    expect(result.template).toBe('official');
    const restoredHome = envHome(result.envId);
    expect(fs.readFileSync(path.join(restoredHome, 'data.txt'), 'utf8')).toBe('hello');
    const meta = getConfig().environments[result.envId];
    expect(meta.name).toBe('恢复环境');
    expect(meta.template).toBe('official');
    expect(meta.dshVersion).toBe('0.3.0-rc.4');
    // 恢复后原备份目录与 .json 元数据仍保留
    expect(fs.existsSync(backupDir)).toBe(true);
    expect(fs.existsSync(path.join(paths.backupsDir, `${backupName}.json`))).toBe(true);

    const resetTask = resetEnvironmentFlow({ envId: result.envId, mode: 'template' });
    const resetDone = await waitTask(resetTask.id);
    expect(resetDone.status).toBe('success');
    expect(fs.existsSync(path.join(profileDirOf(restoredHome), 'package.json'))).toBe(false);
    expect(fs.existsSync(path.join(restoredHome, 'data.txt'))).toBe(false);
  });
});
