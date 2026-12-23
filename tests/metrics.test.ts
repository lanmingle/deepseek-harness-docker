// 被测对象：src/server/metrics.ts 的内存分解统计（Linux 读取 /proc 进程数据，非 Linux 走回退分支）
import { describe, it, expect } from '@rstest/core';

import { getMemoryBreakdown } from '../src/server/metrics';

describe('metrics memory breakdown', () => {
  it('getMemoryBreakdown 返回管理服务、DSH、插件、终端分项与总 RSS 数值结构且不抛错', () => {
    const data = getMemoryBreakdown();
    const numericKeys = ['managementRss', 'managementHeap', 'dshMainRss', 'pluginTotalRss', 'terminalTotalRss', 'otherTotalRss', 'totalRss', 'updatedAt'] as const;
    for (const key of numericKeys) {
      expect(typeof data[key]).toBe('number');
      expect(Number.isFinite(data[key])).toBe(true);
      expect(data[key]).toBeGreaterThanOrEqual(0);
    }
    expect(data.updatedAt).toBeGreaterThan(0);
    expect(data.totalRss).toBeGreaterThan(0);
    expect(Array.isArray(data.topProcesses)).toBe(true);
    for (const item of data.topProcesses) {
      expect(typeof item.pid).toBe('number');
      expect(typeof item.label).toBe('string');
      expect(typeof item.rssBytes).toBe('number');
      expect(['management', 'dsh-main', 'plugin', 'terminal', 'other']).toContain(item.kind);
    }
  });
});
