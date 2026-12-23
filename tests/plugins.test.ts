// 被测对象：src/server/plugins.ts 的 manifest/bundles 读写、快照回滚、豁免校验、错误分析与构建脚本审批
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';
import YAML from 'yaml';

import { getBundles, writeBundles, writeManifest, readManifest, extractPackageName, analyzePluginError, setExemption, readExemptions, approveBuildScripts, setToggleBundles, snapshotFiles, restoreSnapshot, listPluginsForHome, removePluginsOnHome } from '../src/server/plugins';
import { createTask, finishTask } from '../src/server/tasks';
import { profileDirOf } from '../src/server/versions';

let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-plug-'));
  process.env.DATA_DIR = path.join(home, 'data');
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
  delete process.env.DATA_DIR;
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
    expect(r.pendingBuilds).toContain('@foo/bar');
  });

  it('analyzePluginError 提取跨行缩进、中文逗号与 scoped 包名', () => {
    const multiline = analyzePluginError([
      'Ignored build scripts:',
      '  @scope/pkg-a@1.2.3',
      '  @scope/pkg-b, plain-pkg',
      'Run "pnpm approve-builds" to pick which dependencies should be allowed to run scripts.',
    ].join('\n'));
    expect(multiline.kind).toBe('pending-builds');
    expect(multiline.pendingBuilds).toContain('@scope/pkg-a');
    expect(multiline.pendingBuilds).toContain('@scope/pkg-b');
    expect(multiline.pendingBuilds).toContain('plain-pkg');
    expect(multiline.pendingBuilds?.length).toBe(3);

    const chinese = analyzePluginError('Ignored build scripts: alpha-pkg，beta-pkg。');
    expect(chinese.kind).toBe('pending-builds');
    expect(chinese.pendingBuilds).toContain('alpha-pkg');
    expect(chinese.pendingBuilds).toContain('beta-pkg');

    const boxed = analyzePluginError([
      '╭ Warning ─────────────────────────────╮',
      '│   Ignored build scripts: @parcel/watcher, cpu-features, ssh2.   │',
      '│   Run "pnpm approve-builds" to pick which dependencies...       │',
      '╰──────────────────────────────────────╯',
    ].join('\n'));
    expect(boxed.kind).toBe('pending-builds');
    expect(boxed.pendingBuilds).toContain('@parcel/watcher');
    expect(boxed.pendingBuilds).toContain('cpu-features');
    expect(boxed.pendingBuilds).toContain('ssh2');
    expect(boxed.pendingBuilds).not.toContain('Run');
  });

  it('setToggleBundles 启停第三方插件并保护核心组件', () => {
    const r = setToggleBundles({
      home: home,
      changes: [
        { name: 'dsh-remote', enabled: false, kind: 'third-party' },
        { name: '@vfvrpq/dsh-file-explorer', enabled: true, kind: 'third-party' },
        // 未传 kind 时也必须按服务端 protectedNames 拒绝禁用核心组件
        { name: '@deepseek-ai/dsh-web-app', enabled: false },
      ],
      protectedNames: ['@deepseek-ai/dsh-web-app'],
    });
    expect(r.rejected).toEqual(['@deepseek-ai/dsh-web-app']);
    expect(r.reasons['@deepseek-ai/dsh-web-app']).toBe('受保护的核心组件不可禁用');
    const b = getBundles(readManifest(home)!);
    expect(b).not.toContain('dsh-remote');
    expect(b).toContain('@vfvrpq/dsh-file-explorer');
    expect(b).toContain('@deepseek-ai/dsh-web-app');
  });

  it('setToggleBundles 启用未安装插件返回 rejected 与原因且不写 bundles', () => {
    const before = getBundles(readManifest(home)!);
    const r = setToggleBundles({ home: home, changes: [{ name: 'ghost-plugin', enabled: true, kind: 'third-party' }], protectedNames: [] });
    expect(r.rejected).toContain('ghost-plugin');
    expect(r.reasons['ghost-plugin']).toBe('插件未安装或不存在');
    expect(getBundles(readManifest(home)!)).toEqual(before);

    // availableNames 不含的依赖同样视为未安装并拒绝启用
    writeManifest(home, { dependencies: { 'dep-only': '1.0.0' }, dsh: { profile: { bundles: [] } } });
    const r2 = setToggleBundles({ home: home, changes: [{ name: 'dep-only', enabled: true }], protectedNames: [], availableNames: ['other-plugin'] });
    expect(r2.rejected).toContain('dep-only');
    expect(r2.reasons['dep-only']).toBe('插件未安装或不存在');
    expect(getBundles(readManifest(home)!)).toEqual([]);
  });

  it('compatibility.json 豁免授予与撤销', () => {
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.0-rc.4'], grant: true });
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.1'], grant: true });
    expect(readExemptions(home)['foo@1.0.0']).toEqual(['0.3.0-rc.4', '0.3.1']);
    setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['0.3.0-rc.4', '0.3.1'], grant: false });
    expect(readExemptions(home)['foo@1.0.0']).toBeUndefined();
  });

  it('setExemption 校验包名@精确版本与非空版本数组并拒绝原型键', () => {
    const valid = ['@scope/pkg@1.2.3', 'plain@1.0.0-rc.1'];
    for (const key of valid) {
      const out = setExemption({ home: home, pkgVersionKey: key, dshVersions: ['0.3.0-rc.4'], grant: true });
      expect(out[key]).toEqual(['0.3.0-rc.4']);
    }
    const badKeys = ['', 'foo', 'foo@', 'foo@latest', 'foo@^1.0.0', 'foo bar@1.0.0', ' foo@1.0.0', '__proto__@1.0.0', 'constructor@1.0.0', 'prototype@1.0.0'];
    for (const key of badKeys) {
      expect(() => setExemption({ home: home, pkgVersionKey: key, dshVersions: ['0.3.0-rc.4'], grant: true })).toThrow();
    }
    expect(() => setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: [], grant: true })).toThrow();
    expect(() => setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['', '   '], grant: true })).toThrow();
    expect(() => setExemption({ home: home, pkgVersionKey: 'foo@1.0.0', dshVersions: ['bad version'], grant: true })).toThrow();
    expect(readExemptions(home)['foo@1.0.0']).toBeUndefined();
  });

  it('approveBuildScripts 正确写入 pnpm-workspace.yaml 的 allowBuilds map', () => {
    approveBuildScripts(home, ['cpu-features', 'ssh2']);
    approveBuildScripts(home, ['another-pkg']);
    const yml = YAML.parse(fs.readFileSync(path.join(profileDirOf(home), 'pnpm-workspace.yaml'), 'utf8'));
    expect(yml.allowBuilds['cpu-features']).toBe(true);
    expect(yml.allowBuilds['another-pkg']).toBe(true);
  });

  it('approveBuildScripts 保留其它字段并过滤非法键', () => {
    const ymlFile = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
    fs.writeFileSync(ymlFile, 'npmRegistryServer: "https://example.com"\nallowBuilds:\n  existing-pkg: true\n', 'utf8');
    approveBuildScripts(home, ['ssh2', 'bad:key', 'line\nbreak']);
    const parsed = YAML.parse(fs.readFileSync(ymlFile, 'utf8'));
    expect(parsed.npmRegistryServer).toBe('https://example.com');
    expect(parsed.allowBuilds['existing-pkg']).toBe(true);
    expect(parsed.allowBuilds.ssh2).toBe(true);
    expect(parsed.allowBuilds['bad:key']).toBeUndefined();
  });

  it('approveBuildScripts 在 YAML 损坏时拒绝覆盖且原文件不变', () => {
    const ymlFile = path.join(profileDirOf(home), 'pnpm-workspace.yaml');
    const broken = 'allowBuilds: [unclosed\n';
    fs.writeFileSync(ymlFile, broken, 'utf8');
    expect(() => approveBuildScripts(home, ['ssh2'])).toThrow(/解析失败|拒绝覆盖/);
    expect(fs.readFileSync(ymlFile, 'utf8')).toBe(broken);
  });

  it('readManifest 对损坏 JSON 抛错并拒绝覆盖，原文件字节不变', () => {
    const pkgFile = path.join(profileDirOf(home), 'package.json');
    const broken = '{ "dependencies": { "broken": "1.0.0" ';
    fs.writeFileSync(pkgFile, broken, 'utf8');
    expect(() => readManifest(home)).toThrow(/格式损坏/);
    expect(() => readManifest(home)).toThrow(/已拒绝覆盖/);
    expect(() => writeBundles(home, ['new-bundle'])).toThrow(/格式损坏/);
    expect(() => setToggleBundles({ home: home, changes: [{ name: 'dsh-remote', enabled: false }] })).toThrow(/格式损坏/);
    expect(fs.readFileSync(pkgFile, 'utf8')).toBe(broken);
  });

  it('snapshotFiles 仅对 ENOENT 记录 null，其它读取异常直接抛出', () => {
    const missing = path.join(home, 'missing.lock');
    const snap = snapshotFiles([missing]);
    expect(snap.get(missing)).toBeNull();

    const dirPath = path.join(home, 'not-a-file');
    fs.mkdirSync(dirPath, { recursive: true });
    expect(() => snapshotFiles([dirPath])).toThrow();
  });

  it('restoreSnapshot 原子恢复内容、删除原本不存在的文件并汇总失败', () => {
    const prof = profileDirOf(home);
    const existing = path.join(prof, 'package.json');
    const missing = path.join(prof, 'pnpm-lock.yaml');
    const original = fs.readFileSync(existing, 'utf8');
    const snap = snapshotFiles([existing, missing]);
    fs.writeFileSync(existing, '{"mutated":true}', 'utf8');
    fs.writeFileSync(missing, 'lock-created', 'utf8');
    const failures = restoreSnapshot(snap);
    expect(failures).toEqual([]);
    expect(fs.readFileSync(existing, 'utf8')).toBe(original);
    expect(fs.existsSync(missing)).toBe(false);
    // 恢复后不残留 .restore-tmp-* 临时文件
    expect(fs.readdirSync(prof).some((name) => name.includes('.restore-tmp-'))).toBe(false);

    const dirPath = path.join(home, 'restore-to-dir');
    fs.mkdirSync(dirPath);
    const failed = restoreSnapshot(new Map([[dirPath, 'content']]));
    expect(failed.length).toBe(1);
    expect(fs.statSync(dirPath).isDirectory()).toBe(true);
  });

  it('listPluginsForHome 展示缺失依赖并标记 missing', async () => {
    writeManifest(home, {
      dependencies: { 'missing-plug': '^1.2.3' },
      dsh: { profile: { bundles: ['missing-plug'] } },
    });
    const data = await listPluginsForHome(home, '0.3.0-rc.4');
    const item = data.plugins.find((p) => p.name === 'missing-plug');
    expect(item).toBeTruthy();
    expect(item?.version).toBe('1.2.3');
    expect(item?.compat).toBe('unknown');
    expect(item?.enabled).toBe(true);
    expect(item?.missing).toBe(true);
  });

  it('removePluginsOnHome 拒绝非法包名、受保护核心与未安装项且不调用 CLI', async () => {
    writeManifest(home, {
      dependencies: { '@deepseek-ai/dsh-base': '1.0.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
    });
    const task = createTask('plugin-remove', '测试卸载校验');
    try {
      const r = await removePluginsOnHome({
        home: home,
        dshVersion: '0.3.0-rc.4',
        names: ['--help', 'bad pkg', '@deepseek-ai/dsh-base', 'not-installed-pkg'],
        task: task,
      });
      expect(r.succeeded).toEqual([]);
      expect(r.failed.map((f) => f.name)).toEqual(['--help', 'bad pkg', '@deepseek-ai/dsh-base', 'not-installed-pkg']);
      expect(r.failed[2].reason).toContain('受保护');
      expect(r.failed[3].reason).toContain('未安装');
      expect(getBundles(readManifest(home)!)).toContain('@deepseek-ai/dsh-base');
    } finally {
      finishTask({ task: task, status: 'success' });
    }
  });
});
