// 路由登录守卫：校验管理会话，未登录时跳转 /login 并保留来源地址
import { useEffect, useState } from 'react';

import { Navigate, useLocation } from 'react-router';

import { ROUTER_BASENAME } from '@/config/constants';
import { request } from '@/shared/api/client';

export interface RequireAuthProps {
  children: React.ReactNode;
}

export function RequireAuth(props: RequireAuthProps) {
  const [state, setState] = useState<'checking' | 'authed' | 'denied'>('checking');
  const location = useLocation();

  useEffect(() => {
    let cancelled = false;
    // 进入受保护区域时向后端确认会话 Cookie 仍然有效
    request('/auth/me')
      .then(() => { if (!cancelled) {
        setState('authed');
      } })
      .catch(() => { if (!cancelled) {
        setState('denied');
      } });
    return () => { cancelled = true; };
  }, []);

  // 校验中显示加载提示，避免受保护内容闪现
  if (state === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm bg-page">正在检查登录状态…</div>
    );
  }

  // 携带 basename 的完整站内地址作为 from，登录成功后原路返回
  if (state === 'denied') {
    const back = `${ROUTER_BASENAME}${location.pathname}${location.search}`;
    return <Navigate to={`/login?from=${encodeURIComponent(back)}`} replace />;
  }

  return <>{props.children}</>;
}
