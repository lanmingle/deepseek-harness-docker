// DSH 运行状态与环境聚合数据的 zustand 全局 store（只经 action 更新）
import { create } from 'zustand';

import { request } from '@/shared/api/client';
import type { SystemState } from '@/shared/types';

// 默认初始状态常量
const DEFAULT_SYSTEM = {
  status: null as SystemState | null,
  loading: false,
  error: null as string | null,
} as const;

// 状态字段类型层
type SystemFields = {
  status: SystemState | null;
  loading: boolean;
  error: string | null;
};

// 动作方法类型层
type SystemActions = {
  fetchState: () => Promise<void>;
  controlDsh: (action: 'start' | 'stop' | 'restart') => Promise<void>;
};

// 合并 store 类型层
type SystemStore = SystemFields & SystemActions;

/** 自定义 Hook：useSystemStore 提供状态或副作用封装。
 */
export const useSystemStore = create<SystemStore>()((set, get) => ({
  // 应用默认初始字段
  ...DEFAULT_SYSTEM,
  fetchState: async () => {
    set({ loading: true });
    try {
      const data = await request<SystemState>('/state');
      set({ status: data, error: null, loading: false });
    } catch (e: unknown) {
      set({ error: e instanceof Error ? e.message : String(e), loading: false });
    }
  },
  controlDsh: async (action) => {
    await request(`/dsh/${action}`, { method: 'POST' });
    const current = get().status;
    if (current) {
      set({ status: { ...current, dsh: { ...current.dsh, state: action === 'stop' ? 'stopped' : 'starting' } } });
    }
  },
}));
