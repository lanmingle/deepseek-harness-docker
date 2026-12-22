// 输入框与多行文本框基础组件：统一边框、聚焦环与禁用态样式
import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';

import { tv } from 'tailwind-variants';

// 局部变量 inputStyles 用于当前步骤处理
const inputStyles = tv({
  // 配置对象字段项
  /** base 字段配置 */
  base: 'dsh-input w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-500',
});

// 配置对象字段项
interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  // 外部追加宽度或布局类名
  /** className 字段说明 */
  className?: string;
}

/** Input 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function Input(props: InputProps) {
  // 待处理的值，供后续处理使用
  const { className, ...rest } = props;
  return <input className={inputStyles({ className })} {...rest} />;
}

// 配置对象字段项
interface TextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> {
  // 外部追加类名
  /** className 字段说明 */
  className?: string;
}

/** Textarea 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function Textarea(props: TextareaProps) {
  // 待处理的值，供后续处理使用
  const { className, ...rest } = props;
  return <textarea className={inputStyles({ className })} style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12.5px', ...props.style }} {...rest} />;
}
