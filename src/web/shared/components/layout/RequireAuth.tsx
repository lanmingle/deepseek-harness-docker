// 路由登录守卫组件：校验管理会话 Cookie，未登录时跳 /login 并保留来源路径
import { useEffect, useState } from 'react';

import { Navigate, useLocation } from 'react-router';

import { request } from '@/shared/api/client';

/** 执行对应的处理逻辑。
 */
export interface RequireAuthProps {
  /** 受保护的路由子内容 */
  children: React.ReactNode;
}

/** 渲染 RequireAuth 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function RequireAuth(props: RequireAuthProps) {
  // 待处理的值，供后续处理使用
  const [state, setState] = useState<'checking' | 'authed' | 'denied'>('checking');
  // 局部变量 location 用于当前步骤处理
  const location = useLocation();

  /** useEffect 字段配置 */
  useEffect(() => {
    // 局部变量 cancelled 用于当前步骤处理
    let cancelled = false;
    // 向 /auth/me 发起轻量校验确认后端会话有效
    /** request 字段配置 */
    request('/auth/me')
      .then(() => { if (!cancelled) {
        /** setState 字段配置 */
        setState('authed');
      } })
      .catch(() => { if (!cancelled) {
        /** setState 字段配置 */
        setState('denied');
      } });
    /** return  字段配置 */
    return () => { cancelled = true; };
  }, [location.key]);

  // 校验中显示居中加载提示避免闪烁
  // 控制分支处理说明
  /** if  字段配置 */
  if (state === 'checking') {
    /** return  字段配置 */
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 text-sm bg-page">正在检查登录状态...</div>
    );
  }

  // 未登录时跳转登录页并把目标路径作为 from 参数
  // 控制分支处理说明
  /** if  字段配置 */
  if (state === 'denied') {
    // 局部变量 back 用于当前步骤处理
    const back = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?from=${encodeURIComponent(location.pathname + location.search)}`} replace state={{ from: back }} />;
  }

  return <>{props.children}</>;
}
