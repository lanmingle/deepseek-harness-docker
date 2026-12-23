// 提供 Maven、npm、SSH、Git、pip、Docker 等本地工具默认配置的 CRUD、备份恢复与 SSH 密钥管理
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { getConfig, updateConfig, type CustomConfigMeta } from './config';
import { HttpError } from './http-error';
import { paths } from './paths';

// 扩展工具配置档案定义文件路径（放在持久化数据卷内，编辑后立即生效，无需改代码）
/** 返回扩展工具配置档案定义文件路径。
 * @returns 扩展定义文件绝对路径
 */
const externalProfilesFile = (): string => path.join(paths.dataDir, 'tool-profiles.json');

// 每个配置档案最多保留的历史备份份数（超出后删最旧）
const MAX_BACKUPS_PER_KEY = 10;
// 单个配置档案读取与写入的统一大小上限
const MAX_PROFILE_BYTES = 5 * 1024 * 1024;
// 返回当前运行用户主目录，默认容器内为 /root
const userHome = (): string => process.env.HOME || '/root';
/** 展开路径开头的 ~ 为主目录。
 * @param p 原始路径
 * @returns 展开后的绝对路径或原路径
 */
const expandHome = (p: string): string => {
  if (p === '~') {
    return userHome();
  }
  return p.startsWith('~/') ? path.join(userHome(), p.slice(2)) : p;
};
/** 规范化自定义配置的候选路径列表（支持 ~ 展开，必须为绝对路径）。
 * @param inputPath 主路径
 * @param inputPaths 可选候选路径数组
 * @returns 去重后的绝对路径数组
 */
const normalizeCustomPaths = (inputPath: string, inputPaths?: string[]): string[] => {
  const rawList = Array.isArray(inputPaths) && inputPaths.length ? inputPaths : (inputPath ? [inputPath] : []);
  const out: string[] = [];
  for (const raw of rawList) {
    const text = String(raw || '').trim();
    // 空项跳过
    if (!text) {
      continue;
    }
    const expanded = expandHome(text);
    // 文件路径必须为绝对路径
    if (!expanded.startsWith('/')) {
      throw new HttpError(400, '文件路径必须是绝对路径（以 / 开头）');
    }
    const resolved = path.resolve(expanded);
    if (!out.includes(resolved)) {
      out.push(resolved);
    }
  }
  // 至少需要一个有效路径
  if (!out.length) {
    throw new HttpError(400, '文件路径必须是绝对路径（以 / 开头）');
  }
  return out;
};
// 备份根目录（位于持久化数据卷内统一 backups/tool-configs 子目录）
const backupRoot = (): string => paths.toolBackupsDir;

export interface ToolProfileDef {
  key: string;
  group: string;
  name: string;
  path: string;
  /** 该档案支持的全部候选路径（自动优先选取已存在的路径） */
  candidates: string[];
  syntax: string;
  hint: string;
}

// 内置档案种子定义：一个档案可声明多个候选路径，自动选用已存在的那个
interface BuiltinProfileSeed {
  /** 档案唯一键名 */
  key: string;
  /** 分组名称 */
  group: string;
  /** 展示名称 */
  name: string;
  /** 候选路径列表（支持 ~ 展开） */
  paths: string[];
  /** 语法类型 */
  syntax: string;
  /** 页面提示文本 */
  hint: string;
}

/** 将种子定义解析为包含实际选用路径的档案定义。
 * @param seed 内置档案种子定义
 * @returns 解析后的档案定义
 */
const materializeProfile = (seed: BuiltinProfileSeed): ToolProfileDef => {
  const candidates = seed.paths.map(expandHome);
  const picked = candidates.find((p) => fs.existsSync(p)) || candidates[0];
  return { key: seed.key, group: seed.group, name: seed.name, path: picked, candidates, syntax: seed.syntax, hint: seed.hint };
};

/** 读取 /data/tool-profiles.json 中用户自定义的工具档案定义并转换为种子列表。
 * @returns 外部扩展档案种子数组
 */
const readExternalProfileSeeds = (): BuiltinProfileSeed[] => {
  const file = externalProfilesFile();
  if (!fs.existsSync(file)) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rawList: unknown[] = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { profiles?: unknown }).profiles))
        ? ((parsed as { profiles: unknown[] }).profiles)
        : [];
    const out: BuiltinProfileSeed[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const obj = item as Record<string, unknown>;
      const key = typeof obj.key === 'string' ? obj.key.trim() : '';
      // 键名仅允许安全字符，避免与 custom: 前缀或非法路径冲突
      if (!key || !/^[a-zA-Z0-9_-]+$/.test(key)) {
        continue;
      }
      const rawPaths = Array.isArray(obj.paths)
        ? obj.paths.map((x) => String(x || '').trim()).filter(Boolean)
        : (typeof obj.path === 'string' && obj.path.trim() ? [obj.path.trim()] : []);
      // 候选路径展开 ~ 后必须全部为绝对路径，非法定义直接跳过
      const seedPaths: string[] = [];
      let pathsValid = rawPaths.length > 0;
      for (const rawPath of rawPaths) {
        const expanded = expandHome(rawPath);
        if (!expanded.startsWith('/')) {
          pathsValid = false;
          break;
        }
        seedPaths.push(path.resolve(expanded));
      }
      if (!pathsValid || !seedPaths.length) {
        console.warn(`[manager] 跳过无效的外部工具配置定义 ${key}: 路径必须为绝对路径`);
        continue;
      }
      out.push({
        key,
        group: typeof obj.group === 'string' && obj.group.trim() ? obj.group.trim() : '扩展',
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : key,
        paths: seedPaths,
        syntax: typeof obj.syntax === 'string' && obj.syntax.trim() ? obj.syntax.trim() : 'text',
        hint: typeof obj.hint === 'string' ? obj.hint : '',
      });
    }
    return out;
  } catch (e) {
    console.error('[manager] 读取工具配置扩展定义失败:', e instanceof Error ? e.message : String(e));
    return [];
  }
};

/** 构建内置工具配置档案列表。
 * @returns 内置档案定义数组
 */
const buildBuiltinProfiles = (): ToolProfileDef[] => {
  const pipPaths = ['~/.config/pip/pip.conf', '~/.pip/pip.conf'];
  // 环境变量指定的 pip 配置路径优先作为候选
  if (process.env.PIP_CONFIG_FILE) {
    pipPaths.unshift(process.env.PIP_CONFIG_FILE);
  }
  const seeds: BuiltinProfileSeed[] = [
    { key: 'maven-settings', group: 'Maven', name: 'Maven settings.xml', paths: ['~/.m2/settings.xml'], syntax: 'xml', hint: '配置 Maven 镜像仓库（如阿里云镜像）、代理与私服认证，保存前自动备份。' },
    { key: 'npm-user', group: 'npm', name: 'npm 用户配置 ~/.npmrc', paths: ['~/.npmrc'], syntax: 'ini', hint: '全局 npm/pnpm 默认配置（registry、代理、allow-scripts 等），键值对一行一项。' },
    { key: 'npm-work', group: 'npm', name: 'npm 项目配置 .npmrc', paths: [path.join(paths.workDir, '.npmrc')], syntax: 'ini', hint: '工作区项目级 .npmrc，优先于用户级配置。' },
    { key: 'ssh-config', group: 'SSH', name: 'SSH 客户端 config', paths: ['~/.ssh/config'], syntax: 'ssh', hint: '定义 SSH 主机别名 Host / HostName / User / Port / IdentityFile。' },
    { key: 'ssh-authorized', group: 'SSH', name: 'SSH 授权公钥 authorized_keys', paths: ['~/.ssh/authorized_keys'], syntax: 'lines', hint: 'authorized_keys 公钥列表（仅当自建 sshd 时用于登录鉴权；镜像默认只装 SSH 客户端，未运行 sshd）。' },
    { key: 'git-global', group: 'Git', name: 'Git 全局配置', paths: ['~/.gitconfig', '~/.config/git/config'], syntax: 'ini', hint: 'Git 全局 user.name、user.email、alias、core 等配置（保存时自动做语法校验）；同时兼容 ~/.config/git/config。' },
    { key: 'pip-conf', group: 'Python', name: 'pip 配置 pip.conf', paths: pipPaths, syntax: 'ini', hint: 'pip 用户级配置（[global] 下 index-url 等；自动识别 ~/.config/pip/pip.conf、~/.pip/pip.conf 及 PIP_CONFIG_FILE）。' },
    { key: 'docker-config', group: 'Docker', name: 'Docker 客户端 config.json', paths: ['~/.docker/config.json'], syntax: 'json', hint: 'Docker 客户端镜像仓库认证与代理配置（JSON 格式保存前自动校验）。' },
  ];
  // 合并 /data/tool-profiles.json 的自定义与覆盖定义，支持不改代码扩展新工具类型
  for (const ext of readExternalProfileSeeds()) {
    const idx = seeds.findIndex((s) => s.key === ext.key);
    if (idx >= 0) {
      seeds[idx] = ext;
    }
    else {
      seeds.push(ext);
    }
  }
  return seeds.map(materializeProfile);
};

const safeKeyDir = (key: string): string => key.replace(/[^a-zA-Z0-9_-]/g, '_');

export const resolveProfileKey = (key: string): { def: ToolProfileDef; isCustom: boolean } => {
  const found = buildBuiltinProfiles().find((p) => p.key === key);
  if (found) {
    return { def: found, isCustom: false };
  }
  if (key.startsWith('custom:')) {
    const id = key.slice('custom:'.length);
    const meta = getConfig().customConfigs.find((c) => c.id === id);
    if (meta) {
      // 自定义档案同样支持多候选路径，优先选用实际存在的文件
      const candidates = meta.candidatePaths && meta.candidatePaths.length
        ? meta.candidatePaths.map((p) => path.resolve(expandHome(p)))
        : [path.resolve(expandHome(meta.path))];
      const picked = candidates.find((p) => fs.existsSync(p)) || candidates[0];
      return {
        def: { key, group: '自定义', name: meta.name, path: picked, candidates, syntax: 'text', hint: meta.note || '用户登记的自定义配置文件' },
        isCustom: true,
      };
    }
  }
  throw new HttpError(404, `未知配置档案: ${key}`);
};

// 按文件路径与修改时间缓存公钥指纹，避免每次读取档案重复 spawn ssh-keygen
const fingerprintCache = new Map<string, { mtimeMs: number; size: number; fingerprint: string }>();
const readPubKeyFingerprint = (pubPath: string, st: fs.Stats): string => {
  const cached = fingerprintCache.get(pubPath);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
    return cached.fingerprint;
  }
  const fp = spawnSync('ssh-keygen', ['-lf', pubPath], { encoding: 'utf8', timeout: 5000 });
  const fingerprint = fp.status === 0 ? (fp.stdout || '').trim() : '';
  fingerprintCache.set(pubPath, { mtimeMs: st.mtimeMs, size: st.size, fingerprint });
  return fingerprint;
};

export const readToolProfile = (key: string): Record<string, unknown> => {
  const { def } = resolveProfileKey(key);
  let exists = false;
  let st: fs.Stats | null = null;
  try {
    st = fs.statSync(def.path);
    exists = true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw e;
    }
  }
  let content = '';
  if (exists && st) {
    if (!st.isFile()) {
      throw new HttpError(400, '配置路径不是普通文件，无法读取');
    }
    if (st.size > MAX_PROFILE_BYTES) {
      throw new HttpError(400, '配置文件超过 5MB 限制，无法读取');
    }
    content = fs.readFileSync(def.path, 'utf8');
  }
  const extra: Record<string, unknown> = {};

  // SSH 目录类档案额外附带密钥文件列表、公钥指纹和 authorized_keys 行列表
  if (key === 'ssh-config' || key === 'ssh-authorized') {
    const sshDir = path.join(userHome(), '.ssh');
    const pubKeys: { file: string; publicKey: string; fingerprint: string; privateExists: boolean }[] = [];
    if (fs.existsSync(sshDir)) {
      for (const f of fs.readdirSync(sshDir).filter((n) => n.endsWith('.pub'))) {
        const pubPath = path.join(sshDir, f);
        let text = '';
        let pubStat: fs.Stats | null = null;
        try {
          pubStat = fs.statSync(pubPath);
          text = fs.readFileSync(pubPath, 'utf8').trim();
        } catch {
          continue;
        }
        if (!pubStat || !pubStat.isFile()) {
          continue;
        }
        const fp = readPubKeyFingerprint(pubPath, pubStat);
        const privPath = pubPath.slice(0, -4);
        pubKeys.push({ file: f, publicKey: text, fingerprint: fp, privateExists: fs.existsSync(privPath) });
      }
    }
    extra.sshPublicKeys = pubKeys;
    extra.authorizedLines = content.split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  }

  return {
    key: def.key,
    group: def.group,
    name: def.name,
    path: def.path,
    candidates: def.candidates,
    syntax: def.syntax,
    hint: def.hint,
    exists,
    size: st ? st.size : 0,
    mtime: st ? st.mtime.toISOString() : null,
    content,
    ...extra,
  };
};

const backupBeforeWrite = (key: string, filePath: string): string => {
  if (!fs.existsSync(filePath)) {
    return '';
  }
  const dir = path.join(backupRoot(), safeKeyDir(key));
  fs.mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 5);
  const fileName = `${ts}.bak`;
  fs.copyFileSync(filePath, path.join(dir, fileName));
  // 超量裁剪只保留最近 MAX_BACKUPS_PER_KEY 份备份
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.bak')).sort();
  while (files.length > MAX_BACKUPS_PER_KEY) {
    const oldest = files.shift()!;
    try { fs.rmSync(path.join(dir, oldest), { force: true }); } catch { }
  }
  return fileName;
};

const preValidateContent = (def: ToolProfileDef, content: string): void => {
  if (Buffer.byteLength(content, 'utf8') > MAX_PROFILE_BYTES) {
    throw new HttpError(400, '配置内容超过 5MB 限制');
  }
  // Git 配置先用 git config 对临时文件做真实语法校验，非法格式拒绝写入
  if (def.key === 'git-global' && content.trim()) {
    const tmp = path.join(os.tmpdir(), `gitconfig-check-${Date.now()}-${Math.random().toString(36).slice(2, 5)}.ini`);
    try {
      fs.writeFileSync(tmp, content, 'utf8');
      const r = spawnSync('git', ['config', '--file', tmp, '--list'], { encoding: 'utf8', timeout: 5000 });
      if (r.error) {
        throw new HttpError(500, `无法执行 git 校验配置语法: ${r.error.message}`);
      }
      if (r.status !== 0) {
        throw new HttpError(400, `Git 配置语法错误: ${(r.stderr || '').trim().slice(0, 200)}`);
      }
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  // JSON 类型配置保存前做 JSON.parse 校验
  if (def.syntax === 'json' && content.trim()) {
    try { JSON.parse(content); } catch (e: unknown) { throw new HttpError(400, `JSON 格式错误: ${e instanceof Error ? e.message : String(e)}`); }
  }
};

export const saveToolProfile = (key: string, content: string): Record<string, unknown> => {
  const { def } = resolveProfileKey(key);
  preValidateContent(def, content);
  const backup = backupBeforeWrite(key, def.path);
  // 目标是软链时写入其真实目标，避免原子 rename 覆盖软链本身导致 /root 持久化链接失效
  let writePath = def.path;
  try {
    if (fs.lstatSync(def.path).isSymbolicLink()) {
      writePath = path.resolve(path.dirname(def.path), fs.readlinkSync(def.path));
    }
  } catch { }
  fs.mkdirSync(path.dirname(writePath), { recursive: true });
  // 先写同目录临时文件再原子替换，避免写一半损坏
  const tmpFile = `${writePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpFile, content, 'utf8');
  fs.renameSync(tmpFile, writePath);

    // SSH 目录与私钥严格设置权限位，避免 ssh 客户端拒绝使用
    if (def.path.includes('/.ssh/')) {
      // 配置目录仅允许属主访问
      try { fs.chmodSync(path.dirname(writePath), 0o700); } catch { }
      // 配置与密钥文件统一收紧为仅属主可读写
      try { fs.chmodSync(writePath, 0o600); } catch { }
      if (writePath !== def.path) {
        try { fs.chmodSync(def.path, 0o600); } catch { }
      }
    }
  return { path: def.path, backup, size: Buffer.byteLength(content, 'utf8') };
};

export const listProfileBackups = (key: string): { fileName: string; size: number; createdAt: string }[] => {
  resolveProfileKey(key);
  const dir = path.join(backupRoot(), safeKeyDir(key));
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.bak'))
    .map((fileName) => {
      const st = fs.statSync(path.join(dir, fileName));
      return { fileName, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.fileName.localeCompare(a.fileName));
};

export const restoreProfileBackup = (key: string, fileName: string): { ok: boolean } => {
  resolveProfileKey(key);
  if (path.basename(fileName) !== fileName || !fileName.endsWith('.bak')) {
    throw new HttpError(400, '非法备份文件名');
  }
  const src = path.join(backupRoot(), safeKeyDir(key), fileName);
  if (!fs.existsSync(src)) {
    throw new HttpError(404, '备份文件不存在');
  }
  const content = fs.readFileSync(src, 'utf8');
  saveToolProfile(key, content);
  return { ok: true };
};

export const deleteProfileBackup = (key: string, fileName: string): void => {
  resolveProfileKey(key);
  if (path.basename(fileName) !== fileName) {
    throw new HttpError(400, '非法备份文件名');
  }
  fs.rmSync(path.join(backupRoot(), safeKeyDir(key), fileName), { force: true });
};

export const generateSshKeyPair = (comment?: string): Record<string, unknown> => {
  const sshDir = path.join(userHome(), '.ssh');
  fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
  const baseName = 'id_ed25519';
  let targetPriv = path.join(sshDir, baseName);
  if (fs.existsSync(targetPriv) || fs.existsSync(`${targetPriv}.pub`)) {
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    targetPriv = path.join(sshDir, `${baseName}-${suffix}`);
  }
  const pubFile = `${targetPriv}.pub`;
  const safeComment = String(comment || `dsh-admin-${Date.now()}`).replace(/[\r\n]/g, ' ').slice(0, 100);
  const r = spawnSync('ssh-keygen', ['-t', 'ed25519', '-f', targetPriv, '-N', '', '-C', safeComment], { encoding: 'utf8', timeout: 15000 });
  if (r.error) {
    throw new HttpError(500, `ssh-keygen 执行失败: ${r.error.message}`);
  }
  if (r.status !== 0) {
    throw new HttpError(500, `ssh-keygen 执行失败: ${r.stderr || r.stdout}`);
  }
  try { fs.chmodSync(targetPriv, 0o600); fs.chmodSync(pubFile, 0o644); } catch { }
  const publicKey = fs.readFileSync(pubFile, 'utf8').trim();
  const fp = spawnSync('ssh-keygen', ['-lf', pubFile], { encoding: 'utf8', timeout: 5000 });
  return { file: path.basename(pubFile), privateFile: path.basename(targetPriv), publicKey, fingerprint: (fp.stdout || '').trim() };
};

// 校验公钥行结构：算法白名单、标准 base64 与 SSH 线协议字段完整性
const isValidPublicKeyLine = (line: string): boolean => {
  if (!line || line.length > 16384) {
    return false;
  }
  const m = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))\s+([A-Za-z0-9+/]+={0,2})(?:\s+[^\r\n]*)?$/.exec(line);
  if (!m) {
    return false;
  }
  const algo = m[1];
  const b64 = m[2];
  if (b64.length % 4 !== 0) {
    return false;
  }
  const blob = Buffer.from(b64, 'base64');
  if (!blob.length || blob.toString('base64') !== b64) {
    return false;
  }
  let offset = 0;
  const readField = (): Buffer | null => {
    if (offset + 4 > blob.length) {
      return null;
    }
    const len = blob.readUInt32BE(offset);
    offset += 4;
    if (len <= 0 || offset + len > blob.length) {
      return null;
    }
    const buf = blob.subarray(offset, offset + len);
    offset += len;
    return buf;
  };
  const algoField = readField();
  if (!algoField || algoField.toString('utf8') !== algo) {
    return false;
  }
  const fields: Buffer[] = [];
  while (offset < blob.length) {
    const field = readField();
    if (!field) {
      return false;
    }
    fields.push(field);
  }
  if (!fields.length || !fields.some((f) => f.some((b) => b !== 0))) {
    return false;
  }
  if (algo === 'ssh-ed25519') {
    return fields.length === 1 && fields[0].length === 32;
  }
  if (algo === 'ssh-rsa') {
    return fields.length === 2 && fields[0].length >= 1 && fields[0].length <= 8 && fields[1].length >= 128;
  }
  const curve = algo.replace('ecdsa-sha2-', '');
  return fields.length === 2 && fields[0].toString('utf8') === curve && fields[1].length >= 64;
};

export const addAuthorizedPublicKey = (publicKey: string): void => {
  const line = String(publicKey || '').trim().split('\n')[0].trim();
  if (!isValidPublicKeyLine(line)) {
    throw new HttpError(400, '公钥格式不正确：需为合法的 ssh-ed25519 / ssh-rsa / ecdsa-sha2-nistp256|384|521 公钥');
  }
  const akFile = path.join(userHome(), '.ssh', 'authorized_keys');
  // 读取现有授权公钥内容，文件不存在时按空处理
  const cur = fs.existsSync(akFile) ? fs.readFileSync(akFile, 'utf8') : '';
  const lines = cur.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.includes(line)) {
    lines.push(line);
  }
  saveToolProfile('ssh-authorized', lines.join('\n') + '\n');
};

export const removeAuthorizedPublicKey = (index: number): void => {
  const akFile = path.join(userHome(), '.ssh', 'authorized_keys');
  // 读取现有授权公钥内容，文件不存在时按空处理
  const cur = fs.existsSync(akFile) ? fs.readFileSync(akFile, 'utf8') : '';
  const rawLines = cur.split('\n');
  const nonEmpty: number[] = [];
  rawLines.forEach((l, i) => { if (l.trim() && !l.trim().startsWith('#')) {
    nonEmpty.push(i);
  } });
  if (!Number.isInteger(index) || index < 0 || index >= nonEmpty.length) {
    throw new HttpError(400, '公钥序号越界');
  }
  rawLines.splice(nonEmpty[index], 1);
  saveToolProfile('ssh-authorized', rawLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n');
};

export const listBuiltinProfiles = (): Record<string, unknown>[] => {
  return buildBuiltinProfiles().map((def) => {
    const exists = fs.existsSync(def.path);
    const st = exists ? fs.statSync(def.path) : null;
    return { ...def, exists, size: st ? st.size : 0, mtime: st ? st.mtime.toISOString() : null };
  });
};

export const listCustomProfiles = (): Record<string, unknown>[] => {
  return getConfig().customConfigs.map((c) => {
    const candidates = c.candidatePaths && c.candidatePaths.length ? c.candidatePaths.map((p) => path.resolve(expandHome(p))) : [c.path];
    const picked = candidates.find((p) => fs.existsSync(p)) || candidates[0];
    const exists = fs.existsSync(picked);
    const st = exists ? fs.statSync(picked) : null;
    return { ...c, key: `custom:${c.id}`, path: picked, candidates, exists, size: st ? st.size : 0, mtime: st ? st.mtime.toISOString() : null };
  });
};

export const createCustomProfile = (input: { name: string; path?: string; paths?: string[]; note?: string }): CustomConfigMeta => {
  const paths = normalizeCustomPaths(String(input.path || ''), input.paths);
  const cleanPath = paths[0];
  const cleanName = String(input.name || '').trim() || path.basename(cleanPath);
  const meta: CustomConfigMeta = {
    id: `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: cleanName,
    path: cleanPath,
    candidatePaths: paths.length > 1 ? paths : undefined,
    note: String(input.note || ''),
    createdAt: new Date().toISOString(),
  };
  updateConfig((c) => { c.customConfigs.push(meta); });
  return meta;
};

export const updateCustomProfile = (id: string, patch: Partial<Pick<CustomConfigMeta, 'name' | 'path' | 'note'>> & { paths?: string[] }): void => {
  updateConfig((c) => {
    const item = c.customConfigs.find((x) => x.id === id);
    if (!item) {
      throw new HttpError(404, '自定义配置项不存在');
    }
    if (patch.name !== undefined) {
      item.name = String(patch.name).trim() || item.name;
    }
    if (patch.note !== undefined) {
      item.note = String(patch.note);
    }
    // 候选路径或单路径更新时重新规范化
    if (patch.paths !== undefined || patch.path !== undefined) {
      const paths = normalizeCustomPaths(patch.path !== undefined ? String(patch.path) : item.path, patch.paths);
      item.path = paths[0];
      if (paths.length > 1) {
        item.candidatePaths = paths;
      }
      else {
        delete item.candidatePaths;
      }
    }
  });
};

export const deleteCustomProfile = (id: string): void => {
  const meta = getConfig().customConfigs.find((x) => x.id === id);
  if (!meta) {
    return;
  }
  updateConfig((c) => { c.customConfigs = c.customConfigs.filter((x) => x.id !== id); });
};
