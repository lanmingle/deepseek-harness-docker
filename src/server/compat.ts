// compat.ts 模块：封装该文件相关的类型、常量与函数实现
import semver from 'semver';

/** LOOPBACK_NEEDLE 函数的业务处理逻辑。
 */
export const LOOPBACK_NEEDLE = 'isLoopbackHostname(pageLocation.hostname)';
/** LOOPBACK_REPLACEMENT 函数的业务处理逻辑。
 */
export const LOOPBACK_REPLACEMENT = 'true';

/** POLYFILL_SCRIPT 函数的业务处理逻辑。
 */
export const POLYFILL_SCRIPT = '<script>(function(){try{if(typeof crypto!=="undefined"&&crypto&&typeof crypto.randomUUID!=="function"){crypto.randomUUID=function(){var b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;var h="";for(var i=0;i<16;i++){h+=b[i].toString(16).padStart(2,"0")}return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20)}}}catch(e){}})();</script>';

/** DEFAULT_TOKEN_RE_SOURCE 函数的业务处理逻辑。
 */
export const DEFAULT_TOKEN_RE_SOURCE = '(?:[?&,]|^)token[=:]\\s*["\']?([A-Za-z0-9._~-]{16,})';

/** injectIntoHead 函数的业务处理逻辑。
 * @param html html 入参
 * @param snippet snippet 入参
 * @returns 处理结果
 */
export const injectIntoHead = (html: string, snippet: string = POLYFILL_SCRIPT): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (html.includes('crypto.randomUUID=function')) {
    return html;
  }
  // 局部变量 lower 用于当前步骤处理
  const lower = html.toLowerCase();
  // 局部变量 headIdx 用于当前步骤处理
  const headIdx = lower.indexOf('<head');
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (headIdx !== -1) {
    // 局部变量 closeIdx 用于当前步骤处理
    const closeIdx = html.indexOf('>', headIdx);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (closeIdx !== -1) {
      return html.slice(0, closeIdx + 1) + snippet + html.slice(closeIdx + 1);
    }
  }
  return snippet + html;
};

/** replaceLoopback 函数的业务处理逻辑。
 * @param js js 入参
 */
export const replaceLoopback = (js: string): { code: string; replaced: number } => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!js.includes(LOOPBACK_NEEDLE)) {
    return { code: js, replaced: 0 };
  }
  // 局部变量 parts 用于当前步骤处理
  const parts = js.split(LOOPBACK_NEEDLE);
  // 局部变量 replaced 用于当前步骤处理
  const replaced = parts.length - 1;
  return { code: parts.join(LOOPBACK_REPLACEMENT), replaced };
};

/** extractLaunchToken 函数的业务处理逻辑。
 * @param text 文本字符串
 * @param customPattern customPattern 入参
 * @returns 处理结果
 */
export const extractLaunchToken = (text: string, customPattern?: string): string | null => {
  // 局部变量 re 用于当前步骤处理
  let re: RegExp;
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    re = new RegExp(customPattern || DEFAULT_TOKEN_RE_SOURCE, 'gi');
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch {
    re = new RegExp(DEFAULT_TOKEN_RE_SOURCE, 'gi');
  }
  // 局部变量 last 用于当前步骤处理
  let last: RegExpExecArray | null = null;
  // 当前配置文件内容对象，供后续处理使用
  let m: RegExpExecArray | null;
  // 条件满足时执行对应分支处理
  /** while  字段配置 */
  while ((m = re.exec(text)) !== null) {
    last = m;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (m.index === re.lastIndex) {
      re.lastIndex += 1;
    }
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!last) {
    return null;
  }
  // 局部变量 val 用于当前步骤处理
  const val = (last[1] !== undefined ? last[1] : last[0]).trim();
  return val || null;
};

/** maskToken 函数的业务处理逻辑。
 * @param t t 入参
 * @returns 处理结果
 */
export const maskToken = (t: string): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!t) {
    return '';
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (t.length <= 8) {
    return '****';
  }
  return t.slice(0, 4) + '****' + t.slice(-4);
};

/** maskTokenInLine 函数的业务处理逻辑。
 * @param line 文本行内容
 * @returns 处理结果
 */
export const maskTokenInLine = (line: string): string => {
  return line.replace(/(token=)([A-Za-z0-9._~-]{8,})/gi, '$1********');
};

/** satisfiesDsh 函数的业务处理逻辑。
 * @param dshVersion 目标 DSH 版本号
 * @param range range 入参
 * @returns 处理结果
 */
export const satisfiesDsh = (dshVersion: string, range: string | undefined): boolean | null => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!range || typeof range !== 'string' || !range.trim()) {
    return null;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!semver.valid(dshVersion)) {
    return null;
  }
  // 尝试执行下方操作，异常时交由捕获块处理
  try {
    return semver.satisfies(dshVersion, range, { includePrerelease: true });
  // 捕获上方操作抛出的异常并执行恢复或错误处理
  } catch {
    return null;
  }
};

/** handle 函数的业务处理逻辑。
 */
export type CompatStatus = 'compatible' | 'incompatible' | 'exempted' | 'unknown';

/** handle 函数的业务处理逻辑。
 */
export interface PkgMetaLike {
  /** handle 函数的业务处理逻辑。
   */
  engines?: Record<string, string>;
  /** handle 函数的业务处理逻辑。
   */
  peerDependencies?: Record<string, string>;
  /** handle 函数的业务处理逻辑。
   */
  dsh?: Record<string, unknown>;
}

/** requirementText 函数的业务处理逻辑。
 * @param meta meta 入参
 * @returns 处理结果
 */
export const requirementText = (meta: PkgMetaLike): string => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (meta.engines && meta.engines.dsh) {
    return `engines.dsh: ${meta.engines.dsh}`;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (meta.peerDependencies && meta.peerDependencies['@deepseek-ai/dsh']) {
    return `peer @deepseek-ai/dsh: ${meta.peerDependencies['@deepseek-ai/dsh']}`;
  }
  return '未声明 engines.dsh';
};

/** classifyCompat 函数的业务处理逻辑。
 * @param dshVersion 目标 DSH 版本号
 * @param meta meta 入参
 * @param exemptVersions exemptVersions 入参
 */
export const classifyCompat = (dshVersion: string, meta: PkgMetaLike, exemptVersions?: string[]): { status: CompatStatus; requirement: string } => {
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (exemptVersions && exemptVersions.includes(dshVersion)) {
    return { status: 'exempted', requirement: requirementText(meta) };
  }
  // 局部变量 range 用于当前步骤处理
  const range = (meta.engines && meta.engines.dsh) || (meta.peerDependencies && meta.peerDependencies['@deepseek-ai/dsh']) || '';
  // 上游或文件系统响应对象，供后续处理使用
  const res = satisfiesDsh(dshVersion, range);
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (res === null) {
    return { status: 'unknown', requirement: requirementText(meta) };
  }
  return { status: res ? 'compatible' : 'incompatible', requirement: range };
};
