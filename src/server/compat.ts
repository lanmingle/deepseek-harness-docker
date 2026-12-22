// DSH 前端兼容处理：polyfill 注入、loopback 替换、launch token 解析与插件版本兼容判断
import semver from 'semver';

export const LOOPBACK_NEEDLE = 'isLoopbackHostname(pageLocation.hostname)';
export const LOOPBACK_REPLACEMENT = 'true';

export const POLYFILL_SCRIPT = '<script>(function(){try{if(typeof crypto!=="undefined"&&crypto&&typeof crypto.randomUUID!=="function"){crypto.randomUUID=function(){var b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;var h="";for(var i=0;i<16;i++){h+=b[i].toString(16).padStart(2,"0")}return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20)}}}catch(e){}})();</script>';

export const DEFAULT_TOKEN_RE_SOURCE = '(?:[?&,]|^)token[=:]\\s*["\']?([A-Za-z0-9._~-]{16,})';

export const injectIntoHead = (html: string, snippet: string = POLYFILL_SCRIPT): string => {
  if (html.includes('crypto.randomUUID=function')) {
    return html;
  }
  const lower = html.toLowerCase();
  const headIdx = lower.indexOf('<head');
  if (headIdx !== -1) {
    const closeIdx = html.indexOf('>', headIdx);
    if (closeIdx !== -1) {
      return html.slice(0, closeIdx + 1) + snippet + html.slice(closeIdx + 1);
    }
  }
  return snippet + html;
};

export const replaceLoopback = (js: string): { code: string; replaced: number } => {
  if (!js.includes(LOOPBACK_NEEDLE)) {
    return { code: js, replaced: 0 };
  }
  const parts = js.split(LOOPBACK_NEEDLE);
  const replaced = parts.length - 1;
  return { code: parts.join(LOOPBACK_REPLACEMENT), replaced };
};

export const extractLaunchToken = (text: string, customPattern?: string): string | null => {
  let re: RegExp;
  try {
    re = new RegExp(customPattern || DEFAULT_TOKEN_RE_SOURCE, 'gi');
  } catch {
    re = new RegExp(DEFAULT_TOKEN_RE_SOURCE, 'gi');
  }
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    last = m;
    if (m.index === re.lastIndex) {
      re.lastIndex += 1;
    }
  }
  if (!last) {
    return null;
  }
  const val = (last[1] !== undefined ? last[1] : last[0]).trim();
  return val || null;
};

export const maskToken = (t: string): string => {
  if (!t) {
    return '';
  }
  if (t.length <= 8) {
    return '****';
  }
  return t.slice(0, 4) + '****' + t.slice(-4);
};

export const maskTokenInLine = (line: string): string => {
  return line.replace(/(token=)([A-Za-z0-9._~-]{8,})/gi, '$1********');
};

export const satisfiesDsh = (dshVersion: string, range: string | undefined): boolean | null => {
  if (!range || typeof range !== 'string' || !range.trim()) {
    return null;
  }
  if (!semver.valid(dshVersion)) {
    return null;
  }
  try {
    return semver.satisfies(dshVersion, range, { includePrerelease: true });
  } catch {
    return null;
  }
};

export type CompatStatus = 'compatible' | 'incompatible' | 'exempted' | 'unknown';

export interface PkgMetaLike {
  engines?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  dsh?: Record<string, unknown>;
}

export const requirementText = (meta: PkgMetaLike): string => {
  if (meta.engines && meta.engines.dsh) {
    return `engines.dsh: ${meta.engines.dsh}`;
  }
  if (meta.peerDependencies && meta.peerDependencies['@deepseek-ai/dsh']) {
    return `peer @deepseek-ai/dsh: ${meta.peerDependencies['@deepseek-ai/dsh']}`;
  }
  return '未声明 engines.dsh';
};

export const classifyCompat = (dshVersion: string, meta: PkgMetaLike, exemptVersions?: string[]): { status: CompatStatus; requirement: string } => {
  if (exemptVersions && exemptVersions.includes(dshVersion)) {
    return { status: 'exempted', requirement: requirementText(meta) };
  }
  const range = (meta.engines && meta.engines.dsh) || (meta.peerDependencies && meta.peerDependencies['@deepseek-ai/dsh']) || '';
  const res = satisfiesDsh(dshVersion, range);
  if (res === null) {
    return { status: 'unknown', requirement: requirementText(meta) };
  }
  return { status: res ? 'compatible' : 'incompatible', requirement: range };
};
