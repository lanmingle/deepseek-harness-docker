// 被测对象：中文 i18n 字典完整性（固定 zh 对象、状态枚举、四字菜单键、非空键值与缺键回退）
import { describe, expect, it } from '@rstest/core';

import { MESSAGES, useI18n } from '@/shared/i18n';

const MENU_KEYS = [
  'overview',
  'versions',
  'environments',
  'storage',
  'files',
  'terminal',
  'toolConfigs',
  'plugins',
  'logs',
  'settings',
  'settingsGeneral',
  'settingsCleanup',
  'settingsAccount',
];

const STATE_KEYS = ['running', 'starting', 'stopped', 'error'];

const COMPAT_KEYS = ['compatible', 'incompatible', 'exempted'];

const REMOVED_KEYS = ['wrongPassword', 'changePassword', 'refresh', 'save', 'delete', 'edit', 'retry'];

describe('i18n 中文字典', () => {
  it('useI18n 返回固定中文语言与稳定对象引用', () => {
    const first = useI18n();
    const second = useI18n();
    expect(first.lang).toBe('zh');
    expect(first).toBe(second);
    expect(typeof first.t).toBe('function');
  });

  it('兼容状态与运行状态枚举均有中文文案', () => {
    const { t } = useI18n();
    expect(t('compatible')).toBe('兼容');
    expect(t('incompatible')).toBe('不兼容');
    expect(t('exempted')).toBe('已豁免');
    [...COMPAT_KEYS, ...STATE_KEYS].forEach((key) => {
      expect(t(key)).not.toBe(key);
    });
  });

  it('左侧菜单动态键全部为四字中文文案', () => {
    const { t } = useI18n();
    MENU_KEYS.forEach((key) => {
      const label = t(key);
      expect(/^[\u4e00-\u9fa5]{4}$/.test(label)).toBe(true);
    });
  });

  it('字典所有键值非空且与键名不同，缺键回退键名不抛错', () => {
    const { t } = useI18n();
    Object.entries(MESSAGES).forEach(([key, value]) => {
      expect(value.trim().length).toBeGreaterThan(0);
      expect(value).not.toBe(key);
    });
    expect(t('__missing_key__')).toBe('__missing_key__');
  });

  it('已删除的 7 个无用键不再保留在字典中', () => {
    REMOVED_KEYS.forEach((key) => {
      expect(key in MESSAGES).toBe(false);
    });
  });
});
