// 全局后台任务进度弹窗：实时展示日志、支持取消、脚本批准重试与版本豁免重试
import { useEffect, useRef, useState } from 'react';

import { apiTaskDetail, apiCancelTask, apiPluginInstall } from '@/shared/api/endpoints';
import { useI18n } from '@/shared/i18n';
import type { TaskInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/** 渲染 TaskLogModal 对应的 React 界面组件。
 */
export function TaskLogModal() {
  // 局部变量 taskId 用于当前步骤处理
  const taskId = useTaskStore((s) => s.focusedTaskId);
  // 局部变量 installContext 用于当前步骤处理
  const installContext = useTaskStore((s) => s.installContext);
  // 局部变量 closeTask 用于当前步骤处理
  const closeTask = useTaskStore((s) => s.closeTask);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);
  // 局部变量 notifyTasksChanged 用于当前步骤处理
  const notifyTasksChanged = useTaskStore((s) => s.notifyTasksChanged);
  // 待处理的值，供后续处理使用
  const { t } = useI18n();

  // 待处理的值，供后续处理使用
  const [task, setTask] = useState<TaskInfo | null>(null);
  // 待处理的值，供后续处理使用
  const [logs, setLogs] = useState<string[]>([]);
  // 待处理的值，供后续处理使用
  const [busyRetry, setBusyRetry] = useState(false);
  // 局部变量 preRef 用于当前步骤处理
  const preRef = useRef<HTMLDivElement>(null);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!taskId) { setTask(null); setLogs([]); return; }
    // 局部变量 active 用于当前步骤处理
    let active = true;
    // 局部变量 timer 用于当前步骤处理
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** poll 处理逻辑。
     * @returns 处理结果
     */
    const poll = async (): Promise<void> => {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 调用返回的结果对象，供后续处理使用
        const r = await apiTaskDetail(taskId);
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!active) {
          return;
        }
        /** setTask 字段配置 */
        setTask(r.task);
        /** setLogs 字段配置 */
        setLogs(r.logs || []);
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (r.task.status === 'running') {
          timer = setTimeout(poll, 1000);
        // 上方条件不满足时执行备选分支处理
        } else {
          /** notifyTasksChanged 字段配置 */
          notifyTasksChanged();
        }
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (active) {
          timer = setTimeout(poll, 2500);
        }
      }
    };
    void poll();
    /** return  字段配置 */
    return () => { active = false; if (timer) {
      /** clearTimeout 字段配置 */
      clearTimeout(timer);
    } };
  }, [taskId, notifyTasksChanged]);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [logs]);

  /** handleCancel 处理逻辑。
   * @returns 处理结果
   */
  const handleCancel = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!taskId) {
      return;
    }
    await apiCancelTask(taskId);
    /** showToast 字段配置 */
    showToast('已发送取消指令');
  };

  /** handleApproveBuilds 处理逻辑。
   * @returns 处理结果
   */
  const handleApproveBuilds = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!installContext || !task?.result) {
      return;
    }
    // 局部变量 pending 用于当前步骤处理
    const pending = task.result.pendingBuilds;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!Array.isArray(pending)) {
      return;
    }
    /** setBusyRetry 字段配置 */
    setBusyRetry(true);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 待处理的值，供后续处理使用
      const { request } = await import('@/shared/api/client');
      await request('/plugins/build-approval', { method: 'POST', body: { envId: installContext.envId, keys: pending } });
      // 调用返回的结果对象，供后续处理使用
      const r = await apiPluginInstall({ envId: installContext.envId, spec: installContext.spec, saveExact: installContext.saveExact });
      /** openTask 字段配置 */
      openTask(r.taskId, installContext);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    // 无论是否发生异常都执行收尾清理逻辑
    } finally {
      /** setBusyRetry 字段配置 */
      setBusyRetry(false);
    }
  };

  /** handleExemptRetry 处理逻辑。
   * @returns 处理结果
   */
  const handleExemptRetry = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!installContext) {
      return;
    }
    /** setBusyRetry 字段配置 */
    setBusyRetry(true);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await apiPluginInstall({ envId: installContext.envId, spec: installContext.spec, saveExact: installContext.saveExact, exempt: true });
      /** openTask 字段配置 */
      openTask(r.taskId, installContext);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    // 无论是否发生异常都执行收尾清理逻辑
    } finally {
      /** setBusyRetry 字段配置 */
      setBusyRetry(false);
    }
  };

  // 局部变量 statusText 用于当前步骤处理
  const statusText = !task ? t('loading') : task.status === 'running' ? '进行中' : task.status === 'success' ? '成功' : task.status === 'cancelled' ? '已取消' : '失败';
  // 处理结果对象，供后续处理使用
  const result = (task?.result || {}) as Record<string, unknown>;
  // 局部变量 failedList 用于当前步骤处理
  const failedList = Array.isArray(result.failed) ? (result.failed as { name?: string; target?: string; reason: string }[]) : [];
  // 局部变量 strategyReport 用于当前步骤处理
  const strategyReport = result.strategyReport as { replaced?: { name: string; from: string; to: string }[]; disabled?: string[] } | undefined;
  // 局部变量 pendingBuilds 用于当前步骤处理
  const pendingBuilds = Array.isArray(result.pendingBuilds) ? (result.pendingBuilds as string[]) : [];
  // 局部变量 incompatible 用于当前步骤处理
  const incompatible = result.code === 'incompatible-version' && installContext !== null;

  /** return  字段配置 */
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
            <div className="mb-2">插件声明的版本范围不兼容当前环境 DSH。</div>
            <Button variant="danger" size="sm" disabled={busyRetry} onClick={handleExemptRetry}>我已了解风险，授权豁免并强行安装</Button>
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
        {result.restartRequired ? <div className="p-2.5 rounded-lg bg-blue-50 text-blue-700 text-xs">修改已保存到环境配置，重启对应环境后生效。</div> : null}
      </div>
    </Modal>
  );
}
