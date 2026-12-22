// plugins.test.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';
import YAML from 'yaml';

import { getBundles, writeBundles, writeManifest, readManifest, extractPackageName, analyzePluginError, setExemption, readExemptions, approveBuildScripts, addUserConfigOverrides, setToggleBundles } from '../src/server/plugins';
import { profileDirOf } from '../src/server/versions';

// DSH 家目录路径，供后续处理使用
let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plug-'));
  // 局部变量 prof 用于当前步骤处理
  const prof = profileDirOf(home);
  fs.mkdirSync(prof, { recursive: true });
  /** writeManifest 字段配置 */
  writeManifest(home, {
    // 配置对象字段项
    /** name 字段配置 */
    name: 'web-profile',
    // 配置对象字段项
    /** dependencies 字段配置 */
    dependencies: { 'dsh-remote': '2.1.1', '@vfvrpq/dsh-file-explorer': '0.2.3' },
    // 配置对象字段项
    /** customField 字段配置 */
    customField: 'keep-me',
    // 配置对象字段项
    /** dsh 字段配置 */
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-remote'] } },
  });
});

afterEach(() => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.rmSync(home, { recursive: true, force: true }); } catch { }
});

describe('plugins helpers', () => {
  /** it 字段配置 */
  it('writeBundles 保留依赖和无关字段且去重', () => {
    /** writeBundles 字段配置 */
    writeBundles(home, ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-base', 'new-pkg']);
    // 当前配置文件内容对象，供后续处理使用
    const m = readManifest(home)!;
    /** expect 字段配置 */
    expect(getBundles(m)).toEqual(['@deepseek-ai/dsh-base', 'new-pkg']);
    /** expect 字段配置 */
    expect(m.dependencies?.['dsh-remote']).toBe('2.1.1');
    /** expect 字段配置 */
    expect(m.customField).toBe('keep-me');
  });

  /** it 字段配置 */
  it('extractPackageName 解析各种格式', () => {
    /** expect 字段配置 */
    expect(extractPackageName('dsh-remote')).toBe('dsh-remote');
    /** expect 字段配置 */
    expect(extractPackageName('dsh-remote@2.1.1')).toBe('dsh-remote');
    /** expect 字段配置 */
    expect(extractPackageName('@michengai/dsh-im@5.14.1')).toBe('@michengai/dsh-im');
    /** expect 字段配置 */
    expect(extractPackageName('dsh remote')).toBe(null);
  });

  /** it 字段配置 */
  it('analyzePluginError 识别版本不兼容与构建脚本拦截', () => {
    /** expect 字段配置 */
    expect(analyzePluginError('Error: incompatible-version for plugin x').kind).toBe('incompatible-version');
    // 调用返回的结果对象，供后续处理使用
    const r = analyzePluginError('WARN Ignored build scripts: ssh2, @foo/bar\nERR_PNPM_IGNORED_BUILDS');
    /** expect 字段配置 */
    expect(r.kind).toBe('pending-builds');
    /** expect 字段配置 */
    expect(r.pendingBuilds).toContain('ssh2');
  });

  /** it 字段配置 */
  it('setToggleBundles 启停第三方插件并保护核心组件', () => {
    // 调用返回的结果对象，供后续处理使用
    const r = setToggleBundles(home, [
      { name: 'dsh-remote', enabled: false, kind: 'third-party' },
      { name: '@vfvrpq/dsh-file-explorer', enabled: true, kind: 'third-party' },
      // 不传 kind 时也必须依据服务端 protection 集拒绝禁用核心组件
      { name: '@deepseek-ai/dsh-web-app', enabled: false },
    ], ['@deepseek-ai/dsh-web-app']);
    /** expect 字段配置 */
    expect(r.rejected).toEqual(['@deepseek-ai/dsh-web-app']);
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = getBundles(readManifest(home)!);
    /** expect 字段配置 */
    expect(b).not.toContain('dsh-remote');
    /** expect 字段配置 */
    expect(b).toContain('@vfvrpq/dsh-file-explorer');
    /** expect 字段配置 */
    expect(b).toContain('@deepseek-ai/dsh-web-app');
  });

  /** it 字段配置 */
  it('compatibility.json 豁免授予与撤销', () => {
    /** setExemption 字段配置 */
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.0-rc.4'], grant: true });
    /** setExemption 字段配置 */
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.1'], grant: true });
    /** expect 字段配置 */
    expect(readExemptions(home)['foo@1.0.0']).toEqual(['0.3.0-rc.4', '0.3.1']);
    /** setExemption 字段配置 */
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.0-rc.4', '0.3.1'], grant: false });
    /** expect 字段配置 */
    expect(readExemptions(home)['foo@1.0.0']).toBeUndefined();
  });

  /** it 字段配置 */
  it('approveBuildScripts 正确写入 pnpm-workspace.yaml 的 allowBuilds map', () => {
    /** approveBuildScripts 字段配置 */
    approveBuildScripts(home, ['cpu-features', 'ssh2']);
    /** approveBuildScripts 字段配置 */
    approveBuildScripts(home, ['another-pkg']);
    // 局部变量 yml 用于当前步骤处理
    const yml = YAML.parse(fs.readFileSync(path.join(profileDirOf(home), 'pnpm-workspace.yaml'), 'utf8'));
    /** expect 字段配置 */
    expect(yml.allowBuilds['cpu-features']).toBe(true);
    /** expect 字段配置 */
    expect(yml.allowBuilds['another-pkg']).toBe(true);
  });

  /** it 字段配置 */
  it('addUserConfigOverrides 追加顶层配置覆盖且幂等、不破坏原有 insert 块', () => {
    // 局部变量 ymlFile 用于当前步骤处理
    const ymlFile = path.join(profileDirOf(home), 'cordis.patch.yml');
    fs.writeFileSync(ymlFile, '- insert:\n    - id: browser\n      name: dsh-browser\n');
    /** addUserConfigOverrides 字段配置 */
    addUserConfigOverrides(home, [{ id: 'browser', config: { executablePath: '/usr/local/bin/chromium' } }]);
    /** addUserConfigOverrides 字段配置 */
    addUserConfigOverrides(home, [{ id: 'browser', config: { executablePath: '/usr/local/bin/chromium' } }]);
    // 局部变量 parsed 用于当前步骤处理
    const parsed = YAML.parse(fs.readFileSync(ymlFile, 'utf8'));
    /** expect 字段配置 */
    expect(Array.isArray(parsed)).toBe(true);
    // 局部变量 overrides 用于当前步骤处理
    const overrides = parsed.filter((x: { id?: string }) => x.id === 'browser');
    /** expect 字段配置 */
    expect(overrides.length).toBe(1);
    /** expect 字段配置 */
    expect(overrides[0].config.executablePath).toBe('/usr/local/bin/chromium');
    /** expect 字段配置 */
    expect(parsed.some((x: { insert?: unknown }) => Boolean(x.insert))).toBe(true);
  });

  /** it 字段配置 */
  it('cordis.patch.yml 初始为 [] 时追加覆盖生成合法 YAML', () => {
    // 局部变量 ymlFile 用于当前步骤处理
    const ymlFile = path.join(profileDirOf(home), 'cordis.patch.yml');
    fs.writeFileSync(ymlFile, '[]\n', 'utf8');
    /** addUserConfigOverrides 字段配置 */
    addUserConfigOverrides(home, [{ id: 'browser', config: { executablePath: '/usr/local/bin/chromium' } }]);
    // 局部变量 parsed 用于当前步骤处理
    const parsed = YAML.parse(fs.readFileSync(ymlFile, 'utf8'));
    /** expect 字段配置 */
    expect(Array.isArray(parsed)).toBe(true);
    /** expect 字段配置 */
    expect(parsed.length).toBe(1);
    /** expect 字段配置 */
    expect(parsed[0].config.executablePath).toBe('/usr/local/bin/chromium');
  });
});
