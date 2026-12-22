// 状态徽章组件：封装颜色语气与胶囊外观变体
import type { ReactNode } from 'react';

import { tv } from 'tailwind-variants';

const badgeStyles = tv({
  base: 'dsh-badge inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  variants: {
    tone: {
      green: 'bg-green-100 text-green-800',
      yellow: 'bg-amber-100 text-amber-800',
      red: 'bg-red-100 text-red-700',
      blue: 'bg-blue-100 text-blue-800',
      gray: 'bg-slate-200 text-slate-700',
    },
  },
  defaultVariants: { tone: 'gray' },
});

interface BadgeProps {
  // 徽章颜色语气
  tone?: 'green' | 'yellow' | 'red' | 'blue' | 'gray';
  // 徽章显示文本或节点
  children: ReactNode;
}

export function Badge(props: BadgeProps) {
  const { tone, children } = props;
  return <span className={badgeStyles({ tone })}>{children}</span>;
}
