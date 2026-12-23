// 通用模态弹窗组件：Portal 渲染、标题与底部按钮插槽、模块级弹窗栈及 Esc 栈顶关闭
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { useI18n } from '@/shared/i18n';

import { Button } from './Button';

// 已打开弹窗的栈，Esc 仅交给最后打开的栈顶弹窗处理
const modalStack: symbol[] = [];

// 首个弹窗打开前的 body overflow 值，全部关闭后恢复
let previousBodyOverflow = '';

/** 弹窗属性；closeOnBackdrop=false 可在脏表单等场景防止点击遮罩误关闭。 */
interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: number;
  closeOnBackdrop?: boolean;
}

export function Modal(props: ModalProps) {
  const { open, title, onClose, children, footer, maxWidth = 600, closeOnBackdrop = true } = props;
  const { t } = useI18n();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  // 用 ref 保存最新 onClose，避免回调变化触发重绑键盘监听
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
    // 打开时若焦点尚未进入弹窗（如没有 autoFocus 输入框），先把焦点移入面板
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus();
    }
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      // 输入法组合态下 Esc 用于取消候选词，不关闭弹窗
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

/** 弹窗底部取消/确认按钮栏属性；disabled 同时禁用两个按钮。 */
export interface ModalFooterProps {
  onCancel: () => void;
  onConfirm: () => void;
  confirmText?: string;
  danger?: boolean;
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
