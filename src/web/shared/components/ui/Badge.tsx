// 状态徽章组件：封装颜色语气与胶囊外观变体
import type { ReactNode } from 'react';

import { tv } from 'tailwind-variants';

// 局部变量 badgeStyles 用于当前步骤处理
const badgeStyles = tv({
  // 配置对象字段项
  /** base 字段配置 */
  base: 'dsh-badge inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  // 配置对象字段项
  /** variants 字段配置 */
  variants: {
    // 配置对象字段项
    /** tone 字段配置 */
    tone: {
      // 配置对象字段项
      /** green 字段配置 */
      green: 'bg-green-100 text-green-800',
      // 配置对象字段项
      /** yellow 字段配置 */
      yellow: 'bg-amber-100 text-amber-800',
      // 配置对象字段项
      /** red 字段配置 */
      red: 'bg-red-100 text-red-700',
      // 配置对象字段项
      /** blue 字段配置 */
      blue: 'bg-blue-100 text-blue-800',
      // 配置对象字段项
      /** gray 字段配置 */
      gray: 'bg-slate-200 text-slate-700',
    },
  },
  // 配置对象字段项
  /** defaultVariants 字段配置 */
  defaultVariants: { tone: 'gray' },
});

// 配置对象字段项
interface BadgeProps {
  // 徽章颜色语气
  /** tone 字段说明 */
  tone?: 'green' | 'yellow' | 'red' | 'blue' | 'gray';
  // 徽章显示文本或节点
  /** children 字段说明 */
  children: ReactNode;
}

/** Badge 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function Badge(props: BadgeProps) {
  // 待处理的值，供后续处理使用
  const { tone, children } = props;
  return <span className={badgeStyles({ tone })}>{children}</span>;
}
