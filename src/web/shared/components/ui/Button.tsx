// 通用按钮组件：基于 tailwind-variants 提供语气、尺寸与禁用态样式
import type { ButtonHTMLAttributes, ReactNode } from 'react';

import { tv } from 'tailwind-variants';

const buttonStyles = tv({
  base: 'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap border',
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

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'solidDanger' | 'ghost';
  size?: 'sm' | 'md';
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
