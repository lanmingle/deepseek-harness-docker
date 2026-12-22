// 面板卡片容器组件：提供统一标题栏与内容内边距布局
import type { ReactNode } from 'react';

import { tv } from 'tailwind-variants';

const cardStyles = tv({
  base: 'dsh-card bg-white border border-line rounded-xl p-4 sm:p-5 shadow-xs mb-4',
});

interface CardProps {
  // 卡片标题（可选）
  title?: string;
  // 标题栏右侧操作区插槽
  actions?: ReactNode;
  // 卡片正文子节点
  children: ReactNode;
  // 外部追加类名
  className?: string;
}

export function Card(props: CardProps) {
  const { title, actions, children, className } = props;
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
