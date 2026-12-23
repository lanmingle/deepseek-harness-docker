// 全局后台任务进度弹窗、安装重试上下文与任务列表刷新通知 store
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

export const useTaskStore = create<TaskUiStore>()((set) => ({
  ...DEFAULT_TASK_UI,
  openTask: (id, installContext = null) => set({ focusedTaskId: id, installContext }),
  closeTask: () => set({ focusedTaskId: null, installContext: null }),
  notifyTasksChanged: () => set((s) => ({ refreshTick: s.refreshTick + 1 })),
}));
