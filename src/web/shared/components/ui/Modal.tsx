// 通用模态弹窗组件：支持标题、自定义正文与底部按钮插槽
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { useI18n } from '@/shared/i18n';

import { Button } from './Button';

// 配置对象字段项
interface ModalProps {
  // 是否显示弹窗
  /** open 字段说明 */
  open: boolean;
  // 弹窗标题
  /** title 字段说明 */
  title: string;
  // 关闭回调（点击遮罩或关闭按钮触发）
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
  // 弹窗正文内容
  /** children 字段说明 */
  children: ReactNode;
  // 底部自定义按钮区（不传则不渲染底栏）
  /** footer 字段说明 */
  footer?: ReactNode;
  // 弹窗最大宽度像素值
  /** maxWidth 字段说明 */
  maxWidth?: number;
}

/** Modal 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function Modal(props: ModalProps) {
  // 待处理的值，供后续处理使用
  const { open, title, onClose, children, footer, maxWidth = 600 } = props;
  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!open) {
      return;
    }
    /** handleKey 处理逻辑。
     * @param event event 入参
     */
    const handleKey = (event: KeyboardEvent): void => {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (event.key === 'Escape') {
        /** onClose 字段配置 */
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    /** return  字段配置 */
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  // 弹窗关闭时不挂载 DOM
  // 控制分支处理说明
  /** if  字段配置 */
  if (!open) {
    return null;
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) {
      /** onClose 字段配置 */
      onClose();
    } }}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-h-[90vh] flex flex-col" style={{ maxWidth: `${maxWidth}px` }}>
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
          <h3 className="text-base font-semibold text-slate-800">{title}</h3>
          <button type="button" aria-label="close" onClick={onClose} className="text-slate-400 hover:text-slate-700 text-2xl leading-none px-1 cursor-pointer">×</button>
        </div>
        <div className="px-5 py-4 overflow-y-auto flex-1">{children}</div>
        {footer ? <div className="px-5 py-3 border-t border-line flex justify-end gap-2 flex-wrap">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

/** 执行对应的处理逻辑。
 */
export interface ModalFooterProps {
  /** 点击取消回调。
   */
  onCancel: () => void;
  /** 点击确认回调。
   */
  onConfirm: () => void;
  /** 确认按钮文案 */
  confirmText?: string;
  /** 是否危险操作样式 */
  danger?: boolean;
  /** 是否禁用按钮 */
  disabled?: boolean;
}

/** ModalFooter 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function ModalFooter(props: ModalFooterProps) {
  // 待处理的值，供后续处理使用
  const { t } = useI18n();
  /** return  字段配置 */
  return (
    <>
      <Button variant="secondary" onClick={props.onCancel}>{t('cancel')}</Button>
      <Button variant={props.danger ? 'solidDanger' : 'primary'} disabled={props.disabled} onClick={props.onConfirm}>
        {props.confirmText || t('confirm')}
      </Button>
    </>
  );
}
