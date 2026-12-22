// 下拉选择基础组件：与 Input 保持一致的视觉边框与聚焦态
import type { SelectHTMLAttributes } from 'react';

import { tv } from 'tailwind-variants';

const selectStyles = tv({
  base: 'dsh-select rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100',
});

interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> {
  // 外部宽度类名
  className?: string;
}

export function Select(props: SelectProps) {
  const { className, children, ...rest } = props;
  return (
    <select className={selectStyles({ className })} {...rest}>
      {children}
    </select>
  );
}
