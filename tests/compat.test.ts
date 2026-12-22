// compat.test.ts 模块：封装该文件相关的类型、常量与函数实现
import { describe, it, expect } from '@rstest/core';

import { injectIntoHead, replaceLoopback, extractLaunchToken, LOOPBACK_NEEDLE, classifyCompat, satisfiesDsh, maskToken } from '../src/server/compat';

describe('compat', () => {
  /** it 字段配置 */
  it('HTML head 注入幂等', () => {
    // 局部变量 html 用于当前步骤处理
    const html = '<html><head><meta charset="utf-8"></head><body>hi</body></html>';
    // 待输出或返回的数据，供后续处理使用
    const out = injectIntoHead(html);
    /** expect 字段配置 */
    expect(out).toContain('crypto.randomUUID=function');
    /** expect 字段配置 */
    expect(out.startsWith('<html><head>')).toBe(true);
    /** expect 字段配置 */
    expect(injectIntoHead(out)).toBe(out);
    /** expect 字段配置 */
    expect(injectIntoHead('<body>no head</body>')).toContain('crypto.randomUUID=function');
  });

  /** it 字段配置 */
  it('loopback 替换计数正确', () => {
    // 局部变量 js 用于当前步骤处理
    const js = `function a(){return ${LOOPBACK_NEEDLE}};function b(){return ${LOOPBACK_NEEDLE}}`;
    // 调用返回的结果对象，供后续处理使用
    const r = replaceLoopback(js);
    /** expect 字段配置 */
    expect(r.replaced).toBe(2);
    /** expect 字段配置 */
    expect(r.code).toBe('function a(){return true};function b(){return true}');
    /** expect 字段配置 */
    expect(replaceLoopback('var x=1').replaced).toBe(0);
  });

  /** it 字段配置 */
  it('launch token 正则取最后一次匹配并脱敏', () => {
    // 文本内容字符串，供后续处理使用
    const text = 'first http://127.0.0.1:3079/?token=aaaaaaaaaaaaaaaaaaaa\nsecond http://127.0.0.1:3079/?token=bbbbbbbbbbbbbbbbbbbb';
    /** expect 字段配置 */
    expect(extractLaunchToken(text)).toBe('bbbbbbbbbbbbbbbbbbbb');
    /** expect 字段配置 */
    expect(extractLaunchToken('nothing here')).toBe(null);
    /** expect 字段配置 */
    expect(maskToken('abcdefghijklmnop')).toBe('abcd****mnop');
  });

  /** it 字段配置 */
  it('semver 对预发布版本范围判断准确（includePrerelease）', () => {
    // 局部变量 dsh 用于当前步骤处理
    const dsh = '0.3.0-rc.4';
    /** expect 字段配置 */
    expect(satisfiesDsh(dsh, '>=0.3.0-rc.1 <0.4.0')).toBe(true);
    /** expect 字段配置 */
    expect(satisfiesDsh(dsh, '>=0.2.2-rc.1 <0.4.0-0')).toBe(true);
    /** expect 字段配置 */
    expect(satisfiesDsh(dsh, '>=0.3.0-alpha.1')).toBe(true);
    /** expect 字段配置 */
    expect(satisfiesDsh(dsh, '>=0.3.0 <0.4.0')).toBe(false);
    /** expect 字段配置 */
    expect(satisfiesDsh(dsh, '>=0.2.0 <0.3.0')).toBe(true);
    /** expect 字段配置 */
    expect(satisfiesDsh(dsh, '>=0.2.0 <0.3.0-0')).toBe(false);

    /** expect 字段配置 */
    expect(classifyCompat(dsh, { engines: { dsh: '>=0.2.2-rc.1 <0.4.0-0' } }).status).toBe('compatible');
    /** expect 字段配置 */
    expect(classifyCompat(dsh, { engines: { dsh: '<0.3.0-0' } }).status).toBe('incompatible');
    /** expect 字段配置 */
    expect(classifyCompat(dsh, { engines: { dsh: '<0.3.0-0' } }, ['0.3.0-rc.4']).status).toBe('exempted');
    /** expect 字段配置 */
    expect(classifyCompat(dsh, {}).status).toBe('unknown');
  });
});
