// 前端路由表：/__admin 下的登录页、懒加载业务页、鉴权布局与中文路由错误页
import type { ComponentType } from 'react';

import { createBrowserRouter, Link, Navigate, RouterProvider, useRouteError } from 'react-router';

import { ROUTER_BASENAME, ROUTES } from '@/config/constants';
import { AppLayout } from '@/shared/components/layout/AppLayout';
import { RequireAuth } from '@/shared/components/layout/RequireAuth';
import { Button } from '@/shared/components/ui/Button';
import { ErrorBoundary } from '@/shared/components/ui/ErrorBoundary';

/** 将动态 import 的具名导出适配为路由 lazy 所需的 Component。 */
const lazyPage = (loader: () => Promise<Record<string, unknown>>, exportName: string) => async () => {
  const mod = await loader();
  return { Component: mod[exportName] as ComponentType };
};

// 将路由错误收窄为可读文本，未知错误回退为中文提示
const describeRouteError = (error: unknown): string => {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error) {
    return error;
  }
  return '页面资源加载失败，请刷新页面重试';
};

/** 路由级错误兜底页：懒加载失败或渲染异常时展示中文原因与恢复入口。 */
export function RouteErrorPage() {
  const error = useRouteError();
  return (
    <div className="m-10 p-6 bg-white rounded-xl border border-red-200 max-w-2xl">
      <h2 className="text-lg font-semibold text-red-600 mb-3">页面加载发生异常</h2>
      <pre className="text-xs bg-slate-50 p-3 rounded-lg overflow-auto mb-4 whitespace-pre-wrap">{describeRouteError(error)}</pre>
      <div className="flex items-center gap-2">
        <Link to={ROUTES.overview} className="inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap border px-3.5 py-2 text-sm bg-white text-slate-700 border-slate-300 hover:bg-slate-50">返回概览</Link>
        <Button variant="primary" onClick={() => window.location.reload()}>刷新页面</Button>
      </div>
    </div>
  );
}

const router = createBrowserRouter([
  {
    path: ROUTES.login,
    errorElement: <RouteErrorPage />,
    lazy: lazyPage(() => import('@/features/auth/LoginPage'), 'LoginPage'),
  },
  {
    path: '/',
    errorElement: <RouteErrorPage />,
    element: (
      <RequireAuth>
        <ErrorBoundary>
          <AppLayout />
        </ErrorBoundary>
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Navigate to={ROUTES.overview} replace /> },
      { path: ROUTES.overview.slice(1), lazy: lazyPage(() => import('@/features/overview/OverviewPage'), 'OverviewPage') },
      { path: ROUTES.versions.slice(1), lazy: lazyPage(() => import('@/features/versions/VersionsPage'), 'VersionsPage') },
      { path: ROUTES.environments.slice(1), lazy: lazyPage(() => import('@/features/environments/EnvironmentsPage'), 'EnvironmentsPage') },
      { path: ROUTES.storage.slice(1), lazy: lazyPage(() => import('@/features/storage/StoragePage'), 'StoragePage') },
      { path: ROUTES.files.slice(1), lazy: lazyPage(() => import('@/features/files/FilesPage'), 'FilesPage') },
      { path: ROUTES.terminal.slice(1), lazy: lazyPage(() => import('@/features/terminal/TerminalPage'), 'TerminalPage') },
      { path: ROUTES.toolConfigs.slice(1), lazy: lazyPage(() => import('@/features/tool-configs/ToolConfigsPage'), 'ToolConfigsPage') },
      { path: ROUTES.plugins.slice(1), lazy: lazyPage(() => import('@/features/plugins/PluginsPage'), 'PluginsPage') },
      { path: ROUTES.logs.slice(1), lazy: lazyPage(() => import('@/features/logs/LogsPage'), 'LogsPage') },
      { path: ROUTES.settingsGeneral.slice(1), lazy: lazyPage(() => import('@/features/settings/GeneralSettingsPage'), 'GeneralSettingsPage') },
      { path: ROUTES.settingsCleanup.slice(1), lazy: lazyPage(() => import('@/features/settings/CleanupPage'), 'CleanupPage') },
      { path: ROUTES.settingsAccount.slice(1), lazy: lazyPage(() => import('@/features/settings/AccountPage'), 'AccountPage') },
    ],
  },
  { path: '*', errorElement: <RouteErrorPage />, element: <Navigate to={ROUTES.overview} replace /> },
], { basename: ROUTER_BASENAME });

export function AppRouter() {
  return <RouterProvider router={router} />;
}
