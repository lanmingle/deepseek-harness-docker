// 通用模态弹窗组件：支持标题、自定义正文、底部按钮插槽与模块级弹窗栈
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { useI18n } from '@/shared/i18n';

import { Button } from './Button';

// 当前已打开弹窗的栈，Esc 只交给最后打开的栈顶弹窗处理
const modalStack: symbol[] = [];

// 首个弹窗打开前的 body 溢出样式，全部弹窗关闭后恢复
let previousBodyOverflow = '';

interface ModalProps {
  // 是否显示弹窗
  open: boolean;
  // 弹窗标题
  title: string;
  // 关闭回调（点击遮罩、关闭按钮或按 Esc 触发）
  onClose: () => void;
  // 弹窗正文内容
  children: ReactNode;
  // 底部自定义按钮区（不传则不渲染底栏）
  footer?: ReactNode;
  // 弹窗最大宽度像素值
  maxWidth?: number;
  // 点击遮罩是否关闭弹窗（脏表单等场景可关闭防误触）
  closeOnBackdrop?: boolean;
}

export function Modal(props: ModalProps) {
  const { open, title, onClose, children, footer, maxWidth = 600, closeOnBackdrop = true } = props;
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    const token = Symbol('modal');
    if (modalStack.length === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    modalStack.push(token);
    const panel = panelRef.current;
    // 打开时若焦点尚未落在弹窗内部（如 autoFocus 输入框），先把焦点移入弹窗面板
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus();
    }
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      // 中文输入法组合态按 Esc 用于取消候选词，不关闭弹窗
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      if (modalStack[modalStack.length - 1] !== token) {
        return;
      }
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      const index = modalStack.indexOf(token);
      if (index >= 0) {
        modalStack.splice(index, 1);
      }
      if (modalStack.length === 0) {
        document.body.style.overflow = previousBodyOverflow;
      }
    };
  }, [open]);

  // 弹窗关闭时不挂载 DOM
  if (!open) {
    return null;
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="bg-white rounded-xl shadow-2xl w-full max-h-[90vh] flex flex-col focus:outline-none"
        style={{ maxWidth: `${maxWidth}px` }}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
          <h3 className="text-base font-semibold text-slate-800">{title}</h3>
          <button type="button" aria-label={t('close')} onClick={onClose} className="text-slate-400 hover:text-slate-700 text-2xl leading-none px-1 cursor-pointer">×</button>
        </div>
        <div className="px-5 py-4 overflow-y-auto flex-1">{children}</div>
        {footer ? <div className="px-5 py-3 border-t border-line flex justify-end gap-2 flex-wrap">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export interface ModalFooterProps {
  /** 点击取消回调 */
  onCancel: () => void;
  /** 点击确认回调 */
  onConfirm: () => void;
  /** 确认按钮文案 */
  confirmText?: string;
  /** 是否危险操作样式 */
  danger?: boolean;
  /** 是否同时禁用取消与确认按钮 */
  disabled?: boolean;
}

export function ModalFooter(props: ModalFooterProps) {
  const { t } = useI18n();
  return (
    <>
      <Button variant="secondary" disabled={props.disabled} onClick={props.onCancel}>{t('cancel')}</Button>
      <Button variant={props.danger ? 'solidDanger' : 'primary'} disabled={props.disabled} onClick={props.onConfirm}>
        {props.confirmText || t('confirm')}
      </Button>
    </>
  );
}
