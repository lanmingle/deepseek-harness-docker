// 提供 Maven、npm、SSH、Git、pip、Docker 等本地工具默认配置的 CRUD、备份恢复与 SSH 密钥管理
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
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
// 返回当前运行用户主目录，默认容器内为 /root
/** userHome 函数的业务处理逻辑。
 * @returns 用户主目录路径
 */
const userHome = (): string => process.env.HOME || '/root';
/** 展开路径开头的 ~ 为主目录。
 * @param p 原始路径
 * @returns 展开后的绝对路径或原路径
 */
const expandHome = (p: string): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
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
  // 局部变量 rawList 用于当前步骤处理
  const rawList = Array.isArray(inputPaths) && inputPaths.length ? inputPaths : (inputPath ? [inputPath] : []);
  // 局部变量 out 用于当前步骤处理
  const out: string[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const raw of rawList) {
    // 局部变量 text 用于当前步骤处理
    const text = String(raw || '').trim();
    // 空项跳过
    // 控制分支处理说明
    /** if  字段配置 */
    if (!text) {
      continue;
    }
    // 局部变量 expanded 用于当前步骤处理
    const expanded = expandHome(text);
    // 文件路径必须为绝对路径
    // 控制分支处理说明
    /** if  字段配置 */
    if (!expanded.startsWith('/')) {
      throw new HttpError(400, '文件路径必须是绝对路径（以 / 开头）');
    }
    // 局部变量 resolved 用于当前步骤处理
    const resolved = path.resolve(expanded);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!out.includes(resolved)) {
      out.push(resolved);
    }
  }
  // 至少需要一个有效路径
  // 控制分支处理说明
  /** if  字段配置 */
  if (!out.length) {
    throw new HttpError(400, '文件路径必须是绝对路径（以 / 开头）');
  }
  return out;
};
// 备份根目录（位于持久化数据卷内统一 backups/tool-configs 子目录）
/** backupRoot 函数的业务处理逻辑。
 * @returns 处理结果
 */
const backupRoot = (): string => paths.toolBackupsDir;

/** handle 函数的业务处理逻辑。
 */
export interface ToolProfileDef {
  /** handle 函数的业务处理逻辑。
   */
  key: string;
  /** handle 函数的业务处理逻辑。
   */
  group: string;
  /** handle 函数的业务处理逻辑。
   */
  name: string;
  /** handle 函数的业务处理逻辑。
   */
  path: string;
  /** 该档案支持的全部候选路径（自动优先选取已存在的路径） */
  candidates: string[];
  /** handle 函数的业务处理逻辑。
   */
  syntax: string;
  /** handle 函数的业务处理逻辑。
   */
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
  // 局部变量 candidates 用于当前步骤处理
  const candidates = seed.paths.map(expandHome);
  // 局部变量 picked 用于当前步骤处理
  const picked = candidates.find((p) => fs.existsSync(p)) || candidates[0];
  return { key: seed.key, group: seed.group, name: seed.name, path: picked, candidates, syntax: seed.syntax, hint: seed.hint };
};

/** 读取 /data/tool-profiles.json 中用户自定义的工具档案定义并转换为种子列表。
 * @returns 外部扩展档案种子数组
 */
const readExternalProfileSeeds = (): BuiltinProfileSeed[] => {
  // 局部变量 file 用于当前步骤处理
  const file = externalProfilesFile();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(file)) {
    return [];
  }
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 parsed 用于当前步骤处理
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    // 局部变量 rawList 用于当前步骤处理
    const rawList: unknown[] = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { profiles?: unknown }).profiles))
        ? ((parsed as { profiles: unknown[] }).profiles)
        : [];
    // 局部变量 out 用于当前步骤处理
    const out: BuiltinProfileSeed[] = [];
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const item of rawList) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!item || typeof item !== 'object') {
        continue;
      }
      // 局部变量 obj 用于当前步骤处理
      const obj = item as Record<string, unknown>;
      // 局部变量 key 用于当前步骤处理
      const key = typeof obj.key === 'string' ? obj.key.trim() : '';
      // 键名仅允许安全字符，避免与 custom: 前缀或非法路径冲突
      // 控制分支处理说明
      /** if  字段配置 */
      if (!key || !/^[a-zA-Z0-9_-]+$/.test(key)) {
        continue;
      }
      // 局部变量 seedPaths 用于当前步骤处理
      const seedPaths = Array.isArray(obj.paths)
        ? obj.paths.map((x) => String(x || '').trim()).filter(Boolean)
        : (typeof obj.path === 'string' && obj.path.trim() ? [obj.path.trim()] : []);
      // 无有效路径的定义跳过
      // 控制分支处理说明
      /** if  字段配置 */
      if (!seedPaths.length) {
        continue;
      }
      out.push({
        key,
        // 配置对象字段项
        /** group 字段配置 */
        group: typeof obj.group === 'string' && obj.group.trim() ? obj.group.trim() : '扩展',
        // 配置对象字段项
        /** name 字段配置 */
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : key,
        // 配置对象字段项
        /** paths 字段配置 */
        paths: seedPaths,
        // 配置对象字段项
        /** syntax 字段配置 */
        syntax: typeof obj.syntax === 'string' && obj.syntax.trim() ? obj.syntax.trim() : 'text',
        // 配置对象字段项
        /** hint 字段配置 */
        hint: typeof obj.hint === 'string' ? obj.hint : '',
      });
    }
    return out;
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    console.error('[manager] 读取工具配置扩展定义失败:', e instanceof Error ? e.message : String(e));
    return [];
  }
};

/** 构建内置工具配置档案列表。
 * @returns 内置档案定义数组
 */
const buildBuiltinProfiles = (): ToolProfileDef[] => {
  // 局部变量 pipPaths 用于当前步骤处理
  const pipPaths = ['~/.config/pip/pip.conf', '~/.pip/pip.conf'];
  // 环境变量指定的 pip 配置路径优先作为候选
  // 控制分支处理说明
  /** if  字段配置 */
  if (process.env.PIP_CONFIG_FILE) {
    pipPaths.unshift(process.env.PIP_CONFIG_FILE);
  }
  // 局部变量 seeds 用于当前步骤处理
  const seeds: BuiltinProfileSeed[] = [
    { key: 'maven-settings', group: 'Maven', name: 'Maven settings.xml', paths: ['~/.m2/settings.xml'], syntax: 'xml', hint: '配置 Maven 镜像仓库（如阿里云镜像）、代理与私服认证，保存前自动备份。' },
    { key: 'npm-user', group: 'npm', name: 'npm 用户配置 ~/.npmrc', paths: ['~/.npmrc'], syntax: 'ini', hint: '全局 npm/pnpm 默认配置（registry、代理、allow-scripts 等），键值对一行一项。' },
    { key: 'npm-work', group: 'npm', name: 'npm 项目配置 /work/.npmrc', paths: ['/work/.npmrc'], syntax: 'ini', hint: '工作区项目级 .npmrc，优先于用户级配置。' },
    { key: 'ssh-config', group: 'SSH', name: 'SSH 客户端 config', paths: ['~/.ssh/config'], syntax: 'ssh', hint: '定义 SSH 主机别名 Host / HostName / User / Port / IdentityFile。' },
    { key: 'ssh-authorized', group: 'SSH', name: 'SSH 授权公钥 authorized_keys', paths: ['~/.ssh/authorized_keys'], syntax: 'lines', hint: '允许登录容器的公钥列表，每行一把公钥。' },
    { key: 'git-global', group: 'Git', name: 'Git 全局配置', paths: ['~/.gitconfig', '~/.config/git/config'], syntax: 'ini', hint: 'Git 全局 user.name、user.email、alias、core 等配置（保存时自动做语法校验）；同时兼容 ~/.config/git/config。' },
    { key: 'pip-conf', group: 'Python', name: 'pip 配置 pip.conf', paths: pipPaths, syntax: 'ini', hint: 'pip 用户级配置（[global] 下 index-url 等；自动识别 ~/.config/pip/pip.conf、~/.pip/pip.conf 及 PIP_CONFIG_FILE）。' },
    { key: 'docker-config', group: 'Docker', name: 'Docker 客户端 config.json', paths: ['~/.docker/config.json'], syntax: 'json', hint: 'Docker 客户端镜像仓库认证与代理配置（JSON 格式保存前自动校验）。' },
  ];
  // 合并 /data/tool-profiles.json 的自定义与覆盖定义，支持不改代码扩展新工具类型
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const ext of readExternalProfileSeeds()) {
    // 局部变量 idx 用于当前步骤处理
    const idx = seeds.findIndex((s) => s.key === ext.key);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (idx >= 0) {
      seeds[idx] = ext;
    }
    else {
      seeds.push(ext);
    }
  }
  return seeds.map(materializeProfile);
};

/** safeKeyDir 处理逻辑。
 * @param key 键名标识
 * @returns 处理结果
 */
const safeKeyDir = (key: string): string => key.replace(/[^a-zA-Z0-9_-]/g, '_');

/** resolveProfileKey 处理逻辑。
 * @param key 键名标识
 */
export const resolveProfileKey = (key: string): { def: ToolProfileDef; isCustom: boolean } => {
  // 局部变量 found 用于当前步骤处理
  const found = buildBuiltinProfiles().find((p) => p.key === key);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (found) {
    return { def: found, isCustom: false };
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (key.startsWith('custom:')) {
    // 唯一标识字符串，供后续处理使用
    const id = key.slice('custom:'.length);
    // 元数据信息对象，供后续处理使用
    const meta = getConfig().customConfigs.find((c) => c.id === id);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (meta) {
      // 自定义档案同样支持多候选路径，优先选用实际存在的文件
      // 局部变量 candidates 用于当前步骤处理
      const candidates = meta.candidatePaths && meta.candidatePaths.length
        ? meta.candidatePaths.map((p) => path.resolve(expandHome(p)))
        : [path.resolve(expandHome(meta.path))];
      // 局部变量 picked 用于当前步骤处理
      const picked = candidates.find((p) => fs.existsSync(p)) || candidates[0];
      return {
        // 配置对象字段项
        /** def 字段配置 */
        def: { key, group: '自定义', name: meta.name, path: picked, candidates, syntax: 'text', hint: meta.note || '用户登记的自定义配置文件' },
        // 配置对象字段项
        /** isCustom 字段配置 */
        isCustom: true,
      };
    }
  }
  throw new HttpError(404, `未知配置档案: ${key}`);
};

/** readToolProfile 处理逻辑。
 * @param key 键名标识
 * @returns 处理结果
 */
export const readToolProfile = (key: string): Record<string, unknown> => {
  // 待处理的值，供后续处理使用
  const { def } = resolveProfileKey(key);
  // 局部变量 exists 用于当前步骤处理
  const exists = fs.existsSync(def.path);
  // 局部变量 content 用于当前步骤处理
  const content = exists ? fs.readFileSync(def.path, 'utf8') : '';
  // 文件或进程状态信息，供后续处理使用
  const st = exists ? fs.statSync(def.path) : null;
  // 局部变量 extra 用于当前步骤处理
  const extra: Record<string, unknown> = {};

  // SSH 目录类档案额外附带密钥文件列表、公钥指纹和 authorized_keys 行列表
  // 控制分支处理说明
  /** if  字段配置 */
  if (key === 'ssh-config' || key === 'ssh-authorized') {
    // 局部变量 sshDir 用于当前步骤处理
    const sshDir = path.join(userHome(), '.ssh');
    // 局部变量 pubKeys 用于当前步骤处理
    const pubKeys: { file: string; publicKey: string; fingerprint: string; privateExists: boolean }[] = [];
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(sshDir)) {
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const f of fs.readdirSync(sshDir).filter((n) => n.endsWith('.pub'))) {
        // 局部变量 pubPath 用于当前步骤处理
        const pubPath = path.join(sshDir, f);
        // 文本内容字符串，供后续处理使用
        const text = fs.readFileSync(pubPath, 'utf8').trim();
        // 局部变量 fp 用于当前步骤处理
        const fp = spawnSync('ssh-keygen', ['-lf', pubPath], { encoding: 'utf8', timeout: 5000 });
        // 局部变量 privPath 用于当前步骤处理
        const privPath = pubPath.slice(0, -4);
        pubKeys.push({ file: f, publicKey: text, fingerprint: (fp.stdout || '').trim(), privateExists: fs.existsSync(privPath) });
      }
    }
    extra.sshPublicKeys = pubKeys;
    extra.authorizedLines = content.split('\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  }

  return {
    // 配置对象字段项
    /** key 字段配置 */
    key: def.key,
    // 配置对象字段项
    /** group 字段配置 */
    group: def.group,
    // 配置对象字段项
    /** name 字段配置 */
    name: def.name,
    // 配置对象字段项
    /** path 字段配置 */
    path: def.path,
    // 配置对象字段项
    /** candidates 字段配置 */
    candidates: def.candidates,
    // 配置对象字段项
    /** syntax 字段配置 */
    syntax: def.syntax,
    // 配置对象字段项
    /** hint 字段配置 */
    hint: def.hint,
    exists,
    // 配置对象字段项
    /** size 字段配置 */
    size: st ? st.size : 0,
    // 配置对象字段项
    /** mtime 字段配置 */
    mtime: st ? st.mtime.toISOString() : null,
    content,
    ...extra,
  };
};

/** backupBeforeWrite 处理逻辑。
 * @param key 键名标识
 * @param filePath 文件绝对路径
 * @returns 处理结果
 */
const backupBeforeWrite = (key: string, filePath: string): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(filePath)) {
    return '';
  }
  // 目录完整路径，供后续处理使用
  const dir = path.join(backupRoot(), safeKeyDir(key));
  fs.mkdirSync(dir, { recursive: true });
  // 局部变量 ts 用于当前步骤处理
  const ts = new Date().toISOString().replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 5);
  // 局部变量 fileName 用于当前步骤处理
  const fileName = `${ts}.bak`;
  fs.copyFileSync(filePath, path.join(dir, fileName));
  // 超量裁剪只保留最近 MAX_BACKUPS_PER_KEY 份备份
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.bak')).sort();
  // 条件满足时执行对应分支处理
  /** while  字段配置 */
  while (files.length > MAX_BACKUPS_PER_KEY) {
    // 局部变量 oldest 用于当前步骤处理
    const oldest = files.shift()!;
    // 尝试执行下方操作，异常时交由捕获块处理
    try { fs.rmSync(path.join(dir, oldest), { force: true }); } catch { }
  }
  return fileName;
};

/** preValidateContent 处理逻辑。
 * @param def def 入参
 * @param content 文本内容
 */
const preValidateContent = (def: ToolProfileDef, content: string): void => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (content.length > 5 * 1024 * 1024) {
    throw new HttpError(400, '配置内容超过 5MB 限制');
  }
  // Git 配置先用 git config 对临时文件做真实语法校验，非法格式拒绝写入
  // 控制分支处理说明
  /** if  字段配置 */
  if (def.key === 'git-global' && content.trim()) {
    // 局部变量 tmp 用于当前步骤处理
    const tmp = path.join('/tmp', `gitconfig-check-${Date.now()}-${Math.random().toString(36).slice(2, 5)}.ini`);
    fs.writeFileSync(tmp, content, 'utf8');
    // 调用返回的结果对象，供后续处理使用
    const r = spawnSync('git', ['config', '--file', tmp, '--list'], { encoding: 'utf8', timeout: 5000 });
    fs.rmSync(tmp, { force: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (r.status !== 0) {
      throw new HttpError(400, `Git 配置语法错误: ${(r.stderr || '').trim().slice(0, 200)}`);
    }
  }
  // JSON 类型配置保存前做 JSON.parse 校验
  // 控制分支处理说明
  /** if  字段配置 */
  if (def.syntax === 'json' && content.trim()) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { JSON.parse(content); } catch (e: unknown) { throw new HttpError(400, `JSON 格式错误: ${e instanceof Error ? e.message : String(e)}`); }
  }
};

/** saveToolProfile 处理逻辑。
 * @param key 键名标识
 * @param content 文本内容
 * @returns 处理结果
 */
export const saveToolProfile = (key: string, content: string): Record<string, unknown> => {
  // 待处理的值，供后续处理使用
  const { def } = resolveProfileKey(key);
  /** preValidateContent 字段配置 */
  preValidateContent(def, content);
  // 局部变量 backup 用于当前步骤处理
  const backup = backupBeforeWrite(key, def.path);
  // 目标是软链时写入其真实目标，避免原子 rename 覆盖软链本身导致 /root 持久化链接失效
  // 局部变量 writePath 用于当前步骤处理
  let writePath = def.path;
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.lstatSync(def.path).isSymbolicLink()) {
      writePath = path.resolve(path.dirname(def.path), fs.readlinkSync(def.path));
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
  fs.mkdirSync(path.dirname(writePath), { recursive: true });
  // 先写同目录临时文件再原子替换，避免写一半损坏
  // 局部变量 tmpFile 用于当前步骤处理
  const tmpFile = `${writePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpFile, content, 'utf8');
  fs.renameSync(tmpFile, writePath);

  // SSH 目录与私钥严格设置权限位，避免 ssh 客户端拒绝使用
  // 控制分支处理说明
  /** if  字段配置 */
  if (def.path.includes('/.ssh/')) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { fs.chmodSync(path.dirname(def.path), 0o700); } catch { }
    // 尝试执行下方操作，异常时交由捕获块处理
    try { fs.chmodSync(def.path, key === 'ssh-authorized' || key === 'ssh-config' ? 0o600 : 0o600); } catch { }
  }
  return { path: def.path, backup, size: Buffer.byteLength(content, 'utf8') };
};

/** listProfileBackups 处理逻辑。
 * @param key 键名标识
 */
export const listProfileBackups = (key: string): { fileName: string; size: number; createdAt: string }[] => {
  /** resolveProfileKey 字段配置 */
  resolveProfileKey(key);
  // 目录完整路径，供后续处理使用
  const dir = path.join(backupRoot(), safeKeyDir(key));
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.bak'))
    .map((fileName) => {
      // 文件或进程状态信息，供后续处理使用
      const st = fs.statSync(path.join(dir, fileName));
      return { fileName, size: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.fileName.localeCompare(a.fileName));
};

/** restoreProfileBackup 处理逻辑。
 * @param key 键名标识
 * @param fileName fileName 入参
 */
export const restoreProfileBackup = (key: string, fileName: string): { ok: boolean } => {
  // 待处理的值，供后续处理使用
  const { def } = resolveProfileKey(key);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (path.basename(fileName) !== fileName || !fileName.endsWith('.bak')) {
    throw new HttpError(400, '非法备份文件名');
  }
  // 源路径或源对象，供后续处理使用
  const src = path.join(backupRoot(), safeKeyDir(key), fileName);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(src)) {
    throw new HttpError(404, '备份文件不存在');
  }
  // 局部变量 content 用于当前步骤处理
  const content = fs.readFileSync(src, 'utf8');
  /** saveToolProfile 字段配置 */
  saveToolProfile(key, content);
  return { ok: true };
};

/** deleteProfileBackup 处理逻辑。
 * @param key 键名标识
 * @param fileName fileName 入参
 */
export const deleteProfileBackup = (key: string, fileName: string): void => {
  /** resolveProfileKey 字段配置 */
  resolveProfileKey(key);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (path.basename(fileName) !== fileName) {
    throw new HttpError(400, '非法备份文件名');
  }
  fs.rmSync(path.join(backupRoot(), safeKeyDir(key), fileName), { force: true });
};

/** generateSshKeyPair 处理逻辑。
 * @param comment comment 入参
 * @returns 处理结果
 */
export const generateSshKeyPair = (comment?: string): Record<string, unknown> => {
  // 局部变量 sshDir 用于当前步骤处理
  const sshDir = path.join(userHome(), '.ssh');
  fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
  // 局部变量 baseName 用于当前步骤处理
  const baseName = 'id_ed25519';
  // 局部变量 targetPriv 用于当前步骤处理
  let targetPriv = path.join(sshDir, baseName);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (fs.existsSync(targetPriv) || fs.existsSync(`${targetPriv}.pub`)) {
    // 局部变量 suffix 用于当前步骤处理
    const suffix = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
    targetPriv = path.join(sshDir, `${baseName}-${suffix}`);
  }
  // 局部变量 pubFile 用于当前步骤处理
  const pubFile = `${targetPriv}.pub`;
  // 局部变量 safeComment 用于当前步骤处理
  const safeComment = String(comment || `dsh-admin-${Date.now()}`).replace(/[\r\n]/g, ' ').slice(0, 100);
  // 调用返回的结果对象，供后续处理使用
  const r = spawnSync('ssh-keygen', ['-t', 'ed25519', '-f', targetPriv, '-N', '', '-C', safeComment], { encoding: 'utf8', timeout: 15000 });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (r.status !== 0) {
    throw new HttpError(500, `ssh-keygen 执行失败: ${r.stderr || r.stdout}`);
  }
  // 尝试执行下方操作，异常时交由捕获块处理
  try { fs.chmodSync(targetPriv, 0o600); fs.chmodSync(pubFile, 0o644); } catch { }
  // 局部变量 publicKey 用于当前步骤处理
  const publicKey = fs.readFileSync(pubFile, 'utf8').trim();
  // 局部变量 fp 用于当前步骤处理
  const fp = spawnSync('ssh-keygen', ['-lf', pubFile], { encoding: 'utf8', timeout: 5000 });
  return { file: path.basename(pubFile), privateFile: path.basename(targetPriv), publicKey, fingerprint: (fp.stdout || '').trim() };
};

/** addAuthorizedPublicKey 处理逻辑。
 * @param publicKey publicKey 入参
 */
export const addAuthorizedPublicKey = (publicKey: string): void => {
  // 局部变量 line 用于当前步骤处理
  const line = String(publicKey || '').trim().split('\n')[0].trim();
  // 公钥前缀必须属于合法算法标识且含非空密钥体
  // 控制分支处理说明
  /** if  字段配置 */
  if (!/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+)\s+[A-Za-z0-9+/=]+/.test(line)) {
    throw new HttpError(400, '公钥格式不正确，应以 ssh-ed25519 / ssh-rsa / ecdsa-sha2-... 开头');
  }
  // 局部变量 cur 用于当前步骤处理
  const akFile = path.join(userHome(), '.ssh', 'authorized_keys');
  // 读取现有授权公钥内容，文件不存在时按空处理
  // 局部变量 cur 用于当前步骤处理
  const cur = fs.existsSync(akFile) ? fs.readFileSync(akFile, 'utf8') : '';
  // 文本按行拆分后的数组，供后续处理使用
  const lines = cur.split('\n').filter((l) => l.trim());
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!lines.includes(line)) {
    lines.push(line);
  }
  /** saveToolProfile 字段配置 */
  saveToolProfile('ssh-authorized', lines.join('\n') + '\n');
};

/** removeAuthorizedPublicKey 处理逻辑。
 * @param index index 入参
 */
export const removeAuthorizedPublicKey = (index: number): void => {
  // 局部变量 cur 用于当前步骤处理
  const akFile = path.join(userHome(), '.ssh', 'authorized_keys');
  // 读取现有授权公钥内容，文件不存在时按空处理
  // 局部变量 cur 用于当前步骤处理
  const cur = fs.existsSync(akFile) ? fs.readFileSync(akFile, 'utf8') : '';
  // 局部变量 rawLines 用于当前步骤处理
  const rawLines = cur.split('\n');
  // 局部变量 nonEmpty 用于当前步骤处理
  const nonEmpty: number[] = [];
  rawLines.forEach((l, i) => { if (l.trim() && !l.trim().startsWith('#')) {
    nonEmpty.push(i);
  } });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (index < 0 || index >= nonEmpty.length) {
    throw new HttpError(400, '公钥序号越界');
  }
  rawLines.splice(nonEmpty[index], 1);
  /** saveToolProfile 字段配置 */
  saveToolProfile('ssh-authorized', rawLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n');
};

/** listBuiltinProfiles 处理逻辑。
 * @returns 处理结果
 */
export const listBuiltinProfiles = (): Record<string, unknown>[] => {
  return buildBuiltinProfiles().map((def) => {
    // 局部变量 exists 用于当前步骤处理
    const exists = fs.existsSync(def.path);
    // 文件或进程状态信息，供后续处理使用
    const st = exists ? fs.statSync(def.path) : null;
    return { ...def, exists, size: st ? st.size : 0, mtime: st ? st.mtime.toISOString() : null };
  });
};

/** listCustomProfiles 处理逻辑。
 * @returns 处理结果
 */
export const listCustomProfiles = (): Record<string, unknown>[] => {
  return getConfig().customConfigs.map((c) => {
    // 局部变量 candidates 用于当前步骤处理
    const candidates = c.candidatePaths && c.candidatePaths.length ? c.candidatePaths.map((p) => path.resolve(expandHome(p))) : [c.path];
    // 局部变量 picked 用于当前步骤处理
    const picked = candidates.find((p) => fs.existsSync(p)) || candidates[0];
    // 局部变量 exists 用于当前步骤处理
    const exists = fs.existsSync(picked);
    // 文件或进程状态信息，供后续处理使用
    const st = exists ? fs.statSync(picked) : null;
    return { ...c, key: `custom:${c.id}`, path: picked, candidates, exists, size: st ? st.size : 0, mtime: st ? st.mtime.toISOString() : null };
  });
};

/** createCustomProfile 处理逻辑。
 * @param input input 入参
 * @returns 处理结果
 */
export const createCustomProfile = (input: { name: string; path?: string; paths?: string[]; note?: string }): CustomConfigMeta => {
  // 局部变量 paths 用于当前步骤处理
  const paths = normalizeCustomPaths(String(input.path || ''), input.paths);
  // 局部变量 cleanPath 用于当前步骤处理
  const cleanPath = paths[0];
  // 局部变量 cleanName 用于当前步骤处理
  const cleanName = String(input.name || '').trim() || path.basename(cleanPath);
  // 元数据信息对象，供后续处理使用
  const meta: CustomConfigMeta = {
    // 配置对象字段项
    /** id 字段配置 */
    id: `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    // 配置对象字段项
    /** name 字段配置 */
    name: cleanName,
    // 配置对象字段项
    /** path 字段配置 */
    path: cleanPath,
    // 配置对象字段项
    /** candidatePaths 字段配置 */
    candidatePaths: paths.length > 1 ? paths : undefined,
    // 配置对象字段项
    /** note 字段配置 */
    note: String(input.note || ''),
    // 配置对象字段项
    /** createdAt 字段配置 */
    createdAt: new Date().toISOString(),
  };
  /** updateConfig 字段配置 */
  updateConfig((c) => { c.customConfigs.push(meta); });
  return meta;
};

/** updateCustomProfile 处理逻辑。
 * @param id id 入参
 * @param patch patch 入参
 */
export const updateCustomProfile = (id: string, patch: Partial<Pick<CustomConfigMeta, 'name' | 'path' | 'note'>> & { paths?: string[] }): void => {
  /** updateConfig 字段配置 */
  updateConfig((c) => {
    // 当前处理的条目对象，供后续处理使用
    const item = c.customConfigs.find((x) => x.id === id);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!item) {
      throw new HttpError(404, '自定义配置项不存在');
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (patch.name !== undefined) {
      item.name = String(patch.name).trim() || item.name;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (patch.note !== undefined) {
      item.note = String(patch.note);
    }
    // 候选路径或单路径更新时重新规范化
    // 控制分支处理说明
    /** if  字段配置 */
    if (patch.paths !== undefined || patch.path !== undefined) {
      // 局部变量 paths 用于当前步骤处理
      const paths = normalizeCustomPaths(patch.path !== undefined ? String(patch.path) : item.path, patch.paths);
      item.path = paths[0];
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (paths.length > 1) {
        item.candidatePaths = paths;
      }
      else {
        delete item.candidatePaths;
      }
    }
  });
};

/** deleteCustomProfile 处理逻辑。
 * @param id id 入参
 * @param deleteFile deleteFile 入参
 */
export const deleteCustomProfile = (id: string, deleteFile: boolean): void => {
  // 元数据信息对象，供后续处理使用
  const meta = getConfig().customConfigs.find((x) => x.id === id);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!meta) {
    return;
  }
  /** updateConfig 字段配置 */
  updateConfig((c) => { c.customConfigs = c.customConfigs.filter((x) => x.id !== id); });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (deleteFile && fs.existsSync(meta.path) && !PROTECTED_CUSTOM_ROOTS.has(meta.path) && meta.path !== path.join(userHome(), '.ssh', 'authorized_keys')) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try { fs.rmSync(meta.path, { force: true }); } catch { }
  }
};

// 局部变量 PROTECTED_CUSTOM_ROOTS 用于当前步骤处理
const PROTECTED_CUSTOM_ROOTS = new Set(['/etc/passwd', '/etc/shadow', '/root/.ssh/authorized_keys']);
