// 被测对象：src/server/app.ts 的 Hono 管理接口集成行为（未登录 401、1MB 请求体上限、上传与写文件、路由参数校验与跨模块契约）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, it, expect, beforeEach, afterEach } from '@rstest/core';
import YAML from 'yaml';

import { createAdminApp } from '../src/server/app';
import { clearAllSessions, SESSION_COOKIE } from '../src/server/auth';
import { reloadConfig } from '../src/server/config';
import { paths } from '../src/server/paths';
import { ensureDefaultEnvironment } from '../src/server/services';
import { getTask } from '../src/server/tasks';

type JsonObject = Record<string, unknown>;
type AdminApp = ReturnType<typeof createAdminApp>;

interface JsonRequestSpec {
  method: string;
  path: string;
  body: unknown;
}

const TEST_PASSWORD = 'env-managed-test-pass';
const PRESET_VERSION = '0.3.0-rc.4';

let root: string;
let workDir: string;
let app: AdminApp;

const asObject = (value: unknown): JsonObject => {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};
};

const asArray = (value: unknown): unknown[] => {
  return Array.isArray(value) ? value : [];
};

const readJsonBody = async (res: Response): Promise<JsonObject> => {
  const data: unknown = await res.json();
  return asObject(data);
};

const sendJson = async (target: AdminApp, cookie: string | undefined, spec: JsonRequestSpec): Promise<Response> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cookie) {
    headers.cookie = cookie;
  }
  const res = await target.request(spec.path, { method: spec.method, headers, body: JSON.stringify(spec.body) });
  return res;
};

const getWithCookie = async (target: AdminApp, urlPath: string, cookie: string): Promise<Response> => {
  const res = await target.request(urlPath, { headers: { cookie } });
  return res;
};

const loginCookie = async (target: AdminApp, password = TEST_PASSWORD): Promise<string> => {
  const res = await sendJson(target, undefined, { method: 'POST', path: '/__admin/api/auth/login', body: { password } });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie') || '';
  const pair = setCookie.split(';')[0];
  expect(pair.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
  return pair;
};

const waitForTaskDone = async (taskId: string, timeoutMs = 5000): Promise<{ status: string; result?: unknown }> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = getTask(taskId);
    if (found && found.task.status !== 'running') {
      return { status: found.task.status, result: found.task.result };
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`任务未在预期时间内结束: ${taskId}`);
};

const setupFixtures = (): void => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-app-'));
  workDir = path.join(root, 'work');
  const dataDir = path.join(root, 'data');
  const appDir = path.join(root, 'app');
  const installDir = path.join(root, 'dsh-lib');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(appDir, { recursive: true });
  process.env.DATA_DIR = dataDir;
  process.env.APP_DIR = appDir;
  process.env.WORK_DIR = workDir;
  process.env.DSH_INSTALL_DIR = installDir;
  process.env.ADMIN_PASSWORD = TEST_PASSWORD;

  const seedProfile = path.join(appDir, 'seed', 'profiles', 'web');
  fs.mkdirSync(path.join(seedProfile, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(seedProfile, 'node_modules', '.keep'), '');
  fs.writeFileSync(path.join(seedProfile, 'package.json'), JSON.stringify({
    name: 'app-test-profile',
    dependencies: {},
    dsh: { profile: { bundles: [] } },
  }));
  fs.writeFileSync(path.join(appDir, 'version'), PRESET_VERSION);

  const pkgDir = path.join(installDir, PRESET_VERSION, 'lib', 'node_modules', '@deepseek-ai', 'dsh');
  fs.mkdirSync(path.join(pkgDir, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(installDir, PRESET_VERSION, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ version: PRESET_VERSION }));
  fs.writeFileSync(path.join(pkgDir, 'lib', 'bin.js'), 'console.log("fake");');
};

beforeEach(() => {
  setupFixtures();
  clearAllSessions();
  reloadConfig();
  ensureDefaultEnvironment();
  app = createAdminApp();
});

afterEach(() => {
  clearAllSessions();
  delete process.env.DATA_DIR;
  delete process.env.APP_DIR;
  delete process.env.WORK_DIR;
  delete process.env.DSH_INSTALL_DIR;
  delete process.env.ADMIN_PASSWORD;
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { }
});

describe('管理接口集成（Hono app.request）', () => {
  it('未登录访问受保护接口返回 401 文案，登录签发 Cookie 后可访问并支持登出', async () => {
    const unauth = await app.request('/__admin/api/state');
    expect(unauth.status).toBe(401);
    const unauthBody = await readJsonBody(unauth);
    expect(unauthBody.ok).toBe(false);
    expect(unauthBody.error).toBe('未登录或会话已过期');

    const badLogin = await sendJson(app, undefined, { method: 'POST', path: '/__admin/api/auth/login', body: { password: 'wrong-password' } });
    expect(badLogin.status).toBe(401);
    const badBody = await readJsonBody(badLogin);
    expect(badBody.ok).toBe(false);
    expect(badBody.error).toBe('密码错误');

    const login = await sendJson(app, undefined, { method: 'POST', path: '/__admin/api/auth/login', body: { password: TEST_PASSWORD } });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get('set-cookie') || '';
    expect(setCookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect((await readJsonBody(login)).ok).toBe(true);
    const cookie = setCookie.split(';')[0];

    const me = await getWithCookie(app, '/__admin/api/auth/me', cookie);
    expect(me.status).toBe(200);
    const meBody = await readJsonBody(me);
    expect(meBody.ok).toBe(true);
    expect(meBody.envManaged).toBe(true);

    const stateRes = await getWithCookie(app, '/__admin/api/state', cookie);
    expect(stateRes.status).toBe(200);
    const state = await readJsonBody(stateRes);
    expect(state.ok).toBe(true);
    expect(state.currentEnvId).toBe('default');
    const envs = asArray(state.environments);
    expect(envs.length).toBeGreaterThan(0);
    for (const item of envs) {
      const env = asObject(item);
      expect(typeof env.id).toBe('string');
      expect(env.size).toBe(0);
    }

    const httpsLogin = await app.request('/__admin/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https' },
      body: JSON.stringify({ password: TEST_PASSWORD }),
    });
    expect(httpsLogin.status).toBe(200);
    expect(httpsLogin.headers.get('set-cookie') || '').toContain('Secure');

    const logout = await app.request('/__admin/api/auth/logout', { method: 'POST', headers: { cookie } });
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie') || '').toContain('Max-Age=0');
    const afterLogout = await getWithCookie(app, '/__admin/api/auth/me', cookie);
    expect(afterLogout.status).toBe(401);
  });

  it('超大 JSON body 返回 413 JSON 而非 500，普通写接口超过 1MB 同样 413', async () => {
    const huge = JSON.stringify({ password: 'a'.repeat(1024 * 1024 + 256) });
    const loginRes = await app.request('/__admin/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: huge,
    });
    expect(loginRes.status).toBe(413);
    const loginBody = await readJsonBody(loginRes);
    expect(loginBody.ok).toBe(false);
    expect(loginBody.error).toBe('请求体超过 1MB 限制');

    const cookie = await loginCookie(app);
    const bigPayload = JSON.stringify({ registry: `https://example.invalid/${'a'.repeat(1024 * 1024 + 256)}` });
    const settingsRes = await app.request('/__admin/api/settings/registry', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: bigPayload,
    });
    expect(settingsRes.status).toBe(413);
    const settingsBody = await readJsonBody(settingsRes);
    expect(settingsBody.ok).toBe(false);
    expect(settingsBody.error).toBe('请求体超过 1MB 限制');
  });

  it('上传 2MB 文件不被 1MB JSON 上限误杀并真实落盘', async () => {
    const cookie = await loginCookie(app);
    const size = 2 * 1024 * 1024;
    const payload = Buffer.alloc(size);
    for (let i = 0; i < size; i += 4096) {
      payload[i] = i % 251;
    }
    const boundary = `----dshUploadBoundary${Date.now()}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="dir"\r\n\r\n${workDir}\r\n`
      + `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="big-upload.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      'utf8',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const requestBody = Buffer.concat([head, payload, tail]);
    const res = await app.request('/__admin/api/files/upload', {
      method: 'POST',
      headers: {
        cookie,
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'content-length': String(requestBody.length),
      },
      body: requestBody,
    });
    expect(res.status).toBe(200);
    const body = await readJsonBody(res);
    expect(body.ok).toBe(true);
    const written = asArray(body.written).map(String);
    const dest = path.join(workDir, 'big-upload.bin');
    expect(written).toContain(dest);
    expect(fs.statSync(dest).size).toBe(size);
    const saved = fs.readFileSync(dest);
    expect(saved[0]).toBe(0);
    expect(saved[4096]).toBe(4096 % 251);
    const listed = await getWithCookie(app, `/__admin/api/files/list?path=${encodeURIComponent(workDir)}`, cookie);
    expect(listed.status).toBe(200);
    const listBody = await readJsonBody(listed);
    expect(asArray(listBody.entries).some((entry) => asObject(entry).name === 'big-upload.bin')).toBe(true);
  });

  it('files/write 乐观锁 409、正确 mtime 成功，大 JSON 上限下 1.5MB 文本可写而超过 5MB 拒绝', async () => {
    const cookie = await loginCookie(app);
    const file = path.join(workDir, 'edit.txt');
    const first = await sendJson(app, cookie, { method: 'PUT', path: '/__admin/api/files/write', body: { path: file, content: 'v1', onlyNew: true } });
    expect(first.status).toBe(200);
    const firstBody = await readJsonBody(first);
    expect(typeof firstBody.mtime).toBe('string');
    const mtime = String(firstBody.mtime);

    const stale = await sendJson(app, cookie, { method: 'PUT', path: '/__admin/api/files/write', body: { path: file, content: 'stale', expectedMtime: '2000-01-01T00:00:00.000Z' } });
    expect(stale.status).toBe(409);
    const staleBody = await readJsonBody(stale);
    expect(staleBody.ok).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe('v1');

    const saved = await sendJson(app, cookie, { method: 'PUT', path: '/__admin/api/files/write', body: { path: file, content: 'v2', expectedMtime: mtime } });
    expect(saved.status).toBe(200);
    expect((await readJsonBody(saved)).ok).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('v2');

    const bigText = 'x'.repeat(1536 * 1024);
    const bigFile = path.join(workDir, 'big.txt');
    const big = await sendJson(app, cookie, { method: 'PUT', path: '/__admin/api/files/write', body: { path: bigFile, content: bigText } });
    expect(big.status).toBe(200);
    const bigBody = await readJsonBody(big);
    expect(bigBody.ok).toBe(true);
    expect(bigBody.size).toBe(1536 * 1024);
    expect(fs.statSync(bigFile).size).toBe(1536 * 1024);

    const tooBig = await sendJson(app, cookie, { method: 'PUT', path: '/__admin/api/files/write', body: { path: path.join(workDir, 'over.txt'), content: 'y'.repeat(5 * 1024 * 1024 + 16) } });
    expect(tooBig.status).toBe(400);
    const tooBigBody = await readJsonBody(tooBig);
    expect(tooBigBody.ok).toBe(false);
    expect(String(tooBigBody.error)).toContain('5MB');
  });

  it('resolveEnvId 对不存在环境与原型键返回 404，空 envId 回退默认环境', async () => {
    const cookie = await loginCookie(app);
    const missing = await getWithCookie(app, '/__admin/api/plugins?envId=__missing__', cookie);
    expect(missing.status).toBe(404);
    const missingBody = await readJsonBody(missing);
    expect(missingBody.ok).toBe(false);
    expect(String(missingBody.error)).toContain('环境不存在');

    const proto = await getWithCookie(app, '/__admin/api/plugins?envId=__proto__', cookie);
    expect(proto.status).toBe(404);

    const toggleMissing = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/toggle', body: { envId: '__missing__', changes: [{ name: 'ghost-plugin', enabled: true }] } });
    expect(toggleMissing.status).toBe(404);

    const toggleProto = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/toggle', body: { envId: '__proto__', changes: [{ name: 'ghost-plugin', enabled: true }] } });
    expect(toggleProto.status).toBe(404);

    const fallback = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/toggle', body: { envId: '', changes: [{ name: 'ghost-plugin', enabled: true }] } });
    expect(fallback.status).toBe(200);
    const fallbackBody = await readJsonBody(fallback);
    expect(fallbackBody.ok).toBe(true);
    expect(asArray(fallbackBody.rejected)).toContain('ghost-plugin');

    const defaultPlugins = await getWithCookie(app, '/__admin/api/plugins', cookie);
    expect(defaultPlugins.status).toBe(200);
    const defaultBody = await readJsonBody(defaultPlugins);
    expect(defaultBody.ok).toBe(true);
    expect(asObject(defaultBody.env).id).toBe('default');
  });

  it('plugins/toggle 缺少或空 changes 返回 400，plugins/batch 未知 action 或空 names 返回 400', async () => {
    const cookie = await loginCookie(app);
    const absent = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/toggle', body: { envId: 'default' } });
    expect(absent.status).toBe(400);
    expect(String((await readJsonBody(absent)).error)).toContain('缺少插件启用变更');

    const empty = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/toggle', body: { changes: [] } });
    expect(empty.status).toBe(400);
    const emptyBody = await readJsonBody(empty);
    expect(emptyBody.ok).toBe(false);

    const blankName = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/toggle', body: { changes: [{ name: '', enabled: true }] } });
    expect(blankName.status).toBe(400);

    const bogus = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/batch', body: { action: 'bogus', names: ['x'] } });
    expect(bogus.status).toBe(400);
    expect(String((await readJsonBody(bogus)).error)).toContain('未知的批量插件操作');

    const noNames = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/batch', body: { action: 'enable' } });
    expect(noNames.status).toBe(400);
    expect(String((await readJsonBody(noNames)).error)).toContain('未选择插件');
  });

  it('备份接口拒绝非法备份名与不存在的备份，合法备份恢复返回 taskId 并生成新环境', async () => {
    const cookie = await loginCookie(app);
    for (const badName of ['..%2Fetc', 'a%2Fb', 'a%5Cb', '..%2F..%2Fetc%2Fpasswd']) {
      const res = await sendJson(app, cookie, { method: 'POST', path: `/__admin/api/backups/${badName}/restore`, body: {} });
      expect(res.status).toBe(400);
      const body = await readJsonBody(res);
      expect(body.ok).toBe(false);
    }
    for (const badPath of ['/__admin/api/backups/../restore', '/__admin/api/backups/./restore', '/__admin/api/backups/a/b/restore', '/__admin/api/backups/%2e%2e/restore', '/__admin/api/backups/%2e/restore']) {
      const res = await sendJson(app, cookie, { method: 'POST', path: badPath, body: {} });
      expect([400, 404]).toContain(res.status);
      const body = await readJsonBody(res);
      expect(body.ok).toBe(false);
    }

    const notFound = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/backups/no-such-backup/restore', body: {} });
    expect(notFound.status).toBe(404);
    expect((await readJsonBody(notFound)).error).toBe('备份不存在');

    const backupName = 'bk-http-restore';
    const backupDir = path.join(paths.backupsDir, backupName);
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'data.txt'), 'restored');
    fs.writeFileSync(path.join(paths.backupsDir, `${backupName}.json`), JSON.stringify({
      dirName: backupName,
      sourceEnvId: 'old-env',
      envName: '旧环境',
      dshVersion: PRESET_VERSION,
      workDir,
      template: 'official',
    }), 'utf8');

    const badVersion = await sendJson(app, cookie, { method: 'POST', path: `/__admin/api/backups/${backupName}/restore`, body: { dshVersion: 'bad version' } });
    expect(badVersion.status).toBe(400);

    const restore = await sendJson(app, cookie, { method: 'POST', path: `/__admin/api/backups/${backupName}/restore`, body: { name: '恢复环境', dshVersion: PRESET_VERSION } });
    expect(restore.status).toBe(200);
    const restoreBody = await readJsonBody(restore);
    expect(restoreBody.ok).toBe(true);
    expect(typeof restoreBody.taskId).toBe('string');
    const taskId = String(restoreBody.taskId);
    const done = await waitForTaskDone(taskId);
    expect(done.status).toBe('success');
    const result = asObject(done.result);
    expect(result.backup).toBe(backupName);
    const restoredId = String(result.envId);
    expect(fs.existsSync(path.join(paths.envsDir, restoredId, 'data.txt'))).toBe(true);

    const taskRes = await getWithCookie(app, `/__admin/api/tasks/${taskId}`, cookie);
    expect(taskRes.status).toBe(200);
    const taskBody = await readJsonBody(taskRes);
    expect(taskBody.ok).toBe(true);
    expect(asObject(taskBody.task).status).toBe('success');
    expect(Array.isArray(taskBody.logs)).toBe(true);
  });

  it('backups/batch-delete 校验 olderThanDays 并清理旧备份', async () => {
    const cookie = await loginCookie(app);
    for (const bad of [-1, 0, 'bad', 1.5, null]) {
      const res = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/backups/batch-delete', body: { olderThanDays: bad } });
      expect(res.status).toBe(400);
      const body = await readJsonBody(res);
      expect(body.ok).toBe(false);
      expect(String(body.error)).toContain('olderThanDays');
    }

    const noField = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/backups/batch-delete', body: { names: [] } });
    expect(noField.status).toBe(200);
    expect((await readJsonBody(noField)).ok).toBe(true);

    const oldName = 'old-bk';
    const oldDir = path.join(paths.backupsDir, oldName);
    fs.mkdirSync(oldDir, { recursive: true });
    fs.writeFileSync(path.join(oldDir, 'x.txt'), 'old');
    fs.writeFileSync(path.join(paths.backupsDir, `${oldName}.json`), JSON.stringify({
      dirName: oldName,
      createdAt: new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString(),
    }), 'utf8');
    const pruned = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/backups/batch-delete', body: { olderThanDays: 1 } });
    expect(pruned.status).toBe(200);
    const prunedBody = await readJsonBody(pruned);
    expect(prunedBody.ok).toBe(true);
    expect(asArray(prunedBody.succeeded)).toContain(oldName);
    expect(fs.existsSync(oldDir)).toBe(false);
  });

  it('settings/public-prefixes 拒绝脏前缀并对合法前缀去重规范化', async () => {
    const cookie = await loginCookie(app);
    const badValues = ['/%2f', '/a%2fb', '/a\\b', '/a/../b', '/a/./b', '/__admin', '/__admin/sub', '/x?y', '/x#z', '/', 'no-leading-slash', '/a//../b'];
    for (const bad of badValues) {
      const res = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/settings/public-prefixes', body: { prefixes: [bad] } });
      expect(res.status).toBe(400);
      const body = await readJsonBody(res);
      expect(body.ok).toBe(false);
      expect(String(body.error)).toContain('无效路径前缀');
    }
    const ok = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/settings/public-prefixes', body: { prefixes: ['/app/', '/app', ' /docs// ', '/blog', '', '/app/', '/docs'] } });
    expect(ok.status).toBe(200);
    const okBody = await readJsonBody(ok);
    expect(okBody.ok).toBe(true);
    expect(okBody.publicPathPrefixes).toEqual(['/app', '/docs', '/blog']);
    const settings = await getWithCookie(app, '/__admin/api/settings', cookie);
    const settingsBody = await readJsonBody(settings);
    expect(settingsBody.publicPathPrefixes).toEqual(['/app', '/docs', '/blog']);
  });

  it('dsh-versions/batch-delete 的 ok 始终等于 failed 为空', async () => {
    const cookie = await loginCookie(app);
    const empty = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/dsh-versions/batch-delete', body: { versions: [] } });
    expect(empty.status).toBe(200);
    const emptyBody = await readJsonBody(empty);
    expect(emptyBody.ok).toBe(asArray(emptyBody.failed).length === 0);
    expect(emptyBody.ok).toBe(true);

    const missing = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/dsh-versions/batch-delete', body: { versions: ['no-such-version'] } });
    expect(missing.status).toBe(200);
    const missingBody = await readJsonBody(missing);
    expect(missingBody.ok).toBe(asArray(missingBody.failed).length === 0);

    const invalid = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/dsh-versions/batch-delete', body: { versions: ['../evil'] } });
    expect(invalid.status).toBe(200);
    const invalidBody = await readJsonBody(invalid);
    expect(asArray(invalidBody.failed).length).toBe(1);
    expect(invalidBody.ok).toBe(false);
    expect(invalidBody.ok).toBe(asArray(invalidBody.failed).length === 0);

    const preset = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/dsh-versions/batch-delete', body: { versions: [PRESET_VERSION] } });
    expect(preset.status).toBe(200);
    const presetBody = await readJsonBody(preset);
    expect(asArray(presetBody.failed).length).toBe(1);
    expect(presetBody.ok).toBe(false);
  });

  it('logs/recent 返回 items/lines/nextSeq 且 state 环境列表为轻量统计', async () => {
    const cookie = await loginCookie(app);
    const logs = await getWithCookie(app, '/__admin/api/logs/recent', cookie);
    expect(logs.status).toBe(200);
    const logsBody = await readJsonBody(logs);
    expect(logsBody.ok).toBe(true);
    const items = asArray(logsBody.items);
    const lines = asArray(logsBody.lines);
    expect(Array.isArray(logsBody.items)).toBe(true);
    expect(Array.isArray(logsBody.lines)).toBe(true);
    expect(lines.length).toBe(items.length);
    expect(typeof logsBody.nextSeq).toBe('number');
    const lastItem = items.length ? asObject(items[items.length - 1]) : null;
    expect(logsBody.nextSeq).toBe(lastItem ? Number(lastItem.seq) + 1 : 0);

    const stateRes = await getWithCookie(app, '/__admin/api/state', cookie);
    const state = await readJsonBody(stateRes);
    const envs = asArray(state.environments);
    expect(envs.length).toBeGreaterThan(0);
    for (const item of envs) {
      const env = asObject(item);
      expect(env.size).toBe(0);
      expect(typeof env.dirExists).toBe('boolean');
    }
    expect(Array.isArray(state.tasks)).toBe(true);
    expect(asObject(state.auth).envManaged).toBe(true);
  });

  it('tool-configs/custom DELETE 只移除登记不删除磁盘文件', async () => {
    const cookie = await loginCookie(app);
    const customFile = path.join(workDir, 'custom.env');
    fs.writeFileSync(customFile, 'APP_ENV=test\n', 'utf8');
    const badCreate = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/tool-configs/custom', body: { name: '相对路径', path: 'relative/file.env' } });
    expect(badCreate.status).toBe(400);

    const created = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/tool-configs/custom', body: { name: '测试自定义配置', path: customFile, note: '临时' } });
    expect(created.status).toBe(200);
    const createdBody = await readJsonBody(created);
    expect(createdBody.ok).toBe(true);
    const item = asObject(createdBody.item);
    const id = String(item.id);
    expect(id.startsWith('cc-')).toBe(true);
    expect(item.path).toBe(customFile);

    const del = await sendJson(app, cookie, { method: 'DELETE', path: `/__admin/api/tool-configs/custom/${encodeURIComponent(id)}?deleteFile=1`, body: {} });
    expect(del.status).toBe(200);
    expect((await readJsonBody(del)).ok).toBe(true);
    expect(fs.existsSync(customFile)).toBe(true);
    expect(fs.readFileSync(customFile, 'utf8')).toBe('APP_ENV=test\n');
    const list = await getWithCookie(app, '/__admin/api/tool-configs/custom', cookie);
    const listBody = await readJsonBody(list);
    const ids = asArray(listBody.items).map((entry) => String(asObject(entry).id));
    expect(ids).not.toContain(id);
  });

  it('plugins/exemptions 校验空键与非法版本键并支持写入撤销，plugins/build-approval 写入构建许可', async () => {
    const cookie = await loginCookie(app);
    const missingKey = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/exemptions', body: { envId: 'default' } });
    expect(missingKey.status).toBe(400);
    expect(String((await readJsonBody(missingKey)).error)).toContain('缺少插件版本键');

    const blankKey = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/exemptions', body: { key: '   ' } });
    expect(blankKey.status).toBe(400);
    for (const badKey of ['no-version-at', 'demo-plug@latest', 'demo-plug@^1.0.0', '__proto__@1.0.0']) {
      const res = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/exemptions', body: { key: badKey } });
      expect(res.status).toBe(400);
      const body = await readJsonBody(res);
      expect(body.ok).toBe(false);
    }
    const badDshVersion = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/exemptions', body: { key: 'demo-plug@1.0.0', dshVersions: ['bad version'] } });
    expect(badDshVersion.status).toBe(400);

    const granted = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/exemptions', body: { envId: 'default', key: 'demo-plug@1.0.0' } });
    expect(granted.status).toBe(200);
    const grantedBody = await readJsonBody(granted);
    expect(grantedBody.ok).toBe(true);
    expect(asObject(grantedBody.exemptions)['demo-plug@1.0.0']).toEqual([PRESET_VERSION]);

    const revoked = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/exemptions', body: { key: 'demo-plug@1.0.0', grant: false } });
    expect(revoked.status).toBe(200);
    const revokedBody = await readJsonBody(revoked);
    expect(revokedBody.ok).toBe(true);
    expect(asObject(revokedBody.exemptions)['demo-plug@1.0.0']).toBeUndefined();

    const approval = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/build-approval', body: { envId: 'default', keys: ['ssh2', 'cpu-features', 'bad:key', 'line\nbreak'] } });
    expect(approval.status).toBe(200);
    expect((await readJsonBody(approval)).ok).toBe(true);
    const ymlFile = path.join(paths.envsDir, 'default', 'profiles', 'web', 'pnpm-workspace.yaml');
    expect(fs.existsSync(ymlFile)).toBe(true);
    const parsed: unknown = YAML.parse(fs.readFileSync(ymlFile, 'utf8'));
    const allowBuilds = asObject(asObject(parsed).allowBuilds);
    expect(allowBuilds.ssh2).toBe(true);
    expect(allowBuilds['cpu-features']).toBe(true);
    expect(allowBuilds['bad:key']).toBeUndefined();
    expect(Object.keys(allowBuilds).length).toBe(2);

    const emptyKeys = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/build-approval', body: { keys: [] } });
    expect(emptyKeys.status).toBe(200);
    expect((await readJsonBody(emptyKeys)).ok).toBe(true);

    const unknownEnv = await sendJson(app, cookie, { method: 'POST', path: '/__admin/api/plugins/build-approval', body: { envId: '__missing__', keys: ['x'] } });
    expect(unknownEnv.status).toBe(404);
  });

  it('metrics/memory 返回分项内存统计结构', async () => {
    const cookie = await loginCookie(app);
    const res = await getWithCookie(app, '/__admin/api/metrics/memory', cookie);
    expect(res.status).toBe(200);
    const body = await readJsonBody(res);
    expect(body.ok).toBe(true);
    for (const key of ['managementRss', 'managementHeap', 'dshMainRss', 'pluginTotalRss', 'terminalTotalRss', 'otherTotalRss', 'totalRss']) {
      expect(typeof body[key]).toBe('number');
    }
    expect(Array.isArray(body.topProcesses)).toBe(true);
    expect(typeof body.updatedAt).toBe('number');
  });
});
