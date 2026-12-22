// 被测对象：src/server/files.ts 文件与目录管理模块
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';

import { listDirectory, readTextFile, writeTextFile, makeDirectory, renameOrMoveEntry, deleteFileEntries, resolveSafePath, saveUploadedFiles } from '../src/server/files';

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-files-'));
  process.env.WORK_DIR = path.join(tmp, 'work');
  fs.mkdirSync(process.env.WORK_DIR, { recursive: true });
});

afterEach(() => {
  delete process.env.WORK_DIR;
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
});

describe('files manager', () => {
  it('新建目录、写入读取文本、列表排序与重命名删除闭环', () => {
    const base = process.env.WORK_DIR!;
    makeDirectory(base, 'src');
    writeTextFile(path.join(base, 'hello.txt'), '你好世界', true);
    expect(() => writeTextFile(path.join(base, 'hello.txt'), 'x', true)).toThrow(/已存在/);
    writeTextFile(path.join(base, 'hello.txt'), '更新内容', false);
    expect(readTextFile(path.join(base, 'hello.txt')).content).toBe('更新内容');

    const list = listDirectory(base);
    expect(list.entries[0].name).toBe('src');
    expect(list.entries[0].isDir).toBe(true);
    const txt = list.entries.find((e) => e.name === 'hello.txt')!;
    expect(txt.editable).toBe(true);

    renameOrMoveEntry(path.join(base, 'hello.txt'), path.join(base, 'renamed.txt'));
    expect(fs.existsSync(path.join(base, 'hello.txt'))).toBe(false);
    expect(readTextFile(path.join(base, 'renamed.txt')).content).toBe('更新内容');

    const del = deleteFileEntries([path.join(base, 'renamed.txt')]);
    expect(del.succeeded.length).toBe(1);
    expect(fs.existsSync(path.join(base, 'renamed.txt'))).toBe(false);
  });

  it('拒绝删除受保护的系统根目录与非法文件夹名', () => {
    expect(() => deleteFileEntries(['/usr', '/', '/work'])).not.toThrow();
    const res = deleteFileEntries(['/']);
    expect(res.succeeded.length).toBe(0);
    expect(res.failed.length).toBe(1);
    expect(() => makeDirectory(process.env.WORK_DIR!, '../evil')).toThrow(/非法/);
  });

  it('resolveSafePath 在空值时回退默认工作目录', () => {
    expect(resolveSafePath('')).toBe(process.env.WORK_DIR);
    expect(resolveSafePath('/work/a/../b')).toBe('/work/b');
  });

  it('禁止写入、上传或删除受保护系统路径与托管数据目录', async () => {
    expect(() => writeTextFile('/etc/passwd', 'x')).toThrow(/受保护/);
    expect(() => writeTextFile('/data/config.json', 'x')).toThrow(/受保护/);
    expect(() => writeTextFile('/data/envs/default/profiles/web/package.json', '{}')).toThrow(/受保护/);
    const del = deleteFileEntries(['/etc/passwd', '/data/envs', '/data/config.json']);
    expect(del.succeeded.length).toBe(0);
    await expect(saveUploadedFiles('/etc', [{ filename: 'x.txt', data: new Uint8Array([1]) }])).rejects.toThrow(/受保护/);
    expect(() => renameOrMoveEntry(path.join(process.env.WORK_DIR!, 'a.txt'), '/etc/passwd')).toThrow(/受保护/);
  });

  it('拒绝通过符号链接目录绕过受保护路径写入', () => {
    // 构造指向受保护系统目录 /proc 的符号链接，验证真实路径同样受保护
    const link = path.join(process.env.WORK_DIR!, 'proc-link');
    fs.symlinkSync('/proc', link, 'dir');
    expect(() => makeDirectory(link, 'escape')).toThrow(/受保护/);
    expect(() => writeTextFile(path.join(link, 'escape.txt'), 'x')).toThrow(/受保护/);
  });
});
