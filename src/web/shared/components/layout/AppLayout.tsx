// 后台整体布局：左侧四字对齐一级菜单（系统设置子菜单默认收起）与右侧内容区
import { useEffect, useState } from 'react';

import { NavLink, Outlet, useNavigate } from 'react-router';
import { tv } from 'tailwind-variants';

import { ROUTES } from '@/config/constants';
import { request } from '@/shared/api/client';
import { useI18n } from '@/shared/i18n';
import { showToast } from '@/stores/feedbackStore';
import { useSystemStore } from '@/stores/systemStore';
import { useTaskStore } from '@/stores/taskStore';

import { Button } from '../ui/Button';
import { FeedbackHost } from '../ui/FeedbackHost';
import { DshStateBadge } from '../ui/StatusBadge';
import { TaskLogModal } from './TaskLogModal';

// 当前语句或控制分支的作用说明
const navLinkStyles = tv({
  /** base 字段配置 */
  base: 'flex items-center w-full text-left px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors',
  /** variants 字段配置 */
  variants: {
    /** active 字段配置 */
    active: {
      /** true 分支样式 */
      true: 'bg-blue-50 text-blue-700',
      /** false 分支样式 */
      false: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
    },
  },
  /** defaultVariants 字段配置 */
  defaultVariants: { active: false },
});

// 当前语句或控制分支的作用说明
interface MenuItem {
  /** 路由路径 */
  to: string;
  /** 文案字典键名 */
  key: string;
}

// 当前语句或控制分支的作用说明
const MENU_ITEMS: MenuItem[] = [
  { to: ROUTES.overview, key: 'overview' },
  { to: ROUTES.versions, key: 'versions' },
  { to: ROUTES.environments, key: 'environments' },
  { to: ROUTES.storage, key: 'storage' },
  { to: ROUTES.files, key: 'files' },
  { to: ROUTES.terminal, key: 'terminal' },
  { to: ROUTES.toolConfigs, key: 'toolConfigs' },
  { to: ROUTES.plugins, key: 'plugins' },
  { to: ROUTES.logs, key: 'logs' },
];

// 当前语句或控制分支的作用说明
const SUB_SETTINGS: MenuItem[] = [
  { to: ROUTES.settingsGeneral, key: 'settingsGeneral' },
  { to: ROUTES.settingsCleanup, key: 'settingsCleanup' },
  { to: ROUTES.settingsAccount, key: 'settingsAccount' },
];

/** 渲染后台整体布局 AppLayout 组件。
 */
export function AppLayout() {
  // 当前语句或控制分支的作用说明
  const status = useSystemStore((s) => s.status);
  // 当前语句或控制分支的作用说明
  const fetchState = useSystemStore((s) => s.fetchState);
  // 当前语句或控制分支的作用说明
  const notifyTasksChanged = useTaskStore((s) => s.notifyTasksChanged);
  // 当前语句或控制分支的作用说明
  const { t } = useI18n();
  // 系统设置子菜单默认收起，点击父菜单才展开
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 当前语句或控制分支的作用说明
  const navigate = useNavigate();

  /** useEffect 字段配置 */
  useEffect(() => {
    void fetchState();
    // 兜底轮询降为 6 秒一次（实时更新主要由 SSE 事件驱动，减少空转请求）
    const interval = setInterval(() => { void fetchState(); }, 6000);
    // 当前语句或控制分支的作用说明
    const es = new EventSource('/__admin/api/events');
    es.addEventListener('dsh-status', () => { void fetchState(); });
    es.addEventListener('toolchains', () => { void fetchState(); });
    es.addEventListener('task', (ev: MessageEvent) => {
      // 当前语句或控制分支的作用说明
      try {
        // 当前语句或控制分支的作用说明
        const data = JSON.parse(ev.data) as { status?: string };
        /** if  字段配置 */
        if (data.status && data.status !== 'running') {
          /** notifyTasksChanged 字段配置 */
          notifyTasksChanged();
        }
      // 当前语句或控制分支的作用说明
      } catch {
        // 忽略非 JSON 格式的任务广播
      }
    });
    /** return  字段配置 */
    return () => { clearInterval(interval); es.close(); };
  }, [fetchState, notifyTasksChanged]);

  /** handleRestart 处理逻辑。
   * @returns 处理结果
   */
  const handleRestart = async (): Promise<void> => {
    // 当前语句或控制分支的作用说明
    try {
      await request('/dsh/restart', { method: 'POST' });
      /** showToast 字段配置 */
      showToast('正在重启 DSH 服务', 'success');
      /** setTimeout 字段配置 */
      setTimeout(() => { void fetchState(); }, 500);
    // 当前语句或控制分支的作用说明
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleLogout 处理逻辑。
   * @returns 处理结果
   */
  const handleLogout = async (): Promise<void> => {
    await request('/auth/logout', { method: 'POST' });
    /** navigate 字段配置 */
    navigate(ROUTES.login, { replace: true });
  };

  // 当前语句或控制分支的作用说明
  const curEnv = status?.environments.find((e) => e.id === status.currentEnvId);

  /** return  字段配置 */
  return (
    <div className="min-h-screen flex bg-page">
      <aside className="w-56 shrink-0 bg-white border-r border-line flex flex-col">
        <div className="px-4 py-4 border-b border-line flex items-center justify-between">
          <span className="font-bold text-base text-slate-800">{t('appName')}</span>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600">DSH</span>
        </div>
        <nav className="p-3 flex-1 space-y-1 overflow-y-auto">
          {MENU_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => navLinkStyles({ active: isActive })}>
              <span>{t(item.key)}</span>
            </NavLink>
          ))}
          <div>
            <button type="button" onClick={() => setSettingsOpen(!settingsOpen)} className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer text-left">
              <span>{t('settings')}</span>
              <span className="text-xs text-slate-400 w-4 text-center">{settingsOpen ? '▾' : '▸'}</span>
            </button>
            {settingsOpen && (
              <div className="ml-4 mt-1 pl-2 border-l border-slate-200 space-y-0.5">
                {SUB_SETTINGS.map((item) => (
                  <NavLink key={item.to} to={item.to} className={({ isActive }) => navLinkStyles({ active: isActive })}>
                    <span>{t(item.key)}</span>
                  </NavLink>
                ))}
              </div>
            )}
          </div>
        </nav>
        <div className="p-3 border-t border-line text-xs text-slate-500">
          <div>预装版本 {status?.presetVersion || '-'}</div>
          <div className="mt-0.5">单实例模式 · 端口 3080</div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-line px-5 py-3 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-20">
          <div className="flex items-center gap-3 flex-wrap">
            {status ? <DshStateBadge state={status.dsh.state} httpReady={status.dsh.httpReady} /> : <DshStateBadge state="starting" />}
            {curEnv && <span className="text-xs px-2.5 py-1 rounded-full bg-blue-50 text-blue-700">当前环境：{curEnv.name} · DSH {curEnv.dshVersion}</span>}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <a href="/" target="_blank" rel="noopener" className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50">{t('openDsh')}</a>
            <Button size="sm" variant="primary" onClick={handleRestart}>{t('restart')}</Button>
            <Button size="sm" variant="ghost" onClick={handleLogout}>{t('logout')}</Button>
          </div>
        </header>
        <main className="p-5 max-w-[1600px] w-full mx-auto flex-1">
          <Outlet />
        </main>
      </div>

      <TaskLogModal />
      <FeedbackHost />
    </div>
  );
}
