// 通用按钮组件：使用 tailwind-variants 定义外观、尺寸与禁用状态变体
import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { tv } from 'tailwind-variants';

// 局部变量 buttonStyles 用于当前步骤处理
const buttonStyles = tv({
  // 配置对象字段项
  /** base 字段配置 */
  base: 'dsh-btn inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap border',
  // 配置对象字段项
  /** variants 字段配置 */
  variants: {
    // 配置对象字段项
    /** variant 字段配置 */
    variant: {
      // 配置对象字段项
      /** primary 字段配置 */
      primary: 'bg-brand text-white border-brand hover:bg-brand-hover',
      // 配置对象字段项
      /** secondary 字段配置 */
      secondary: 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50',
      // 配置对象字段项
      /** danger 字段配置 */
      danger: 'bg-white text-red-600 border-red-300 hover:bg-red-50',
      // 配置对象字段项
      /** solidDanger 字段配置 */
      solidDanger: 'bg-red-600 text-white border-red-600 hover:bg-red-700',
      // 配置对象字段项
      /** ghost 字段配置 */
      ghost: 'bg-transparent text-slate-600 border-transparent hover:bg-slate-100',
    },
    // 配置对象字段项
    /** size 字段配置 */
    size: {
      // 配置对象字段项
      /** sm 字段配置 */
      sm: 'px-2.5 py-1 text-xs',
      // 配置对象字段项
      /** md 字段配置 */
      md: 'px-3.5 py-2 text-sm',
    },
  },
  // 配置对象字段项
  /** defaultVariants 字段配置 */
  defaultVariants: {
    // 配置对象字段项
    /** variant 字段配置 */
    variant: 'secondary',
    // 配置对象字段项
    /** size 字段配置 */
    size: 'md',
  },
});

// 配置对象字段项
interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  // 按钮视觉语气变体
  /** variant 字段说明 */
  variant?: 'primary' | 'secondary' | 'danger' | 'solidDanger' | 'ghost';
  // 按钮尺寸变体
  /** size 字段说明 */
  size?: 'sm' | 'md';
  // 外部追加类名（最后合并允许覆盖内部默认）
  /** className 字段说明 */
  className?: string;
  // 按钮子节点内容
  /** children 字段说明 */
  children: ReactNode;
}

/** Button 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function Button(props: ButtonProps) {
  // 待处理的值，供后续处理使用
  const { variant, size, className, children, type, ...rest } = props;
  /** return  字段配置 */
  return (
    <button type={type || 'button'} className={buttonStyles({ variant, size, className })} {...rest}>
      {children}
    </button>
  );
}
