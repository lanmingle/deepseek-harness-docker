// 提供容器内文件与文件夹的浏览、读写、重命名、新建、删除、上传与下载能力
import fs from 'node:fs';
import path from 'node:path';

import { HttpError } from './http-error';
import { paths as appPaths } from './paths';
import { moveDir } from './versions';

// 禁止删除、重命名或写入的容器系统根目录前缀，防止误操作破坏运行环境
const PROTECTED_SYSTEM_ROOTS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/proc', '/sys', '/dev', '/boot', '/run', '/app'];
// 在线文本编辑与写入共用的最大字节数（5MB）
const MAX_EDIT_BYTES = 5 * 1024 * 1024;
// 单目录列表最多返回的条目数，超出后截断并标记 truncated
const MAX_LIST_ENTRIES = 5000;
// 符号链接跟进的跳数上限，防止循环链接导致解析失控
const MAX_SYMLINK_HOPS = 32;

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

/** 判断路径自身是否存在（不跟随符号链接，悬空软链视为存在）。
 * @param p 待检测的绝对路径
 * @returns 存在返回 true，仅 ENOENT 返回 false，其余异常上抛
 */
const lstatExists = (p: string): boolean => {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e: unknown) {
    if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw e;
  }
};

/** 返回待校验的路径候选集：词法路径、逐段跟进符号链接后的解析路径与真实路径。
 * @param full 待校验的绝对路径
 * @returns 去重后的路径候选列表
 */
const protectedCandidates = (full: string): string[] => {
  const lexical = path.resolve(full);
  const candidates: string[] = [];
  const seen = new Set<string>();
  const push = (p: string): void => {
    if (!seen.has(p)) {
      seen.add(p);
      candidates.push(p);
    }
  };
  push(lexical);
  // 逐段扫描路径并跟进遇到的每个符号链接（含指向不存在目标的悬空链接），最多 MAX_SYMLINK_HOPS 跳
  let hops = 0;
  let probePath = lexical;
  while (hops < MAX_SYMLINK_HOPS) {
    const segments = probePath.split(path.sep).filter(Boolean);
    let cur: string = path.sep;
    let followNext = false;
    for (let i = 0; i < segments.length; i++) {
      const next = path.join(cur, segments[i]);
      let isLink = false;
      try {
        isLink = fs.lstatSync(next).isSymbolicLink();
      } catch {
        isLink = false;
      }
      if (!isLink) {
        cur = next;
        continue;
      }
      let target = '';
      try {
        target = fs.readlinkSync(next);
      } catch {
        break;
      }
      const resolvedTarget = path.resolve(path.dirname(next), target);
      const remaining = segments.slice(i + 1);
      const rebuilt = remaining.length > 0 ? path.resolve(resolvedTarget, ...remaining) : resolvedTarget;
      push(rebuilt);
      hops++;
      if (rebuilt === probePath) {
        followNext = false;
        break;
      }
      probePath = rebuilt;
      followNext = true;
      break;
    }
    if (!followNext) {
      break;
    }
  }
  // 向上找到最近存在的祖先做 realpath，再拼回尚不存在的尾段，拦截经由符号链接的真实路径绕过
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
    push(real);
  } catch {
    // 路径解析失败时仅使用词法候选，后续文件操作会按原有错误逻辑处理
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

/** 校验路径未落在受保护范围内，命中时抛出 403。
 * @param full 待校验的绝对路径
 * @param action 操作名称，用于错误提示
 * @param allowWorkRoot 为 true 时允许工作目录根自身作为上传父目录
 */
const assertProtectedTarget = (full: string, action: string, allowWorkRoot = false): void => {
  const workRoots = new Set([path.resolve('/work'), path.resolve(appPaths.workDir)]);
  for (const candidate of protectedCandidates(full)) {
    if (!isProtectedPath(candidate)) {
      continue;
    }
    if (allowWorkRoot && workRoots.has(candidate)) {
      continue;
    }
    throw new HttpError(403, `禁止对受保护的系统目录执行${action}: ${candidate}`);
  }
};

const assertNotProtected = (full: string, action: string): void => {
  assertProtectedTarget(full, action, false);
};

/** 循环解析符号链接链，返回最终写入的真实目标路径（支持指向不存在目标的悬空链接）。
 * @param full 起始绝对路径
 * @returns 最终目标绝对路径
 */
const resolveWriteTarget = (full: string): string => {
  let current = path.resolve(full);
  for (let hops = 0; hops < MAX_SYMLINK_HOPS; hops++) {
    let isLink = false;
    try {
      isLink = fs.lstatSync(current).isSymbolicLink();
    } catch {
      isLink = false;
    }
    if (!isLink) {
      return current;
    }
    const target = fs.readlinkSync(current);
    current = path.resolve(path.dirname(current), target);
  }
  return current;
};

/** 在真实目标同目录创建临时文件写入后原子 rename 就位；保留原有权限位，目标为软链时保留软链自身。
 * @param pathOrTarget 已解析或待解析的真实写入目标路径
 * @param data 待写入的文本或二进制内容
 * @returns 写入完成后真实目标的 stat
 */
const atomicResolvedWrite = (pathOrTarget: string, data: string | Uint8Array): fs.Stats => {
  const writePath = resolveWriteTarget(pathOrTarget);
  fs.mkdirSync(path.dirname(writePath), { recursive: true });
  let mode: number | undefined;
  try {
    mode = fs.statSync(writePath).mode & 0o777;
  } catch {
    mode = undefined;
  }
  const tmp = `${writePath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    fs.writeFileSync(tmp, data);
    if (mode !== undefined) {
      try { fs.chmodSync(tmp, mode); } catch { }
    }
    fs.renameSync(tmp, writePath);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { }
    throw e;
  }
  return fs.statSync(writePath);
};

export interface FileEntryInfo {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mtime: string;
  mode: string;
  editable: boolean;
  protected?: boolean;
}

export const resolveSafePath = (input: string | undefined): string => {
  const raw = (input || '').trim();
  const base = raw || appPaths.workDir;
  return path.resolve(base);
};

const looksEditable = (name: string, size: number): boolean => {
  if (size > MAX_EDIT_BYTES) {
    return false;
  }
  const ext = path.extname(name).toLowerCase();
  const textExts = new Set([
    '.txt', '.md', '.markdown', '.json', '.jsonc', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.vue', '.svelte',
    '.py', '.sh', '.bash', '.zsh', '.bat', '.ps1', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.properties',
    '.env', '.css', '.scss', '.less', '.html', '.htm', '.xml', '.svg', '.sql', '.graphql', '.gql', '.proto',
    '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.c', '.h', '.cpp', '.hpp', '.cc', '.cs', '.php', '.rb',
    '.lua', '.pl', '.r', '.dart', '.scala', '.log', '.lock',
  ]);
  if (textExts.has(ext) || name.startsWith('.env')) {
    return true;
  }
  const plainNames = ['Dockerfile', 'Makefile', '.gitignore', '.gitattributes', '.dockerignore', '.editorconfig', '.npmrc'];
  return plainNames.includes(name) || (ext === '' && size < 256 * 1024);
};

export const listDirectory = (inputPath: string): { path: string; parent: string; entries: FileEntryInfo[]; truncated: boolean } => {
  const dir = resolveSafePath(inputPath);
  if (!fs.existsSync(dir)) {
    throw new HttpError(404, `目录不存在: ${dir}`);
  }
  const st = fs.statSync(dir);
  if (!st.isDirectory()) {
    throw new HttpError(400, `目标不是目录: ${dir}`);
  }

  const names = fs.readdirSync(dir);
  const truncated = names.length > MAX_LIST_ENTRIES;
  const limited = truncated ? names.slice(0, MAX_LIST_ENTRIES) : names;
  const entries: FileEntryInfo[] = [];
  for (const name of limited) {
    const full = path.join(dir, name);
    try {
      const lst = fs.lstatSync(full);
      const isSymlink = lst.isSymbolicLink();
      let isDir = lst.isDirectory();
      let size = lst.size;
      const mtime = lst.mtime;
      // 符号链接尝试解析其指向的目标类型，目标不存在时保留链接自身信息
      if (isSymlink) {
        try { const target = fs.statSync(full); isDir = target.isDirectory(); size = isDir ? 0 : target.size; } catch { }
      }
      const mode = (lst.mode & 0o777).toString(8).padStart(3, '0');
      const protectedEntry = protectedCandidates(full).some((candidate) => isProtectedPath(candidate));
      entries.push({ name, path: full, isDir, isSymlink, size, mtime: mtime.toISOString(), mode, editable: !isDir && looksEditable(name, size), protected: protectedEntry });
    } catch { }
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? dir : parent, entries, truncated };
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
    throw new HttpError(400, '文件超过 5MB，请使用下载功能而不是在线编辑');
  }
  const buf = fs.readFileSync(full);
  // 检查前 8KB 是否包含 NUL 字节以识别二进制文件
  if (buf.subarray(0, 8192).includes(0)) {
    throw new HttpError(400, '二进制文件不支持在线文本编辑，请使用下载');
  }
  return { path: full, content: buf.toString('utf8'), size: st.size, mtime: st.mtime.toISOString() };
};

export const writeTextFile = (inputPath: string, content: string, onlyNew = false, expectedMtime?: string): { path: string; size: number; mtime: string } => {
  const full = resolveSafePath(inputPath);
  assertNotProtected(full, '写入');
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_EDIT_BYTES) {
    throw new HttpError(400, '文本内容超过 5MB 限制');
  }
  if (onlyNew) {
    // 仅新建模式使用内核级 O_EXCL 原子创建，同时拦截已存在文件与悬空软链
    fs.mkdirSync(path.dirname(full), { recursive: true });
    try {
      fs.writeFileSync(full, content, { encoding: 'utf8', flag: 'wx' });
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new HttpError(409, '目标文件已存在');
      }
      throw e;
    }
    const st = fs.lstatSync(full);
    return { path: full, size: bytes, mtime: st.mtime.toISOString() };
  }
  // 写出前先解析符号链接真实目标，再对真实目标做乐观锁校验与原子替换
  const writePath = resolveWriteTarget(full);
  if (expectedMtime !== undefined) {
    let cur: fs.Stats;
    try {
      cur = fs.statSync(writePath);
    } catch (e: unknown) {
      if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new HttpError(404, `文件不存在: ${full}`);
      }
      throw e;
    }
    if (cur.mtime.toISOString() !== expectedMtime) {
      throw new HttpError(409, '文件已被修改，请重新加载后再保存');
    }
  }
  const st = atomicResolvedWrite(writePath, content);
  return { path: full, size: bytes, mtime: st.mtime.toISOString() };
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
  if (lstatExists(dest)) {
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
  if (!lstatExists(from)) {
    throw new HttpError(404, `原路径不存在: ${from}`);
  }
  if (fs.lstatSync(from).isDirectory() && (to === from || to.startsWith(from + path.sep))) {
    throw new HttpError(400, '不能把目录移动到自身子路径');
  }
  if (from === to) {
    return { from, to };
  }
  if (lstatExists(to)) {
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
      if (!lstatExists(full)) {
        failed.push({ path: full, reason: '路径不存在' });
        continue;
      }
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
  // 允许直接上传到工作目录根内部，其余受保护目录（/data 根、系统根与托管子目录）仍拒绝
  assertProtectedTarget(dir, '上传写入', true);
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
    atomicResolvedWrite(dest, file.data);
    written.push(dest);
  }
  return written;
};
