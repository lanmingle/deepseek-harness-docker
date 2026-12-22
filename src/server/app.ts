// app.ts 模块：封装该文件相关的类型、常量与函数实现
import fs from 'node:fs';
import path from 'node:path';

import { Hono } from 'hono';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import semver from 'semver';

import { checkPassword, changePassword, isEnvManaged, createSession, destroySession, getSessionTokenFromHeaders, buildClearSessionCookie, checkSessionHeaders } from './auth';
import { getConfig, updateConfig, registryInfo, defaultRegistry } from './config';
import { getDshStatus, getToken, getRecentLogs, isProcessRunningFor } from './dsh';
import { listDirectory, readTextFile, writeTextFile, makeDirectory, renameOrMoveEntry, deleteFileEntries, saveUploadedFiles } from './files';
import { HttpError } from './http-error';
import { paths } from './paths';
import { listPluginsForHome, setExemption, approveBuildScripts } from './plugins';
import { proxyStats } from './proxy';
import { listDshRemoteVersions, listPluginVersions, fetchPackument } from './registry';
import { listEnvironmentsView, switchEnvironmentFlow, createEnvironmentFlow, editEnvironment, deleteEnvironments, changeEnvVersionFlow, resetEnvironmentFlow, preflightPlugins, pluginInstallFlow, pluginRemoveFlow, pluginToggleFlow, pluginBatchFlow, pluginSafeModeFlow, syncPluginsFlow, installProgramFlow, pluginInstallBatchFlow, restoreBackupFlow, startDshFlow, stopDshFlow, restartDshFlow } from './services';
import { getStorageOverview, clearDshLogFile, cleanPluginManagerLogs, cleanInstallTempDirs, removeOrphanEnvDir, registerOrphanEnvDir, removeStaleEnvRecord, rebuildMissingEnvData, pnpmMaintenanceTask } from './storage';
import { listTasks, getTask, cancelTask, publicTask } from './tasks';
import { listBuiltinProfiles, readToolProfile, saveToolProfile, listProfileBackups, restoreProfileBackup, deleteProfileBackup, generateSshKeyPair, addAuthorizedPublicKey, removeAuthorizedPublicKey, listCustomProfiles, createCustomProfile, updateCustomProfile, deleteCustomProfile } from './tool-configs';
import { getToolchains, getHostEnvironmentSummary, collectToolchains } from './toolchains';
import { getMemoryBreakdown } from './metrics';
import { listPrograms, listBackups, removePrograms, pruneUnusedPrograms, removeBackups, removeOldBackups, presetVersion } from './versions';
import { envHome, profileDirOf } from './versions';

/** 读取并返回所需的readHtmlFile数据结果。
 * @param name 名称标识
 * @returns 处理结果
 */
const readHtmlFile = (name: string): string => {
  // SPA 单入口统一读取 index.html
  const file = path.join(paths.publicDir, name === 'index.html' ? name : 'index.html');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!fs.existsSync(file)) {
    return '<!doctype html><html><body style="font-family:sans-serif;padding:40px">SPA 入口 index.html 未找到</body></html>';
  }
  return fs.readFileSync(file, 'utf8');
};

/** 创建并初始化所需的createAdminApp目标对象或实例。
 */
export const createAdminApp = () => {
  // 局部变量 app 用于当前步骤处理
  const app = new Hono();

  /** 读取 JSON 请求体，解析失败统一返回 400。
   * @param c Hono 请求上下文
   * @returns 解析后的 JSON 对象
   */
  const readBody = async (c: Context): Promise<Record<string, unknown>> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 raw 用于当前步骤处理
      const raw: unknown = await c.req.json();
      // 仅接受 JSON 对象，数组与原始值按空对象处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        return raw as Record<string, unknown>;
      }
      return {};
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch {
      throw new HttpError(400, '请求体不是有效的 JSON');
    }
  };

  app.post('/__admin/api/auth/login', async (c) => {
    // 解析后的请求体数据，供后续处理使用
    let body: { password?: unknown } = {};
    // 尝试执行下方操作，异常时交由捕获块处理
    try { body = await c.req.json(); } catch { return c.json({ ok: false, error: '请求格式错误' }, 400); }
    // 局部变量 password 用于当前步骤处理
    const password = typeof body.password === 'string' ? body.password : '';
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!checkPassword(password)) {
      return c.json({ ok: false, error: '密码错误' }, 401);
    }
    // 会话或认证令牌字符串，供后续处理使用
    const token = createSession();
    // 局部变量 proto 用于当前步骤处理
    const proto = String(c.req.header('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    // 局部变量 secure 用于当前步骤处理
    const secure = proto === 'https' ? '; Secure' : '';
    c.header('Set-Cookie', `${'dsh_admin_session'}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}${secure}`);
    return c.json({ ok: true });
  });

  app.get('/__admin/login', (c) => {
    // 返回 SPA 入口由前端路由渲染登录页
    c.header('Cache-Control', 'no-store');
    return c.html(readHtmlFile('index.html'));
  });

  app.use('/__admin/api/*', async (c, next) => {
    // 局部变量 pathname 用于当前步骤处理
    const pathname = new URL(c.req.url).pathname;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (pathname === '/__admin/api/auth/login') {
      return next();
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!checkSessionHeaders({ cookie: c.req.header('cookie') })) {
      return c.json({ ok: false, error: '未登录或会话已过期' }, 401);
    }
    return next();
  });

  app.onError((err, c) => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (err instanceof HttpError) {
      return c.json({ ok: false, error: err.message, ...(err.extra || {}) }, err.status as ContentfulStatusCode);
    }
    console.error('[manager] API 错误:', err);
    return c.json({ ok: false, error: err?.message || String(err) }, 500);
  });

  app.get('/__admin/', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.html(readHtmlFile('index.html'));
  });

  app.get('/__admin/api/auth/me', (c) => c.json({ ok: true, envManaged: isEnvManaged() }));

  app.get('/__admin/api/metrics/memory', (c) => c.json({ ok: true, ...getMemoryBreakdown() }));

  app.post('/__admin/api/auth/logout', (c) => {
    // 会话或认证令牌字符串，供后续处理使用
    const token = getSessionTokenFromHeaders({ cookie: c.req.header('cookie') });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (token) {
      /** destroySession 字段配置 */
      destroySession(token);
    }
    c.header('Set-Cookie', buildClearSessionCookie());
    return c.json({ ok: true });
  });

  app.post('/__admin/api/auth/password', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    /** changePassword 字段配置 */
    changePassword(String(b.oldPassword || ''), String(b.newPassword || ''));
    return c.json({ ok: true });
  });

  app.get('/__admin/api/state', async (c) => {
    // 当前应用配置快照对象，供后续处理使用
    const cfg = getConfig();
    // 文件或进程状态信息，供后续处理使用
    const st = getDshStatus();
    // 局部变量 tok 用于当前步骤处理
    const tok = getToken();
    return c.json({
      // 配置对象字段项
      /** ok 字段配置 */
      ok: true,
      // 配置对象字段项
      /** dsh 字段配置 */
      dsh: st,
      // 配置对象字段项
      /** presetVersion 字段配置 */
      presetVersion: presetVersion(),
      // 配置对象字段项
      /** auth 字段配置 */
      auth: { envManaged: isEnvManaged() },
      // 配置对象字段项
      /** environments 字段配置 */
      environments: await listEnvironmentsView(),
      // 配置对象字段项
      /** currentEnvId 字段配置 */
      currentEnvId: cfg.currentEnvId,
      // 配置对象字段项
      /** runtimeFallback 字段配置 */
      runtimeFallback: (await import('./services')).getRuntimeFallback(),
      // 配置对象字段项
      /** token 字段配置 */
      token: { present: Boolean(tok.token), source: tok.source },
      // 配置对象字段项
      /** loopback 字段配置 */
      loopback: { replacedCount: proxyStats.loopbackReplacedCount, checkedScripts: proxyStats.loopbackCheckedScripts },
      // 配置对象字段项
      /** registry 字段配置 */
      registry: registryInfo(),
      // 配置对象字段项
      /** publicPathPrefixes 字段配置 */
      publicPathPrefixes: cfg.publicPathPrefixes,
      // 配置对象字段项
      /** toolchains 字段配置 */
      toolchains: getToolchains(),
      // 配置对象字段项
      /** envInfo 字段配置 */
      envInfo: getHostEnvironmentSummary(),
      // 配置对象字段项
      /** tasks 字段配置 */
      tasks: listTasks().slice(0, 15),
      // 配置对象字段项
      /** dshAutoStart 字段配置 */
      dshAutoStart: process.env.DSH_AUTO_START !== 'false',
    });
  });

  app.post('/__admin/api/dsh/start', (c) => { startDshFlow(); return c.json({ ok: true }); });
  app.post('/__admin/api/dsh/stop', (c) => { stopDshFlow(); return c.json({ ok: true }); });
  app.post('/__admin/api/dsh/restart', (c) => { restartDshFlow(); return c.json({ ok: true }); });

  app.get('/__admin/api/logs/recent', (c) => c.json({ ok: true, lines: getRecentLogs() }));

  app.post('/__admin/api/toolchains/refresh', async (c) => {
    await collectToolchains();
    return c.json({ ok: true, toolchains: getToolchains() });
  });

  app.get('/__admin/api/envs', async (c) => c.json({ ok: true, items: await listEnvironmentsView() }));

  app.post('/__admin/api/envs/preflight', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 sourceEnvId 用于当前步骤处理
    const sourceEnvId = String(b.sourceEnvId || '');
    // 目标对象或路径，供后续处理使用
    let target = String(b.targetDshVersion || '').trim();
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!target) {
      throw new HttpError(400, '缺少目标 DSH 版本');
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!semver.valid(target)) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // npm 包元数据 packument 对象，供后续处理使用
        const pack = await fetchPackument('@deepseek-ai/dsh');
        // 局部变量 resolved 用于当前步骤处理
        const resolved = pack['dist-tags']?.[target];
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (resolved) {
          target = resolved;
        }
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch { }
    }
    return c.json({ ok: true, ...(preflightPlugins(sourceEnvId, target) as Record<string, unknown>) });
  });

  app.post('/__admin/api/envs', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 task 用于当前步骤处理
    const task = createEnvironmentFlow({
      // 配置对象字段项
      /** name 字段配置 */
      name: typeof b.name === 'string' ? b.name : undefined,
      // 配置对象字段项
      /** dshVersion 字段配置 */
      dshVersion: String(b.dshVersion || ''),
      // 配置对象字段项
      /** workDirMode 字段配置 */
      workDirMode: typeof b.workDirMode === 'string' ? b.workDirMode : 'shared',
      // 配置对象字段项
      /** source 字段配置 */
      source: b.source === 'clone' || b.source === 'blank' ? b.source : 'template',
      // 配置对象字段项
      /** sourceEnvId 字段配置 */
      sourceEnvId: typeof b.sourceEnvId === 'string' ? b.sourceEnvId : undefined,
      // 配置对象字段项
      /** includeSessions 字段配置 */
      includeSessions: b.includeSessions !== false,
      // 配置对象字段项
      /** switchAfter 字段配置 */
      switchAfter: Boolean(b.switchAfter),
      // 配置对象字段项
      /** pluginStrategy 字段配置 */
      pluginStrategy: b.pluginStrategy === 'replace' || b.pluginStrategy === 'keep' || b.pluginStrategy === 'exempt' ? b.pluginStrategy : 'disable',
      // 配置对象字段项
      /** exemptSpecs 字段配置 */
      exemptSpecs: Array.isArray(b.exemptSpecs) ? b.exemptSpecs.map(String) : undefined,
    });
    return c.json({ ok: true, taskId: task.id });
  });

  app.patch('/__admin/api/envs/:id', async (c) => {
    /** editEnvironment 字段配置 */
    editEnvironment(c.req.param('id'), (await readBody(c)) as { name?: string; note?: string; workDir?: string; dshVersion?: string });
    return c.json({ ok: true });
  });

  app.delete('/__admin/api/envs/:id', (c) => {
    // 局部变量 withBackup 用于当前步骤处理
    const withBackup = c.req.query('backup') !== '0';
    // 调用返回的结果对象，供后续处理使用
    const r = deleteEnvironments([c.req.param('id')], withBackup);
    return c.json({ ok: r.failed.length === 0, ...r });
  });

  app.post('/__admin/api/envs/batch-delete', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 ids 用于当前步骤处理
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
    // 调用返回的结果对象，供后续处理使用
    const r = deleteEnvironments(ids, b.backup !== false);
    return c.json({ ok: true, ...r });
  });

  app.post('/__admin/api/envs/:id/switch', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await c.req.json().catch(() => ({}));
    // 局部变量 task 用于当前步骤处理
    const task = switchEnvironmentFlow(c.req.param('id'), Boolean(b && typeof b === 'object' && (b as Record<string, unknown>).disableIncompatible));
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/envs/:id/change-version', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!b.targetVersion) {
      throw new HttpError(400, '缺少目标版本号');
    }
    // 局部变量 task 用于当前步骤处理
    const task = changeEnvVersionFlow({ envId: c.req.param('id'), targetVersion: String(b.targetVersion), mode: b.mode === 'inplace' ? 'inplace' : 'derive', pluginStrategy: b.pluginStrategy === 'replace' || b.pluginStrategy === 'keep' || b.pluginStrategy === 'exempt' ? b.pluginStrategy : 'disable', switchAfter: b.switchAfter !== false, newName: typeof b.newName === 'string' ? b.newName : undefined }
    );
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/envs/:id/reset', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 task 用于当前步骤处理
    const task = resetEnvironmentFlow({ envId: c.req.param('id'), mode: b.mode === 'clone' ? 'clone' : 'template', sourceEnvId: typeof b.sourceEnvId === 'string' ? b.sourceEnvId : undefined, includeSessions: b.includeSessions !== false });
    return c.json({ ok: true, taskId: task.id });
  });

  app.get('/__admin/api/dsh-versions', async (c) => c.json({ ok: true, presetVersion: presetVersion(), items: await listPrograms() }));
  app.get('/__admin/api/dsh-versions/remote', async (c) => c.json({ ok: true, ...(await listDshRemoteVersions(c.req.query('refresh') === '1')) }));
  app.post('/__admin/api/dsh-versions/install', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!b.version) {
      throw new HttpError(400, '缺少版本号');
    }
    // 局部变量 task 用于当前步骤处理
    const task = installProgramFlow(String(b.version));
    return c.json({ ok: true, taskId: task.id });
  });
  app.delete('/__admin/api/dsh-versions/:version', (c) => {
    // 调用返回的结果对象，供后续处理使用
    const r = removePrograms([c.req.param('version')]);
    return c.json({ ok: r.failed.length === 0, ...r });
  });
  app.post('/__admin/api/dsh-versions/batch-delete', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    return c.json({ ok: true, ...removePrograms(Array.isArray(b.versions) ? b.versions.map(String) : []) });
  });
  app.post('/__admin/api/dsh-versions/prune-unused', async (c) => c.json({ ok: true, ...(await pruneUnusedPrograms()) }));

  /** resolveEnvId 函数的业务处理逻辑。
   * @param raw raw 入参
   * @returns 处理结果
   */
  const resolveEnvId = (raw?: string): string => {
    // 当前应用配置快照对象，供后续处理使用
    const cfg = getConfig();
    // 唯一标识字符串，供后续处理使用
    const id = raw && cfg.environments[raw] ? raw : (cfg.environments[cfg.currentEnvId] ? cfg.currentEnvId : Object.keys(cfg.environments)[0]);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!id || !cfg.environments[id]) {
      throw new HttpError(404, '环境不存在');
    }
    return id;
  };

  app.get('/__admin/api/plugins', async (c) => {
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(c.req.query('envId'));
    // 当前应用配置快照对象，供后续处理使用
    const cfg = getConfig();
    // 元数据信息对象，供后续处理使用
    const meta = cfg.environments[id];
    // 返回或待写入的数据内容，供后续处理使用
    const data = await listPluginsForHome(envHome(id), meta.dshVersion);
    return c.json({
      // 配置对象字段项
      /** ok 字段配置 */
      ok: true,
      // 配置对象字段项
      /** env 字段配置 */
      env: { id, name: meta.name, dshVersion: meta.dshVersion, running: isProcessRunningFor(id) },
      // 配置对象字段项
      /** defaultPlugins 字段配置 */
      defaultPlugins: (process.env.DEFAULT_DSH_PLUGINS || '').split(/[\s,]+/).filter(Boolean),
      ...data,
    });
  });

  app.get('/__admin/api/plugins/versions', async (c) => {
    // 名称标识字符串，供后续处理使用
    const name = String(c.req.query('name') || '').trim();
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!name) {
      throw new HttpError(400, '缺少包名');
    }
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(c.req.query('envId'));
    // 元数据信息对象，供后续处理使用
    const meta = getConfig().environments[id];
    // 返回或待写入的数据内容，供后续处理使用
    const data = await listPluginVersions(name, meta.dshVersion);
    return c.json({ ok: true, name, ...data });
  });

  app.post('/__admin/api/plugins/install', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!b.spec) {
      throw new HttpError(400, '缺少插件包名或地址');
    }
    // 局部变量 task 用于当前步骤处理
    const task = pluginInstallFlow(id, String(b.spec), { saveExact: b.saveExact !== false, exempt: Boolean(b.exempt), approvedBuilds: Array.isArray(b.approvedBuilds) ? b.approvedBuilds.map(String) : undefined });
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/install-batch', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    // 局部变量 specs 用于当前步骤处理
    const specs = Array.isArray(b.specs) ? b.specs.map(String) : String(b.specs || '').split(/[\s,]+/).filter(Boolean);
    // 局部变量 task 用于当前步骤处理
    const task = pluginInstallBatchFlow(id, specs);
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/remove', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    // 局部变量 names 用于当前步骤处理
    const names = Array.isArray(b.names) ? b.names.map(String) : [String(b.name || '')].filter(Boolean);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!names.length) {
      throw new HttpError(400, '缺少插件名');
    }
    // 局部变量 task 用于当前步骤处理
    const task = pluginRemoveFlow(id, names);
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/toggle', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    // 局部变量 changes 用于当前步骤处理
    const changes = Array.isArray(b.changes) ? (b.changes as { name: string; enabled: boolean; kind?: string }[]) : [];
    return c.json({ ok: true, ...(await pluginToggleFlow(id, changes)) });
  });

  app.post('/__admin/api/plugins/update', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!b.name || !b.version) {
      throw new HttpError(400, '缺少插件名或目标版本');
    }
    // 局部变量 task 用于当前步骤处理
    const task = pluginInstallFlow(id, `${String(b.name)}@${String(b.version)}`, { saveExact: true, exempt: Boolean(b.exempt) });
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/batch', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    // 局部变量 names 用于当前步骤处理
    const names = Array.isArray(b.names) ? b.names.map(String) : [];
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!names.length) {
      throw new HttpError(400, '未选择插件');
    }
    // 局部变量 task 用于当前步骤处理
    const task = pluginBatchFlow(id, String(b.action || '') as Parameters<typeof pluginBatchFlow>[1], names);
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/build-approval', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    /** approveBuildScripts 字段配置 */
    approveBuildScripts(envHome(id), Array.isArray(b.keys) ? b.keys.map(String) : []);
    return c.json({ ok: true });
  });

  app.post('/__admin/api/plugins/exemptions', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    // 元数据信息对象，供后续处理使用
    const meta = getConfig().environments[id];
    // 汇总结果对象，供后续处理使用
    const all = setExemption({ home: envHome(id), pkgVersionKey: String(b.key || ''), dshVersions: Array.isArray(b.dshVersions) && b.dshVersions.length ? b.dshVersions.map(String) : [meta.dshVersion], grant: b.grant !== false });
    return c.json({ ok: true, exemptions: all });
  });

  app.post('/__admin/api/plugins/safe-mode', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 唯一标识字符串，供后续处理使用
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    return c.json(pluginSafeModeFlow(id, b.mode === 'restore' ? 'restore' : 'disable'));
  });

  app.post('/__admin/api/plugins/sync', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!b.sourceEnvId || !b.targetEnvId) {
      throw new HttpError(400, '缺少源或目标环境');
    }
    // 调用返回的结果对象，供后续处理使用
    const r = syncPluginsFlow({ sourceEnvId: String(b.sourceEnvId), targetEnvId: String(b.targetEnvId), mode: b.mode === 'exact' ? 'exact' : 'merge', onIncompat: b.onIncompat === 'best' ? 'best' : 'skip', dryRun: b.dryRun !== false });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (b.dryRun !== false) {
      return c.json({ ok: true, ...(r as object) });
    }
    return c.json({ ok: true, taskId: (r as { id: string }).id });
  });

  app.get('/__admin/api/storage/overview', async (c) => c.json({ ok: true, ...(await getStorageOverview(c.req.query('force') === '1')) }));
  app.post('/__admin/api/storage/clean', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 匹配分支判断条件：String(b.kind || '')) {
    /** switch  字段配置 */
    switch (String(b.kind || '')) {
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'log': clearDshLogFile(); return c.json({ ok: true });
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'plugin-logs': return c.json({ ok: true, ...cleanPluginManagerLogs(typeof b.envId === 'string' ? b.envId : undefined) });
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'temp-dirs': return c.json({ ok: true, ...cleanInstallTempDirs() });
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'prune-deps': { const t = pnpmMaintenanceTask(String(b.envId || resolveEnvId(undefined)), 'prune-deps'); return c.json({ ok: true, taskId: t.id }); }
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'prune-store': { const t = pnpmMaintenanceTask(null, 'prune-store'); return c.json({ ok: true, taskId: t.id }); }
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'prune-programs': return c.json({ ok: true, ...(await pruneUnusedPrograms()) });
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'remove-orphan-dir': removeOrphanEnvDir(String(b.id)); return c.json({ ok: true });
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'register-orphan-dir': registerOrphanEnvDir(String(b.id), typeof b.dshVersion === 'string' ? b.dshVersion : undefined); return c.json({ ok: true });
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'remove-stale-record': removeStaleEnvRecord(String(b.id)); return c.json({ ok: true });
      // switch 分支匹配此取值时执行对应处理逻辑
      case 'rebuild-missing-data': rebuildMissingEnvData(String(b.id)); return c.json({ ok: true });
      // switch 分支匹配此取值时执行对应处理逻辑
      /** default 字段配置 */
      default: throw new HttpError(400, `未知清理类型: ${b.kind}`);
    }
  });

  app.get('/__admin/api/backups', async (c) => c.json({ ok: true, items: await listBackups() }));
  app.delete('/__admin/api/backups/:name', (c) => c.json({ ok: true, ...removeBackups([c.req.param('name')]) }));
  app.post('/__admin/api/backups/batch-delete', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (b.all) {
      // 汇总结果对象，供后续处理使用
      const all = (await listBackups()).map((x) => x.dirName);
      return c.json({ ok: true, ...removeBackups(all) });
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (b.olderThanDays) {
      return c.json({ ok: true, succeeded: removeOldBackups(Number(b.olderThanDays)), failed: [] });
    }
    return c.json({ ok: true, ...removeBackups(Array.isArray(b.names) ? b.names.map(String) : []) });
  });
  app.post('/__admin/api/backups/:name/restore', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await c.req.json().catch(() => ({}));
    // 调用返回的结果对象，供后续处理使用
    const bodyFields = { name: typeof b.name === 'string' ? b.name : undefined, dshVersion: typeof b.dshVersion === 'string' ? b.dshVersion : undefined };
    // 调用恢复编排并返回新环境标识
    const r = restoreBackupFlow(c.req.param('name'), bodyFields.name, bodyFields.dshVersion);
    return c.json({ ok: true, ...r });
  });

  app.get('/__admin/api/settings', (c) => {
    // 当前应用配置快照对象，供后续处理使用
    const cfg = getConfig();
    return c.json({
      // 配置对象字段项
      /** ok 字段配置 */
      ok: true,
      // 配置对象字段项
      /** registry 字段配置 */
      registry: registryInfo(),
      // 配置对象字段项
      /** publicPathPrefixes 字段配置 */
      publicPathPrefixes: cfg.publicPathPrefixes,
      // 配置对象字段项
      /** auth 字段配置 */
      auth: { envManaged: isEnvManaged() },
      // 配置对象字段项
      /** envInfo 字段配置 */
      envInfo: getHostEnvironmentSummary(),
      // 配置对象字段项
      /** paths 字段配置 */
      paths: { appDir: paths.appDir, dataDir: paths.dataDir, workDir: paths.workDir, dshInstallDir: paths.dshInstallDir },
      // 配置对象字段项
      /** defaultRegistry 字段配置 */
      defaultRegistry: defaultRegistry(),
    });
  });

  app.post('/__admin/api/settings/registry', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 v 用于当前步骤处理
    const v = String(b.registry || '').trim();
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (v) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!/^https?:\/\//i.test(v)) {
        throw new HttpError(400, 'npm 源必须以 http:// 或 https:// 开头');
      }
      // 局部变量 cleaned 用于当前步骤处理
      const cleaned = v.replace(/\/+$/, '');
      /** updateConfig 字段配置 */
      updateConfig((cfg) => { cfg.registry = cleaned === defaultRegistry() ? null : cleaned; });
    // 上方条件不满足时执行备选分支处理
    } else {
      /** updateConfig 字段配置 */
      updateConfig((cfg) => { cfg.registry = null; });
    }
    return c.json({ ok: true, registry: registryInfo() });
  });

  app.post('/__admin/api/settings/registry/test', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 url 用于当前步骤处理
    const url = String(b.registry || effectiveRegistryValue()).trim().replace(/\/+$/, '');
    // 局部变量 start 用于当前步骤处理
    const start = Date.now();
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 上游或文件系统响应对象，供后续处理使用
      const res = await fetch(`${url}/@deepseek-ai%2Fdsh`, { headers: { accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(10000) });
      return c.json({ ok: res.ok, status: res.status, latencyMs: Date.now() - start, error: res.ok ? null : `HTTP ${res.status}` });
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e) {
      return c.json({ ok: false, latencyMs: Date.now() - start, error: (e instanceof Error ? e.message : String(e)) || '连接失败' });
    }
  });

  app.post('/__admin/api/settings/public-prefixes', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 arr 用于当前步骤处理
    const arr = Array.isArray(b.prefixes) ? b.prefixes : [];
    // 局部变量 cleaned 用于当前步骤处理
    const cleaned: string[] = [];
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const item of arr) {
      // 目标路径或参数对象，供后续处理使用
      const p = String(item || '').trim();
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!p) {
        continue;
      }
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!p.startsWith('/') || p === '/') {
        throw new HttpError(400, `无效路径前缀「${p}」：需以 / 开头且不能单独为 /`);
      }
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!cleaned.includes(p)) {
        cleaned.push(p);
      }
    }
    /** updateConfig 字段配置 */
    updateConfig((cfg) => { cfg.publicPathPrefixes = cleaned; });
    return c.json({ ok: true, publicPathPrefixes: cleaned });
  });

  app.get('/__admin/api/tasks', (c) => c.json({ ok: true, items: listTasks() }));
  app.get('/__admin/api/tasks/:id', (c) => {
    // 局部变量 found 用于当前步骤处理
    const found = getTask(c.req.param('id'));
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!found) {
      throw new HttpError(404, '任务记录不存在');
    }
    return c.json({ ok: true, task: publicTask(found.task), logs: found.task.logs });
  });
  app.post('/__admin/api/tasks/:id/cancel', async (c) => c.json({ ok: await cancelTask(c.req.param('id')) }));
  app.get('/__admin/api/operations', (c) => {
    /** text 函数的业务处理逻辑。
     */
    const text = (() => { try { return fs.readFileSync(paths.opsLogFile, 'utf8'); } catch { return ''; } })();
    // 文本按行拆分后的数组，供后续处理使用
    const lines = text.trim().split('\n').filter(Boolean).slice(-200).reverse();
    // 条目集合数组，供后续处理使用
    const items = lines.map((l) => tryParseLine(l)).filter(Boolean);
    return c.json({ ok: true, items });
  });

  app.get('/__admin/api/files/list', (c) => c.json({ ok: true, ...listDirectory(c.req.query('path') || '') }));
  app.get('/__admin/api/files/read', (c) => c.json({ ok: true, ...readTextFile(c.req.query('path') || '') }));
  app.put('/__admin/api/files/write', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    return c.json({ ok: true, ...writeTextFile(String(b.path || ''), String(b.content ?? ''), Boolean(b.onlyNew)) });
  });
  app.post('/__admin/api/files/mkdir', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    return c.json({ ok: true, ...makeDirectory(String(b.path || ''), String(b.name || '')) });
  });
  app.post('/__admin/api/files/rename', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    return c.json({ ok: true, ...renameOrMoveEntry(String(b.from || ''), String(b.to || '')) });
  });
  app.post('/__admin/api/files/delete', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 输入内容或输入框引用，供后续处理使用
    const input = Array.isArray(b.paths) ? b.paths.map(String) : [];
    // 调用返回的结果对象，供后续处理使用
    const r = deleteFileEntries(input);
    return c.json({ ok: r.failed.length === 0, ...r });
  });
  app.post('/__admin/api/files/upload', bodyLimit({ maxSize: 64 * 1024 * 1024, onError: (c) => c.json({ ok: false, error: '上传内容超过 64MB 限制' }, 413) }), async (c) => {
    // 解析后的请求体数据，供后续处理使用
    const body = await c.req.parseBody({ all: true });
    // 目录完整路径，供后续处理使用
    const dir = typeof body.dir === 'string' ? body.dir : '';
    // 局部变量 raw 用于当前步骤处理
    const raw = body.files;
    // 列表数据集合，供后续处理使用
    const list = Array.isArray(raw) ? raw : raw !== undefined ? [raw] : [];
    // 局部变量 payloads 用于当前步骤处理
    const payloads: { filename: string; data: Uint8Array }[] = [];
    // 遍历集合逐项处理
    // 控制分支处理说明
    /** for  字段配置 */
    for (const item of list) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (typeof item === 'string') {
        continue;
      }
      // 局部变量 f 用于当前步骤处理
      const f = item as File;
      payloads.push({ filename: f.name || 'upload.bin', data: new Uint8Array(await f.arrayBuffer()) });
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!payloads.length) {
      throw new HttpError(400, '未收到上传文件');
    }
    return c.json({ ok: true, written: await saveUploadedFiles(dir, payloads) });
  });

  app.get('/__admin/api/tool-configs', (c) => {
    return c.json({ ok: true, builtins: listBuiltinProfiles(), custom: listCustomProfiles() });
  });
  app.get('/__admin/api/tool-configs/custom', (c) => c.json({ ok: true, items: listCustomProfiles() }));
  app.post('/__admin/api/tool-configs/custom', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    return c.json({ ok: true, item: createCustomProfile({ name: String(b.name || ''), path: String(b.path || ''), paths: Array.isArray(b.paths) ? b.paths.map(String) : undefined, note: String(b.note || '') }) });
  });
  app.patch('/__admin/api/tool-configs/custom/:id', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 局部变量 patch 用于当前步骤处理
    const patch: { name?: string; path?: string; note?: string; paths?: string[] } = {};
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (typeof b.name === 'string') {
      patch.name = b.name;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (typeof b.path === 'string') {
      patch.path = b.path;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (typeof b.note === 'string') {
      patch.note = b.note;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (Array.isArray(b.paths)) {
      patch.paths = b.paths.map(String);
    }
    /** updateCustomProfile 字段配置 */
    updateCustomProfile(c.req.param('id'), patch);
    return c.json({ ok: true });
  });
  app.delete('/__admin/api/tool-configs/custom/:id', (c) => {
    /** deleteCustomProfile 字段配置 */
    deleteCustomProfile(c.req.param('id'), c.req.query('deleteFile') === '1');
    return c.json({ ok: true });
  });
  app.get('/__admin/api/tool-configs/detail/:key', (c) => c.json({ ok: true, ...readToolProfile(c.req.param('key')) }));
  app.put('/__admin/api/tool-configs/save/:key', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    return c.json({ ok: true, ...saveToolProfile(c.req.param('key'), String(b.content ?? '')) });
  });
  app.get('/__admin/api/tool-configs/backups/:key', (c) => c.json({ ok: true, items: listProfileBackups(c.req.param('key')) }));
  app.post('/__admin/api/tool-configs/restore/:key', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    return c.json({ ...restoreProfileBackup(c.req.param('key'), String(b.fileName || '')), ok: true });
  });
  app.post('/__admin/api/tool-configs/ssh/generate-key', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await c.req.json().catch(() => ({})) as Record<string, unknown>;
    return c.json({ ok: true, ...generateSshKeyPair(typeof b.comment === 'string' ? b.comment : undefined) });
  });
  app.post('/__admin/api/tool-configs/ssh/authorized-keys', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (b.action === 'remove') {
      /** removeAuthorizedPublicKey 字段配置 */
      removeAuthorizedPublicKey(Number(b.index));
    }
    else {
      /** addAuthorizedPublicKey 字段配置 */
      addAuthorizedPublicKey(String(b.publicKey || ''));
    }
    return c.json({ ok: true, ...readToolProfile('ssh-authorized') });
  });

  app.delete('/__admin/api/tool-configs/backups/:key', async (c) => {
    // 接口请求体解析出的 JSON 数据对象，供后续处理使用
    const b = await readBody(c);
    /** deleteProfileBackup 字段配置 */
    deleteProfileBackup(c.req.param('key'), String(b.fileName || ''));
    return c.json({ ok: true });
  });

  app.get('/__admin/*', (c) => {
    // 防止通配路由拦截未命中 API，API 未命中一律返回 JSON 404
    const pathname = new URL(c.req.url).pathname;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (pathname.startsWith('/__admin/api/')) {
      return c.json({ ok: false, error: '接口不存在' }, 404);
    }
    c.header('Cache-Control', 'no-store');
    return c.html(readHtmlFile('index.html'));
  });

  app.all('/__admin/api/*', (c) => c.json({ ok: false, error: '接口不存在' }, 404));

  return app;
};

/** tryParseLine 函数的业务处理逻辑。
 * @param l l 入参
 */
const tryParseLine = (l: string) => {
  // 尝试执行下方操作，异常时交由捕获块处理
  try { return JSON.parse(l); } catch { return null; }
};

/** effectiveRegistryValue 函数的业务处理逻辑。
 * @returns 处理结果
 */
const effectiveRegistryValue = (): string => {
  return getConfig().registry || defaultRegistry();
};
