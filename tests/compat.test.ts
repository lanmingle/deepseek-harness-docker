// 被测对象：src/server/compat.ts 的 crypto.randomUUID polyfill 注入、loopback 替换、launch token 解析/脱敏与 semver 兼容判定
import { describe, it, expect, afterEach } from '@rstest/core';

import { injectIntoHead, replaceLoopback, extractLaunchToken, LOOPBACK_NEEDLE, classifyCompat, satisfiesDsh, maskToken, maskTokenInLine, DEFAULT_TOKEN_RE_SOURCE } from '../src/server/compat';

afterEach(() => {
  delete process.env.DSH_TOKEN_QUERY_KEY;
});

describe('compat', () => {
  it('HTML head 注入幂等且不误命中 header 标签', () => {
    const html = '<html><head><meta charset="utf-8"></head><body>hi</body></html>';
    const out = injectIntoHead(html);
    expect(out).toContain('crypto.randomUUID=function');
    expect(out.startsWith('<html><head>')).toBe(true);
    expect(injectIntoHead(out)).toBe(out);
    expect(injectIntoHead('<body>no head</body>')).toContain('crypto.randomUUID=function');

    const withHeader = '<html><header>top</header><head data-x="1"><title>t</title></head></html>';
    const injected = injectIntoHead(withHeader);
    expect(injected.indexOf('crypto.randomUUID=function')).toBeGreaterThan(injected.indexOf('<head data-x="1">'));
    expect(injected.indexOf('crypto.randomUUID=function')).toBeLessThan(injected.indexOf('<title>'));
  });

  it('loopback 替换计数正确', () => {
    const js = `function a(){return ${LOOPBACK_NEEDLE}};function b(){return ${LOOPBACK_NEEDLE}}`;
    const r = replaceLoopback(js);
    expect(r.replaced).toBe(2);
    expect(r.code).toBe('function a(){return true};function b(){return true}');
    expect(replaceLoopback('var x=1').replaced).toBe(0);
  });

  it('launch token 正则支持行首、换行后与缩进形式并取最后一次匹配', () => {
    const text = 'first http://127.0.0.1:3079/?token=aaaaaaaaaaaaaaaaaaaa\nsecond http://127.0.0.1:3079/?token=bbbbbbbbbbbbbbbbbbbb';
    expect(extractLaunchToken(text)).toBe('bbbbbbbbbbbbbbbbbbbb');
    expect(extractLaunchToken('prefix line\ntoken: cccccccccccccccccccc')).toBe('cccccccccccccccccccc');
    expect(extractLaunchToken('prefix line\n  token=dddddddddddddddddddd')).toBe('dddddddddddddddddddd');
    expect(extractLaunchToken('token="eeeeeeeeeeeeeeeeeeee"')).toBe('eeeeeeeeeeeeeeeeeeee');
    expect(extractLaunchToken('nothing here')).toBe(null);
    expect(DEFAULT_TOKEN_RE_SOURCE).toContain('(?:[?&,\\s]|^)token[=:]');
  });

  it('maskToken 收紧短串暴露并保持长串前后各 4 位', () => {
    expect(maskToken('')).toBe('');
    expect(maskToken('short')).toBe('****');
    expect(maskToken('abcdefghijkl')).toBe('****');
    expect(maskToken('abcdefghijklm')).toBe('abcd****jklm');
    expect(maskToken('abcdefghijklmnop')).toBe('abcd****mnop');
  });

  it('maskTokenInLine 遮蔽 token=、token:、JSON、带引号与自定义键的值', () => {
    const raw = 'aaaaaaaaaaaaaaaaaaaa';
    const masked = '********';
    expect(maskTokenInLine(`http://127.0.0.1:3079/?token=${raw}&x=1`)).toBe(`http://127.0.0.1:3079/?token=${masked}&x=1`);
    expect(maskTokenInLine(`token: ${'b'.repeat(20)}`)).toBe(`token: ${masked}`);
    expect(maskTokenInLine(`token=${raw}`)).toBe(`token=${masked}`);
    expect(maskTokenInLine(`{"token":"${'c'.repeat(20)}"}`)).toBe(`{"token":"${masked}"}`);
    expect(maskTokenInLine(`"token": "${'d'.repeat(20)}"`)).toBe(`"token": "${masked}"`);
    expect(maskTokenInLine(`Authorization token: '${'e'.repeat(20)}'`)).toBe(`Authorization token: '${masked}'`);

    process.env.DSH_TOKEN_QUERY_KEY = 'secret_key';
    expect(maskTokenInLine(`x?secret_key=${'f'.repeat(20)}&y=1`)).toBe(`x?secret_key=${masked}&y=1`);
    expect(maskTokenInLine(`"secret_key": "${'g'.repeat(20)}"`)).toBe(`"secret_key": "${masked}"`);
    expect(maskTokenInLine(`token=${raw}`)).toBe(`token=${masked}`);
  });

  it('semver 对预发布版本范围判断准确（includePrerelease）', () => {
    const dsh = '0.3.0-rc.4';
    expect(satisfiesDsh(dsh, '>=0.3.0-rc.1 <0.4.0')).toBe(true);
    expect(satisfiesDsh(dsh, '>=0.2.2-rc.1 <0.4.0-0')).toBe(true);
    expect(satisfiesDsh(dsh, '>=0.3.0-alpha.1')).toBe(true);
    expect(satisfiesDsh(dsh, '>=0.3.0 <0.4.0')).toBe(false);
    expect(satisfiesDsh(dsh, '>=0.2.0 <0.3.0')).toBe(true);
    expect(satisfiesDsh(dsh, '>=0.2.0 <0.3.0-0')).toBe(false);

    expect(classifyCompat(dsh, { engines: { dsh: '>=0.2.2-rc.1 <0.4.0-0' } }).status).toBe('compatible');
    expect(classifyCompat(dsh, { engines: { dsh: '<0.3.0-0' } }).status).toBe('incompatible');
    expect(classifyCompat(dsh, { engines: { dsh: '<0.3.0-0' } }, ['0.3.0-rc.4']).status).toBe('exempted');
    expect(classifyCompat(dsh, {}).status).toBe('unknown');
  });
});
