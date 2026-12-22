// 被测对象：src/server/files.ts 文件与目录管理模块
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { listDirectory, readTextFile, writeTextFile, makeDirectory, renameOrMoveEntry, deleteFileEntries, resolveSafePath, saveUploadedFiles } from '../src/server/files';

// 局部变量 tmp 用于当前步骤处理
let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-files-'));
  process.env.WORK_DIR = path.join(tmp, 'work');
  fs.mkdirSync(process.env.WORK_DIR, { recursive: true });
});

afterEach(() => {
  delete process.env.WORK_DIR;
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
});

describe('files manager', () => {
  /** it 字段配置 */
  it('新建目录、写入读取文本、列表排序与重命名删除闭环', () => {
    // 局部变量 base 用于当前步骤处理
    const base = process.env.WORK_DIR!;
    /** makeDirectory 字段配置 */
    makeDirectory(base, 'src');
    /** writeTextFile 字段配置 */
    writeTextFile(path.join(base, 'hello.txt'), '你好世界', true);
    /** expect 字段配置 */
    expect(() => writeTextFile(path.join(base, 'hello.txt'), 'x', true)).toThrow(/已存在/);
    /** writeTextFile 字段配置 */
    writeTextFile(path.join(base, 'hello.txt'), '更新内容', false);
    /** expect 字段配置 */
    expect(readTextFile(path.join(base, 'hello.txt')).content).toBe('更新内容');

    // 列表数据集合，供后续处理使用
    const list = listDirectory(base);
    /** expect 字段配置 */
    expect(list.entries[0].name).toBe('src');
    /** expect 字段配置 */
    expect(list.entries[0].isDir).toBe(true);
    // 局部变量 txt 用于当前步骤处理
    const txt = list.entries.find((e) => e.name === 'hello.txt')!;
    /** expect 字段配置 */
    expect(txt.editable).toBe(true);

    /** renameOrMoveEntry 字段配置 */
    renameOrMoveEntry(path.join(base, 'hello.txt'), path.join(base, 'renamed.txt'));
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(base, 'hello.txt'))).toBe(false);
    /** expect 字段配置 */
    expect(readTextFile(path.join(base, 'renamed.txt')).content).toBe('更新内容');

    // 局部变量 del 用于当前步骤处理
    const del = deleteFileEntries([path.join(base, 'renamed.txt')]);
    /** expect 字段配置 */
    expect(del.succeeded.length).toBe(1);
    /** expect 字段配置 */
    expect(fs.existsSync(path.join(base, 'renamed.txt'))).toBe(false);
  });

  /** it 字段配置 */
  it('拒绝删除受保护的系统根目录与非法文件夹名', () => {
    /** expect 字段配置 */
    expect(() => deleteFileEntries(['/usr', '/', '/work'])).not.toThrow();
    // 上游或文件系统响应对象，供后续处理使用
    const res = deleteFileEntries(['/']);
    /** expect 字段配置 */
    expect(res.succeeded.length).toBe(0);
    /** expect 字段配置 */
    expect(res.failed.length).toBe(1);
    /** expect 字段配置 */
    expect(() => makeDirectory(process.env.WORK_DIR!, '../evil')).toThrow(/非法/);
  });

  /** it 字段配置 */
  it('resolveSafePath 在空值时回退默认工作目录', () => {
    /** expect 字段配置 */
    expect(resolveSafePath('')).toBe(process.env.WORK_DIR);
    /** expect 字段配置 */
    expect(resolveSafePath('/work/a/../b')).toBe('/work/b');
  });

  /** it 字段配置 */
  it('禁止写入、上传或删除受保护系统路径与托管数据目录', async () => {
    /** expect 字段配置 */
    expect(() => writeTextFile('/etc/passwd', 'x')).toThrow(/受保护/);
    /** expect 字段配置 */
    expect(() => writeTextFile('/data/config.json', 'x')).toThrow(/受保护/);
    /** expect 字段配置 */
    expect(() => writeTextFile('/data/envs/default/profiles/web/package.json', '{}')).toThrow(/受保护/);
    // 局部变量 del 用于当前步骤处理
    const del = deleteFileEntries(['/etc/passwd', '/data/envs', '/data/config.json']);
    /** expect 字段配置 */
    expect(del.succeeded.length).toBe(0);
    await expect(saveUploadedFiles('/etc', [{ filename: 'x.txt', data: new Uint8Array([1]) }])).rejects.toThrow(/受保护/);
    /** expect 字段配置 */
    expect(() => renameOrMoveEntry(path.join(process.env.WORK_DIR!, 'a.txt'), '/etc/passwd')).toThrow(/受保护/);
  });
});
