// 全局后台任务进度弹窗、重试上下文与任务刷新通知的 zustand store
import { create } from 'zustand';

// 配置对象字段项
interface InstallContext {
  // 配置对象字段项
  /** envId 字段说明 */
  envId: string;
  // 配置对象字段项
  /** spec 字段说明 */
  spec: string;
  // 配置对象字段项
  /** saveExact 字段说明 */
  saveExact: boolean;
}

// 局部变量 DEFAULT_TASK_UI 用于当前步骤处理
const DEFAULT_TASK_UI = {
  // 配置对象字段项
  /** focusedTaskId 字段配置 */
  focusedTaskId: null as string | null,
  // 配置对象字段项
  /** installContext 字段配置 */
  installContext: null as InstallContext | null,
  // 配置对象字段项
  /** refreshTick 字段配置 */
  refreshTick: 0,
} as const;

// 配置对象字段项
type TaskUiFields = {
  // 配置对象字段项
  /** focusedTaskId 字段配置 */
  focusedTaskId: string | null;
  // 配置对象字段项
  /** installContext 字段配置 */
  installContext: InstallContext | null;
  // 配置对象字段项
  /** refreshTick 字段配置 */
  refreshTick: number;
};

// 配置对象字段项
type TaskUiActions = {
  /** handle 函数的业务处理逻辑。
   * @param id id 入参
   * @param installContext installContext 入参
   */
  openTask: (id: string, installContext?: InstallContext | null) => void;
  /** handle 函数的业务处理逻辑。
   */
  closeTask: () => void;
  /** handle 函数的业务处理逻辑。
   */
  notifyTasksChanged: () => void;
};

// 配置对象字段项
type TaskUiStore = TaskUiFields & TaskUiActions;

/** 自定义 Hook：useTaskStore 提供状态或副作用封装。
 */
export const useTaskStore = create<TaskUiStore>()((set) => ({
  ...DEFAULT_TASK_UI,
  /** 执行对应的处理逻辑。
   * @param id id 入参
   * @param installContext installContext 入参
   */
  openTask: (id, installContext = null) => set({ focusedTaskId: id, installContext }),
  /** 执行对应的处理逻辑。
   */
  closeTask: () => set({ focusedTaskId: null, installContext: null }),
  /** 执行对应的处理逻辑。
   */
  notifyTasksChanged: () => set((s) => ({ refreshTick: s.refreshTick + 1 })),
}));
