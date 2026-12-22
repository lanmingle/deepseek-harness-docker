// 终端标签页跨路由缓存 store：离开终端页面后保留标签与会话 ID，返回时自动恢复并重连
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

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
  /** 更新标签列表。
   * @param updater 新标签列表或基于旧列表的更新函数
   * @returns 无返回值
   */
  setTabs: (updater: TerminalTab[] | ((prev: TerminalTab[]) => TerminalTab[])) => void;
  /** 设置当前激活标签。
   * @param key 标签键
   * @returns 无返回值
   */
  setActiveKey: (key: string) => void;
  /** 更新单个标签属性。
   * @param key 标签键
   * @param patch 需要更新的字段
   * @returns 无返回值
   */
  updateTab: (key: string, patch: Partial<TerminalTab>) => void;
  /** 重连指定标签（递增 nonce 触发组件重挂载）。
   * @param key 标签键
   * @returns 无返回值
   */
  bumpNonce: (key: string) => void;
}

/** 自定义 Hook：useTerminalStore 提供终端标签跨路由缓存与恢复。
 */
export const useTerminalStore = create<TerminalStoreState>()(
  persist(
    (set) => ({
      /** 默认标签列表 */
      tabs: [],
      /** 默认激活标签键 */
      activeKey: '',
      /** 更新标签列表。
       * @param updater 新标签列表或基于旧列表的更新函数
       */
      setTabs: (updater) => set((s) => ({ tabs: typeof updater === 'function' ? updater(s.tabs) : updater })),
      /** 设置当前激活标签。
       * @param key 标签键
       */
      setActiveKey: (key) => set({ activeKey: key }),
      /** 更新单个标签属性。
       * @param key 标签键
       * @param patch 需要更新的字段
       */
      updateTab: (key, patch) => set((s) => ({ tabs: s.tabs.map((t) => (t.key === key ? { ...t, ...patch } : t)) })),
      /** 重连指定标签。
       * @param key 标签键
       */
      bumpNonce: (key) => set((s) => ({ tabs: s.tabs.map((t) => (t.key === key ? { ...t, nonce: t.nonce + 1 } : t)) })),
    }),
    {
      /** 持久化名称（写入 sessionStorage，同一标签页刷新与路由切换均可恢复） */
      name: 'dsh-admin:terminal-tabs',
      /** 使用 sessionStorage 作为存储介质 */
      storage: createJSONStorage(() => sessionStorage),
      /** 仅持久化标签列表与当前激活键。
       * @param s 当前状态
       * @returns 待持久化字段
       */
      partialize: (s) => ({ tabs: s.tabs, activeKey: s.activeKey }),
    },
  ),
);
