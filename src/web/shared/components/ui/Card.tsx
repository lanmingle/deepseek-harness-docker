// 面板卡片容器组件：提供统一标题栏与内容内边距布局
import type { ReactNode } from 'react';

import { tv } from 'tailwind-variants';

// 局部变量 cardStyles 用于当前步骤处理
const cardStyles = tv({
  // 配置对象字段项
  /** base 字段配置 */
  base: 'dsh-card bg-white border border-line rounded-xl p-4 sm:p-5 shadow-xs mb-4',
});

// 配置对象字段项
interface CardProps {
  // 卡片标题（可选）
  /** title 字段说明 */
  title?: string;
  // 标题栏右侧操作区插槽
  /** actions 字段说明 */
  actions?: ReactNode;
  // 卡片正文子节点
  /** children 字段说明 */
  children: ReactNode;
  // 外部追加类名
  /** className 字段说明 */
  className?: string;
}

/** Card 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function Card(props: CardProps) {
  // 待处理的值，供后续处理使用
  const { title, actions, children, className } = props;
  /** return  字段配置 */
  return (
    <section className={cardStyles({ className })}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          {title ? <h2 className="text-base font-semibold text-slate-800">{title}</h2> : <span />}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      )}
      {children}
    </section>
  );
}
