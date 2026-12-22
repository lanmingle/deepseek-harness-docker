// 提供容器内文件与文件夹的浏览、读写、重命名、新建、删除、上传与下载能力
import fs from 'node:fs';
import path from 'node:path';

import { HttpError } from './http-error';
import { paths as appPaths } from './paths';
import { moveDir } from './versions';

// 禁止删除、重命名或写入的容器系统根目录前缀，防止误操作破坏运行环境
const PROTECTED_SYSTEM_ROOTS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc', '/proc', '/sys', '/dev', '/boot', '/run', '/app'];
// 由环境管理、备份与配置模块托管的关键数据目录，禁止通过文件管理直接破坏
const PROTECTED_MANAGED_ROOTS = ['/data/envs', '/data/backups', '/data/config-backups'];
// 精确保护的关键路径
const PROTECTED_EXACT = new Set(['/', '/work', '/data', '/data/config.json']);
// 在线文本编辑允许的最大文件体积（2MB）
const MAX_EDIT_BYTES = 2 * 1024 * 1024;

/** handle 函数的业务处理逻辑。
 */
export interface FileEntryInfo {
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  /** handle 函数的业务处理逻辑。
   */
  path: string;
  /** handle 函数的业务处理逻辑。
   */
  isDir: boolean;
  /** handle 函数的业务处理逻辑。
   */
  isSymlink: boolean;
  /** handle 函数的业务处理逻辑。
   */
  size: number;
  /** handle 函数的业务处理逻辑。
   */
  mtime: string;
  /** handle 函数的业务处理逻辑。
   */
  mode: string;
  /** handle 函数的业务处理逻辑。
   */
  editable: boolean;
}

/** resolveSafePath 处理逻辑。
 * @param input input 入参
 * @returns 处理结果
 */
export const resolveSafePath = (input: string | undefined): string => {
  // 局部变量 raw 用于当前步骤处理
  const raw = (input || '').trim();
  // 局部变量 base 用于当前步骤处理
  const base = raw || appPaths.workDir;
  return path.resolve(base);
};

/** assertNotProtected 处理逻辑。
 * @param full full 入参
 * @param action action 入参
 */
const assertNotProtected = (full: string, action: string): void => {
  // 精确命中保护名单、系统根目录子树或托管数据目录子树时拒绝操作
  // 控制分支处理说明
  /** if  字段配置 */
  if (
    PROTECTED_EXACT.has(full)
    || PROTECTED_SYSTEM_ROOTS.some((root) => full === root || full.startsWith(root + '/'))
    || PROTECTED_MANAGED_ROOTS.some((root) => full === root || full.startsWith(root + '/'))
  ) {
    throw new HttpError(403, `禁止对受保护的系统目录执行${action}: ${full}`);
  }
};

/** looksEditable 处理逻辑。
 * @param name 名称标识
 * @param size size 入参
 * @returns 处理结果
 */
const looksEditable = (name: string, size: number): boolean => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (size > MAX_EDIT_BYTES) {
    return false;
  }
  // 局部变量 ext 用于当前步骤处理
  const ext = path.extname(name).toLowerCase();
  // 局部变量 textExts 用于当前步骤处理
  const textExts = new Set(['.txt', '.md', '.json', '.jsonc', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.sh', '.bash', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.env', '.css', '.html', '.xml', '.sql', '.go', '.rs', '.java', '.c', '.cpp', '.h', '.hpp', '.log']);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (textExts.has(ext) || name.startsWith('.env') || ['Dockerfile', 'Makefile', '.gitignore'].includes(name)) {
    return true;
  }
  return ext === '' && size < 256 * 1024;
};

/** listDirectory 处理逻辑。
 * @param inputPath inputPath 入参
 */
export const listDirectory = (inputPath: string): { path: string; parent: string; entries: FileEntryInfo[] } => {
  // 目录完整路径，供后续处理使用
  const dir = resolveSafePath(inputPath);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(dir)) {
    throw new HttpError(404, `目录不存在: ${dir}`);
  }
  // 文件或进程状态信息，供后续处理使用
  const st = fs.statSync(dir);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!st.isDirectory()) {
    throw new HttpError(400, `目标不是目录: ${dir}`);
  }

  // 局部变量 names 用于当前步骤处理
  const names = fs.readdirSync(dir);
  // 局部变量 entries 用于当前步骤处理
  const entries: FileEntryInfo[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const name of names) {
    // 文件或目录完整路径，供后续处理使用
    const full = path.join(dir, name);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 lst 用于当前步骤处理
      const lst = fs.lstatSync(full);
      // 局部变量 isSymlink 用于当前步骤处理
      const isSymlink = lst.isSymbolicLink();
      // 局部变量 isDir 用于当前步骤处理
      let isDir = lst.isDirectory();
      // 局部变量 size 用于当前步骤处理
      let size = lst.size;
      // 局部变量 mtime 用于当前步骤处理
      let mtime = lst.mtime;
      // 符号链接尝试解析其指向的目标类型，目标不存在时保留链接自身信息
      // 控制分支处理说明
      /** if  字段配置 */
      if (isSymlink) {
        // 尝试执行下方操作，异常时交由捕获块处理
        try { const target = fs.statSync(full); isDir = target.isDirectory(); size = isDir ? 0 : target.size; } catch { }
      }
      // 局部变量 mode 用于当前步骤处理
      const mode = (lst.mode & 0o777).toString(8).padStart(3, '0');
      entries.push({ name, path: full, isDir, isSymlink, size, mtime: mtime.toISOString(), mode, editable: !isDir && looksEditable(name, size) });
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch { }
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  // 局部变量 parent 用于当前步骤处理
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? dir : parent, entries };
};

/** readTextFile 处理逻辑。
 * @param inputPath inputPath 入参
 */
export const readTextFile = (inputPath: string): { path: string; content: string; size: number; mtime: string } => {
  // 文件或目录完整路径，供后续处理使用
  const full = resolveSafePath(inputPath);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(full)) {
    throw new HttpError(404, `文件不存在: ${full}`);
  }
  // 文件或进程状态信息，供后续处理使用
  const st = fs.statSync(full);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!st.isFile()) {
    throw new HttpError(400, `目标不是普通文件: ${full}`);
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (st.size > MAX_EDIT_BYTES) {
    throw new HttpError(400, '文件超过 2MB，请使用下载功能而不是在线编辑');
  }
  // 二进制缓冲区对象，供后续处理使用
  const buf = fs.readFileSync(full);
  // 检查前 8KB 是否包含 NUL 字节以识别二进制文件
  // 控制分支处理说明
  /** if  字段配置 */
  if (buf.subarray(0, 8192).includes(0)) {
    throw new HttpError(400, '二进制文件不支持在线文本编辑，请使用下载');
  }
  return { path: full, content: buf.toString('utf8'), size: st.size, mtime: st.mtime.toISOString() };
};

/** writeTextFile 处理逻辑。
 * @param inputPath inputPath 入参
 * @param content 文本内容
 * @param onlyNew onlyNew 入参
 */
export const writeTextFile = (inputPath: string, content: string, onlyNew = false): { path: string; size: number } => {
  // 文件或目录完整路径，供后续处理使用
  const full = resolveSafePath(inputPath);
  /** assertNotProtected 字段配置 */
  assertNotProtected(full, '写入');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024) {
    throw new HttpError(400, '文本内容超过 5MB 限制');
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (onlyNew && fs.existsSync(full)) {
    throw new HttpError(409, `目标文件已存在: ${full}`);
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return { path: full, size: Buffer.byteLength(content, 'utf8') };
};

/** makeDirectory 处理逻辑。
 * @param parentPath parentPath 入参
 * @param name 名称标识
 */
export const makeDirectory = (parentPath: string, name: string): { path: string } => {
  // 局部变量 cleanName 用于当前步骤处理
  const cleanName = String(name || '').trim();
  // 名称必须非空且不能包含分隔符或目录跳转
  // 控制分支处理说明
  /** if  字段配置 */
  if (!cleanName || cleanName === '.' || cleanName === '..' || /[/\\]/.test(cleanName)) {
    throw new HttpError(400, `非法文件夹名称: ${name}`);
  }
  // 目录完整路径，供后续处理使用
  const dir = resolveSafePath(parentPath);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(dir)) {
    throw new HttpError(404, `父目录不存在: ${dir}`);
  }
  // 目标完整路径，供后续处理使用
  const dest = path.join(dir, cleanName);
  /** assertNotProtected 字段配置 */
  assertNotProtected(dest, '新建目录');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (fs.existsSync(dest)) {
    throw new HttpError(409, `同名文件或文件夹已存在: ${cleanName}`);
  }
  fs.mkdirSync(dest);
  return { path: dest };
};

/** renameOrMoveEntry 处理逻辑。
 * @param fromPath fromPath 入参
 * @param toPath toPath 入参
 */
export const renameOrMoveEntry = (fromPath: string, toPath: string): { from: string; to: string } => {
  // 来源路径，供后续处理使用
  const from = resolveSafePath(fromPath);
  // 局部变量 to 用于当前步骤处理
  const to = resolveSafePath(toPath);
  /** assertNotProtected 字段配置 */
  assertNotProtected(from, '重命名或移动');
  /** assertNotProtected 字段配置 */
  assertNotProtected(to, '重命名或移动目标');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(from)) {
    throw new HttpError(404, `原路径不存在: ${from}`);
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (from === to) {
    return { from, to };
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (fs.existsSync(to)) {
    throw new HttpError(409, `目标位置已存在同名项: ${to}`);
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  /** moveDir 字段配置 */
  moveDir(from, to);
  return { from, to };
};

/** deleteFileEntries 处理逻辑。
 * @param inputPaths inputPaths 入参
 */
export const deleteFileEntries = (inputPaths: string[]): { succeeded: string[]; failed: { path: string; reason: string }[] } => {
  // 局部变量 succeeded 用于当前步骤处理
  const succeeded: string[] = [];
  // 局部变量 failed 用于当前步骤处理
  const failed: { path: string; reason: string }[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const raw of inputPaths) {
    // 文件或目录完整路径，供后续处理使用
    const full = resolveSafePath(raw);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      /** assertNotProtected 字段配置 */
      assertNotProtected(full, '删除');
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!fs.existsSync(full)) { failed.push({ path: full, reason: '路径不存在' }); continue; }
      fs.rmSync(full, { recursive: true, force: true });
      succeeded.push(full);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      failed.push({ path: full, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return { succeeded, failed };
};

/** saveUploadedFiles 处理逻辑。
 * @param dirPath dirPath 入参
 * @param files files 入参
 * @returns 处理结果
 */
export const saveUploadedFiles = async (dirPath: string, files: { filename: string; data: Uint8Array }[]): Promise<string[]> => {
  // 目录完整路径，供后续处理使用
  const dir = resolveSafePath(dirPath);
  /** assertNotProtected 字段配置 */
  assertNotProtected(dir, '上传写入');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new HttpError(400, `上传目标不是有效目录: ${dir}`);
  }
  // 局部变量 written 用于当前步骤处理
  const written: string[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const file of files) {
    // 局部变量 baseName 用于当前步骤处理
    const baseName = path.basename(file.filename || 'upload.bin');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (baseName === '.' || baseName === '..') {
      throw new HttpError(400, '非法上传文件名');
    }
    // 目标完整路径，供后续处理使用
    const dest = path.join(dir, baseName);
    /** assertNotProtected 字段配置 */
    assertNotProtected(dest, '上传写入');
    fs.writeFileSync(dest, file.data);
    written.push(dest);
  }
  return written;
};
