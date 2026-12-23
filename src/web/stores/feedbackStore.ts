// 全局 Toast 提示与 Promise 确认弹窗状态 store
import { create } from 'zustand';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

/** 确认弹窗文案与危险样式选项。 */
export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  danger?: boolean;
}

interface ConfirmState extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

interface FeedbackStore {
  toasts: ToastItem[];
  confirm: ConfirmState | null;
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  dismissToast: (id: number) => void;
  askConfirm: (options: ConfirmOptions) => Promise<boolean>;
  answerConfirm: (accepted: boolean) => void;
}

let toastSeq = 0;

export const useFeedbackStore = create<FeedbackStore>()((set, get) => ({
  toasts: [],
  confirm: null,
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
    const previous = get().confirm;
    // 覆盖旧确认框前先让其 Promise 以 false 结束，避免前一个调用方永久挂起
    if (previous) {
      previous.resolve(false);
    }
    set({ confirm: { ...options, resolve } });
  }),
  answerConfirm: (accepted) => {
    const current = get().confirm;
    if (current) {
      current.resolve(accepted);
    }
    set({ confirm: null });
  },
}));

export const showToast = (message: string, tone: ToastItem['tone'] = 'info'): void => {
  useFeedbackStore.getState().pushToast(message, tone);
};

export const confirmAction = (options: ConfirmOptions): Promise<boolean> => {
  return useFeedbackStore.getState().askConfirm(options);
};
