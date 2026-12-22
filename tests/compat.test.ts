// 被测对象：src/server/compat.ts 的注入、loopback 替换、token 解析与兼容判断
import { describe, it, expect } from '@rstest/core';

import { injectIntoHead, replaceLoopback, extractLaunchToken, LOOPBACK_NEEDLE, classifyCompat, satisfiesDsh, maskToken } from '../src/server/compat';

describe('compat', () => {
  it('HTML head 注入幂等', () => {
    const html = '<html><head><meta charset="utf-8"></head><body>hi</body></html>';
    const out = injectIntoHead(html);
    expect(out).toContain('crypto.randomUUID=function');
    expect(out.startsWith('<html><head>')).toBe(true);
    expect(injectIntoHead(out)).toBe(out);
    expect(injectIntoHead('<body>no head</body>')).toContain('crypto.randomUUID=function');
  });

  it('loopback 替换计数正确', () => {
    const js = `function a(){return ${LOOPBACK_NEEDLE}};function b(){return ${LOOPBACK_NEEDLE}}`;
    const r = replaceLoopback(js);
    expect(r.replaced).toBe(2);
    expect(r.code).toBe('function a(){return true};function b(){return true}');
    expect(replaceLoopback('var x=1').replaced).toBe(0);
  });

  it('launch token 正则取最后一次匹配并脱敏', () => {
    const text = 'first http://127.0.0.1:3079/?token=aaaaaaaaaaaaaaaaaaaa\nsecond http://127.0.0.1:3079/?token=bbbbbbbbbbbbbbbbbbbb';
    expect(extractLaunchToken(text)).toBe('bbbbbbbbbbbbbbbbbbbb');
    expect(extractLaunchToken('nothing here')).toBe(null);
    expect(maskToken('abcdefghijklmnop')).toBe('abcd****mnop');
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
