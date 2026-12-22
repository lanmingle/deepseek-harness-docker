// 全局后台任务进度弹窗：实时展示日志、支持取消、脚本批准重试与版本豁免重试
import { useEffect, useRef, useState } from 'react';

import { apiTaskDetail, apiCancelTask, apiPluginInstall } from '@/shared/api/endpoints';
import { useI18n } from '@/shared/i18n';
import type { TaskInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export function TaskLogModal() {
  const taskId = useTaskStore((s) => s.focusedTaskId);
  const installContext = useTaskStore((s) => s.installContext);
  const closeTask = useTaskStore((s) => s.closeTask);
  const openTask = useTaskStore((s) => s.openTask);
  const notifyTasksChanged = useTaskStore((s) => s.notifyTasksChanged);
  const { t } = useI18n();

  const [task, setTask] = useState<TaskInfo | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [busyRetry, setBusyRetry] = useState(false);
  const preRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!taskId) { setTask(null); setLogs([]); return; }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async (): Promise<void> => {
      try {
        const r = await apiTaskDetail(taskId);
        if (!active) {
          return;
        }
        setTask(r.task);
        setLogs(r.logs || []);
        if (r.task.status === 'running') {
          timer = setTimeout(poll, 1000);
        } else {
          notifyTasksChanged();
        }
      } catch {
        if (active) {
          timer = setTimeout(poll, 2500);
        }
      }
    };
    void poll();
    return () => { active = false; if (timer) {
      clearTimeout(timer);
    } };
  }, [taskId, notifyTasksChanged]);

  useEffect(() => {
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [logs]);

  const handleCancel = async (): Promise<void> => {
    if (!taskId) {
      return;
    }
    await apiCancelTask(taskId);
    showToast('已提交取消请求');
  };

  const handleApproveBuilds = async (): Promise<void> => {
    if (!installContext || !task?.result) {
      return;
    }
    const pending = task.result.pendingBuilds;
    if (!Array.isArray(pending)) {
      return;
    }
    setBusyRetry(true);
    try {
      const { request } = await import('@/shared/api/client');
      await request('/plugins/build-approval', { method: 'POST', body: { envId: installContext.envId, keys: pending } });
      const r = await apiPluginInstall({ envId: installContext.envId, spec: installContext.spec, saveExact: installContext.saveExact });
      openTask(r.taskId, installContext);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyRetry(false);
    }
  };

  const handleExemptRetry = async (): Promise<void> => {
    if (!installContext) {
      return;
    }
    setBusyRetry(true);
    try {
      const r = await apiPluginInstall({ envId: installContext.envId, spec: installContext.spec, saveExact: installContext.saveExact, exempt: true });
      openTask(r.taskId, installContext);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyRetry(false);
    }
  };

  const statusText = !task ? t('loading') : task.status === 'running' ? '进行中' : task.status === 'success' ? '成功' : task.status === 'cancelled' ? '已取消' : '失败';
  const result = (task?.result || {}) as Record<string, unknown>;
  const failedList = Array.isArray(result.failed) ? (result.failed as { name?: string; target?: string; reason: string }[]) : [];
  const strategyReport = result.strategyReport as { replaced?: { name: string; from: string; to: string }[]; disabled?: string[] } | undefined;
  const pendingBuilds = Array.isArray(result.pendingBuilds) ? (result.pendingBuilds as string[]) : [];
  const incompatible = result.code === 'incompatible-version' && installContext !== null;

  return (
    <Modal
      open={Boolean(taskId)}
      title={task ? `任务详情：${task.label}` : '任务详情'}
      onClose={closeTask}
      maxWidth={820}
      footer={(
        <>
          {task?.status === 'running' && <Button variant="danger" onClick={handleCancel}>取消任务</Button>}
          <Button variant="primary" onClick={closeTask}>{t('close')}</Button>
        </>
      )}
    >
      <div className="flex items-center gap-2 mb-3 text-sm">
        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${task?.status === 'running' ? 'bg-blue-100 text-blue-700' : task?.status === 'success' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{statusText}</span>
        {task && <span className="text-slate-500 text-xs">开始于 {new Date(task.startedAt).toLocaleTimeString()}</span>}
      </div>
      <div ref={preRef} className="bg-slate-900 text-slate-100 font-mono text-xs p-3 rounded-lg h-72 overflow-y-auto whitespace-pre-wrap leading-relaxed">
        {logs.length ? logs.join('\n') : <span className="text-slate-400">暂无输出</span>}
      </div>
      <div className="mt-3 space-y-2">
        {task?.error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs whitespace-pre-wrap">{task.error}</div>}
        {pendingBuilds.length > 0 && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
            <div>以下依赖包的构建脚本被 pnpm 拦截：{pendingBuilds.join(', ')}</div>
            <Button className="mt-2" variant="primary" size="sm" disabled={busyRetry} onClick={handleApproveBuilds}>允许这些构建脚本并重试安装</Button>
          </div>
        )}
        {incompatible && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
            <div className="mb-2">插件声明的 DSH 版本范围与当前环境不兼容。</div>
            <Button variant="danger" size="sm" disabled={busyRetry} onClick={handleExemptRetry}>授权豁免并继续安装</Button>
          </div>
        )}
        {failedList.length > 0 && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
            <div className="font-semibold mb-1">失败明细（{failedList.length} 项）：</div>
            <ul className="list-disc pl-5 space-y-0.5">{failedList.map((f, idx) => <li key={`${f.name || f.target}-${idx}`}>{f.name || f.target}: {f.reason}</li>)}</ul>
          </div>
        )}
        {strategyReport && ((strategyReport.replaced && strategyReport.replaced.length) || (strategyReport.disabled && strategyReport.disabled.length)) ? (
          <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-xs space-y-1">
            {strategyReport.replaced && strategyReport.replaced.length > 0 && <div>已替换兼容版本：{strategyReport.replaced.map((r) => `${r.name} ${r.from} → ${r.to}`).join('，')}</div>}
            {strategyReport.disabled && strategyReport.disabled.length > 0 && <div>已暂时停用不兼容插件：{strategyReport.disabled.join('，')}</div>}
          </div>
        ) : null}
        {result.restartRequired ? <div className="p-2.5 rounded-lg bg-blue-50 text-blue-700 text-xs">配置已保存，重启对应环境后生效。</div> : null}
      </div>
    </Modal>
  );
}
