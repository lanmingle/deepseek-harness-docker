// 被测对象：src/server/tool-configs.ts 的自定义配置登记、内置/扩展档案解析、配置保存与 SSH 授权公钥管理
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { reloadConfig } from '../src/server/config';
import { createCustomProfile, updateCustomProfile, deleteCustomProfile, listCustomProfiles, resolveProfileKey, saveToolProfile, removeAuthorizedPublicKey, readToolProfile, addAuthorizedPublicKey } from '../src/server/tool-configs';

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tcfg-'));
  process.env.DATA_DIR = tmp;
  reloadConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
});

describe('tool-configs custom CRUD', () => {
  it('新增、查询、修改与删除自定义配置登记', () => {
    const meta = createCustomProfile({ name: '环境变量文件', path: path.join(tmp, 'custom.env'), note: '测试配置' });
    expect(meta.path).toBe(path.join(tmp, 'custom.env'));
    expect(listCustomProfiles().length).toBe(1);

    updateCustomProfile(meta.id, { name: '改名配置', note: '新备注' });
    const updated = listCustomProfiles();
    expect(updated[0].name).toBe('改名配置');
    expect(updated[0].note).toBe('新备注');

    // resolveProfileKey 通过 custom:<id> 解析自定义配置路径
    const resolved = resolveProfileKey(`custom:${meta.id}`);
    expect(resolved.def.path).toBe(meta.path);

    deleteCustomProfile(meta.id);
    expect(listCustomProfiles().length).toBe(0);
  });

  it('删除自定义配置登记时不再删除磁盘文件', () => {
    const file = path.join(tmp, 'keep-me.conf');
    fs.writeFileSync(file, 'keep=1\n', 'utf8');
    const meta = createCustomProfile({ name: '保留文件', path: file, note: '' });
    deleteCustomProfile(meta.id);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('读取工具配置时拒绝目录与超过 5MB 的大文件', () => {
    const dir = path.join(tmp, 'config-dir');
    fs.mkdirSync(dir);
    const dirMeta = createCustomProfile({ name: '目录配置', path: dir, note: '' });
    expect(() => readToolProfile(`custom:${dirMeta.id}`)).toThrow(/不是普通文件/);
    const bigFile = path.join(tmp, 'big.conf');
    fs.writeFileSync(bigFile, Buffer.alloc(5 * 1024 * 1024 + 1, 97));
    const bigMeta = createCustomProfile({ name: '大文件配置', path: bigFile, note: '' });
    expect(() => readToolProfile(`custom:${bigMeta.id}`)).toThrow(/超过 5MB/);
  });

  it('拒绝非绝对路径的自定义配置路径', () => {
    expect(() => createCustomProfile({ name: 'bad', path: 'relative/file.txt' })).toThrow(/绝对路径/);
  });

  it('内置 pip 档案自动识别 .pip/pip.conf 候选路径', () => {
    const oldHome = process.env.HOME;
    process.env.HOME = tmp;
    try {
      fs.mkdirSync(path.join(tmp, '.pip'), { recursive: true });
      fs.writeFileSync(path.join(tmp, '.pip', 'pip.conf'), '[global]\n', 'utf8');
      const resolved = resolveProfileKey('pip-conf');
      expect(resolved.def.path).toBe(path.join(tmp, '.pip', 'pip.conf'));
    } finally {
      if (oldHome === undefined) {
        delete process.env.HOME;
      }
      else {
        process.env.HOME = oldHome;
      }
    }
  });

  it('支持 /data/tool-profiles.json 扩展新工具档案并自动匹配候选路径', () => {
    const oldHome = process.env.HOME;
    process.env.HOME = tmp;
    try {
      fs.writeFileSync(path.join(tmp, 'tool-profiles.json'), JSON.stringify({ profiles: [{ key: 'conda', group: 'Python', name: 'Conda 配置', paths: ['~/.conda/condarc', '~/.condarc'], syntax: 'yaml', hint: 'Conda 用户配置' }] }), 'utf8');
      fs.writeFileSync(path.join(tmp, '.condarc'), 'channels: []\n', 'utf8');
      const resolved = resolveProfileKey('conda');
      expect(resolved.def.path).toBe(path.join(tmp, '.condarc'));
      expect(resolved.def.candidates).toEqual([path.join(tmp, '.conda', 'condarc'), path.join(tmp, '.condarc')]);
    } finally {
      if (oldHome === undefined) {
        delete process.env.HOME;
      }
      else {
        process.env.HOME = oldHome;
      }
    }
  });

  it('自定义配置支持多候选路径并自动选择已存在文件', () => {
    const realFile = path.join(tmp, 'custom-real.conf');
    fs.writeFileSync(realFile, 'key=value\n', 'utf8');
    const meta = createCustomProfile({ name: '多路径配置', path: path.join(tmp, 'missing.conf'), paths: [path.join(tmp, 'missing.conf'), realFile], note: '' });
    const resolved = resolveProfileKey(`custom:${meta.id}`);
    expect(resolved.def.path).toBe(realFile);
    expect(resolved.def.candidates).toEqual([path.join(tmp, 'missing.conf'), realFile]);
    const listed = listCustomProfiles();
    expect(listed[0].path).toBe(realFile);
    expect(listed[0].candidates).toEqual([path.join(tmp, 'missing.conf'), realFile]);
  });

  it('保存软链配置文件时写入真实目标并保留软链', () => {
    // 准备真实目标文件与指向它的软链路径
    const realFile = path.join(tmp, 'real-gitconfig');
    fs.writeFileSync(realFile, '[user]\n\tname = old\n', 'utf8');
    const linkPath = path.join(tmp, 'link-gitconfig');
    fs.symlinkSync(realFile, linkPath);
    const meta = createCustomProfile({ name: '软链配置', path: linkPath, note: '' });
    saveToolProfile(`custom:${meta.id}`, '[user]\n\tname = updated\n');
    // 写入后软链保留并仍指向原目标，真实文件内容已更新
    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(realFile, 'utf8')).toContain('updated');
  });

  it('授权公钥严格校验：拒绝假串与截断串，合法 ED25519 公钥通过且去重', () => {
    const oldHome = process.env.HOME;
    process.env.HOME = tmp;
    try {
      const sshDir = path.join(tmp, '.ssh');
      fs.mkdirSync(sshDir, { recursive: true });
      const field = (buf: Buffer): Buffer => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(buf.length, 0);
        return Buffer.concat([len, buf]);
      };
      const blob = Buffer.concat([field(Buffer.from('ssh-ed25519')), field(Buffer.alloc(32, 7))]);
      const validKey = `ssh-ed25519 ${blob.toString('base64')} ci@example`;
      expect(() => addAuthorizedPublicKey('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey comment')).toThrow(/公钥格式不正确/);
      const headerOnly = Buffer.concat([field(Buffer.from('ssh-ed25519'))]).toString('base64');
      expect(() => addAuthorizedPublicKey(`ssh-ed25519 ${headerOnly} truncated`)).toThrow(/公钥格式不正确/);
      addAuthorizedPublicKey(validKey);
      addAuthorizedPublicKey(validKey);
      const lines = fs.readFileSync(path.join(sshDir, 'authorized_keys'), 'utf8').trim().split('\n').filter(Boolean);
      expect(lines.filter((l) => l === validKey).length).toBe(1);
    } finally {
      if (oldHome === undefined) {
        delete process.env.HOME;
      }
      else {
        process.env.HOME = oldHome;
      }
    }
  });

  it('删除授权公钥时非法序号被拒绝且不误删现有公钥', () => {
    const oldHome = process.env.HOME;
    process.env.HOME = tmp;
    try {
      const sshDir = path.join(tmp, '.ssh');
      fs.mkdirSync(sshDir, { recursive: true });
      const akFile = path.join(sshDir, 'authorized_keys');
      const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey comment';
      fs.writeFileSync(akFile, key + '\n', 'utf8');
      expect(() => removeAuthorizedPublicKey(Number.NaN)).toThrow(/越界/);
      expect(fs.readFileSync(akFile, 'utf8')).toContain(key);
    } finally {
      if (oldHome === undefined) {
        delete process.env.HOME;
      }
      else {
        process.env.HOME = oldHome;
      }
    }
  });
});
