// versions.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import path from 'node:path';

import { atomicWriteJson, getConfig, updateConfig, readJsonSafe, effectiveRegistry, type EnvMeta } from './config';
import { HttpError } from './http-error';
import { paths, isSafeSegment } from './paths';
import { runCommand, appendTaskLog, type Task } from './tasks';

/** moveDir 函数的业务处理逻辑。
 * @param src src 入参
 * @param dest dest 入参
 */
export const moveDir = (src: string, dest: string): void => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    fs.renameSync(src, dest);
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'EXDEV') {
      fs.cpSync(src, dest, { recursive: true, dereference: false });
      fs.rmSync(src, { recursive: true, force: true });
    // 上方条件不满足时执行备选分支处理
    } else {
      throw e;
    }
  }
};

/** fixKoffiMuslInDir 函数的业务处理逻辑。
 * @param rootDir rootDir 入参
 * @returns 处理结果
 */
export const fixKoffiMuslInDir = (rootDir: string): number => {
  // 局部变量 fixed 用于当前步骤处理
  let fixed = 0;
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (process.platform !== 'linux' || !fs.existsSync('/lib/ld-musl-x86_64.so.1')) {
    return 0;
  }
  /** walk 函数的业务处理逻辑。
   * @param dir 目录路径
   */
  const walk = (dir: string) => {
    // 局部变量 entries 用于当前步骤处理
    let entries: fs.Dirent[];
    // 尝试执行下方操作，异常时交由捕获块处理
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const entry of entries) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!entry.isDirectory() && !entry.isSymbolicLink()) {
        continue;
      }
      // 文件或目录完整路径，供后续处理使用
      const full = path.join(dir, entry.name);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (entry.name.startsWith('@koromix')) {
        // 尝试执行下方操作，异常时交由捕获块处理
        try {
          // 遍历集合逐项处理
          // 控制分支处理说明
          /** for  字段配置 */
          for (const sub of fs.readdirSync(full)) {
            // 局部变量 kdir 用于当前步骤处理
            const kdir = path.join(full, sub);
            // 局部变量 muslNode 用于当前步骤处理
            const muslNode = path.join(kdir, 'musl_x64', 'koffi.node');
            // 局部变量 gnuDir 用于当前步骤处理
            const gnuDir = path.join(kdir, 'linux_x64');
            // 条件满足时执行对应分支处理
            // 控制分支处理说明
            /** if  字段配置 */
            if (fs.existsSync(muslNode) && fs.existsSync(gnuDir)) {
              fs.cpSync(muslNode, path.join(gnuDir, 'koffi.node'), { force: true });
              fixed++;
            }
          }
        // 捕获上方操作抛出的异常并执行恢复或错误处理
        } catch { }
      // 上方条件不满足时执行备选分支处理
      } else {
        /** walk 字段配置 */
        walk(full);
      }
    }
  };
  /** walk 字段配置 */
  walk(rootDir);
  return fixed;
};

/** 将旧版分散的数据目录迁移到统一子目录结构，兼容已有数据卷。 */
export const migrateDataLayout = (): void => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 dataDir 用于当前步骤处理
    const dataDir = paths.dataDir;
    // 局部变量 logsDir 用于当前步骤处理
    const logsDir = paths.logsDir;
    // 局部变量 envBackupsDir 用于当前步骤处理
    const envBackupsDir = paths.backupsDir;
    // 局部变量 toolBackupsDir 用于当前步骤处理
    const toolBackupsDir = paths.toolBackupsDir;
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(envBackupsDir, { recursive: true });
    fs.mkdirSync(toolBackupsDir, { recursive: true });
    fs.mkdirSync(paths.cacheDir, { recursive: true });
    // 旧日志文件从 /data 根目录迁入 /data/logs
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const name of ['dsh.log', 'dsh.log.1', 'operations.log']) {
      // 局部变量 oldFile 用于当前步骤处理
      const oldFile = path.join(dataDir, name);
      // 局部变量 newFile 用于当前步骤处理
      const newFile = path.join(logsDir, name);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (fs.existsSync(oldFile) && !fs.existsSync(newFile)) {
        /** moveDir 字段配置 */
        moveDir(oldFile, newFile);
      }
    }
    // 旧工具配置备份目录 /data/config-backups 迁入 /data/backups/tool-configs
    // 局部变量 oldToolBackups 用于当前步骤处理
    const oldToolBackups = path.join(dataDir, 'config-backups');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(oldToolBackups) && fs.statSync(oldToolBackups).isDirectory()) {
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const entry of fs.readdirSync(oldToolBackups)) {
        // 局部变量 src 用于当前步骤处理
        const src = path.join(oldToolBackups, entry);
        // 局部变量 dest 用于当前步骤处理
        const dest = path.join(toolBackupsDir, entry);
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!fs.existsSync(dest)) {
          /** moveDir 字段配置 */
          moveDir(src, dest);
        }
      }
      // 尝试执行下方操作，异常时交由捕获块处理
      try { fs.rmSync(oldToolBackups, { recursive: true, force: true }); } catch { }
    }
    // 旧环境备份直接放在 /data/backups 下，迁入 /data/backups/envs 子目录
    // 局部变量 backupsRoot 用于当前步骤处理
    const backupsRoot = paths.backupsRootDir;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(backupsRoot) && fs.statSync(backupsRoot).isDirectory()) {
      // 遍历集合逐项处理
      // 控制分支处理说明
      /** for  字段配置 */
      for (const entry of fs.readdirSync(backupsRoot)) {
        // 跳过统一布局下的子目录
        // 控制分支处理说明
        /** if  字段配置 */
        if (entry === 'envs' || entry === 'tool-configs') {
          continue;
        }
        // 局部变量 src 用于当前步骤处理
        const src = path.join(backupsRoot, entry);
        // 局部变量 dest 用于当前步骤处理
        const dest = path.join(envBackupsDir, entry);
        // 目标不存在时迁移旧环境备份
        // 控制分支处理说明
        /** if  字段配置 */
        if (!fs.existsSync(dest)) {
          /** moveDir 字段配置 */
          moveDir(src, dest);
        }
      }
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch (e) {
    console.error('[manager] 数据目录迁移失败:', e instanceof Error ? e.message : String(e));
  }
};

/** presetVersion 函数的业务处理逻辑。
 * @returns 处理结果
 */
export const presetVersion = (): string => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 t 用于当前步骤处理
    const t = fs.readFileSync(paths.presetVersionFile, 'utf8').trim();
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (t) {
      return t;
    }
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 dirs 用于当前步骤处理
    const dirs = fs.readdirSync(paths.dshInstallDir).filter((d) => !d.startsWith('.') && isSafeSegment(d) && hasDshProgram(d));
    return dirs[0] || '';
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { return ''; }
};

/** dshVersionDir 函数的业务处理逻辑。
 * @param ver ver 入参
 * @returns 处理结果
 */
export const dshVersionDir = (ver: string): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!isSafeSegment(ver)) {
    throw new HttpError(400, `非法版本目录名: ${ver}`);
  }
  return path.join(paths.dshInstallDir, ver);
};

/** dshBinPath 函数的业务处理逻辑。
 * @param ver ver 入参
 * @returns 处理结果
 */
export const dshBinPath = (ver: string): string => {
  return path.join(dshVersionDir(ver), 'bin', 'dsh');
};

/** dshPkgDir 函数的业务处理逻辑。
 * @param ver ver 入参
 * @returns 处理结果
 */
export const dshPkgDir = (ver: string): string => {
  return path.join(dshVersionDir(ver), 'lib', 'node_modules', '@deepseek-ai', 'dsh');
};

/** dshEntryJs 函数的业务处理逻辑。
 * @param ver ver 入参
 * @returns 处理结果
 */
export const dshEntryJs = (ver: string): string => {
  return path.join(dshPkgDir(ver), 'lib', 'bin.js');
};

/** hasDshProgram 函数的业务处理逻辑。
 * @param ver ver 入参
 * @returns 处理结果
 */
export const hasDshProgram = (ver: string): boolean => {
  // 非法版本目录名直接判定为未安装，避免上层列表接口因异常不可用
  // 控制分支处理说明
  /** if  字段配置 */
  if (!ver || !isSafeSegment(ver)) {
    return false;
  }
  return Boolean(fs.existsSync(dshEntryJs(ver)));
};

/** 确保镜像预装版本在运行目录中存在，被外部挂载卷覆盖时自动从 /app/preset-dsh 恢复。
 */
export const ensurePresetProgram = (): void => {
  // 当前语句或控制分支的作用说明
  const pv = presetVersion();
  /** if  字段配置 */
  if (!pv || hasDshProgram(pv)) {
    return;
  }
  // 当前语句或控制分支的作用说明
  const src = path.join(paths.appDir, 'preset-dsh', pv);
  /** if  字段配置 */
  if (!fs.existsSync(path.join(src, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))) {
    return;
  }
  // 当前语句或控制分支的作用说明
  const dest = path.join(paths.dshInstallDir, pv);
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, dereference: false });
  /** fixKoffiMuslInDir 字段配置 */
  fixKoffiMuslInDir(dest);
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
};

/** 读取并返回所需的readInstalledDshVersion数据结果。
 * @param dirName dirName 入参
 * @returns 处理结果
 */
export const readInstalledDshVersion = (dirName: string): string => {
  // 局部变量 pkg 用于当前步骤处理
  const pkg = readJsonSafe<{ version?: string }>(path.join(dshPkgDir(dirName), 'package.json'), {});
  return pkg.version || dirName;
};

/** envHome 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @returns 处理结果
 */
export const envHome = (envId: string): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!isSafeSegment(envId)) {
    throw new HttpError(400, `非法环境 ID: ${envId}`);
  }
  return path.join(paths.envsDir, envId);
};

/** profileDirOf 函数的业务处理逻辑。
 * @param home DSH 环境数据目录路径
 * @returns 处理结果
 */
export const profileDirOf = (home: string): string => {
  return path.join(home, 'profiles', 'web');
};

/** dirSizeBytes 函数的业务处理逻辑。
 * @param dir 目录路径
 * @returns 处理结果
 */
export const dirSizeBytes = async (dir: string): Promise<number> => {
  // 局部变量 entries 用于当前步骤处理
  let entries: fs.Dirent[];
  // 尝试执行下方操作，异常时交由捕获块处理
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  // 局部变量 sizes 用于当前步骤处理
  const sizes = await Promise.all(entries.map(async (entry): Promise<number> => {
    // 文件或目录完整路径，供后续处理使用
    const full = path.join(dir, entry.name);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (entry.isSymbolicLink()) {
        // 文件或进程状态信息，供后续处理使用
        const st = await fs.promises.lstat(full);
        return st.size;
      }
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (entry.isDirectory()) {
        return await dirSizeBytes(full);
      }
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (entry.isFile()) {
        // 文件或进程状态信息，供后续处理使用
        const st = await fs.promises.stat(full);
        return st.size;
      }
      return 0;
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch {
      return 0;
    }
  }));
  return sizes.reduce((acc, n) => acc + n, 0);
};

// 局部变量 sizeCache 用于当前步骤处理
const sizeCache = new Map<string, { at: number; p: Promise<number> }>();
/** cachedDirSize 函数的业务处理逻辑。
 * @param dir 目录路径
 * @param force force 入参
 * @returns 处理结果
 */
export const cachedDirSize = (dir: string, force = false): Promise<number> => {
  // 局部变量 hit 用于当前步骤处理
  const hit = sizeCache.get(dir);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!force && hit && Date.now() - hit.at < 60000) {
    return hit.p;
  }
  // 目标路径或参数对象，供后续处理使用
  const p = dirSizeBytes(dir);
  sizeCache.set(dir, { at: Date.now(), p });
  return p;
};

/** invalidateSizeCache 函数的业务处理逻辑。
 */
export const invalidateSizeCache = (): void => {
  sizeCache.clear();
};

/** envsUsingVersion 函数的业务处理逻辑。
 * @param ver ver 入参
 */
export const envsUsingVersion = (ver: string): { id: string; name: string }[] => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  return Object.entries(cfg.environments)
    .filter(([, m]) => m.dshVersion === ver)
    .map(([id, m]) => ({ id, name: m.name }));
};

/** 读取并返回所需的listPrograms数据结果。
 */
export const listPrograms = async () => {
  fs.mkdirSync(paths.dshInstallDir, { recursive: true });
  // 局部变量 pv 用于当前步骤处理
  const pv = presetVersion();
  // 局部变量 names 用于当前步骤处理
  let names: string[] = [];
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    names = fs.readdirSync(paths.dshInstallDir).filter((n) => !n.startsWith('.') && isSafeSegment(n) && hasDshProgram(n));
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
  // 列表数据集合，供后续处理使用
  const list = await Promise.all(names.map(async (dirName) => {
    // 局部变量 usedBy 用于当前步骤处理
    const usedBy = envsUsingVersion(dirName);
    // 局部变量 size 用于当前步骤处理
    const size = await cachedDirSize(dshVersionDir(dirName));
    return {
      dirName,
      // 配置对象字段项
      /** version 字段配置 */
      version: readInstalledDshVersion(dirName),
      // 配置对象字段项
      /** isPreset 字段配置 */
      isPreset: dirName === pv,
      usedBy,
      // 配置对象字段项
      /** usedByCount 字段配置 */
      usedByCount: usedBy.length,
      size,
      // 配置对象字段项
      /** binPath 字段配置 */
      binPath: dshBinPath(dirName),
    };
  }));
  list.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  return list;
};

/** installProgramInto 函数的业务处理逻辑。
 * @param spec 插件包名与版本范围
 * @param task 后台任务跟踪对象
 * @returns 处理结果
 */
export const installProgramInto = async (spec: string, task: Task): Promise<string> => {
  // 局部变量 clean 用于当前步骤处理
  const clean = String(spec || '').trim();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!clean || !/^[0-9a-zA-Z][0-9a-zA-Z._-]*$/.test(clean)) {
    throw new HttpError(400, `非法版本号或标签: ${spec}`);
  }
  fs.mkdirSync(paths.dshInstallDir, { recursive: true });
  // 局部变量 tmpDir 用于当前步骤处理
  const tmpDir = path.join(paths.dshInstallDir, `.tmp-${task.id}`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  /** appendTaskLog 字段配置 */
  appendTaskLog(task, `[manager] 安装 DSH @${clean} 到临时目录 ${tmpDir}（registry=${effectiveRegistry()}）`);
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    // 局部变量 args 用于当前步骤处理
    const args = ['install', '-g', '--prefix', tmpDir, '--no-audit', '--no-fund', '--allow-scripts=node-pty,@deepseek-ai/dsh-subprocess-local,koffi,protobufjs', `@deepseek-ai/dsh@${clean}`];
    // 局部变量 code 用于当前步骤处理
    const code = await runCommand({ task: task, cmd: paths.npmCmd, args: args, opts: {
      // 配置对象字段项
      /** env 字段配置 */
      env: {
        ...process.env,
        // 配置对象字段项
        /** NPM_CONFIG_REGISTRY 字段配置 */
        NPM_CONFIG_REGISTRY: effectiveRegistry(),
        // 配置对象字段项
        /** npm_config_registry 字段配置 */
        npm_config_registry: effectiveRegistry(),
      },
    } });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (code !== 0) {
      throw new Error(`npm 安装 DSH 失败，退出码 ${code}`);
    }
    // 局部变量 pkgFile 用于当前步骤处理
    const pkgFile = path.join(tmpDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
    // 局部变量 pkg 用于当前步骤处理
    const pkg = readJsonSafe<{ version?: string }>(pkgFile, {});
    // 局部变量 realVersion 用于当前步骤处理
    const realVersion = pkg.version;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!realVersion || !isSafeSegment(realVersion)) {
      throw new Error('安装完成但未找到有效的 DSH package.json 版本号');
    }
    // 目标完整路径，供后续处理使用
    const dest = path.join(paths.dshInstallDir, realVersion);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(dest)) {
      /** appendTaskLog 字段配置 */
      appendTaskLog(task, `[manager] 版本 ${realVersion} 已存在于库中，直接复用`);
      fs.rmSync(tmpDir, { recursive: true, force: true });
      return realVersion;
    }
    /** moveDir 字段配置 */
    moveDir(tmpDir, dest);
    // 局部变量 fixedKoffi 用于当前步骤处理
    const fixedKoffi = fixKoffiMuslInDir(dest);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fixedKoffi > 0) {
      /** appendTaskLog 字段配置 */
      appendTaskLog(task, `[manager] 已对齐 ${fixedKoffi} 处 koffi 二进制为 musl 版本`);
    }
    /** appendTaskLog 字段配置 */
    appendTaskLog(task, `[manager] DSH 程序 ${realVersion} 安装完成 → ${dest}`);
    /** invalidateSizeCache 字段配置 */
    invalidateSizeCache();
    return realVersion;
  // 无论是否发生异常都执行收尾清理逻辑
  } finally {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (fs.existsSync(tmpDir)) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
    }
  }
};

/** 删除或移除指定的removePrograms目标项。
 * @param dirNames dirNames 入参
 */
export const removePrograms = (dirNames: string[]): { succeeded: string[]; failed: { target: string; reason: string }[] } => {
  // 局部变量 succeeded 用于当前步骤处理
  const succeeded: string[] = [];
  // 局部变量 failed 用于当前步骤处理
  const failed: { target: string; reason: string }[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const name of dirNames) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!isSafeSegment(name)) {
        throw new Error('非法目录名');
      }
      // 预装版本承担运行回退职责，禁止删除
      // 控制分支处理说明
      /** if  字段配置 */
      if (name === presetVersion()) {
        throw new Error('预装版本不可删除');
      }
      // 局部变量 usedBy 用于当前步骤处理
      const usedBy = envsUsingVersion(name);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (usedBy.length > 0) {
        throw new Error(`正被环境 ${usedBy.map((e) => e.name).join('、')} 引用，不可删除`);
      }
      // 目录完整路径，供后续处理使用
      const dir = dshVersionDir(name);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      succeeded.push(name);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      failed.push({ target: name, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
  return { succeeded, failed };
};

/** pruneUnusedPrograms 函数的业务处理逻辑。
 */
export const pruneUnusedPrograms = async () => {
  // 汇总结果对象，供后续处理使用
  const all = await listPrograms();
  // 局部变量 targets 用于当前步骤处理
  const targets = all.filter((p) => p.usedByCount === 0 && !p.isPreset).map((p) => p.dirName);
  // 上游或文件系统响应对象，供后续处理使用
  const res = removePrograms(targets);
  return { ...res, skippedPreset: all.filter((p) => p.usedByCount === 0 && p.isPreset).map((p) => p.dirName) };
};

// 局部变量 SESSION_EXCLUDE_TOP 用于当前步骤处理
const SESSION_EXCLUDE_TOP = new Set(['sessions', 'session-store', 'storages', 'storage', 'logs', 'cache', '.cache']);

/** cloneHome 函数的业务处理逻辑。
 * @param srcHome srcHome 入参
 * @param dstHome dstHome 入参
 * @param includeSessions 是否包含会话数据
 */
export const cloneHome = (srcHome: string, dstHome: string, includeSessions = true): void => {
  fs.mkdirSync(dstHome, { recursive: true });
  fs.cpSync(srcHome, dstHome, {
    // 配置对象字段项
    /** recursive 字段配置 */
    recursive: true,
    // 配置对象字段项
    /** dereference 字段配置 */
    dereference: false,
    // 配置对象字段项
    /** force 字段配置 */
    force: true,
    /** handle 函数的业务处理逻辑。
     * @param src src 入参
     */
    filter: (src) => {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (includeSessions) {
        return true;
      }
      // 局部变量 rel 用于当前步骤处理
      const rel = path.relative(srcHome, src);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!rel) {
        return true;
      }
      // 局部变量 segs 用于当前步骤处理
      const segs = rel.split(path.sep);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (segs.length === 1) {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (SESSION_EXCLUDE_TOP.has(segs[0])) {
          return false;
        }
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (segs[0].endsWith('.log')) {
          return false;
        }
      }
      return true;
    },
  });
};

/** applyTemplateHome 函数的业务处理逻辑。
 * @param dstHome dstHome 入参
 */
export const applyTemplateHome = (dstHome: string): void => {
  fs.mkdirSync(dstHome, { recursive: true });
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (fs.existsSync(path.join(paths.seedDir, 'profiles', 'web', 'package.json'))) {
    fs.cpSync(paths.seedDir, dstHome, { recursive: true, dereference: false, force: true });
  }
};

/** allocateEnvId 函数的业务处理逻辑。
 * @param preferred preferred 入参
 * @returns 处理结果
 */
export const allocateEnvId = (preferred?: string): string => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 局部变量 base 用于当前步骤处理
  let base = String(preferred || 'env').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!base || base.startsWith('.') || !isSafeSegment(base)) {
    base = 'env';
  }
  // 局部变量 candidate 用于当前步骤处理
  let candidate = base;
  // 局部变量 i 用于当前步骤处理
  let i = 2;
  // 条件满足时执行对应分支处理
  /** while  字段配置 */
  while (cfg.environments[candidate] || fs.existsSync(envHome(candidate))) {
    candidate = `${base}-${i++}`;
  }
  return candidate;
};

/** 写入或更新对应的writeEnvMeta配置与数据。
 * @param id id 入参
 * @param meta meta 入参
 */
export const writeEnvMeta = (id: string, meta: EnvMeta): void => {
  /** updateConfig 字段配置 */
  updateConfig((c) => { c.environments[id] = meta; });
};

/** 删除或移除指定的deleteEnvMeta目标项。
 * @param id id 入参
 */
export const deleteEnvMeta = (id: string): void => {
  /** updateConfig 字段配置 */
  updateConfig((c) => { delete c.environments[id]; });
};

/** backupMetaFile 函数的业务处理逻辑。
 * @param dirName dirName 入参
 * @returns 处理结果
 */
const backupMetaFile = (dirName: string): string => {
  return path.join(paths.backupsDir, `${dirName}.json`);
};

/** copyEnvToBackup 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param reason reason 入参
 * @returns 处理结果
 */
export const copyEnvToBackup = (envId: string, reason: string): string | null => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 元数据信息对象，供后续处理使用
  const meta = cfg.environments[envId];
  // 源路径或源对象，供后续处理使用
  const src = envHome(envId);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(src)) {
    return null;
  }
  // 局部变量 ts 用于当前步骤处理
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  // 局部变量 dirName 用于当前步骤处理
  const dirName = `${envId}-${ts}`;
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  // 目标完整路径，供后续处理使用
  const dest = path.join(paths.backupsDir, dirName);
  fs.cpSync(src, dest, { recursive: true, dereference: false, force: true });
  /** atomicWriteJson 字段配置 */
  atomicWriteJson(backupMetaFile(dirName), {
    dirName,
    // 配置对象字段项
    /** sourceEnvId 字段配置 */
    sourceEnvId: envId,
    // 配置对象字段项
    /** envName 字段配置 */
    envName: meta?.name || envId,
    // 配置对象字段项
    /** dshVersion 字段配置 */
    dshVersion: meta?.dshVersion || '',
    // 配置对象字段项
    /** workDir 字段配置 */
    workDir: meta?.workDir || paths.workDir,
    // 配置对象字段项
    /** createdAt 字段配置 */
    createdAt: new Date().toISOString(),
    reason,
  });
  return dirName;
};

/** moveEnvToBackup 函数的业务处理逻辑。
 * @param envId 环境唯一标识
 * @param reason reason 入参
 * @returns 处理结果
 */
export const moveEnvToBackup = (envId: string, reason: string): string | null => {
  // 当前应用配置快照对象，供后续处理使用
  const cfg = getConfig();
  // 元数据信息对象，供后续处理使用
  const meta = cfg.environments[envId];
  // 源路径或源对象，供后续处理使用
  const src = envHome(envId);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(src)) {
    return null;
  }
  // 局部变量 ts 用于当前步骤处理
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  // 局部变量 dirName 用于当前步骤处理
  const dirName = `${envId}-${ts}-${Math.random().toString(36).slice(2, 5)}`;
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  // 目标完整路径，供后续处理使用
  const dest = path.join(paths.backupsDir, dirName);
  /** moveDir 字段配置 */
  moveDir(src, dest);
  /** atomicWriteJson 字段配置 */
  atomicWriteJson(backupMetaFile(dirName), {
    dirName,
    // 配置对象字段项
    /** sourceEnvId 字段配置 */
    sourceEnvId: envId,
    // 配置对象字段项
    /** envName 字段配置 */
    envName: meta?.name || envId,
    // 配置对象字段项
    /** dshVersion 字段配置 */
    dshVersion: meta?.dshVersion || '',
    // 配置对象字段项
    /** workDir 字段配置 */
    workDir: meta?.workDir || paths.workDir,
    // 配置对象字段项
    /** createdAt 字段配置 */
    createdAt: new Date().toISOString(),
    reason,
  });
  return dirName;
};

/** 读取并返回所需的listBackups数据结果。
 */
export const listBackups = async () => {
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  // 局部变量 dirs 用于当前步骤处理
  let dirs: string[] = [];
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    dirs = fs.readdirSync(paths.backupsDir).filter((n) => fs.statSync(path.join(paths.backupsDir, n)).isDirectory());
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch { }
  // 列表数据集合，供后续处理使用
  const list = await Promise.all(dirs.map(async (dirName) => {
    // 模块详情对象，供后续处理使用
    const info = readJsonSafe<{ envName?: string; sourceEnvId?: string; dshVersion?: string; createdAt?: string; reason?: string }>(backupMetaFile(dirName), {});
    // 局部变量 size 用于当前步骤处理
    const size = await cachedDirSize(path.join(paths.backupsDir, dirName));
    return {
      dirName,
      // 配置对象字段项
      /** envName 字段配置 */
      envName: info.envName || info.sourceEnvId || dirName,
      // 配置对象字段项
      /** dshVersion 字段配置 */
      dshVersion: info.dshVersion || '',
      // 配置对象字段项
      /** createdAt 字段配置 */
      createdAt: info.createdAt || null,
      // 配置对象字段项
      /** reason 字段配置 */
      reason: info.reason || '',
      size,
      // 配置对象字段项
      /** path 字段配置 */
      path: path.join(paths.backupsDir, dirName),
    };
  }));
  list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return list;
};

/** 删除或移除指定的removeBackups目标项。
 * @param dirNames dirNames 入参
 */
export const removeBackups = (dirNames: string[]): { succeeded: string[]; failed: { target: string; reason: string }[] } => {
  // 局部变量 succeeded 用于当前步骤处理
  const succeeded: string[] = [];
  // 局部变量 failed 用于当前步骤处理
  const failed: { target: string; reason: string }[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const name of dirNames) {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!isSafeSegment(name)) {
        throw new Error('非法备份目录名');
      }
      fs.rmSync(path.join(paths.backupsDir, name), { recursive: true, force: true });
      fs.rmSync(backupMetaFile(name), { force: true });
      succeeded.push(name);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      failed.push({ target: name, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  /** invalidateSizeCache 字段配置 */
  invalidateSizeCache();
  return { succeeded, failed };
};

/** 删除或移除指定的removeOldBackups目标项。
 * @param days days 入参
 * @returns 处理结果
 */
export const removeOldBackups = (days: number): string[] => {
  // 局部变量 cutoff 用于当前步骤处理
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  // 局部变量 toDelete 用于当前步骤处理
  const toDelete: string[] = [];
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const file of fs.readdirSync(paths.backupsDir)) {
    // 模块详情对象，供后续处理使用
    const info = readJsonSafe<{ createdAt?: string }>(backupMetaFile(file), {});
    // 目录完整路径，供后续处理使用
    const dir = path.join(paths.backupsDir, file);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      continue;
    }
    // 局部变量 t 用于当前步骤处理
    const t = Date.parse(info.createdAt || '') || fs.statSync(dir).mtimeMs;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (t < cutoff) {
      toDelete.push(file);
    }
  }
  return removeBackups(toDelete).succeeded;
};
