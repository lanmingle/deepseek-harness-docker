// 通用按钮组件：使用 tailwind-variants 定义外观、尺寸与禁用状态变体
import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { tv } from 'tailwind-variants';

const buttonStyles = tv({
  base: 'dsh-btn inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap border',
  variants: {
    variant: {
      primary: 'bg-brand text-white border-brand hover:bg-brand-hover',
      secondary: 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50',
      danger: 'bg-white text-red-600 border-red-300 hover:bg-red-50',
      solidDanger: 'bg-red-600 text-white border-red-600 hover:bg-red-700',
      ghost: 'bg-transparent text-slate-600 border-transparent hover:bg-slate-100',
    },
    size: {
      sm: 'px-2.5 py-1 text-xs',
      md: 'px-3.5 py-2 text-sm',
    },
  },
  defaultVariants: {
    variant: 'secondary',
    size: 'md',
  },
});

interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  // 按钮视觉语气变体
  variant?: 'primary' | 'secondary' | 'danger' | 'solidDanger' | 'ghost';
  // 按钮尺寸变体
  size?: 'sm' | 'md';
  // 外部追加类名（最后合并允许覆盖内部默认）
  className?: string;
  // 按钮子节点内容
  children: ReactNode;
}

export function Button(props: ButtonProps) {
  const { variant, size, className, children, type, ...rest } = props;
  return (
    <button type={type || 'button'} className={buttonStyles({ variant, size, className })} {...rest}>
      {children}
    </button>
  );
}
