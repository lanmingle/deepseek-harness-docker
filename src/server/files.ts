// 提供容器内文件与文件夹的浏览、读写、重命名、新建、删除、上传与下载能力
import fs from 'node:fs';
import path from 'node:path';

import { HttpError } from './http-error';
import { paths as appPaths } from './paths';
import { moveDir } from './versions';

// 禁止删除、重命名或写入的容器系统根目录前缀，防止误操作破坏运行环境
const PROTECTED_SYSTEM_ROOTS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/proc', '/sys', '/dev', '/boot', '/run', '/app'];

/** 生成当前受保护的数据托管目录列表（兼容默认 /data 与自定义 DATA_DIR）。
 * @returns 受保护目录绝对路径数组
 */
const protectedManagedRoots = (): string[] => {
  return Array.from(new Set([
    '/data/envs', '/data/backups', '/data/config-backups',
    path.join(appPaths.dataDir, 'envs'), path.join(appPaths.dataDir, 'backups'), path.join(appPaths.dataDir, 'config-backups'),
  ]));
};

/** 生成精确受保护的根路径集合。
 * @returns 禁止直接写入或删除的精确路径集合
 */
const protectedExactPaths = (): Set<string> => {
  return new Set(['/', '/work', '/data', '/data/config.json', appPaths.workDir, appPaths.dataDir, appPaths.configFile]);
};

/** 返回待校验的路径候选集（词法路径与解析符号链接后的真实路径）。
 * @param full 待校验的绝对路径
 * @returns 去重后的路径候选列表
 */
const protectedCandidates = (full: string): string[] => {
  // 词法路径用于拦截直接命中的受保护路径
  const lexical = path.resolve(full);
  // 候选集合同时保留原路径与真实路径，任一命中即拒绝
  const candidates = [lexical];
  // 向上找到最近存在的祖先做 realpath，再拼回尚不存在的尾段，拦截经符号链接的绕过
  let probe = lexical;
  const tail: string[] = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) {
      break;
    }
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  try {
    const real = path.resolve(fs.realpathSync(probe), ...tail);
    if (!candidates.includes(real)) {
      candidates.push(real);
    }
  } catch {
    // 路径解析失败时仅使用词法路径，后续文件操作会按原有错误逻辑处理
  }
  return candidates;
};

/** 判断单个路径是否落在受保护范围内。
 * @param full 规范化后的绝对路径
 * @returns 命中任一保护规则返回 true
 */
const isProtectedPath = (full: string): boolean => {
  const managed = protectedManagedRoots();
  return protectedExactPaths().has(full)
    || PROTECTED_SYSTEM_ROOTS.some((root) => full === root || full.startsWith(root + '/'))
    || managed.some((root) => full === root || full.startsWith(root + '/'));
};
// 在线文本编辑允许的最大文件体积（2MB）
const MAX_EDIT_BYTES = 2 * 1024 * 1024;

export interface FileEntryInfo {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mtime: string;
  mode: string;
  editable: boolean;
}

export const resolveSafePath = (input: string | undefined): string => {
  const raw = (input || '').trim();
  const base = raw || appPaths.workDir;
  return path.resolve(base);
};

/** 校验路径不在受保护名单内，命中时抛出 403。
 * @param full 待校验的绝对路径
 * @param action 操作名称，用于错误提示
 */
const assertNotProtected = (full: string, action: string): void => {
  // 词法路径与符号链接解析后的真实路径都需通过校验
  for (const candidate of protectedCandidates(full)) {
    if (isProtectedPath(candidate)) {
      throw new HttpError(403, `禁止对受保护的系统目录执行${action}: ${candidate}`);
    }
  }
};

const looksEditable = (name: string, size: number): boolean => {
  if (size > MAX_EDIT_BYTES) {
    return false;
  }
  const ext = path.extname(name).toLowerCase();
  const textExts = new Set(['.txt', '.md', '.json', '.jsonc', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.sh', '.bash', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.env', '.css', '.html', '.xml', '.sql', '.go', '.rs', '.java', '.c', '.cpp', '.h', '.hpp', '.log']);
  if (textExts.has(ext) || name.startsWith('.env') || ['Dockerfile', 'Makefile', '.gitignore'].includes(name)) {
    return true;
  }
  return ext === '' && size < 256 * 1024;
};

export const listDirectory = (inputPath: string): { path: string; parent: string; entries: FileEntryInfo[] } => {
  const dir = resolveSafePath(inputPath);
  if (!fs.existsSync(dir)) {
    throw new HttpError(404, `目录不存在: ${dir}`);
  }
  const st = fs.statSync(dir);
  if (!st.isDirectory()) {
    throw new HttpError(400, `目标不是目录: ${dir}`);
  }

  const names = fs.readdirSync(dir);
  const entries: FileEntryInfo[] = [];
  for (const name of names) {
    const full = path.join(dir, name);
    try {
      const lst = fs.lstatSync(full);
      const isSymlink = lst.isSymbolicLink();
      let isDir = lst.isDirectory();
      let size = lst.size;
      let mtime = lst.mtime;
      // 符号链接尝试解析其指向的目标类型，目标不存在时保留链接自身信息
      if (isSymlink) {
        try { const target = fs.statSync(full); isDir = target.isDirectory(); size = isDir ? 0 : target.size; } catch { }
      }
      const mode = (lst.mode & 0o777).toString(8).padStart(3, '0');
      entries.push({ name, path: full, isDir, isSymlink, size, mtime: mtime.toISOString(), mode, editable: !isDir && looksEditable(name, size) });
    } catch { }
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? dir : parent, entries };
};

export const readTextFile = (inputPath: string): { path: string; content: string; size: number; mtime: string } => {
  const full = resolveSafePath(inputPath);
  if (!fs.existsSync(full)) {
    throw new HttpError(404, `文件不存在: ${full}`);
  }
  const st = fs.statSync(full);
  if (!st.isFile()) {
    throw new HttpError(400, `目标不是普通文件: ${full}`);
  }
  if (st.size > MAX_EDIT_BYTES) {
    throw new HttpError(400, '文件超过 2MB，请使用下载功能而不是在线编辑');
  }
  const buf = fs.readFileSync(full);
  // 检查前 8KB 是否包含 NUL 字节以识别二进制文件
  if (buf.subarray(0, 8192).includes(0)) {
    throw new HttpError(400, '二进制文件不支持在线文本编辑，请使用下载');
  }
  return { path: full, content: buf.toString('utf8'), size: st.size, mtime: st.mtime.toISOString() };
};

export const writeTextFile = (inputPath: string, content: string, onlyNew = false): { path: string; size: number } => {
  const full = resolveSafePath(inputPath);
  assertNotProtected(full, '写入');
  if (Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024) {
    throw new HttpError(400, '文本内容超过 5MB 限制');
  }
  if (onlyNew && fs.existsSync(full)) {
    throw new HttpError(409, `目标文件已存在: ${full}`);
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return { path: full, size: Buffer.byteLength(content, 'utf8') };
};

export const makeDirectory = (parentPath: string, name: string): { path: string } => {
  const cleanName = String(name || '').trim();
  // 名称必须非空且不能包含分隔符或目录跳转
  if (!cleanName || cleanName === '.' || cleanName === '..' || /[/\\]/.test(cleanName)) {
    throw new HttpError(400, `非法文件夹名称: ${name}`);
  }
  const dir = resolveSafePath(parentPath);
  if (!fs.existsSync(dir)) {
    throw new HttpError(404, `父目录不存在: ${dir}`);
  }
  const dest = path.join(dir, cleanName);
  assertNotProtected(dest, '新建目录');
  if (fs.existsSync(dest)) {
    throw new HttpError(409, `同名文件或文件夹已存在: ${cleanName}`);
  }
  fs.mkdirSync(dest);
  return { path: dest };
};

export const renameOrMoveEntry = (fromPath: string, toPath: string): { from: string; to: string } => {
  const from = resolveSafePath(fromPath);
  const to = resolveSafePath(toPath);
  assertNotProtected(from, '重命名或移动');
  assertNotProtected(to, '重命名或移动目标');
  if (!fs.existsSync(from)) {
    throw new HttpError(404, `原路径不存在: ${from}`);
  }
  if (from === to) {
    return { from, to };
  }
  if (fs.existsSync(to)) {
    throw new HttpError(409, `目标位置已存在同名项: ${to}`);
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  moveDir(from, to);
  return { from, to };
};

export const deleteFileEntries = (inputPaths: string[]): { succeeded: string[]; failed: { path: string; reason: string }[] } => {
  const succeeded: string[] = [];
  const failed: { path: string; reason: string }[] = [];
  for (const raw of inputPaths) {
    const full = resolveSafePath(raw);
    try {
      assertNotProtected(full, '删除');
      if (!fs.existsSync(full)) { failed.push({ path: full, reason: '路径不存在' }); continue; }
      fs.rmSync(full, { recursive: true, force: true });
      succeeded.push(full);
    } catch (e: unknown) {
      failed.push({ path: full, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { succeeded, failed };
};

export const saveUploadedFiles = async (dirPath: string, files: { filename: string; data: Uint8Array }[]): Promise<string[]> => {
  const dir = resolveSafePath(dirPath);
  assertNotProtected(dir, '上传写入');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new HttpError(400, `上传目标不是有效目录: ${dir}`);
  }
  const written: string[] = [];
  for (const file of files) {
    const baseName = path.basename(file.filename || 'upload.bin');
    if (baseName === '.' || baseName === '..') {
      throw new HttpError(400, '非法上传文件名');
    }
    const dest = path.join(dir, baseName);
    assertNotProtected(dest, '上传写入');
    fs.writeFileSync(dest, file.data);
    written.push(dest);
  }
  return written;
};
