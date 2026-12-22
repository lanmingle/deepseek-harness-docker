// 被测对象：src/server/plugins.ts 的 bundle 清单、豁免、构建审批与补丁合并
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';
import YAML from 'yaml';

import { getBundles, writeBundles, writeManifest, readManifest, extractPackageName, analyzePluginError, setExemption, readExemptions, approveBuildScripts, addUserConfigOverrides, setToggleBundles } from '../src/server/plugins';
import { profileDirOf } from '../src/server/versions';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plug-'));
  const prof = profileDirOf(home);
  fs.mkdirSync(prof, { recursive: true });
  writeManifest(home, {
    name: 'web-profile',
    dependencies: { 'dsh-remote': '2.1.1', '@vfvrpq/dsh-file-explorer': '0.2.3' },
    customField: 'keep-me',
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-remote'] } },
  });
});

afterEach(() => {
  try { fs.rmSync(home, { recursive: true, force: true }); } catch { }
});

describe('plugins helpers', () => {
  it('writeBundles 保留依赖和无关字段且去重', () => {
    writeBundles(home, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-base', 'new-pkg']);
    const m = readManifest(home)!;
    expect(getBundles(m)).toEqual(['@deepseek-ai/dsh-base', 'new-pkg']);
    expect(m.dependencies?.['dsh-remote']).toBe('2.1.1');
    expect(m.customField).toBe('keep-me');
  });

  it('extractPackageName 解析各种格式', () => {
    expect(extractPackageName('dsh-remote')).toBe('dsh-remote');
    expect(extractPackageName('dsh-remote@2.1.1')).toBe('dsh-remote');
    expect(extractPackageName('@michengai/dsh-im@5.14.1')).toBe('@michengai/dsh-im');
    expect(extractPackageName('dsh remote')).toBe(null);
  });

  it('analyzePluginError 识别版本不兼容与构建脚本拦截', () => {
    expect(analyzePluginError('Error: incompatible-version for plugin x').kind).toBe('incompatible-version');
    const r = analyzePluginError('WARN Ignored build scripts: ssh2, @foo/bar\nERR_PNPM_IGNORED_BUILDS');
    expect(r.kind).toBe('pending-builds');
    expect(r.pendingBuilds).toContain('ssh2');
  });

  it('setToggleBundles 启停第三方插件并保护核心组件', () => {
    const r = setToggleBundles(home, [
      { name: 'dsh-remote', enabled: false, kind: 'third-party' },
      { name: '@vfvrpq/dsh-file-explorer', enabled: true, kind: 'third-party' },
      // 不传 kind 时也必须依据服务端 protection 集拒绝禁用核心组件
      { name: '@deepseek-ai/dsh-web-app', enabled: false },
    ], ['@deepseek-ai/dsh-web-app']);
    expect(r.rejected).toEqual(['@deepseek-ai/dsh-web-app']);
    const b = getBundles(readManifest(home)!);
    expect(b).not.toContain('dsh-remote');
    expect(b).toContain('@vfvrpq/dsh-file-explorer');
    expect(b).toContain('@deepseek-ai/dsh-web-app');
  });

  it('compatibility.json 豁免授予与撤销', () => {
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.0-rc.4'], grant: true });
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.1'], grant: true });
    expect(readExemptions(home)['foo@1.0.0']).toEqual(['0.3.0-rc.4', '0.3.1']);
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.0-rc.4', '0.3.1'], grant: false });
    expect(readExemptions(home)['foo@1.0.0']).toBeUndefined();
  });

  it('approveBuildScripts 正确写入 pnpm-workspace.yaml 的 allowBuilds map', () => {
    approveBuildScripts(home, ['cpu-features', 'ssh2']);
    approveBuildScripts(home, ['another-pkg']);
    const yml = YAML.parse(fs.readFileSync(path.join(profileDirOf(home), 'pnpm-workspace.yaml'), 'utf8'));
    expect(yml.allowBuilds['cpu-features']).toBe(true);
    expect(yml.allowBuilds['another-pkg']).toBe(true);
  });

  it('addUserConfigOverrides 追加顶层配置覆盖且幂等、不破坏原有 insert 块', () => {
    const ymlFile = path.join(profileDirOf(home), 'cordis.patch.yml');
    fs.writeFileSync(ymlFile, '- insert:\n    - id: browser\n      name: dsh-browser\n');
    addUserConfigOverrides(home, [{ id: 'browser', config: { executablePath: '/usr/local/bin/chromium' } }]);
    addUserConfigOverrides(home, [{ id: 'browser', config: { executablePath: '/usr/local/bin/chromium' } }]);
    const parsed = YAML.parse(fs.readFileSync(ymlFile, 'utf8'));
    expect(Array.isArray(parsed)).toBe(true);
    const overrides = parsed.filter((x: { id?: string }) => x.id === 'browser');
    expect(overrides.length).toBe(1);
    expect(overrides[0].config.executablePath).toBe('/usr/local/bin/chromium');
    expect(parsed.some((x: { insert?: unknown }) => Boolean(x.insert))).toBe(true);
  });

  it('cordis.patch.yml 初始为 [] 时追加覆盖生成合法 YAML', () => {
    const ymlFile = path.join(profileDirOf(home), 'cordis.patch.yml');
    fs.writeFileSync(ymlFile, '[]\n', 'utf8');
    addUserConfigOverrides(home, [{ id: 'browser', config: { executablePath: '/usr/local/bin/chromium' } }]);
    const parsed = YAML.parse(fs.readFileSync(ymlFile, 'utf8'));
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.length).toBe(1);
    expect(parsed[0].config.executablePath).toBe('/usr/local/bin/chromium');
  });
});
