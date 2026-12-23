// 被测对象：src/server/files.ts 的目录列表、文本读写与乐观锁、上传、重命名删除及受保护路径拦截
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
    expect(list.truncated).toBe(false);
    expect(list.entries[0].name).toBe('src');
    expect(list.entries[0].isDir).toBe(true);
    const txt = list.entries.find((e) => e.name === 'hello.txt')!;
    expect(txt.editable).toBe(true);
    expect(txt.protected).toBe(false);

    renameOrMoveEntry(path.join(base, 'hello.txt'), path.join(base, 'renamed.txt'));
    expect(fs.existsSync(path.join(base, 'hello.txt'))).toBe(false);
    expect(readTextFile(path.join(base, 'renamed.txt')).content).toBe('更新内容');

    const del = deleteFileEntries([path.join(base, 'renamed.txt')]);
    expect(del.succeeded.length).toBe(1);
    expect(fs.existsSync(path.join(base, 'renamed.txt'))).toBe(false);
  });

  it('拒绝删除受保护的系统根目录与非法文件夹名', () => {
    const res = deleteFileEntries(['/usr', '/', '/work']);
    expect(res.succeeded.length).toBe(0);
    expect(res.failed.length).toBe(3);
    for (const target of ['/usr', '/', '/work']) {
      expect(res.failed.some((f) => f.path === target)).toBe(true);
    }
    const single = deleteFileEntries(['/']);
    expect(single.succeeded.length).toBe(0);
    expect(single.failed.length).toBe(1);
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
    await expect(saveUploadedFiles('/data', [{ filename: 'x.txt', data: new Uint8Array([1]) }])).rejects.toThrow(/受保护/);
    expect(() => renameOrMoveEntry(path.join(process.env.WORK_DIR!, 'a.txt'), '/etc/passwd')).toThrow(/受保护/);
  });

  it('拒绝通过符号链接目录绕过受保护路径写入', () => {
    // 指向受保护系统目录 /proc 的软链，验证按真实路径同样拒绝
    const link = path.join(process.env.WORK_DIR!, 'proc-link');
    fs.symlinkSync('/proc', link, 'dir');
    expect(() => makeDirectory(link, 'escape')).toThrow(/受保护/);
    expect(() => writeTextFile(path.join(link, 'escape.txt'), 'x')).toThrow(/受保护/);
  });

  it('允许向工作目录根上传文件但根目录自身仍受保护', async () => {
    const base = process.env.WORK_DIR!;
    const written = await saveUploadedFiles(base, [{ filename: 'root-upload.txt', data: new TextEncoder().encode('hello') }]);
    expect(written).toEqual([path.join(base, 'root-upload.txt')]);
    expect(fs.readFileSync(path.join(base, 'root-upload.txt'), 'utf8')).toBe('hello');
    // /work 与当前 WORK_DIR 根自身仍禁止删除/写入
    expect(() => writeTextFile('/work', 'x')).toThrow(/受保护/);
    const delRoot = deleteFileEntries([base]);
    expect(delRoot.succeeded.length).toBe(0);
    expect(delRoot.failed.length).toBe(1);
  });

  it('悬空软链可列表可删除可重命名，指向受保护目录的悬空软链写入被拒', () => {
    const base = process.env.WORK_DIR!;
    const danglingNormal = path.join(base, 'dangling-normal');
    fs.symlinkSync(path.join(base, 'not-exist-target.txt'), danglingNormal);
    const danglingProtected = path.join(base, 'dangling-protected');
    fs.symlinkSync('/usr/newfile-should-not-write', danglingProtected);
    const dirLink = path.join(base, 'usr-link');
    fs.symlinkSync('/usr', dirLink, 'dir');

    const list = listDirectory(base);
    const normalEntry = list.entries.find((e) => e.name === 'dangling-normal')!;
    expect(normalEntry.isSymlink).toBe(true);
    expect(normalEntry.protected).toBe(false);
    const protectedEntry = list.entries.find((e) => e.name === 'dangling-protected')!;
    expect(protectedEntry.protected).toBe(true);
    const dirEntry = list.entries.find((e) => e.name === 'usr-link')!;
    expect(dirEntry.protected).toBe(true);
    expect(dirEntry.isDir).toBe(true);

    // 指向受保护目录的悬空软链写入与 onlyNew 均被拒，软链本身保持不变
    expect(() => writeTextFile(danglingProtected, 'x')).toThrow(/受保护/);
    expect(() => writeTextFile(danglingProtected, 'x', true)).toThrow(/受保护/);
    expect(fs.lstatSync(danglingProtected).isSymbolicLink()).toBe(true);

    // 普通悬空软链可删除；重命名只移动链接自身
    const deleted = deleteFileEntries([danglingNormal]);
    expect(deleted.succeeded).toEqual([danglingNormal]);
    expect(fs.existsSync(danglingNormal)).toBe(false);

    fs.symlinkSync(path.join(base, 'another-missing.txt'), danglingNormal);
    renameOrMoveEntry(danglingNormal, path.join(base, 'renamed-dangling'));
    expect(fs.lstatSync(path.join(base, 'renamed-dangling')).isSymbolicLink()).toBe(true);
  });

  it('writeTextFile 支持 expectedMtime 乐观锁与 onlyNew 原子创建，并保留软链自身', () => {
    const base = process.env.WORK_DIR!;
    const realFile = path.join(base, 'real.txt');
    const linkFile = path.join(base, 'link.txt');
    writeTextFile(realFile, 'v1', true);
    fs.symlinkSync(realFile, linkFile);
    const initial = readTextFile(linkFile);
    expect(initial.content).toBe('v1');

    // mtime 不匹配：409 且内容不被覆盖
    expect(() => writeTextFile(linkFile, 'v2', false, '2000-01-01T00:00:00.000Z')).toThrow(/已被修改/);
    expect(fs.readFileSync(realFile, 'utf8')).toBe('v1');

    // mtime 匹配：原子替换真实目标并保留软链本身
    const saved = writeTextFile(linkFile, 'v2', false, initial.mtime);
    expect(saved.path).toBe(linkFile);
    expect(saved.size).toBe(2);
    expect(fs.readFileSync(realFile, 'utf8')).toBe('v2');
    expect(fs.lstatSync(linkFile).isSymbolicLink()).toBe(true);
    expect(fs.lstatSync(realFile).isFile()).toBe(true);

    // 目标不存在且带 expectedMtime 时视为 404
    expect(() => writeTextFile(path.join(base, 'ghost.txt'), 'x', false, initial.mtime)).toThrow(/不存在/);

    // onlyNew 对已存在文件与悬空软链均返回 409（已存在）
    expect(() => writeTextFile(realFile, 'x', true)).toThrow(/已存在/);
    const danglingNew = path.join(base, 'dangling-new');
    fs.symlinkSync(path.join(base, 'missing.txt'), danglingNew);
    expect(() => writeTextFile(danglingNew, 'x', true)).toThrow(/已存在/);
  });

  it('目录不能移动到自身子路径', () => {
    const base = process.env.WORK_DIR!;
    const dir = path.join(base, 'folder');
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
    expect(() => renameOrMoveEntry(dir, path.join(dir, 'sub', 'moved'))).toThrow(/自身子路径/);
    expect(() => renameOrMoveEntry(dir, dir)).toThrow(/自身子路径/);
    expect(fs.existsSync(dir)).toBe(true);
  });
});
