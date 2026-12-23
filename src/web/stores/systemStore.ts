// DSH 运行状态与环境聚合数据的全局 store，只通过 action 更新
import { create } from 'zustand';

import { request } from '@/shared/api/client';
import type { SystemState } from '@/shared/types';

interface SystemStore {
  status: SystemState | null;
  loading: boolean;
  error: string | null;
  fetchState: () => Promise<void>;
  controlDsh: (action: 'start' | 'stop' | 'restart') => Promise<void>;
}

// 在途的 /state 请求，并发调用共享同一次请求结果
let inFlight: Promise<void> | null = null;

export const useSystemStore = create<SystemStore>()((set, get) => ({
  status: null,
  loading: false,
  error: null,
  fetchState: () => {
    if (inFlight) {
      return inFlight;
    }
    // 仅首次尚无状态时进入加载态，后续静默刷新避免界面闪烁
    if (get().status === null) {
      set({ loading: true });
    }
    const pending = (async () => {
      try {
        const data = await request<SystemState>('/state');
        set({ status: data, error: null, loading: false });
      } catch (e: unknown) {
        // 拉取失败保留旧状态，仅记录错误信息供页面提示与重试
        set({ error: e instanceof Error ? e.message : String(e), loading: false });
      } finally {
        inFlight = null;
      }
    })();
    inFlight = pending;
    return pending;
  },
  controlDsh: async (action) => {
    await request(`/dsh/${action}`, { method: 'POST' });
    const current = get().status;
    if (current) {
      set({
        status: {
          ...current,
          dsh: { ...current.dsh, state: action === 'stop' ? 'stopped' : 'starting', httpReady: false },
        },
      });
    }
  },
}));
