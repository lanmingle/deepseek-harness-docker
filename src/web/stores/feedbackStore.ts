// 全局 Toast 通知、Promise 确认弹窗与跨页面终端路径联动的 zustand store
import { create } from 'zustand';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
}

interface ConfirmState extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

const DEFAULT_FEEDBACK = {
  toasts: [] as ToastItem[],
  confirm: null as ConfirmState | null,
  pendingTerminalCwd: null as string | null,
};

type FeedbackFields = {
  toasts: ToastItem[];
  confirm: ConfirmState | null;
  pendingTerminalCwd: string | null;
};

type FeedbackActions = {
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: number) => void;
  askConfirm: (options: ConfirmOptions) => Promise<boolean>;
  answerConfirm: (accepted: boolean) => void;
  setPendingTerminalCwd: (cwd: string | null) => void;
};

type FeedbackStore = FeedbackFields & FeedbackActions;

let toastSeq = 0;

/** 自定义 Hook：useFeedbackStore 提供状态或副作用封装。
 */
export const useFeedbackStore = create<FeedbackStore>()((set) => ({
  ...DEFAULT_FEEDBACK,
  pushToast: (message, tone = 'info') => {
    toastSeq += 1;
    const id = toastSeq;
    set((s) => ({ toasts: [...s.toasts, { id, message, tone }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((item) => item.id !== id) }));
    }, 4200);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((item) => item.id !== id) })),
  askConfirm: (options) => new Promise<boolean>((resolve) => {
    set({ confirm: { ...options, resolve } });
  }),
  answerConfirm: (accepted) => {
    const current = useFeedbackStore.getState().confirm;
    if (current) {
      current.resolve(accepted);
    }
    set({ confirm: null });
  },
  setPendingTerminalCwd: (cwd) => set({ pendingTerminalCwd: cwd }),
}));

export const showToast = (message: string, tone: ToastItem['tone'] = 'info'): void => {
  useFeedbackStore.getState().pushToast(message, tone);
};

export const confirmAction = (options: ConfirmOptions): Promise<boolean> => {
  return useFeedbackStore.getState().askConfirm(options);
};
