// 被测对象：src/server/tool-configs.ts 工具配置 CRUD 与备份恢复模块
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { reloadConfig } from '../src/server/config';
import { createCustomProfile, updateCustomProfile, deleteCustomProfile, listCustomProfiles, resolveProfileKey } from '../src/server/tool-configs';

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
});
