// 管理后台 HTTP 接口：注册全部 /__admin/api 路由、鉴权中间件与 SPA 回退
import fs from 'node:fs';
import path from 'node:path';

import { Hono } from 'hono';
import type { Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import semver from 'semver';

import { checkPassword, changePassword, isEnvManaged, createSession, destroySession, getSessionTokenFromHeaders, buildClearSessionCookie, checkSessionHeaders, buildSessionCookieForProto } from './auth';
import { getConfig, updateConfig, registryInfo, defaultRegistry, effectiveRegistry } from './config';
import { getDshStatus, getToken, getRecentLogs, isProcessRunningFor } from './dsh';
import { listDirectory, readTextFile, writeTextFile, makeDirectory, renameOrMoveEntry, deleteFileEntries, saveUploadedFiles } from './files';
import { HttpError } from './http-error';
import { paths } from './paths';
import { listPluginsForHome, setExemption, approveBuildScripts } from './plugins';
import { proxyStats } from './proxy';
import { listDshRemoteVersions, listPluginVersions, fetchPackument } from './registry';
import { listEnvironmentsView, switchEnvironmentFlow, createEnvironmentFlow, editEnvironment, deleteEnvironments, changeEnvVersionFlow, resetEnvironmentFlow, preflightPlugins, pluginInstallFlow, pluginRemoveFlow, pluginToggleFlow, pluginBatchFlow, pluginSafeModeFlow, syncPluginsFlow, installProgramFlow, pluginInstallBatchFlow, restoreBackupFlow, startDshFlow, stopDshFlow, restartDshFlow, getRuntimeFallback } from './services';
import { getStorageOverview, clearDshLogFile, cleanPluginManagerLogs, cleanInstallTempDirs, removeOrphanEnvDir, registerOrphanEnvDir, removeStaleEnvRecord, rebuildMissingEnvData, pnpmMaintenanceTask } from './storage';
import { listTasks, getTask, cancelTask, publicTask } from './tasks';
import { listBuiltinProfiles, readToolProfile, saveToolProfile, listProfileBackups, restoreProfileBackup, deleteProfileBackup, generateSshKeyPair, addAuthorizedPublicKey, removeAuthorizedPublicKey, listCustomProfiles, createCustomProfile, updateCustomProfile, deleteCustomProfile } from './tool-configs';
import { getToolchains, getHostEnvironmentSummary, collectToolchains } from './toolchains';
import { getMemoryBreakdown } from './metrics';
import { listPrograms, listBackups, removePrograms, pruneUnusedPrograms, removeBackups, removeOldBackups, presetVersion } from './versions';
import { envHome, profileDirOf } from './versions';

/** 读取 SPA 入口 index.html，缺失时返回提示页。
 * @returns 单页应用入口 HTML 文本
 */
const readHtmlFile = (): string => {
  // 管理后台所有非 API 路由共用同一份 SPA 入口
  const file = path.join(paths.publicDir, 'index.html');
  // 构建产物缺失时给出可读提示，避免直接返回空白响应
  if (!fs.existsSync(file)) {
    return '<!doctype html><html><body style="font-family:sans-serif;padding:40px">SPA 入口 index.html 未找到</body></html>';
  }
  return fs.readFileSync(file, 'utf8');
};

export const createAdminApp = () => {
  const app = new Hono();

  /** 读取 JSON 请求体，解析失败统一返回 400。
   * @param c Hono 请求上下文
   * @returns 解析后的 JSON 对象
   */
  const readBody = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      const raw: unknown = await c.req.json();
      // 仅接受 JSON 对象，数组与原始值按空对象处理
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        return raw as Record<string, unknown>;
      }
      return {};
    } catch {
      throw new HttpError(400, '请求体不是有效的 JSON');
    }
  };

  app.post('/__admin/api/auth/login', async (c) => {
    let body: { password?: unknown } = {};
    try { body = await c.req.json(); } catch { return c.json({ ok: false, error: '请求格式错误' }, 400); }
    const password = typeof body.password === 'string' ? body.password : '';
    if (!checkPassword(password)) {
      return c.json({ ok: false, error: '密码错误' }, 401);
    }
    // 会话令牌只通过 HttpOnly Cookie 下发，Secure 位由转发协议决定
    const token = createSession();
    c.header('Set-Cookie', buildSessionCookieForProto(token, c.req.header('x-forwarded-proto')));
    return c.json({ ok: true });
  });

  app.get('/__admin/login', (c) => {
    // 返回 SPA 入口由前端路由渲染登录页
    c.header('Cache-Control', 'no-store');
    return c.html(readHtmlFile());
  });

  app.use('/__admin/api/*', async (c, next) => {
    const pathname = new URL(c.req.url).pathname;
    if (pathname === '/__admin/api/auth/login') {
      return next();
    }
    if (!checkSessionHeaders({ cookie: c.req.header('cookie') })) {
      return c.json({ ok: false, error: '未登录或会话已过期' }, 401);
    }
    return next();
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ ok: false, error: err.message, ...(err.extra || {}) }, err.status as ContentfulStatusCode);
    }
    console.error('[manager] API 错误:', err);
    return c.json({ ok: false, error: err?.message || String(err) }, 500);
  });

  app.get('/__admin/', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.html(readHtmlFile());
  });

  app.get('/__admin/api/auth/me', (c) => c.json({ ok: true, envManaged: isEnvManaged() }));

  app.get('/__admin/api/metrics/memory', (c) => c.json({ ok: true, ...getMemoryBreakdown() }));

  app.post('/__admin/api/auth/logout', (c) => {
    const token = getSessionTokenFromHeaders({ cookie: c.req.header('cookie') });
    if (token) {
      destroySession(token);
    }
    c.header('Set-Cookie', buildClearSessionCookie());
    return c.json({ ok: true });
  });

  app.post('/__admin/api/auth/password', async (c) => {
    const b = await readBody(c);
    changePassword(String(b.oldPassword || ''), String(b.newPassword || ''));
    return c.json({ ok: true });
  });

  app.get('/__admin/api/state', async (c) => {
    const cfg = getConfig();
    const st = getDshStatus();
    const tok = getToken();
    return c.json({
      ok: true,
      dsh: st,
      presetVersion: presetVersion(),
      auth: { envManaged: isEnvManaged() },
      environments: await listEnvironmentsView(),
      currentEnvId: cfg.currentEnvId,
      runtimeFallback: getRuntimeFallback(),
      token: { present: Boolean(tok.token), source: tok.source },
      loopback: { replacedCount: proxyStats.loopbackReplacedCount, checkedScripts: proxyStats.loopbackCheckedScripts },
      registry: registryInfo(),
      publicPathPrefixes: cfg.publicPathPrefixes,
      toolchains: getToolchains(),
      envInfo: getHostEnvironmentSummary(),
      tasks: listTasks().slice(0, 15),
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
    const b = await readBody(c);
    const sourceEnvId = String(b.sourceEnvId || '');
    let target = String(b.targetDshVersion || '').trim();
    if (!target) {
      throw new HttpError(400, '缺少目标 DSH 版本');
    }
    if (!semver.valid(target)) {
      try {
        const pack = await fetchPackument('@deepseek-ai/dsh');
        const resolved = pack['dist-tags']?.[target];
        if (resolved) {
          target = resolved;
        }
      } catch { }
    }
    return c.json({ ok: true, ...(preflightPlugins(sourceEnvId, target) as Record<string, unknown>) });
  });

  app.post('/__admin/api/envs', async (c) => {
    const b = await readBody(c);
    const task = createEnvironmentFlow({
      name: typeof b.name === 'string' ? b.name : undefined,
      dshVersion: String(b.dshVersion || ''),
      workDirMode: typeof b.workDirMode === 'string' ? b.workDirMode : 'shared',
      source: b.source === 'clone' || b.source === 'blank' ? b.source : 'template',
      sourceEnvId: typeof b.sourceEnvId === 'string' ? b.sourceEnvId : undefined,
      includeSessions: b.includeSessions !== false,
      switchAfter: Boolean(b.switchAfter),
      pluginStrategy: b.pluginStrategy === 'replace' || b.pluginStrategy === 'keep' || b.pluginStrategy === 'exempt' ? b.pluginStrategy : 'disable',
      exemptSpecs: Array.isArray(b.exemptSpecs) ? b.exemptSpecs.map(String) : undefined,
    });
    return c.json({ ok: true, taskId: task.id });
  });

  app.patch('/__admin/api/envs/:id', async (c) => {
    editEnvironment(c.req.param('id'), (await readBody(c)) as { name?: string; note?: string; workDir?: string; dshVersion?: string });
    return c.json({ ok: true });
  });

  app.delete('/__admin/api/envs/:id', (c) => {
    const withBackup = c.req.query('backup') !== '0';
    const r = deleteEnvironments([c.req.param('id')], withBackup);
    return c.json({ ok: r.failed.length === 0, ...r });
  });

  app.post('/__admin/api/envs/batch-delete', async (c) => {
    const b = await readBody(c);
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
    const r = deleteEnvironments(ids, b.backup !== false);
    return c.json({ ok: true, ...r });
  });

  app.post('/__admin/api/envs/:id/switch', async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const task = switchEnvironmentFlow(c.req.param('id'), Boolean(b && typeof b === 'object' && (b as Record<string, unknown>).disableIncompatible));
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/envs/:id/change-version', async (c) => {
    const b = await readBody(c);
    if (!b.targetVersion) {
      throw new HttpError(400, '缺少目标版本号');
    }
    const task = changeEnvVersionFlow({ envId: c.req.param('id'), targetVersion: String(b.targetVersion), mode: b.mode === 'inplace' ? 'inplace' : 'derive', pluginStrategy: b.pluginStrategy === 'replace' || b.pluginStrategy === 'keep' || b.pluginStrategy === 'exempt' ? b.pluginStrategy : 'disable', switchAfter: b.switchAfter !== false, newName: typeof b.newName === 'string' ? b.newName : undefined }
    );
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/envs/:id/reset', async (c) => {
    const b = await readBody(c);
    const task = resetEnvironmentFlow({ envId: c.req.param('id'), mode: b.mode === 'clone' ? 'clone' : 'template', sourceEnvId: typeof b.sourceEnvId === 'string' ? b.sourceEnvId : undefined, includeSessions: b.includeSessions !== false });
    return c.json({ ok: true, taskId: task.id });
  });

  app.get('/__admin/api/dsh-versions', async (c) => c.json({ ok: true, presetVersion: presetVersion(), items: await listPrograms() }));
  app.get('/__admin/api/dsh-versions/remote', async (c) => c.json({ ok: true, ...(await listDshRemoteVersions(c.req.query('refresh') === '1')) }));
  app.post('/__admin/api/dsh-versions/install', async (c) => {
    const b = await readBody(c);
    if (!b.version) {
      throw new HttpError(400, '缺少版本号');
    }
    const task = installProgramFlow(String(b.version));
    return c.json({ ok: true, taskId: task.id });
  });
  app.delete('/__admin/api/dsh-versions/:version', (c) => {
    const r = removePrograms([c.req.param('version')]);
    return c.json({ ok: r.failed.length === 0, ...r });
  });
  app.post('/__admin/api/dsh-versions/batch-delete', async (c) => {
    const b = await readBody(c);
    return c.json({ ok: true, ...removePrograms(Array.isArray(b.versions) ? b.versions.map(String) : []) });
  });
  app.post('/__admin/api/dsh-versions/prune-unused', async (c) => c.json({ ok: true, ...(await pruneUnusedPrograms()) }));

  const resolveEnvId = (raw?: string): string => {
    const cfg = getConfig();
    const id = raw && cfg.environments[raw] ? raw : (cfg.environments[cfg.currentEnvId] ? cfg.currentEnvId : Object.keys(cfg.environments)[0]);
    if (!id || !cfg.environments[id]) {
      throw new HttpError(404, '环境不存在');
    }
    return id;
  };

  app.get('/__admin/api/plugins', async (c) => {
    const id = resolveEnvId(c.req.query('envId'));
    const cfg = getConfig();
    const meta = cfg.environments[id];
    const data = await listPluginsForHome(envHome(id), meta.dshVersion);
    return c.json({
      ok: true,
      env: { id, name: meta.name, dshVersion: meta.dshVersion, running: isProcessRunningFor(id) },
      defaultPlugins: (process.env.DEFAULT_DSH_PLUGINS || '').split(/[\s,]+/).filter(Boolean),
      ...data,
    });
  });

  app.get('/__admin/api/plugins/versions', async (c) => {
    const name = String(c.req.query('name') || '').trim();
    if (!name) {
      throw new HttpError(400, '缺少包名');
    }
    const id = resolveEnvId(c.req.query('envId'));
    const meta = getConfig().environments[id];
    const data = await listPluginVersions(name, meta.dshVersion);
    return c.json({ ok: true, name, ...data });
  });

  app.post('/__admin/api/plugins/install', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    if (!b.spec) {
      throw new HttpError(400, '缺少插件包名或地址');
    }
    const task = pluginInstallFlow(id, String(b.spec), { saveExact: b.saveExact !== false, exempt: Boolean(b.exempt), approvedBuilds: Array.isArray(b.approvedBuilds) ? b.approvedBuilds.map(String) : undefined });
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/install-batch', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    const specs = Array.isArray(b.specs) ? b.specs.map(String) : String(b.specs || '').split(/[\s,]+/).filter(Boolean);
    const task = pluginInstallBatchFlow(id, specs);
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/remove', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    const names = Array.isArray(b.names) ? b.names.map(String) : [String(b.name || '')].filter(Boolean);
    if (!names.length) {
      throw new HttpError(400, '缺少插件名');
    }
    const task = pluginRemoveFlow(id, names);
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/toggle', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    const changes = Array.isArray(b.changes) ? (b.changes as { name: string; enabled: boolean; kind?: string }[]) : [];
    return c.json({ ok: true, ...(await pluginToggleFlow(id, changes)) });
  });

  app.post('/__admin/api/plugins/update', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    if (!b.name || !b.version) {
      throw new HttpError(400, '缺少插件名或目标版本');
    }
    const task = pluginInstallFlow(id, `${String(b.name)}@${String(b.version)}`, { saveExact: true, exempt: Boolean(b.exempt) });
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/batch', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    const names = Array.isArray(b.names) ? b.names.map(String) : [];
    if (!names.length) {
      throw new HttpError(400, '未选择插件');
    }
    const task = pluginBatchFlow(id, String(b.action || '') as Parameters<typeof pluginBatchFlow>[1], names);
    return c.json({ ok: true, taskId: task.id });
  });

  app.post('/__admin/api/plugins/build-approval', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    approveBuildScripts(envHome(id), Array.isArray(b.keys) ? b.keys.map(String) : []);
    return c.json({ ok: true });
  });

  app.post('/__admin/api/plugins/exemptions', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    const meta = getConfig().environments[id];
    const all = setExemption({ home: envHome(id), pkgVersionKey: String(b.key || ''), dshVersions: Array.isArray(b.dshVersions) && b.dshVersions.length ? b.dshVersions.map(String) : [meta.dshVersion], grant: b.grant !== false });
    return c.json({ ok: true, exemptions: all });
  });

  app.post('/__admin/api/plugins/safe-mode', async (c) => {
    const b = await readBody(c);
    const id = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined);
    return c.json(pluginSafeModeFlow(id, b.mode === 'restore' ? 'restore' : 'disable'));
  });

  app.post('/__admin/api/plugins/sync', async (c) => {
    const b = await readBody(c);
    if (!b.sourceEnvId || !b.targetEnvId) {
      throw new HttpError(400, '缺少源或目标环境');
    }
    const r = syncPluginsFlow({ sourceEnvId: String(b.sourceEnvId), targetEnvId: String(b.targetEnvId), mode: b.mode === 'exact' ? 'exact' : 'merge', onIncompat: b.onIncompat === 'best' ? 'best' : 'skip', dryRun: b.dryRun !== false });
    if (b.dryRun !== false) {
      return c.json({ ok: true, ...(r as object) });
    }
    return c.json({ ok: true, taskId: (r as { id: string }).id });
  });

  app.get('/__admin/api/storage/overview', async (c) => c.json({ ok: true, ...(await getStorageOverview(c.req.query('force') === '1')) }));
  app.post('/__admin/api/storage/clean', async (c) => {
    const b = await readBody(c);
    // 匹配分支判断条件：String(b.kind || '')) {
    switch (String(b.kind || '')) {
      case 'log': clearDshLogFile(); return c.json({ ok: true });
      case 'plugin-logs': return c.json({ ok: true, ...cleanPluginManagerLogs(typeof b.envId === 'string' ? b.envId : undefined) });
      case 'temp-dirs': return c.json({ ok: true, ...cleanInstallTempDirs() });
      case 'prune-deps': { const envId = resolveEnvId(typeof b.envId === 'string' ? b.envId : undefined); const t = pnpmMaintenanceTask(envId, 'prune-deps'); return c.json({ ok: true, taskId: t.id }); }
      case 'prune-store': { const t = pnpmMaintenanceTask(null, 'prune-store'); return c.json({ ok: true, taskId: t.id }); }
      case 'prune-programs': return c.json({ ok: true, ...(await pruneUnusedPrograms()) });
      case 'remove-orphan-dir': removeOrphanEnvDir(String(b.id)); return c.json({ ok: true });
      case 'register-orphan-dir': registerOrphanEnvDir(String(b.id), typeof b.dshVersion === 'string' ? b.dshVersion : undefined); return c.json({ ok: true });
      case 'remove-stale-record': removeStaleEnvRecord(String(b.id)); return c.json({ ok: true });
      case 'rebuild-missing-data': rebuildMissingEnvData(String(b.id)); return c.json({ ok: true });
      default: throw new HttpError(400, `未知清理类型: ${b.kind}`);
    }
  });

  app.get('/__admin/api/backups', async (c) => c.json({ ok: true, items: await listBackups() }));
  app.delete('/__admin/api/backups/:name', (c) => c.json({ ok: true, ...removeBackups([c.req.param('name')]) }));
  app.post('/__admin/api/backups/batch-delete', async (c) => {
    const b = await readBody(c);
    if (b.all) {
      const all = (await listBackups()).map((x) => x.dirName);
      return c.json({ ok: true, ...removeBackups(all) });
    }
    if (b.olderThanDays) {
      return c.json({ ok: true, succeeded: removeOldBackups(Number(b.olderThanDays)), failed: [] });
    }
    return c.json({ ok: true, ...removeBackups(Array.isArray(b.names) ? b.names.map(String) : []) });
  });
  app.post('/__admin/api/backups/:name/restore', async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const bodyFields = { name: typeof b.name === 'string' ? b.name : undefined, dshVersion: typeof b.dshVersion === 'string' ? b.dshVersion : undefined };
    // 调用恢复编排并返回新环境标识
    const r = restoreBackupFlow(c.req.param('name'), bodyFields.name, bodyFields.dshVersion);
    return c.json({ ok: true, ...r });
  });

  app.get('/__admin/api/settings', (c) => {
    const cfg = getConfig();
    return c.json({
      ok: true,
      registry: registryInfo(),
      publicPathPrefixes: cfg.publicPathPrefixes,
      auth: { envManaged: isEnvManaged() },
      envInfo: getHostEnvironmentSummary(),
      paths: { appDir: paths.appDir, dataDir: paths.dataDir, workDir: paths.workDir, dshInstallDir: paths.dshInstallDir },
      defaultRegistry: defaultRegistry(),
    });
  });

  app.post('/__admin/api/settings/registry', async (c) => {
    const b = await readBody(c);
    const v = String(b.registry || '').trim();
    if (v) {
      if (!/^https?:\/\//i.test(v)) {
        throw new HttpError(400, 'npm 源必须以 http:// 或 https:// 开头');
      }
      const cleaned = v.replace(/\/+$/, '');
      updateConfig((cfg) => { cfg.registry = cleaned === defaultRegistry() ? null : cleaned; });
    } else {
      updateConfig((cfg) => { cfg.registry = null; });
    }
    return c.json({ ok: true, registry: registryInfo() });
  });

  app.post('/__admin/api/settings/registry/test', async (c) => {
    const b = await readBody(c);
    const url = String(b.registry || effectiveRegistry()).trim().replace(/\/+$/, '');
    const start = Date.now();
    try {
      const res = await fetch(`${url}/@deepseek-ai%2Fdsh`, { headers: { accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(10000) });
      return c.json({ ok: res.ok, status: res.status, latencyMs: Date.now() - start, error: res.ok ? null : `HTTP ${res.status}` });
    } catch (e) {
      return c.json({ ok: false, latencyMs: Date.now() - start, error: (e instanceof Error ? e.message : String(e)) || '连接失败' });
    }
  });

  app.post('/__admin/api/settings/public-prefixes', async (c) => {
    const b = await readBody(c);
    const arr = Array.isArray(b.prefixes) ? b.prefixes : [];
    const cleaned: string[] = [];
    for (const item of arr) {
      const p = String(item || '').trim();
      if (!p) {
        continue;
      }
      if (!p.startsWith('/') || p === '/') {
        throw new HttpError(400, `无效路径前缀「${p}」：需以 / 开头且不能单独为 /`);
      }
      if (!cleaned.includes(p)) {
        cleaned.push(p);
      }
    }
    updateConfig((cfg) => { cfg.publicPathPrefixes = cleaned; });
    return c.json({ ok: true, publicPathPrefixes: cleaned });
  });

  app.get('/__admin/api/tasks', (c) => c.json({ ok: true, items: listTasks() }));
  app.get('/__admin/api/tasks/:id', (c) => {
    const found = getTask(c.req.param('id'));
    if (!found) {
      throw new HttpError(404, '任务记录不存在');
    }
    return c.json({ ok: true, task: publicTask(found.task), logs: found.task.logs });
  });
  app.post('/__admin/api/tasks/:id/cancel', async (c) => c.json({ ok: await cancelTask(c.req.param('id')) }));
  app.get('/__admin/api/operations', (c) => {
    const text = (() => { try { return fs.readFileSync(paths.opsLogFile, 'utf8'); } catch { return ''; } })();
    const lines = text.trim().split('\n').filter(Boolean).slice(-200).reverse();
    const items = lines.map((l) => tryParseLine(l)).filter(Boolean);
    return c.json({ ok: true, items });
  });

  app.get('/__admin/api/files/list', (c) => c.json({ ok: true, ...listDirectory(c.req.query('path') || '') }));
  app.get('/__admin/api/files/read', (c) => c.json({ ok: true, ...readTextFile(c.req.query('path') || '') }));
  app.put('/__admin/api/files/write', async (c) => {
    const b = await readBody(c);
    return c.json({ ok: true, ...writeTextFile(String(b.path || ''), String(b.content ?? ''), Boolean(b.onlyNew)) });
  });
  app.post('/__admin/api/files/mkdir', async (c) => {
    const b = await readBody(c);
    return c.json({ ok: true, ...makeDirectory(String(b.path || ''), String(b.name || '')) });
  });
  app.post('/__admin/api/files/rename', async (c) => {
    const b = await readBody(c);
    return c.json({ ok: true, ...renameOrMoveEntry(String(b.from || ''), String(b.to || '')) });
  });
  app.post('/__admin/api/files/delete', async (c) => {
    const b = await readBody(c);
    const input = Array.isArray(b.paths) ? b.paths.map(String) : [];
    const r = deleteFileEntries(input);
    return c.json({ ok: r.failed.length === 0, ...r });
  });
  app.post('/__admin/api/files/upload', bodyLimit({ maxSize: 64 * 1024 * 1024, onError: (c) => c.json({ ok: false, error: '上传内容超过 64MB 限制' }, 413) }), async (c) => {
    const body = await c.req.parseBody({ all: true });
    const dir = typeof body.dir === 'string' ? body.dir : '';
    const raw = body.files;
    const list = Array.isArray(raw) ? raw : raw !== undefined ? [raw] : [];
    const payloads: { filename: string; data: Uint8Array }[] = [];
    for (const item of list) {
      if (typeof item === 'string') {
        continue;
      }
      const f = item as File;
      payloads.push({ filename: f.name || 'upload.bin', data: new Uint8Array(await f.arrayBuffer()) });
    }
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
    const b = await readBody(c);
    return c.json({ ok: true, item: createCustomProfile({ name: String(b.name || ''), path: String(b.path || ''), paths: Array.isArray(b.paths) ? b.paths.map(String) : undefined, note: String(b.note || '') }) });
  });
  app.patch('/__admin/api/tool-configs/custom/:id', async (c) => {
    const b = await readBody(c);
    const patch: { name?: string; path?: string; note?: string; paths?: string[] } = {};
    if (typeof b.name === 'string') {
      patch.name = b.name;
    }
    if (typeof b.path === 'string') {
      patch.path = b.path;
    }
    if (typeof b.note === 'string') {
      patch.note = b.note;
    }
    if (Array.isArray(b.paths)) {
      patch.paths = b.paths.map(String);
    }
    updateCustomProfile(c.req.param('id'), patch);
    return c.json({ ok: true });
  });
  app.delete('/__admin/api/tool-configs/custom/:id', (c) => {
    deleteCustomProfile(c.req.param('id'), c.req.query('deleteFile') === '1');
    return c.json({ ok: true });
  });
  app.get('/__admin/api/tool-configs/detail/:key', (c) => c.json({ ok: true, ...readToolProfile(c.req.param('key')) }));
  app.put('/__admin/api/tool-configs/save/:key', async (c) => {
    const b = await readBody(c);
    return c.json({ ok: true, ...saveToolProfile(c.req.param('key'), String(b.content ?? '')) });
  });
  app.get('/__admin/api/tool-configs/backups/:key', (c) => c.json({ ok: true, items: listProfileBackups(c.req.param('key')) }));
  app.post('/__admin/api/tool-configs/restore/:key', async (c) => {
    const b = await readBody(c);
    return c.json({ ...restoreProfileBackup(c.req.param('key'), String(b.fileName || '')), ok: true });
  });
  app.post('/__admin/api/tool-configs/ssh/generate-key', async (c) => {
    const b = await c.req.json().catch(() => ({})) as Record<string, unknown>;
    return c.json({ ok: true, ...generateSshKeyPair(typeof b.comment === 'string' ? b.comment : undefined) });
  });
  app.post('/__admin/api/tool-configs/ssh/authorized-keys', async (c) => {
    const b = await readBody(c);
    if (b.action === 'remove') {
      removeAuthorizedPublicKey(Number(b.index));
    }
    else {
      addAuthorizedPublicKey(String(b.publicKey || ''));
    }
    return c.json({ ok: true, ...readToolProfile('ssh-authorized') });
  });

  app.delete('/__admin/api/tool-configs/backups/:key', async (c) => {
    const b = await readBody(c);
    deleteProfileBackup(c.req.param('key'), String(b.fileName || ''));
    return c.json({ ok: true });
  });

  app.get('/__admin/*', (c) => {
    // 防止通配路由拦截未命中 API，API 未命中一律返回 JSON 404
    const pathname = new URL(c.req.url).pathname;
    if (pathname.startsWith('/__admin/api/')) {
      return c.json({ ok: false, error: '接口不存在' }, 404);
    }
    c.header('Cache-Control', 'no-store');
    return c.html(readHtmlFile());
  });

  app.all('/__admin/api/*', (c) => c.json({ ok: false, error: '接口不存在' }, 404));

  return app;
};

const tryParseLine = (l: string) => {
  try { return JSON.parse(l); } catch { return null; }
};
