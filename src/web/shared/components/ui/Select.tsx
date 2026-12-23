// 下拉选择基础组件：与 Input 保持统一的边框、聚焦环与内边距风格
import type { SelectHTMLAttributes } from 'react';

import { tv } from 'tailwind-variants';

const selectStyles = tv({
  base: 'rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100',
});

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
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
