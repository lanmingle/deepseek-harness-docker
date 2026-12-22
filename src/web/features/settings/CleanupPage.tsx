// 设置-数据清理子页：集中承载所有日志、缓存、临时文件、孤儿依赖与未引用程序清理动作
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo, StorageOverview } from '@/shared/types';
import { formatBytes } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

/** 渲染 CleanupPage 对应的 React 界面组件。
 */
export function CleanupPage() {
  // 待处理的值，供后续处理使用
  const [ov, setOv] = useState<StorageOverview | null>(null);
  // 待处理的值，供后续处理使用
  const [envs, setEnvs] = useState<EnvInfo[]>([]);
  // 待处理的值，供后续处理使用
  const [targetEnvId, setTargetEnvId] = useState('');
  // 待处理的值，供后续处理使用
  const [envsLoading, setEnvsLoading] = useState(true);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);
  // 局部变量 refreshTick 用于当前步骤处理
  const refreshTick = useTaskStore((s) => s.refreshTick);

  // 局部变量 load 用于当前步骤处理
  const load = useCallback(async (): Promise<void> => {
    /** setEnvsLoading 字段配置 */
    setEnvsLoading(true);
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 待处理的值，供后续处理使用
      const [o, e] = await Promise.all([request<StorageOverview>('/storage/overview'), request<{ items: EnvInfo[] }>('/envs')]);
      /** setOv 字段配置 */
      setOv(o);
      // 局部变量 stopped 用于当前步骤处理
      const stopped = (e.items || []).filter((x) => !x.running);
      /** setEnvs 字段配置 */
      setEnvs(stopped);
      /** setTargetEnvId 字段配置 */
      setTargetEnvId((prev) => (prev && stopped.some((s) => s.id === prev) ? prev : stopped[0]?.id || ''));
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    // 无论是否发生异常都执行收尾清理逻辑
    } finally {
      /** setEnvsLoading 字段配置 */
      setEnvsLoading(false);
    }
  }, []);

  /** useEffect 字段配置 */
  useEffect(() => { void load(); }, [load, refreshTick]);

  /** runClean 处理逻辑。
   * @param kind kind 入参
   * @param description description 入参
   * @returns 处理结果
   */
  const runClean = async (kind: string, description: string): Promise<void> => {
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '确认执行数据清理', message: description, danger: kind !== 'log' });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ taskId?: string }>('/storage/clean', { method: 'POST', body: { kind, envId: targetEnvId } });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (r.taskId) {
        /** openTask 字段配置 */
        openTask(r.taskId);
      }
      else { showToast('清理已完成', 'success'); await load(); }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <Card title="数据清理（集中释放磁盘空间，不影响已安装配置）">
      <p className="text-xs text-slate-500 mb-4">所有清理动作均针对日志、缓存、临时目录和孤儿数据。涉及覆盖/删除环境的业务操作请前往「环境管理」「存储管理」，那里会自动备份。</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line"><th className="py-2 px-2">清理项目</th><th className="px-2">作用与影响</th><th className="px-2">操作</th></tr></thead>
          <tbody>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">清空运行日志（当前 {formatBytes(ov?.log.size)}）</td>
              <td className="px-2 text-xs text-slate-500">截断 dsh.log 内容，不影响运行中的进程与任何配置。</td>
              <td className="px-2"><div className="flex gap-2"><a href="/__admin/api/storage/download-log" className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 bg-white">先下载日志</a><Button size="sm" onClick={() => runClean('log', '确认清空 DSH 运行日志文件内容？')}>清空日志</Button></div></td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">插件诊断日志</td>
              <td className="px-2 text-xs text-slate-500">清理未运行环境 profile 下 .plugin-manager/logs 诊断文本（不动锁文件与依赖）。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('plugin-logs', '确认清理全部未运行环境的插件管理诊断日志？')}>清理诊断日志</Button></td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">安装临时残留（{ov?.tempDirs.count || 0} 个）</td>
              <td className="px-2 text-xs text-slate-500">删除在线安装中断或失败遗留的临时目录，不动正式程序目录。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('temp-dirs', '确认删除安装临时残留目录？')}>清理临时目录</Button></td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">环境孤儿依赖</td>
              <td className="px-2 text-xs text-slate-500">对选定的未运行环境执行官方 pnpm prune，清除不再被 package.json 引用的多余包文件。</td>
              <td className="px-2">
                {envsLoading ? (
                  <span className="text-xs text-slate-400">正在扫描未运行环境...</span>
                ) : envs.length ? (
                  <div className="flex items-center gap-2">
                    <Select className="w-44" value={targetEnvId} onChange={(e) => setTargetEnvId(e.target.value)}>{envs.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
                    <Button size="sm" disabled={!targetEnvId} onClick={() => runClean('prune-deps', '对所选环境执行 pnpm prune 清理多余依赖文件？')}>执行清理</Button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">暂无未运行环境，无需清理孤儿依赖</span>
                )}
              </td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">包管理缓存（{formatBytes(ov?.pnpmStore.size)}）</td>
              <td className="px-2 text-xs text-slate-500">执行 pnpm store prune 清理共享缓存，不影响已安装插件运行。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('prune-store', '确认清理 pnpm 全局下载缓存？')}>清理包缓存</Button></td>
            </tr>
            <tr>
              <td className="py-3 px-2 font-medium">未引用程序版本</td>
              <td className="px-2 text-xs text-slate-500">删除未被任何环境引用的在线安装程序目录（预装版本跳过）。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('prune-programs', '确认清理未被引用的程序版本目录？')}>清理未引用版本</Button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
