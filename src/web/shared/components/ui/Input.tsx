// 输入框与多行文本框基础组件：统一边框、聚焦环与禁用态样式
import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';

import { tv } from 'tailwind-variants';

const inputStyles = tv({
  base: 'dsh-input w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500',
});

interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  // 外部追加宽度或布局类名
  className?: string;
}

export function Input(props: InputProps) {
  const { className, ...rest } = props;
  return <input className={inputStyles({ className })} {...rest} />;
}

interface TextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> {
  // 外部追加类名
  className?: string;
}

export function Textarea(props: TextareaProps) {
  const { className, ...rest } = props;
  return <textarea className={inputStyles({ className })} style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12.5px', ...props.style }} {...rest} />;
}
