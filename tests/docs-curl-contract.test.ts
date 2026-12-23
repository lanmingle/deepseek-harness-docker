// 被测对象：docs/接口说明.md 中全部 curl 示例与 src/server/app.ts、index.ts 路由及请求体最小字段契约的一致性
import fs from 'node:fs';
import path from 'node:path';

import { describe, it, expect } from '@rstest/core';

import { createAdminApp } from '../src/server/app';

type JsonObject = Record<string, unknown>;

interface CurlExample {
  line: number;
  method: string;
  rawUrl: string;
  path: string;
  jsonText: string | null;
  multipart: boolean;
  summary: string;
}

interface BodySchema {
  method: string;
  path: string;
  validate: (body: JsonObject) => string | null;
}

interface RouteEntry {
  method: string;
  path: string;
}

const DOC_FILE = path.resolve(process.cwd(), 'docs', '接口说明.md');
const SHELL_VARIABLE_RE = /\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*/;
const VALUE_FLAGS = new Set([
  '-X', '--request', '-H', '--header', '-d', '--data', '--data-raw', '--data-binary', '--data-urlencode',
  '-F', '--form', '-b', '--cookie', '-c', '--cookie-jar', '-o', '--output', '-A', '--user-agent',
  '-e', '--referer', '-u', '--user', '-m', '--max-time', '--connect-timeout', '-w', '--write-out',
  '--resolve', '-x', '--proxy', '-T', '--upload-file',
]);

const isPlainObject = (value: unknown): value is JsonObject => {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
};

const isNonEmptyString = (value: unknown): value is string => {
  return typeof value === 'string' && value.trim().length > 0;
};

const isStringArray = (value: unknown): value is string[] => {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
};

const isNonEmptyStringArray = (value: unknown): value is string[] => {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.trim().length > 0);
};

const hasField = (body: JsonObject, key: string): boolean => {
  return Object.prototype.hasOwnProperty.call(body, key);
};

const checkOptionalString = (body: JsonObject, key: string): string | null => {
  if (body[key] !== undefined && typeof body[key] !== 'string') {
    return `字段 ${key} 必须为字符串`;
  }
  return null;
};

const checkOptionalBoolean = (body: JsonObject, key: string): string | null => {
  if (body[key] !== undefined && typeof body[key] !== 'boolean') {
    return `字段 ${key} 必须为布尔值`;
  }
  return null;
};

const checkOptionalEnum = (body: JsonObject, key: string, allowed: string[]): string | null => {
  if (body[key] !== undefined && !allowed.includes(String(body[key]))) {
    return `字段 ${key} 取值必须为 ${allowed.join('/')} 之一`;
  }
  return null;
};

const tokenizeShell = (input: string): string[] => {
  const tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < input.length && ['"', '\\', '$', '`'].includes(input[i + 1])) {
        current += input[i + 1];
        i += 1;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (quote !== null) {
    throw new Error('shell 引号未闭合');
  }
  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
};

const stripCommandWrapper = (text: string): string => {
  const trimmed = text.trim();
  const assign = trimmed.match(/^[A-Za-z_][A-Za-z0-9_]*=\$\(([\s\S]*)\)$/);
  if (assign) {
    return assign[1].trim();
  }
  return trimmed;
};

const extractLogicalCommands = (docText: string): { line: number; text: string }[] => {
  const lines = docText.split(/\r?\n/);
  const commands: { line: number; text: string }[] = [];
  let inBashFence = false;
  let pending = '';
  let pendingLine = 0;
  const flushPending = (): void => {
    if (!pending) {
      return;
    }
    const text = pending.replace(/\\\s*$/, '').trim();
    if (text) {
      commands.push({ line: pendingLine, text });
    }
    pending = '';
  };
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const trimmed = lines[i].trim();
    if (!inBashFence) {
      if (trimmed.startsWith('```') && trimmed.slice(3).trim().toLowerCase() === 'bash') {
        inBashFence = true;
      }
      continue;
    }
    if (trimmed.startsWith('```')) {
      flushPending();
      inBashFence = false;
      continue;
    }
    if (!pending) {
      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }
      pendingLine = lineNo;
      pending = trimmed;
    } else {
      const base = pending.replace(/\\\s*$/, '').trimEnd();
      pending = `${base} ${trimmed}`;
    }
    if (!trimmed.endsWith('\\')) {
      flushPending();
    }
  }
  flushPending();
  return commands;
};

const extractUrlPath = (rawUrl: string): string => {
  let rest = rawUrl;
  const schemeIdx = rest.indexOf('://');
  if (schemeIdx !== -1) {
    const slashIdx = rest.indexOf('/', schemeIdx + 3);
    rest = slashIdx === -1 ? '/' : rest.slice(slashIdx);
  }
  const queryIdx = rest.indexOf('?');
  if (queryIdx !== -1) {
    rest = rest.slice(0, queryIdx);
  }
  const hashIdx = rest.indexOf('#');
  if (hashIdx !== -1) {
    rest = rest.slice(0, hashIdx);
  }
  return rest || '/';
};

const normalizeUrlPath = (rawPath: string): string => {
  return rawPath.split('/').map((segment) => (SHELL_VARIABLE_RE.test(segment) ? ':param' : segment)).join('/');
};

const parseCurlCommand = (line: number, text: string): CurlExample => {
  const command = stripCommandWrapper(text);
  const tokens = tokenizeShell(command);
  if (tokens[0] !== 'curl') {
    throw new Error(`第 ${line} 行不是 curl 命令: ${command.slice(0, 100)}`);
  }
  let method = '';
  let url = '';
  let jsonText: string | null = null;
  let multipart = false;
  let hasData = false;
  let i = 1;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok === '-X' || tok === '--request') {
      method = String(tokens[i + 1] || '').toUpperCase();
      i += 2;
      continue;
    }
    if (tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary' || tok === '--data-urlencode') {
      if (tokens[i + 1] === undefined) {
        throw new Error(`第 ${line} 行 ${tok} 缺少参数`);
      }
      jsonText = tokens[i + 1];
      hasData = true;
      i += 2;
      continue;
    }
    if (tok === '-F' || tok === '--form') {
      multipart = true;
      i += 2;
      continue;
    }
    if (VALUE_FLAGS.has(tok)) {
      i += 2;
      continue;
    }
    if (tok.startsWith('-')) {
      i += 1;
      continue;
    }
    if (!url) {
      url = tok;
    }
    i += 1;
  }
  if (!url) {
    throw new Error(`第 ${line} 行 curl 缺少 URL: ${command.slice(0, 100)}`);
  }
  const finalMethod = method || (hasData || multipart ? 'POST' : 'GET');
  const rawPath = extractUrlPath(url);
  return {
    line,
    method: finalMethod,
    rawUrl: url,
    path: normalizeUrlPath(rawPath),
    jsonText: multipart ? null : jsonText,
    multipart,
    summary: `${finalMethod} ${url}`,
  };
};

const parseDocExamples = (docText: string): CurlExample[] => {
  const commands = extractLogicalCommands(docText);
  const examples: CurlExample[] = [];
  for (const item of commands) {
    const command = stripCommandWrapper(item.text);
    if (!/^curl(\s|$)/.test(command)) {
      continue;
    }
    examples.push(parseCurlCommand(item.line, item.text));
  }
  return examples;
};

const collectRouteTable = (): RouteEntry[] => {
  const app = createAdminApp();
  const table: RouteEntry[] = [];
  for (const route of app.routes) {
    if (route.path.endsWith('/*')) {
      continue;
    }
    table.push({ method: String(route.method).toUpperCase(), path: route.path });
  }
  // index.ts 绕过 Hono 直接处理的 SSE 与流式下载接口
  table.push({ method: 'GET', path: '/__admin/api/events' });
  table.push({ method: 'GET', path: '/__admin/api/files/download' });
  table.push({ method: 'GET', path: '/__admin/api/storage/download-log' });
  return table;
};

const pathMatches = (pattern: string, actual: string): boolean => {
  const patternSegs = pattern.split('/').filter((s) => s.length > 0);
  const actualSegs = actual.split('/').filter((s) => s.length > 0);
  for (let i = 0; i < patternSegs.length; i++) {
    const p = patternSegs[i];
    if (p === '*') {
      return true;
    }
    if (i >= actualSegs.length) {
      return false;
    }
    const a = actualSegs[i];
    if (p.startsWith(':')) {
      if (!a) {
        return false;
      }
      continue;
    }
    if (a !== p) {
      return false;
    }
  }
  return patternSegs.length === actualSegs.length;
};

const SCHEMAS: BodySchema[] = [
  {
    method: 'POST',
    path: '/__admin/api/auth/login',
    validate: (body) => (isNonEmptyString(body.password) ? null : 'auth/login 缺少非空字符串 password'),
  },
  {
    method: 'POST',
    path: '/__admin/api/auth/password',
    validate: (body) => {
      if (!isNonEmptyString(body.oldPassword)) {
        return 'auth/password 缺少非空字符串 oldPassword';
      }
      if (!isNonEmptyString(body.newPassword)) {
        return 'auth/password 缺少非空字符串 newPassword';
      }
      return null;
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/envs/preflight',
    validate: (body) => {
      if (!isNonEmptyString(body.targetDshVersion)) {
        return 'envs/preflight 缺少非空字符串 targetDshVersion';
      }
      return checkOptionalString(body, 'sourceEnvId') || checkOptionalEnum(body, 'source', ['env', 'template', 'blank']);
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/envs',
    validate: (body) => {
      if (!isNonEmptyString(body.dshVersion)) {
        return 'envs 创建接口缺少非空字符串 dshVersion';
      }
      return checkOptionalString(body, 'name')
        || checkOptionalString(body, 'sourceEnvId')
        || checkOptionalString(body, 'workDirMode')
        || checkOptionalEnum(body, 'source', ['template', 'clone', 'blank'])
        || checkOptionalEnum(body, 'pluginStrategy', ['disable', 'replace', 'keep', 'exempt'])
        || checkOptionalBoolean(body, 'switchAfter')
        || checkOptionalBoolean(body, 'includeSessions')
        || (body.exemptSpecs !== undefined && !isStringArray(body.exemptSpecs) ? '字段 exemptSpecs 必须为字符串数组' : null);
    },
  },
  {
    method: 'PATCH',
    path: '/__admin/api/envs/:id',
    validate: (body) => checkOptionalString(body, 'name') || checkOptionalString(body, 'note') || checkOptionalString(body, 'workDir') || checkOptionalString(body, 'dshVersion'),
  },
  {
    method: 'POST',
    path: '/__admin/api/envs/batch-delete',
    validate: (body) => {
      if (!isStringArray(body.ids)) {
        return 'envs/batch-delete 缺少字符串数组 ids';
      }
      return checkOptionalBoolean(body, 'backup');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/envs/:id/switch',
    validate: (body) => checkOptionalBoolean(body, 'disableIncompatible'),
  },
  {
    method: 'POST',
    path: '/__admin/api/envs/:id/change-version',
    validate: (body) => {
      if (!isNonEmptyString(body.targetVersion)) {
        return 'envs/:id/change-version 缺少非空字符串 targetVersion';
      }
      return checkOptionalString(body, 'mode')
        || checkOptionalEnum(body, 'pluginStrategy', ['disable', 'replace', 'keep', 'exempt'])
        || checkOptionalBoolean(body, 'switchAfter')
        || checkOptionalString(body, 'newName');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/envs/:id/reset',
    validate: (body) => {
      const baseErr = checkOptionalEnum(body, 'mode', ['clone', 'template'])
        || checkOptionalString(body, 'sourceEnvId')
        || checkOptionalBoolean(body, 'includeSessions');
      if (baseErr) {
        return baseErr;
      }
      if (body.mode === 'clone' && !isNonEmptyString(body.sourceEnvId)) {
        return 'envs/:id/reset 克隆模式必须提供非空字符串 sourceEnvId';
      }
      return null;
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/dsh-versions/install',
    validate: (body) => (isNonEmptyString(body.version) ? null : 'dsh-versions/install 缺少非空字符串 version'),
  },
  {
    method: 'POST',
    path: '/__admin/api/dsh-versions/batch-delete',
    validate: (body) => (isStringArray(body.versions) ? null : 'dsh-versions/batch-delete 缺少字符串数组 versions'),
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/install',
    validate: (body) => {
      if (!isNonEmptyString(body.spec)) {
        return 'plugins/install 缺少非空字符串 spec';
      }
      return checkOptionalString(body, 'envId')
        || checkOptionalBoolean(body, 'saveExact')
        || checkOptionalBoolean(body, 'exempt')
        || (body.approvedBuilds !== undefined && !isStringArray(body.approvedBuilds) ? '字段 approvedBuilds 必须为字符串数组' : null);
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/install-batch',
    validate: (body) => {
      const specsOk = isNonEmptyStringArray(body.specs) || isNonEmptyString(body.specs);
      if (!specsOk) {
        return 'plugins/install-batch 缺少非空 specs 数组或清单字符串';
      }
      return checkOptionalString(body, 'envId');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/remove',
    validate: (body) => {
      if (!isNonEmptyStringArray(body.names) && !isNonEmptyString(body.name)) {
        return 'plugins/remove 必须提供非空 names 数组或非空 name 字符串';
      }
      return checkOptionalString(body, 'envId');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/toggle',
    validate: (body) => {
      if (!Array.isArray(body.changes) || body.changes.length === 0) {
        return 'plugins/toggle 必须提供非空 changes 数组（每项含 name 与 enabled），旧版 names/enabled 平铺字段不会生效';
      }
      for (const item of body.changes) {
        if (!isPlainObject(item)) {
          return 'plugins/toggle 的 changes 元素必须是对象';
        }
        if (!isNonEmptyString(item.name)) {
          return 'plugins/toggle 的 changes 元素缺少非空字符串 name';
        }
        if (typeof item.enabled !== 'boolean') {
          return 'plugins/toggle 的 changes 元素缺少布尔字段 enabled';
        }
        if (item.kind !== undefined && typeof item.kind !== 'string') {
          return 'plugins/toggle 的 changes 元素 kind 必须为字符串';
        }
      }
      return checkOptionalString(body, 'envId');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/update',
    validate: (body) => {
      if (!isNonEmptyString(body.name) || !isNonEmptyString(body.version)) {
        return 'plugins/update 必须同时提供非空字符串 name 与 version';
      }
      return checkOptionalString(body, 'envId') || checkOptionalBoolean(body, 'exempt');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/batch',
    validate: (body) => {
      const actionErr = checkOptionalEnum(body, 'action', ['enable', 'disable', 'upgrade-compatible', 'remove']);
      if (actionErr) {
        return actionErr;
      }
      if (!isNonEmptyString(body.action)) {
        return 'plugins/batch 缺少 action';
      }
      if (!isNonEmptyStringArray(body.names)) {
        return 'plugins/batch 缺少非空字符串数组 names';
      }
      return checkOptionalString(body, 'envId');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/build-approval',
    validate: (body) => {
      if (!isStringArray(body.keys)) {
        return 'plugins/build-approval 缺少字符串数组 keys';
      }
      return checkOptionalString(body, 'envId');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/exemptions',
    validate: (body) => {
      if (!isNonEmptyString(body.key)) {
        return 'plugins/exemptions 缺少非空字符串 key（格式为「包名@精确版本」）';
      }
      if (body.dshVersions !== undefined && !isStringArray(body.dshVersions)) {
        return '字段 dshVersions 必须为字符串数组';
      }
      return checkOptionalBoolean(body, 'grant') || checkOptionalString(body, 'envId');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/safe-mode',
    validate: (body) => checkOptionalEnum(body, 'mode', ['disable', 'restore']) || checkOptionalString(body, 'envId'),
  },
  {
    method: 'POST',
    path: '/__admin/api/plugins/sync',
    validate: (body) => {
      if (!isNonEmptyString(body.sourceEnvId) || !isNonEmptyString(body.targetEnvId)) {
        return 'plugins/sync 必须提供非空字符串 sourceEnvId 与 targetEnvId';
      }
      return checkOptionalEnum(body, 'mode', ['exact', 'merge'])
        || checkOptionalEnum(body, 'onIncompat', ['best', 'skip'])
        || checkOptionalBoolean(body, 'dryRun');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/backups/batch-delete',
    validate: (body) => {
      if (hasField(body, 'olderThanDays')) {
        const days = body.olderThanDays;
        if (typeof days !== 'number' || !Number.isInteger(days) || days < 1) {
          return 'backups/batch-delete 的 olderThanDays 必须为大于等于 1 的整数';
        }
      }
      if (body.names !== undefined && !isStringArray(body.names)) {
        return '字段 names 必须为字符串数组';
      }
      return checkOptionalBoolean(body, 'all');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/backups/:name/restore',
    validate: (body) => checkOptionalString(body, 'name') || checkOptionalString(body, 'dshVersion'),
  },
  {
    method: 'POST',
    path: '/__admin/api/settings/registry',
    validate: (body) => (hasField(body, 'registry') && typeof body.registry === 'string' ? null : 'settings/registry 缺少字符串字段 registry'),
  },
  {
    method: 'POST',
    path: '/__admin/api/settings/registry/test',
    validate: (body) => checkOptionalString(body, 'registry'),
  },
  {
    method: 'POST',
    path: '/__admin/api/settings/public-prefixes',
    validate: (body) => (isStringArray(body.prefixes) ? null : 'settings/public-prefixes 缺少字符串数组 prefixes'),
  },
  {
    method: 'POST',
    path: '/__admin/api/storage/clean',
    validate: (body) => checkOptionalEnum(body, 'kind', ['log', 'plugin-logs', 'temp-dirs', 'prune-deps', 'prune-store', 'prune-programs'])
      || (hasField(body, 'kind') ? null : 'storage/clean 缺少 kind')
      || checkOptionalString(body, 'envId'),
  },
  {
    method: 'PUT',
    path: '/__admin/api/files/write',
    validate: (body) => {
      if (!isNonEmptyString(body.path)) {
        return 'files/write 缺少非空字符串 path';
      }
      if (!hasField(body, 'content') || typeof body.content !== 'string') {
        return 'files/write 缺少字符串字段 content';
      }
      return checkOptionalBoolean(body, 'onlyNew') || checkOptionalString(body, 'expectedMtime');
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/files/mkdir',
    validate: (body) => {
      if (!isNonEmptyString(body.path) || !isNonEmptyString(body.name)) {
        return 'files/mkdir 必须同时提供非空字符串 path 与 name';
      }
      return null;
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/files/rename',
    validate: (body) => {
      if (!isNonEmptyString(body.from) || !isNonEmptyString(body.to)) {
        return 'files/rename 必须同时提供非空字符串 from 与 to';
      }
      return null;
    },
  },
  {
    method: 'POST',
    path: '/__admin/api/files/delete',
    validate: (body) => (isNonEmptyStringArray(body.paths) ? null : 'files/delete 缺少非空字符串数组 paths'),
  },
  {
    method: 'POST',
    path: '/__admin/api/terminal/kill',
    validate: (body) => (isNonEmptyString(body.id) ? null : 'terminal/kill 缺少非空字符串 id'),
  },
  {
    method: 'POST',
    path: '/__admin/api/tool-configs/custom',
    validate: (body) => {
      if (!isNonEmptyString(body.name)) {
        return 'tool-configs/custom 缺少非空字符串 name';
      }
      const hasPath = isNonEmptyString(body.path);
      const hasPaths = isNonEmptyStringArray(body.paths);
      if (!hasPath && !hasPaths) {
        return 'tool-configs/custom 必须提供非空字符串 path 或非空字符串数组 paths';
      }
      return checkOptionalString(body, 'note');
    },
  },
  {
    method: 'PATCH',
    path: '/__admin/api/tool-configs/custom/:id',
    validate: (body) => checkOptionalString(body, 'name')
      || checkOptionalString(body, 'path')
      || checkOptionalString(body, 'note')
      || (body.paths !== undefined && !isStringArray(body.paths) ? '字段 paths 必须为字符串数组' : null),
  },
  {
    method: 'PUT',
    path: '/__admin/api/tool-configs/save/:key',
    validate: (body) => (hasField(body, 'content') && typeof body.content === 'string' ? null : 'tool-configs/save/:key 缺少字符串字段 content'),
  },
  {
    method: 'DELETE',
    path: '/__admin/api/tool-configs/backups/:key',
    validate: (body) => (isNonEmptyString(body.fileName) ? null : 'DELETE tool-configs/backups/:key 缺少非空字符串 fileName'),
  },
  {
    method: 'POST',
    path: '/__admin/api/tool-configs/restore/:key',
    validate: (body) => (isNonEmptyString(body.fileName) ? null : 'tool-configs/restore/:key 缺少非空字符串 fileName'),
  },
  {
    method: 'POST',
    path: '/__admin/api/tool-configs/ssh/generate-key',
    validate: (body) => checkOptionalString(body, 'comment'),
  },
  {
    method: 'POST',
    path: '/__admin/api/tool-configs/ssh/authorized-keys',
    validate: (body) => {
      if (isNonEmptyString(body.publicKey)) {
        return null;
      }
      if (body.action === 'remove' && typeof body.index === 'number' && Number.isInteger(body.index) && body.index >= 0) {
        return null;
      }
      return 'tool-configs/ssh/authorized-keys 必须提供非空 publicKey，或 action 为 remove 且 index 为非负整数';
    },
  },
];

describe('docs/接口说明.md curl 契约', () => {
  it('全部 /__admin/api curl 示例路由存在且 JSON 请求体符合最小字段契约', () => {
    if (!fs.existsSync(DOC_FILE)) {
      console.warn(`[docs-curl-contract] 未找到 ${DOC_FILE}，跳过 curl 契约校验`);
      return;
    }
    const docText = fs.readFileSync(DOC_FILE, 'utf8');
    const examples = parseDocExamples(docText);
    const apiExamples = examples.filter((item) => item.path.startsWith('/__admin/api/'));
    expect(apiExamples.length).toBeGreaterThanOrEqual(10);

    const routes = collectRouteTable();
    const violations: string[] = [];
    const matchedSchemas = new Set<string>();
    let jsonChecked = 0;

    for (const example of apiExamples) {
      const label = `第 ${example.line} 行 curl 示例（${example.summary}）`;
      const routeExists = routes.some((route) => (route.method === example.method || route.method === 'ALL') && pathMatches(route.path, example.path));
      if (!routeExists) {
        violations.push(`${label}: 未匹配到 ${example.method} ${example.path} 对应的路由`);
        continue;
      }
      if (example.multipart || example.jsonText === null) {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(example.jsonText) as unknown;
      } catch (e) {
        violations.push(`${label}: JSON 请求体解析失败: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      if (!isPlainObject(parsed)) {
        violations.push(`${label}: JSON 请求体必须是对象`);
        continue;
      }
      if (Object.keys(parsed).length === 0) {
        violations.push(`${label}: JSON 请求体不能为空对象`);
        continue;
      }
      jsonChecked += 1;
      const schema = SCHEMAS.find((item) => item.method === example.method && pathMatches(item.path, example.path));
      if (schema) {
        matchedSchemas.add(`${schema.method} ${schema.path}`);
        const err = schema.validate(parsed);
        if (err) {
          violations.push(`${label}: ${err}`);
        }
      }
    }

    expect(jsonChecked).toBeGreaterThanOrEqual(8);
    expect(matchedSchemas.has('POST /__admin/api/plugins/toggle')).toBe(true);
    expect(matchedSchemas.has('POST /__admin/api/plugins/install')).toBe(true);
    expect(matchedSchemas.has('PUT /__admin/api/files/write')).toBe(true);
    expect(violations).toEqual([]);
  });
});
