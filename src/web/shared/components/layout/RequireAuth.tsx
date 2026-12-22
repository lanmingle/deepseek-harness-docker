// 路由登录守卫组件：校验管理会话 Cookie，未登录时跳 /login 并保留来源路径
import { useEffect, useState } from 'react';

import { Navigate, useLocation } from 'react-router';

import { ROUTER_BASENAME } from '@/config/constants';
import { request } from '@/shared/api/client';

export interface RequireAuthProps {
  /** 受保护的路由子内容 */
  children: React.ReactNode;
}

export function RequireAuth(props: RequireAuthProps) {
  const [state, setState] = useState<'checking' | 'authed' | 'denied'>('checking');
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    // 向 /auth/me 发起轻量校验确认后端会话有效
    request('/auth/me')
      .then(() => { if (!cancelled) {
        setState('authed');
      } })
      .catch(() => { if (!cancelled) {
        setState('denied');
      } });
    return () => { cancelled = true; };
  }, []);

  // 校验中显示居中加载提示避免闪烁
  if (state === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm bg-page">正在检查登录状态…</div>
    );
  }

  // 未登录时跳转登录页并把目标路径作为 from 参数
  if (state === 'denied') {
    const back = `${ROUTER_BASENAME}${location.pathname}${location.search}`;
    return <Navigate to={`/login?from=${encodeURIComponent(back)}`} replace />;
  }

  return <>{props.children}</>;
}
