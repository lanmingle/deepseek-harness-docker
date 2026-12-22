// 全局 Toast 通知、Promise 确认弹窗与跨页面终端路径联动的 zustand store
import { create } from 'zustand';

// 配置对象字段项
interface ToastItem {
  // 配置对象字段项
  /** id 字段说明 */
  id: number;
  // 配置对象字段项
  /** message 字段说明 */
  message: string;
  // 配置对象字段项
  /** tone 字段说明 */
  tone: 'info' | 'success' | 'error';
}

/** handle 函数的业务处理逻辑。
 */
export interface ConfirmOptions {
  /** handle 函数的业务处理逻辑。
   */
  title: string;
  /** handle 函数的业务处理逻辑。
   */
  message: string;
  /** handle 函数的业务处理逻辑。
   */
  confirmText?: string;
  /** handle 函数的业务处理逻辑。
   */
  danger?: boolean;
}

// 配置对象字段项
interface ConfirmState extends ConfirmOptions {
  /** handle 函数的业务处理逻辑。
   * @param value 目标值
   */
  resolve: (value: boolean) => void;
}

// 局部变量 DEFAULT_FEEDBACK 用于当前步骤处理
const DEFAULT_FEEDBACK = {
  // 配置对象字段项
  /** toasts 字段配置 */
  toasts: [] as ToastItem[],
  // 配置对象字段项
  /** confirm 字段配置 */
  confirm: null as ConfirmState | null,
  // 配置对象字段项
  /** pendingTerminalCwd 字段配置 */
  pendingTerminalCwd: null as string | null,
};

// 配置对象字段项
type FeedbackFields = {
  // 配置对象字段项
  /** toasts 字段配置 */
  toasts: ToastItem[];
  // 配置对象字段项
  /** confirm 字段配置 */
  confirm: ConfirmState | null;
  // 配置对象字段项
  /** pendingTerminalCwd 字段配置 */
  pendingTerminalCwd: string | null;
};

// 配置对象字段项
type FeedbackActions = {
  /** handle 函数的业务处理逻辑。
   * @param message 提示消息文本
   * @param tone tone 入参
   */
  pushToast: (message: string, tone?: ToastItem['tone']) => void;
  /** handle 函数的业务处理逻辑。
   * @param id id 入参
   */
  dismissToast: (id: number) => void;
  /** handle 函数的业务处理逻辑。
   * @param options 可选配置对象
   */
  askConfirm: (options: ConfirmOptions) => Promise<boolean>;
  /** handle 函数的业务处理逻辑。
   * @param accepted accepted 入参
   */
  answerConfirm: (accepted: boolean) => void;
  /** handle 函数的业务处理逻辑。
   * @param cwd 工作目录路径
   */
  setPendingTerminalCwd: (cwd: string | null) => void;
};

// 配置对象字段项
type FeedbackStore = FeedbackFields & FeedbackActions;

// 局部变量 toastSeq 用于当前步骤处理
let toastSeq = 0;

/** 自定义 Hook：useFeedbackStore 提供状态或副作用封装。
 */
export const useFeedbackStore = create<FeedbackStore>()((set) => ({
  ...DEFAULT_FEEDBACK,
  /** 导出声明：执行对应的封装处理逻辑。
   * @param message 提示消息文本
   * @param tone tone 入参
   */
  pushToast: (message, tone = 'info') => {
    toastSeq += 1;
    // 唯一标识字符串，供后续处理使用
    const id = toastSeq;
    /** set 字段配置 */
    set((s) => ({ toasts: [...s.toasts, { id, message, tone }] }));
    /** setTimeout 字段配置 */
    setTimeout(() => {
      /** set 字段配置 */
      set((s) => ({ toasts: s.toasts.filter((item) => item.id !== id) }));
    }, 4200);
  },
  /** handle 函数的业务处理逻辑。
   * @param id id 入参
   */
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((item) => item.id !== id) })),
  /** handle 函数的业务处理逻辑。
   * @param options 可选配置对象
   */
  askConfirm: (options) => new Promise<boolean>((resolve) => {
    /** set 字段配置 */
    set({ confirm: { ...options, resolve } });
  }),
  /** handle 函数的业务处理逻辑。
   * @param accepted accepted 入参
   */
  answerConfirm: (accepted) => {
    // 局部变量 current 用于当前步骤处理
    const current = useFeedbackStore.getState().confirm;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (current) {
      current.resolve(accepted);
    }
    /** set 字段配置 */
    set({ confirm: null });
  },
  /** handle 函数的业务处理逻辑。
   * @param cwd 工作目录路径
   */
  setPendingTerminalCwd: (cwd) => set({ pendingTerminalCwd: cwd }),
}));

/** showToast 处理逻辑。
 * @param message 提示消息文本
 * @param tone tone 入参
 */
export const showToast = (message: string, tone: ToastItem['tone'] = 'info'): void => {
  useFeedbackStore.getState().pushToast(message, tone);
};

/** confirmAction 处理逻辑。
 * @param options 可选配置对象
 * @returns 处理结果
 */
export const confirmAction = (options: ConfirmOptions): Promise<boolean> => {
  return useFeedbackStore.getState().askConfirm(options);
};
