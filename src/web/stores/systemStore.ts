// DSH 运行状态与环境聚合数据的 zustand 全局 store（只经 action 更新）
import { create } from 'zustand';

import { request } from '@/shared/api/client';
import type { SystemState } from '@/shared/types';

// 默认初始状态常量
const DEFAULT_SYSTEM = {
  // 配置对象字段项
  /** status 字段配置 */
  status: null as SystemState | null,
  // 配置对象字段项
  /** loading 字段配置 */
  loading: false,
  // 配置对象字段项
  /** error 字段配置 */
  error: null as string | null,
} as const;

// 状态字段类型层
type SystemFields = {
  // 配置对象字段项
  /** status 字段配置 */
  status: SystemState | null;
  // 配置对象字段项
  /** loading 字段配置 */
  loading: boolean;
  // 配置对象字段项
  /** error 字段配置 */
  error: string | null;
};

// 动作方法类型层
type SystemActions = {
  /** handle 函数的业务处理逻辑。
   */
  fetchState: () => Promise<void>;
  /** handle 函数的业务处理逻辑。
   * @param action action 入参
   */
  controlDsh: (action: 'start' | 'stop' | 'restart') => Promise<void>;
};

// 合并 store 类型层
type SystemStore = SystemFields & SystemActions;

/** 自定义 Hook：useSystemStore 提供状态或副作用封装。
 */
export const useSystemStore = create<SystemStore>()((set, get) => ({
  // 应用默认初始字段
  ...DEFAULT_SYSTEM,
  /** 执行对应的处理逻辑。
   */
  fetchState: async () => {
    /** set 字段配置 */
    set({ loading: true });
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 返回或待写入的数据内容，供后续处理使用
      const data = await request<SystemState>('/state');
      /** set 字段配置 */
      set({ status: data, error: null, loading: false });
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** set 字段配置 */
      set({ error: e instanceof Error ? e.message : String(e), loading: false });
    }
  },
  /** 执行对应的处理逻辑。
   * @param action action 入参
   */
  controlDsh: async (action) => {
    await request(`/dsh/${action}`, { method: 'POST' });
    // 局部变量 current 用于当前步骤处理
    const current = get().status;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (current) {
      /** set 字段配置 */
      set({ status: { ...current, dsh: { ...current.dsh, state: action === 'stop' ? 'stopped' : 'starting' } } });
    }
  },
}));
