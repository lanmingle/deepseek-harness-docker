// 版本与目录原语：程序安装删除、预装自愈、数据布局迁移、环境目录克隆与备份
import fs from 'node:fs';
import path from 'node:path';

import { atomicWriteJson, getConfig, updateConfig, readJsonSafe, effectiveRegistry, type EnvMeta } from './config';
import { HttpError } from './http-error';
import { paths, isSafeSegment } from './paths';
import { runCommand, appendTaskLog, hasRunningTaskWhere, type Task } from './tasks';

// 跨设备复制时先落到目标同文件系统的临时目录再 rename 就位，避免 dest 出现半成品
export const moveDir = (src: string, dest: string): void => {
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e instanceof Error && (e as NodeJS.ErrnoException).code === 'EXDEV') {
      const tmpDest = path.join(path.dirname(dest), `.tmp-move-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
      try {
        fs.rmSync(tmpDest, { recursive: true, force: true });
        fs.cpSync(src, tmpDest, { recursive: true, dereference: false });
        fs.renameSync(tmpDest, dest);
        fs.rmSync(src, { recursive: true, force: true });
      } catch (copyErr) {
        try { fs.rmSync(tmpDest, { recursive: true, force: true }); } catch { }
        throw copyErr;
      }
    } else {
      throw e;
    }
  }
};

// 各架构 Alpine musl 环境对应的 koffi 原生二进制目录映射
const MUSL_KOFFI_ARCH_PAIRS = [
  { loader: '/lib/ld-musl-x86_64.so.1', muslDir: 'musl_x64', glibcDir: 'linux_x64' },
  { loader: '/lib/ld-musl-aarch64.so.1', muslDir: 'musl_arm64', glibcDir: 'linux_arm64' },
];

/** 在指定目录树内按当前 musl 架构对齐 koffi 原生二进制。
 * @param rootDir 待扫描的根目录
 * @returns 实际覆盖的文件数量
 */
export const fixKoffiMuslInDir = (rootDir: string): number => {
  let fixed = 0;
  // 非 Linux 或无 musl 运行时直接跳过，ci 与开发环境不受影响
  if (process.platform !== 'linux') {
    return 0;
  }
  // 仅启用当前系统实际存在的 musl 加载器对应架构，避免在 x64 上误改 arm64 目录
  const archPairs = MUSL_KOFFI_ARCH_PAIRS.filter((pair) => fs.existsSync(pair.loader));
  if (archPairs.length === 0) {
    return 0;
  }
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      // 只进入目录与符号链接，普通文件无需扫描
      if (!entry.isDirectory() && !entry.isSymbolicLink()) {
        continue;
      }
      const full = path.join(dir, entry.name);
      // koffi 包内的架构子目录需要逐个对齐，其余目录继续递归
      if (entry.name.startsWith('@koromix')) {
        try {
          for (const sub of fs.readdirSync(full)) {
            const kdir = path.join(full, sub);
            // 按当前架构把 musl 版覆盖到 glibc 路径，阻止 gcompat 误加载
            for (const pair of archPairs) {
              const muslNode = path.join(kdir, pair.muslDir, 'koffi.node');
              const gnuDir = path.join(kdir, pair.glibcDir);
              if (fs.existsSync(muslNode) && fs.existsSync(gnuDir)) {
                fs.cpSync(muslNode, path.join(gnuDir, 'koffi.node'), { force: true });
                fixed++;
              }
            }
          }
        } catch { }
      } else {
        walk(full);
      }
    }
  };
  walk(rootDir);
  return fixed;
};

/** 将旧版分散的数据目录迁移到统一子目录结构，兼容已有数据卷；三组迁移互相独立容错。 */
export const migrateDataLayout = (): void => {
  const dataDir = paths.dataDir;
  const logsDir = paths.logsDir;
  const envBackupsDir = paths.backupsDir;
  const toolBackupsDir = paths.toolBackupsDir;
  try {
    fs.mkdirSync(logsDir, { recursive: true });
    fs.mkdirSync(envBackupsDir, { recursive: true });
    fs.mkdirSync(toolBackupsDir, { recursive: true });
    fs.mkdirSync(paths.cacheDir, { recursive: true });
  } catch (e) {
    console.error('[manager] 数据目录初始化失败:', e instanceof Error ? e.message : String(e));
  }
  // 旧日志文件从 /data 根目录迁入 /data/logs
  try {
    for (const name of ['dsh.log', 'dsh.log.1', 'operations.log']) {
      const oldFile = path.join(dataDir, name);
      const newFile = path.join(logsDir, name);
      if (fs.existsSync(oldFile) && !fs.existsSync(newFile)) {
        moveDir(oldFile, newFile);
      }
    }
  } catch (e) {
    console.error('[manager] 旧日志迁移失败:', e instanceof Error ? e.message : String(e));
  }
  // 旧工具配置备份目录 /data/config-backups 迁入 /data/backups/tool-configs
  try {
    const oldToolBackups = path.join(dataDir, 'config-backups');
    if (fs.existsSync(oldToolBackups) && fs.statSync(oldToolBackups).isDirectory()) {
      for (const entry of fs.readdirSync(oldToolBackups)) {
        const src = path.join(oldToolBackups, entry);
        const dest = path.join(toolBackupsDir, entry);
        if (!fs.existsSync(dest)) {
          moveDir(src, dest);
        }
      }
      try { fs.rmSync(oldToolBackups, { recursive: true, force: true }); } catch { }
    }
  } catch (e) {
    console.error('[manager] 工具配置备份迁移失败:', e instanceof Error ? e.message : String(e));
  }
  // 旧环境备份直接放在 /data/backups 下，迁入 /data/backups/envs 子目录
  try {
    const backupsRoot = paths.backupsRootDir;
    if (fs.existsSync(backupsRoot) && fs.statSync(backupsRoot).isDirectory()) {
      for (const entry of fs.readdirSync(backupsRoot)) {
        // 跳过统一布局下的子目录
        if (entry === 'envs' || entry === 'tool-configs') {
          continue;
        }
        const src = path.join(backupsRoot, entry);
        const dest = path.join(envBackupsDir, entry);
        // 目标不存在时迁移旧环境备份
        if (!fs.existsSync(dest)) {
          moveDir(src, dest);
        }
      }
    }
  } catch (e) {
    console.error('[manager] 旧环境备份迁移失败:', e instanceof Error ? e.message : String(e));
  }
};

export const presetVersion = (): string => {
  try {
    const t = fs.readFileSync(paths.presetVersionFile, 'utf8').trim();
    if (t) {
      return t;
    }
  } catch { }
  try {
    const dirs = fs.readdirSync(paths.dshInstallDir).filter((d) => !d.startsWith('.') && isSafeSegment(d) && hasDshProgram(d));
    // 取版本号最大的已安装程序作为兜底预装版本
    dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    return dirs[0] || '';
  } catch { return ''; }
};

export const dshVersionDir = (ver: string): string => {
  if (!isSafeSegment(ver)) {
    throw new HttpError(400, `非法版本目录名: ${ver}`);
  }
  return path.join(paths.dshInstallDir, ver);
};

export const dshBinPath = (ver: string): string => {
  return path.join(dshVersionDir(ver), 'bin', 'dsh');
};

export const dshPkgDir = (ver: string): string => {
  return path.join(dshVersionDir(ver), 'lib', 'node_modules', '@deepseek-ai', 'dsh');
};

export const dshEntryJs = (ver: string): string => {
  return path.join(dshPkgDir(ver), 'lib', 'bin.js');
};

/** 判断版本目录内是否为完整的 DSH 程序：入口 bin.js、包 package.json 与包目录均需存在。 */
export const hasDshProgram = (ver: string): boolean => {
  // 非法版本目录名直接判定为未安装，避免上层列表接口因异常不可用
  if (!ver || !isSafeSegment(ver)) {
    return false;
  }
  try {
    const pkgDir = dshPkgDir(ver);
    return fs.existsSync(dshEntryJs(ver))
      && fs.existsSync(path.join(pkgDir, 'package.json'))
      && fs.statSync(pkgDir).isDirectory();
  } catch {
    return false;
  }
};

/** 确保镜像预装版本在运行目录中存在，被外部挂载卷覆盖时从 /app/preset-dsh 原子恢复。
 * 恢复过程先在目标父目录建临时目录完整复制并做 musl 对齐，旧残目录挪为 .incomplete 后再 rename 就位。
 */
export const ensurePresetProgram = (): void => {
  const pv = presetVersion();
  if (!pv || hasDshProgram(pv)) {
    return;
  }
  const src = path.join(paths.appDir, 'preset-dsh', pv);
  if (!fs.existsSync(path.join(src, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))) {
    return;
  }
  const dest = path.join(paths.dshInstallDir, pv);
  const parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true });
  const tmp = path.join(parent, `.preset-restore-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    fs.cpSync(src, tmp, { recursive: true, dereference: false });
    fixKoffiMuslInDir(tmp);
    if (fs.existsSync(dest)) {
      const stale = `${dest}.incomplete-${Date.now()}`;
      try {
        fs.renameSync(dest, stale);
      } catch {
        fs.rmSync(dest, { recursive: true, force: true });
      }
    }
    fs.renameSync(tmp, dest);
    invalidateSizeCache();
  } catch (e) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { }
    console.error('[manager] 预装 DSH 程序恢复失败:', e instanceof Error ? e.message : String(e));
    throw e;
  }
};

export const readInstalledDshVersion = (dirName: string): string => {
  const pkg = readJsonSafe<{ version?: string }>(path.join(dshPkgDir(dirName), 'package.json'), {});
  return pkg.version || dirName;
};

export const envHome = (envId: string): string => {
  if (!isSafeSegment(envId)) {
    throw new HttpError(400, `非法环境 ID: ${envId}`);
  }
  return path.join(paths.envsDir, envId);
};

export const profileDirOf = (home: string): string => {
  return path.join(home, 'profiles', 'web');
};

/** 有界并发统计目录占用字节数：按层分批（每批最多 16 个目录并发扫描），符号链接只计链接自身大小，读取失败按 0 处理。
 * @param dir 待统计的目录
 * @returns 目录内文件与符号链接占用字节总和
 */
export const dirSizeBytes = async (dir: string): Promise<number> => {
  const CONCURRENCY = 16;
  const pending: string[] = [dir];
  const batchTotals: number[] = [];
  while (pending.length > 0) {
    const batch = pending.splice(0, CONCURRENCY);
    const results = await Promise.all(batch.map(async (current) => {
      const sizes: number[] = [];
      const subDirs: string[] = [];
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(current, { withFileTypes: true });
      } catch {
        return { sum: 0, subDirs };
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        try {
          if (entry.isSymbolicLink()) {
            sizes.push((await fs.promises.lstat(full)).size);
          } else if (entry.isDirectory()) {
            subDirs.push(full);
          } else if (entry.isFile()) {
            sizes.push((await fs.promises.stat(full)).size);
          }
        } catch {
          // 单个条目读取失败按 0 处理
        }
      }
      return { sum: sizes.reduce((acc, n) => acc + n, 0), subDirs };
    }));
    for (const r of results) {
      batchTotals.push(r.sum);
      for (const sub of r.subDirs) {
        pending.push(sub);
      }
    }
  }
  return batchTotals.reduce((acc, n) => acc + n, 0);
};

const sizeCache = new Map<string, { at: number; p: Promise<number> }>();
export const cachedDirSize = (dir: string, force = false): Promise<number> => {
  const hit = sizeCache.get(dir);
  if (!force && hit && Date.now() - hit.at < 60000) {
    return hit.p;
  }
  const p = dirSizeBytes(dir);
  sizeCache.set(dir, { at: Date.now(), p });
  return p;
};

export const invalidateSizeCache = (): void => {
  sizeCache.clear();
};

export const envsUsingVersion = (ver: string): { id: string; name: string }[] => {
  const cfg = getConfig();
  return Object.entries(cfg.environments)
    .filter(([, m]) => m.dshVersion === ver)
    .map(([id, m]) => ({ id, name: m.name }));
};

export const listPrograms = async () => {
  fs.mkdirSync(paths.dshInstallDir, { recursive: true });
  const pv = presetVersion();
  let names: string[] = [];
  try {
    names = fs.readdirSync(paths.dshInstallDir).filter((n) => !n.startsWith('.') && isSafeSegment(n) && hasDshProgram(n));
  } catch { }
  const list = await Promise.all(names.map(async (dirName) => {
    const usedBy = envsUsingVersion(dirName);
    const size = await cachedDirSize(dshVersionDir(dirName));
    return {
      dirName,
      version: readInstalledDshVersion(dirName),
      isPreset: dirName === pv,
      usedBy,
      usedByCount: usedBy.length,
      size,
      binPath: dshBinPath(dirName),
    };
  }));
  list.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  return list;
};

export const installProgramInto = async (spec: string, task: Task): Promise<string> => {
  const clean = String(spec || '').trim();
  if (!clean || !/^[0-9a-zA-Z][0-9a-zA-Z._-]*$/.test(clean)) {
    throw new HttpError(400, `非法版本号或标签: ${spec}`);
  }
  fs.mkdirSync(paths.dshInstallDir, { recursive: true });
  const tmpDir = path.join(paths.dshInstallDir, `.tmp-${task.id}`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  appendTaskLog(task, `[manager] 安装 DSH @${clean} 到临时目录 ${tmpDir}（registry=${effectiveRegistry()}）`);
  try {
    const args = ['install', '-g', '--prefix', tmpDir, '--no-audit', '--no-fund', '--allow-scripts=node-pty,@deepseek-ai/dsh-subprocess-local,koffi,protobufjs', `@deepseek-ai/dsh@${clean}`];
    const code = await runCommand({ task: task, cmd: paths.npmCmd, args: args, opts: {
      env: {
        ...process.env,
        NPM_CONFIG_REGISTRY: effectiveRegistry(),
        npm_config_registry: effectiveRegistry(),
      },
    } });
    if (code !== 0) {
      throw new Error(`npm 安装 DSH 失败，退出码 ${code}`);
    }
    const pkgFile = path.join(tmpDir, 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
    const pkg = readJsonSafe<{ version?: string }>(pkgFile, {});
    const realVersion = pkg.version;
    if (!realVersion || !isSafeSegment(realVersion)) {
      throw new Error('安装完成但未找到有效的 DSH package.json 版本号');
    }
    const dest = path.join(paths.dshInstallDir, realVersion);
    if (hasDshProgram(realVersion)) {
      appendTaskLog(task, `[manager] 版本 ${realVersion} 已存在于库中，直接复用`);
      fs.rmSync(tmpDir, { recursive: true, force: true });
      return realVersion;
    }
    if (fs.existsSync(dest)) {
      appendTaskLog(task, `[manager] 检测到残缺的版本目录 ${realVersion}，移除后重新就位`);
      fs.rmSync(dest, { recursive: true, force: true });
    }
    moveDir(tmpDir, dest);
    const fixedKoffi = fixKoffiMuslInDir(dest);
    if (fixedKoffi > 0) {
      appendTaskLog(task, `[manager] 已对齐 ${fixedKoffi} 处 koffi 二进制为 musl 版本`);
    }
    appendTaskLog(task, `[manager] DSH 程序 ${realVersion} 安装完成 → ${dest}`);
    invalidateSizeCache();
    return realVersion;
  } finally {
    if (fs.existsSync(tmpDir)) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { }
    }
  }
};

/** 是否存在正在运行的环境变版/派生/创建任务，此时删除程序版本可能破坏在途任务。 */
const hasRunningVersionTask = (): boolean => {
  return hasRunningTaskWhere((t) => t.type === 'env-version-change' || t.type === 'env-derive' || t.type === 'env-create');
};

export const removePrograms = (dirNames: string[]): { succeeded: string[]; failed: { target: string; reason: string }[] } => {
  const succeeded: string[] = [];
  const failed: { target: string; reason: string }[] = [];
  const busy = hasRunningVersionTask();
  for (const name of dirNames) {
    try {
      if (!isSafeSegment(name)) {
        throw new Error('非法目录名');
      }
      if (busy) {
        throw new Error('有环境变版或创建任务正在运行，请稍后再删除程序版本');
      }
      // 预装版本承担运行回退职责，禁止删除
      if (name === presetVersion()) {
        throw new Error('预装版本不可删除');
      }
      const usedBy = envsUsingVersion(name);
      if (usedBy.length > 0) {
        throw new Error(`正被环境 ${usedBy.map((e) => e.name).join('、')} 引用，不可删除`);
      }
      const dir = dshVersionDir(name);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      succeeded.push(name);
    } catch (e) {
      failed.push({ target: name, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  invalidateSizeCache();
  return { succeeded, failed };
};

export const pruneUnusedPrograms = async () => {
  const all = await listPrograms();
  const targets = all.filter((p) => p.usedByCount === 0 && !p.isPreset).map((p) => p.dirName);
  const skippedPreset = all.filter((p) => p.usedByCount === 0 && p.isPreset).map((p) => p.dirName);
  if (hasRunningVersionTask()) {
    return { succeeded: [], failed: [], skippedPreset, skippedRunning: targets };
  }
  const res = removePrograms(targets);
  return { ...res, skippedPreset, skippedRunning: [] as string[] };
};

// 克隆环境数据时排除的顶层条目：仅历史会话、日志与缓存，保留 storages/storage 等工作区与模型配置
const SESSION_EXCLUDE_TOP = new Set(['sessions', 'session-store', 'logs', 'cache', '.cache']);

export const cloneHome = (srcHome: string, dstHome: string, includeSessions = true): void => {
  fs.mkdirSync(dstHome, { recursive: true });
  fs.cpSync(srcHome, dstHome, {
    recursive: true,
    dereference: false,
    force: true,
    filter: (src) => {
      if (includeSessions) {
        return true;
      }
      const rel = path.relative(srcHome, src);
      if (!rel) {
        return true;
      }
      const segs = rel.split(path.sep);
      if (segs.length === 1) {
        if (SESSION_EXCLUDE_TOP.has(segs[0])) {
          return false;
        }
        if (segs[0].endsWith('.log')) {
          return false;
        }
      }
      return true;
    },
  });
};

export const applyTemplateHome = (dstHome: string): void => {
  fs.mkdirSync(dstHome, { recursive: true });
  if (!fs.existsSync(path.join(paths.seedDir, 'profiles', 'web', 'package.json'))) {
    throw new HttpError(500, '镜像默认种子缺失：未找到 profiles/web/package.json，无法按模板初始化环境');
  }
  fs.cpSync(paths.seedDir, dstHome, { recursive: true, dereference: false, force: true });
};

/** 仅补充镜像种子中缺失的文件，不覆盖目标环境已有的 package.json 等用户文件。
 * @param dstHome 目标环境数据目录
 */
export const applyTemplateHomeMissingOnly = (dstHome: string): void => {
  fs.mkdirSync(dstHome, { recursive: true });
  if (!fs.existsSync(path.join(paths.seedDir, 'profiles', 'web', 'package.json'))) {
    throw new HttpError(500, '镜像默认种子缺失：未找到 profiles/web/package.json，无法按模板初始化环境');
  }
  fs.cpSync(paths.seedDir, dstHome, { recursive: true, dereference: false, force: false });
};

export const allocateEnvId = (preferred?: string): string => {
  const cfg = getConfig();
  let base = String(preferred || 'env').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  if (!base || base.startsWith('.') || !isSafeSegment(base)) {
    base = 'env';
  }
  let candidate = base;
  let i = 2;
  while (cfg.environments[candidate] || fs.existsSync(envHome(candidate))) {
    candidate = `${base}-${i++}`;
  }
  return candidate;
};

export const writeEnvMeta = (id: string, meta: EnvMeta): void => {
  updateConfig((c) => { c.environments[id] = meta; });
};

export const deleteEnvMeta = (id: string): void => {
  updateConfig((c) => { delete c.environments[id]; });
};

const backupMetaFile = (dirName: string): string => {
  return path.join(paths.backupsDir, `${dirName}.json`);
};

export const copyEnvToBackup = (envId: string, reason: string): string | null => {
  const cfg = getConfig();
  const meta = cfg.environments[envId];
  const src = envHome(envId);
  if (!fs.existsSync(src)) {
    return null;
  }
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dirName = `${envId}-${ts}-${Math.random().toString(36).slice(2, 5)}`;
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  const dest = path.join(paths.backupsDir, dirName);
  fs.cpSync(src, dest, { recursive: true, dereference: false, force: true });
  atomicWriteJson(backupMetaFile(dirName), {
    dirName,
    sourceEnvId: envId,
    envName: meta?.name || envId,
    dshVersion: meta?.dshVersion || '',
    workDir: meta?.workDir || paths.workDir,
    createdAt: new Date().toISOString(),
    reason,
    template: meta?.template || 'seed',
  });
  return dirName;
};

export const moveEnvToBackup = (envId: string, reason: string): string | null => {
  const cfg = getConfig();
  const meta = cfg.environments[envId];
  const src = envHome(envId);
  if (!fs.existsSync(src)) {
    return null;
  }
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dirName = `${envId}-${ts}-${Math.random().toString(36).slice(2, 5)}`;
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  const dest = path.join(paths.backupsDir, dirName);
  moveDir(src, dest);
  atomicWriteJson(backupMetaFile(dirName), {
    dirName,
    sourceEnvId: envId,
    envName: meta?.name || envId,
    dshVersion: meta?.dshVersion || '',
    workDir: meta?.workDir || paths.workDir,
    createdAt: new Date().toISOString(),
    reason,
    template: meta?.template || 'seed',
  });
  return dirName;
};

export const listBackups = async () => {
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  let dirs: string[] = [];
  try {
    // 逐条容错：单个悬空软链或坏条目不影响其余备份的展示
    dirs = fs.readdirSync(paths.backupsDir).filter((n) => {
      try {
        return fs.statSync(path.join(paths.backupsDir, n)).isDirectory();
      } catch {
        return false;
      }
    });
  } catch { }
  const list = await Promise.all(dirs.map(async (dirName) => {
    const info = readJsonSafe<{ envName?: string; sourceEnvId?: string; dshVersion?: string; createdAt?: string; reason?: string; template?: string }>(backupMetaFile(dirName), {});
    const size = await cachedDirSize(path.join(paths.backupsDir, dirName));
    return {
      dirName,
      envName: info.envName || info.sourceEnvId || dirName,
      dshVersion: info.dshVersion || '',
      createdAt: info.createdAt || null,
      reason: info.reason || '',
      template: info.template || 'seed',
      size,
      path: path.join(paths.backupsDir, dirName),
    };
  }));
  list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return list;
};

export const removeBackups = (dirNames: string[]): { succeeded: string[]; failed: { target: string; reason: string }[] } => {
  const succeeded: string[] = [];
  const failed: { target: string; reason: string }[] = [];
  for (const name of dirNames) {
    try {
      if (!isSafeSegment(name)) {
        throw new Error('非法备份目录名');
      }
      fs.rmSync(path.join(paths.backupsDir, name), { recursive: true, force: true });
      fs.rmSync(backupMetaFile(name), { force: true });
      succeeded.push(name);
    } catch (e) {
      failed.push({ target: name, reason: (e instanceof Error ? e.message : String(e)) });
    }
  }
  invalidateSizeCache();
  return { succeeded, failed };
};

export const removeOldBackups = (days: number): string[] => {
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  const toDelete: string[] = [];
  try {
    fs.mkdirSync(paths.backupsDir, { recursive: true });
    for (const file of fs.readdirSync(paths.backupsDir)) {
      try {
        const info = readJsonSafe<{ createdAt?: string }>(backupMetaFile(file), {});
        const dir = path.join(paths.backupsDir, file);
        const st = fs.lstatSync(dir);
        if (!st.isDirectory()) {
          continue;
        }
        const t = Date.parse(info.createdAt || '') || st.mtimeMs;
        if (t < cutoff) {
          toDelete.push(file);
        }
      } catch {
        // 单条备份读取失败时跳过，避免阻断其余旧备份清理
      }
    }
  } catch (e) {
    console.error('[manager] 清理旧备份失败:', e instanceof Error ? e.message : String(e));
    return [];
  }
  return removeBackups(toDelete).succeeded;
};
