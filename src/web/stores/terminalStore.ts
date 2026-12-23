// 终端标签页跨路由缓存 store：离开终端页面后保留标签与会话 ID，返回时自动恢复并重连
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { STORAGE_PREFIX } from '@/config/constants';

/** 单个终端标签配置 */
export interface TerminalTab {
  /** 标签唯一键 */
  key: string;
  /** 已绑定的后端 PTY 会话 ID（新建会话时为空） */
  sessionId: string | null;
  /** 会话工作目录 */
  cwd: string;
  /** 标签标题 */
  title: string;
  /** 重连重挂载计数 */
  nonce: number;
}

/** 终端 store 的状态与动作定义 */
interface TerminalStoreState {
  /** 终端标签列表 */
  tabs: TerminalTab[];
  /** 当前激活标签键 */
  activeKey: string;
  setTabs: (updater: TerminalTab[] | ((prev: TerminalTab[]) => TerminalTab[])) => void;
  setActiveKey: (key: string) => void;
  updateTab: (key: string, patch: Partial<TerminalTab>) => void;
  /** 递增 nonce 让指定标签的终端组件重挂载并重连 */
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
      // 持久化到 sessionStorage，同一标签页刷新与路由切换均可恢复
      name: `${STORAGE_PREFIX}terminal-tabs`,
      storage: createJSONStorage(() => sessionStorage),
      // 仅持久化标签列表与当前激活键
      partialize: (s) => ({ tabs: s.tabs, activeKey: s.activeKey }),
    },
  ),
);
