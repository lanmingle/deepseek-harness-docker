// 终端标签页跨路由缓存 store：离开页面后保留标签与 PTY 会话 ID，返回时自动恢复并重连
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { STORAGE_PREFIX } from '@/config/constants';

/** 单个终端标签的会话信息。 */
export interface TerminalTab {
  key: string;
  /** 已绑定的后端 PTY 会话 ID；新建标签尚未收到 ready 时为空 */
  sessionId: string | null;
  cwd: string;
  title: string;
  /** 递增后作为组件 key 的一部分，触发终端视图重挂载并重连 */
  nonce: number;
}

interface TerminalStoreState {
  tabs: TerminalTab[];
  activeKey: string;
  setTabs: (updater: TerminalTab[] | ((prev: TerminalTab[]) => TerminalTab[])) => void;
  setActiveKey: (key: string) => void;
  updateTab: (key: string, patch: Partial<TerminalTab>) => void;
  bumpNonce: (key: string) => void;
}

/** 终端标签 store：支持跨路由恢复与重连。 */
export const useTerminalStore = create<TerminalStoreState>()(
  persist(
    (set) => ({
      tabs: [],
      activeKey: '',
      setTabs: (updater) => set((s) => ({ tabs: typeof updater === 'function' ? updater(s.tabs) : updater })),
      setActiveKey: (key) => set({ activeKey: key }),
      updateTab: (key, patch) => set((s) => ({ tabs: s.tabs.map((t) => (t.key === key ? { ...t, ...patch } : t)) })),
      bumpNonce: (key) => set((s) => ({ tabs: s.tabs.map((t) => (t.key === key ? { ...t, nonce: t.nonce + 1 } : t)) })),
    }),
    {
      // 存入 sessionStorage，同一浏览器标签页内刷新或路由往返均可恢复
      name: `${STORAGE_PREFIX}terminal-tabs`,
      storage: createJSONStorage(() => sessionStorage),
      // 只持久化标签列表与当前激活键，避免把动作函数写入存储
      partialize: (s) => ({ tabs: s.tabs, activeKey: s.activeKey }),
    },
  ),
);
