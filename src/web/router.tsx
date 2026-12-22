// 前端路由表：/__admin 下的登录页、懒加载页面与鉴权布局
import type { ComponentType } from 'react';
// 前端路由树集中声明：basename=/__admin，登录守卫与页面懒加载统一管理
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';

import { AppLayout } from '@/shared/components/layout/AppLayout';
import { RequireAuth } from '@/shared/components/layout/RequireAuth';
import { ROUTER_BASENAME, ROUTES } from '@/config/constants';
import { ErrorBoundary } from '@/shared/components/ui/ErrorBoundary';

const lazyPage = (loader: () => Promise<Record<string, unknown>>, exportName: string) => async () => {
  const mod = await loader();
  return { Component: mod[exportName] as ComponentType };
};

const router = createBrowserRouter([
  {
    path: ROUTES.login,
    lazy: lazyPage(() => import('@/features/auth/LoginPage'), 'LoginPage'),
  },
  {
    path: '/',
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
  { path: '*', element: <Navigate to={ROUTES.overview} replace /> },
], { basename: ROUTER_BASENAME });

export function AppRouter() {
  return <RouterProvider router={router} />;
}
