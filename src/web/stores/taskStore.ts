// 全局后台任务进度弹窗、重试上下文与任务刷新通知的 zustand store
import { create } from 'zustand';

interface InstallContext {
  envId: string;
  spec: string;
  saveExact: boolean;
}

const DEFAULT_TASK_UI = {
  focusedTaskId: null as string | null,
  installContext: null as InstallContext | null,
  refreshTick: 0,
} as const;

type TaskUiFields = {
  focusedTaskId: string | null;
  installContext: InstallContext | null;
  refreshTick: number;
};

type TaskUiActions = {
  openTask: (id: string, installContext?: InstallContext | null) => void;
  closeTask: () => void;
  notifyTasksChanged: () => void;
};

type TaskUiStore = TaskUiFields & TaskUiActions;

/** 自定义 Hook：useTaskStore 提供状态或副作用封装。
 */
export const useTaskStore = create<TaskUiStore>()((set) => ({
  ...DEFAULT_TASK_UI,
  openTask: (id, installContext = null) => set({ focusedTaskId: id, installContext }),
  closeTask: () => set({ focusedTaskId: null, installContext: null }),
  notifyTasksChanged: () => set((s) => ({ refreshTick: s.refreshTick + 1 })),
}));
