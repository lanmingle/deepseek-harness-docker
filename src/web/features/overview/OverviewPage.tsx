// 运行概览页面：展示 DSH 状态、快捷控制、内存占用分解、最近任务与工具链版本
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { DshStateBadge } from '@/shared/components/ui/StatusBadge';
import { useI18n } from '@/shared/i18n';
import type { MemoryBreakdown } from '@/shared/types';
import { formatBytes, formatTime, formatUptime } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useSystemStore } from '@/stores/systemStore';
import { useTaskStore } from '@/stores/taskStore';

/** 渲染运行概览 OverviewPage 组件。
 */
export function OverviewPage() {
  // 当前语句或控制分支的作用说明
  const status = useSystemStore((s) => s.status);
  // 当前语句或控制分支的作用说明
  const controlDsh = useSystemStore((s) => s.controlDsh);
  // 当前语句或控制分支的作用说明
  const openTask = useTaskStore((s) => s.openTask);
  // 当前语句或控制分支的作用说明
  const { t, lang } = useI18n();
  // 当前语句或控制分支的作用说明
  const [mem, setMem] = useState<MemoryBreakdown | null>(null);

  // 每 6 秒拉取一次进程内存分解数据（Hook 放在条件返回之前保证顺序固定）
  /** useEffect 字段配置 */
  useEffect(() => {
    // 当前语句或控制分支的作用说明
    let cancelled = false;
    /** load 处理逻辑。
     * @returns 处理结果
     */
    const load = async (): Promise<void> => {
      // 当前语句或控制分支的作用说明
      try {
        // 当前语句或控制分支的作用说明
        const r = await request<MemoryBreakdown>('/metrics/memory');
        /** if  字段配置 */
        if (!cancelled) {
          /** setMem 字段配置 */
          setMem(r);
        }
      // 当前语句或控制分支的作用说明
      } catch {
        // 内存指标拉取失败时静默跳过本轮
      }
    };
    void load();
    // 当前语句或控制分支的作用说明
    const timer = setInterval(() => {
      // 页面处于后台隐藏状态时跳过本轮采样，减少无效请求与 /proc 扫描
      // 控制分支处理说明
      /** if  字段配置 */
      if (document.visibilityState === 'visible') {
        void load();
      }
    }, 6000);
    /** return  字段配置 */
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  /** if  字段配置 */
  if (!status) {
    return <Card>{t('loading')}</Card>;
  }

  // 当前语句或控制分支的作用说明
  const d = status.dsh;
  // 当前语句或控制分支的作用说明
  const env = status.environments.find((e) => e.id === d.runningEnvId || e.isCurrent);
  // 当前语句或控制分支的作用说明
  const fb = status.runtimeFallback;

  /** handleControl 处理逻辑。
   * @param action action 入参
   * @returns 处理结果
   */
  const handleControl = async (action: 'start' | 'stop' | 'restart'): Promise<void> => {
    /** if  字段配置 */
    if (action === 'stop') {
      // 当前语句或控制分支的作用说明
      const ok = await confirmAction({ title: t('stop'), message: '确认停止当前运行的 DSH 服务？停止期间访问工作台会显示启动提示。', danger: true });
      /** if  字段配置 */
      if (!ok) {
        return;
      }
    }
    // 当前语句或控制分支的作用说明
    try {
      await controlDsh(action);
      /** showToast 字段配置 */
      showToast(action === 'stop' ? '已发送停止命令' : '控制指令已发送', 'success');
    // 当前语句或控制分支的作用说明
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <div>
      {fb && <div className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">当前环境绑定的版本 {fb.from} 程序不存在，已自动回退预装版本 {fb.to} 运行。</div>}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 mb-4">
        <Card className="!mb-0" title="DSH 运行状态">
          <div className="mb-2"><DshStateBadge state={d.state} httpReady={d.httpReady} /></div>
          <p className="text-xs text-slate-500">PID: {d.pid || '-'} · 运行时长 {formatUptime(d.uptimeSec)}</p>
        </Card>
        <Card className="!mb-0" title="当前环境 / 版本">
          <div className="text-base font-semibold">{env ? env.name : '-'} <Badge tone="blue">{d.runningDshVersion || '-'}</Badge></div>
          <p className="text-xs text-slate-500 mt-1.5">镜像预装版本：{status.presetVersion}</p>
        </Card>
        <Card className="!mb-0" title="非本机访问适配">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={status.loopback.replacedCount > 0 ? 'green' : 'gray'}>{status.loopback.replacedCount > 0 ? 'loopback 已替换' : '未命中/待检测'}</Badge>
            <Badge tone={status.token.present ? 'green' : 'yellow'}>{status.token.present ? 'token 已捕获' : 'token 未捕获'}</Badge>
          </div>
          <p className="text-xs text-slate-500 mt-1.5">已处理脚本 {status.loopback.checkedScripts} 个 · 替换 {status.loopback.replacedCount} 处</p>
        </Card>
        <Card className="!mb-0" title="快捷操作">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" disabled={d.state === 'running' || d.state === 'starting'} onClick={() => handleControl('start')}>{t('start')}</Button>
            <Button size="sm" disabled={d.state === 'stopped' || d.state === 'error'} onClick={() => handleControl('stop')}>{t('stop')}</Button>
            <Button size="sm" disabled={d.state === 'stopped' || d.state === 'starting'} onClick={() => handleControl('restart')}>{t('restart')}</Button>
            <a href="/" target="_blank" rel="noopener" className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50">{t('openDsh')}</a>
          </div>
        </Card>
      </div>

      <Card title="内存占用分解" actions={<span className="text-xs text-slate-500">每 6 秒自动采样 · 区分管理后端与插件子进程</span>}>
        {!mem ? <p className="text-xs text-slate-400">正在读取内存指标...</p> : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <div className="p-3 rounded-lg bg-slate-50 border border-line">
                <div className="text-xs text-slate-500">管理后端 RSS</div>
                <div className="text-lg font-semibold text-slate-800 mt-1">{formatBytes(mem.managementRss)}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">V8 堆 {formatBytes(mem.managementHeap)}</div>
              </div>
              <div className="p-3 rounded-lg bg-blue-50 border border-blue-100">
                <div className="text-xs text-blue-700">DSH 主进程</div>
                <div className="text-lg font-semibold text-blue-800 mt-1">{formatBytes(mem.dshMainRss)}</div>
                <div className="text-[11px] text-blue-500 mt-0.5">Node 运行时与插件宿主</div>
              </div>
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-100">
                <div className="text-xs text-amber-700">插件子进程合计</div>
                <div className="text-lg font-semibold text-amber-800 mt-1">{formatBytes(mem.pluginTotalRss)}</div>
                <div className="text-[11px] text-amber-600 mt-0.5">插件拉起的 sidecar 与浏览器</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-line">
                <div className="text-xs text-slate-500">终端会话合计</div>
                <div className="text-lg font-semibold text-slate-800 mt-1">{formatBytes(mem.terminalTotalRss)}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">空闲 5 分钟自动回收</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-line">
                <div className="text-xs text-slate-500">其他辅助进程</div>
                <div className="text-lg font-semibold text-slate-800 mt-1">{formatBytes(mem.otherTotalRss)}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">系统辅助命令</div>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-100">
                <div className="text-xs text-emerald-700">可见进程合计</div>
                <div className="text-lg font-semibold text-emerald-800 mt-1">{formatBytes(mem.totalRss)}</div>
                <div className="text-[11px] text-emerald-600 mt-0.5">对应容器主要内存来源</div>
              </div>
            </div>
            <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-2.5 border border-line">
              说明：管理后端内存很小；整体约 0.9G 的占用主要来自 DSH 主进程及各默认插件自行拉起的常驻子进程（如上下文服务、浏览器 CDP 推流 worker、移动端 sidecar）。不需要对应功能时可在「插件管理」停用相关插件并重启 DSH 释放其内存。
            </div>
            {mem.topProcesses.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-slate-500 border-b border-line"><th className="py-1.5">PID</th><th>进程来源</th><th className="text-right">常驻内存 RSS</th></tr></thead>
                  <tbody>
                    {mem.topProcesses.map((p) => (
                      <tr key={p.pid} className="border-b border-slate-100">
                        <td className="py-1.5 font-mono text-xs text-slate-500">{p.pid}</td>
                        <td className="text-xs text-slate-700">
                          {p.label}
                          {p.kind === 'plugin' && <Badge tone="yellow">插件派生</Badge>}
                        </td>
                        <td className="text-right font-mono text-xs font-medium">{formatBytes(p.rssBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card title="最近任务与操作进度" actions={<span className="text-xs text-slate-500">点击任务查看实时日志</span>}>
        {status.tasks.length === 0 ? <p className="text-xs text-slate-400">暂无任务记录</p> : (
          <div className="space-y-2">
            {status.tasks.slice(0, 10).map((task) => (
              <div key={task.id} className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-line hover:bg-slate-50 cursor-pointer" onClick={() => openTask(task.id)}>
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{task.label}</div>
                  <div className="text-xs text-slate-500">{formatTime(task.startedAt, lang)} {task.error ? ` · ${task.error.slice(0, 80)}` : ''}</div>
                </div>
                <Badge tone={task.status === 'running' ? 'blue' : task.status === 'success' ? 'green' : task.status === 'error' ? 'red' : 'yellow'}>
                  {task.status === 'running' ? '进行中' : task.status === 'success' ? '成功' : task.status === 'error' ? '失败' : '已取消'}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="!mb-0" title="运行环境工具链版本" actions={<span className="text-xs text-slate-500">{status.toolchains.loading ? '低并发后台探测中...' : '精简工具链'}</span>}>
          <div className="overflow-hidden">
            <table className="w-full table-fixed text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b border-line"><th className="py-2 pr-4 w-32">工具</th><th className="py-2 text-right">版本</th></tr></thead>
              <tbody>
                {status.toolchains.items.map((it) => (
                  <tr key={it.name} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pr-4 align-top text-slate-700 whitespace-nowrap">{it.name}</td>
                    <td className="py-2 align-top font-mono text-[11px] leading-5 text-slate-600 text-right break-all" title={it.version}>{it.version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <Card className="!mb-0" title="运行环境信息">
          <div className="overflow-hidden">
            <table className="w-full table-fixed text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b border-line"><th className="py-2 pr-4 w-32">配置项</th><th className="py-2 text-right">当前值</th></tr></thead>
              <tbody>
                <tr className="border-b border-slate-100"><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">管理路由前缀</td><td className="py-2 align-top font-mono text-[11px] leading-5 text-right break-all">/__admin/</td></tr>
                <tr className="border-b border-slate-100"><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">数据目录</td><td className="py-2 align-top font-mono text-[11px] leading-5 text-right break-all">{String(status.envInfo.dataDir)}</td></tr>
                <tr className="border-b border-slate-100"><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">默认工作目录</td><td className="py-2 align-top font-mono text-[11px] leading-5 text-right break-all">{String(status.envInfo.workDir)}</td></tr>
                <tr className="border-b border-slate-100"><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">DSH 程序目录</td><td className="py-2 align-top font-mono text-[11px] leading-5 text-right break-all">{String(status.envInfo.dshInstallDir)}</td></tr>
                <tr className="border-b border-slate-100"><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">时区 / 编码</td><td className="py-2 align-top text-[11px] leading-5 text-right break-all">{String(status.envInfo.tz)} / {String(status.envInfo.lang)}</td></tr>
                <tr className="border-b border-slate-100"><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">npm 源</td><td className="py-2 align-top font-mono text-[11px] leading-5 text-right break-all">{status.registry.effective}</td></tr>
                <tr className="border-b border-slate-100"><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">密码策略</td><td className="py-2 align-top text-[11px] leading-5 text-right">{status.auth.envManaged ? '环境变量托管' : '本地配置（可改密）'}</td></tr>
                <tr><td className="py-2 pr-4 align-top text-slate-500 whitespace-nowrap">运行实例数</td><td className="py-2 align-top text-[11px] leading-5 text-right">严格单实例（固定 3079）</td></tr>
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
