// 下拉选择基础组件：与 Input 保持一致的视觉边框与聚焦态
import type { SelectHTMLAttributes } from 'react';

import { tv } from 'tailwind-variants';

// 局部变量 selectStyles 用于当前步骤处理
const selectStyles = tv({
  // 配置对象字段项
  /** base 字段配置 */
  base: 'dsh-select rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-800 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100',
});

// 配置对象字段项
interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> {
  // 外部宽度类名
  /** className 字段说明 */
  className?: string;
}

/** Select 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function Select(props: SelectProps) {
  // 待处理的值，供后续处理使用
  const { className, children, ...rest } = props;
  /** return  字段配置 */
  return (
    <select className={selectStyles({ className })} {...rest}>
      {children}
    </select>
  );
}
