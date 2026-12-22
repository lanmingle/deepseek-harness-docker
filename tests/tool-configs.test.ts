// 被测对象：src/server/tool-configs.ts 工具配置 CRUD 与备份恢复模块
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { reloadConfig } from '../src/server/config';
import { createCustomProfile, updateCustomProfile, deleteCustomProfile, listCustomProfiles, resolveProfileKey, saveToolProfile } from '../src/server/tool-configs';

// 局部变量 tmp 用于当前步骤处理
let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tcfg-'));
  process.env.DATA_DIR = tmp;
  /** reloadConfig 字段配置 */
  reloadConfig();
});

afterEach(() => {
  delete process.env.DATA_DIR;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
});

describe('tool-configs custom CRUD', () => {
  /** it 字段配置 */
  it('新增、查询、修改与删除自定义配置登记', () => {
    // 元数据信息对象，供后续处理使用
    const meta = createCustomProfile({ name: '环境变量文件', path: path.join(tmp, 'custom.env'), note: '测试配置' });
    /** expect 字段配置 */
    expect(meta.path).toBe(path.join(tmp, 'custom.env'));
    /** expect 字段配置 */
    expect(listCustomProfiles().length).toBe(1);

    /** updateCustomProfile 字段配置 */
    updateCustomProfile(meta.id, { name: '改名配置', note: '新备注' });
    // 局部变量 updated 用于当前步骤处理
    const updated = listCustomProfiles();
    /** expect 字段配置 */
    expect(updated[0].name).toBe('改名配置');
    /** expect 字段配置 */
    expect(updated[0].note).toBe('新备注');

    // resolveProfileKey 通过 custom:<id> 能找到对应路径
    const resolved = resolveProfileKey(`custom:${meta.id}`);
    /** expect 字段配置 */
    expect(resolved.def.path).toBe(meta.path);

    /** deleteCustomProfile 字段配置 */
    deleteCustomProfile(meta.id, false);
    /** expect 字段配置 */
    expect(listCustomProfiles().length).toBe(0);
  });

  /** it 字段配置 */
  it('拒绝非绝对路径的自定义配置路径', () => {
    /** expect 字段配置 */
    expect(() => createCustomProfile({ name: 'bad', path: 'relative/file.txt' })).toThrow(/绝对路径/);
  });

  /** it 字段配置 */
  it('内置 pip 档案自动识别 .pip/pip.conf 候选路径', () => {
    // 局部变量 oldHome 用于当前步骤处理
    const oldHome = process.env.HOME;
    process.env.HOME = tmp;
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      fs.mkdirSync(path.join(tmp, '.pip'), { recursive: true });
      fs.writeFileSync(path.join(tmp, '.pip', 'pip.conf'), '[global]\n', 'utf8');
      // 局部变量 resolved 用于当前步骤处理
      const resolved = resolveProfileKey('pip-conf');
      /** expect 字段配置 */
      expect(resolved.def.path).toBe(path.join(tmp, '.pip', 'pip.conf'));
    // 无论是否发生异常都执行收尾清理逻辑
    } finally {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (oldHome === undefined) {
        delete process.env.HOME;
      }
      else {
        process.env.HOME = oldHome;
      }
    }
  });

  /** it 字段配置 */
  it('支持 /data/tool-profiles.json 扩展新工具档案并自动匹配候选路径', () => {
    // 局部变量 oldHome 用于当前步骤处理
    const oldHome = process.env.HOME;
    process.env.HOME = tmp;
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      fs.writeFileSync(path.join(tmp, 'tool-profiles.json'), JSON.stringify({ profiles: [{ key: 'conda', group: 'Python', name: 'Conda 配置', paths: ['~/.conda/condarc', '~/.condarc'], syntax: 'yaml', hint: 'Conda 用户配置' }] }), 'utf8');
      fs.writeFileSync(path.join(tmp, '.condarc'), 'channels: []\n', 'utf8');
      // 局部变量 resolved 用于当前步骤处理
      const resolved = resolveProfileKey('conda');
      /** expect 字段配置 */
      expect(resolved.def.path).toBe(path.join(tmp, '.condarc'));
      /** expect 字段配置 */
      expect(resolved.def.candidates).toEqual([path.join(tmp, '.conda', 'condarc'), path.join(tmp, '.condarc')]);
    // 无论是否发生异常都执行收尾清理逻辑
    } finally {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (oldHome === undefined) {
        delete process.env.HOME;
      }
      else {
        process.env.HOME = oldHome;
      }
    }
  });

  /** it 字段配置 */
  it('自定义配置支持多候选路径并自动选择已存在文件', () => {
    // 局部变量 realFile 用于当前步骤处理
    const realFile = path.join(tmp, 'custom-real.conf');
    fs.writeFileSync(realFile, 'key=value\n', 'utf8');
    // 局部变量 meta 用于当前步骤处理
    const meta = createCustomProfile({ name: '多路径配置', path: path.join(tmp, 'missing.conf'), paths: [path.join(tmp, 'missing.conf'), realFile], note: '' });
    // 局部变量 resolved 用于当前步骤处理
    const resolved = resolveProfileKey(`custom:${meta.id}`);
    /** expect 字段配置 */
    expect(resolved.def.path).toBe(realFile);
    /** expect 字段配置 */
    expect(resolved.def.candidates).toEqual([path.join(tmp, 'missing.conf'), realFile]);
    // 局部变量 listed 用于当前步骤处理
    const listed = listCustomProfiles();
    /** expect 字段配置 */
    expect(listed[0].path).toBe(realFile);
    /** expect 字段配置 */
    expect(listed[0].candidates).toEqual([path.join(tmp, 'missing.conf'), realFile]);
  });

  /** it 字段配置 */
  it('保存软链配置文件时写入真实目标并保留软链', () => {
    // 目标真实文件与指向它的软链路径
    const realFile = path.join(tmp, 'real-gitconfig');
    fs.writeFileSync(realFile, '[user]\n\tname = old\n', 'utf8');
    // 局部变量 linkPath 用于当前步骤处理
    const linkPath = path.join(tmp, 'link-gitconfig');
    fs.symlinkSync(realFile, linkPath);
    // 元数据信息对象，供后续处理使用
    const meta = createCustomProfile({ name: '软链配置', path: linkPath, note: '' });
    /** saveToolProfile 字段配置 */
    saveToolProfile(`custom:${meta.id}`, '[user]\n\tname = updated\n');
    // 软链本身仍存在且指向原目标，真实文件内容已更新
    expect(fs.lstatSync(linkPath).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(realFile, 'utf8')).toContain('updated');
  });
});
