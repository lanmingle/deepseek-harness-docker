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

export function CleanupPage() {
  const [ov, setOv] = useState<StorageOverview | null>(null);
  const [envs, setEnvs] = useState<EnvInfo[]>([]);
  const [targetEnvId, setTargetEnvId] = useState('');
  const [envsLoading, setEnvsLoading] = useState(true);
  const openTask = useTaskStore((s) => s.openTask);
  const refreshTick = useTaskStore((s) => s.refreshTick);

  const load = useCallback(async (): Promise<void> => {
    setEnvsLoading(true);
    try {
      const [o, e] = await Promise.all([request<StorageOverview>('/storage/overview'), request<{ items: EnvInfo[] }>('/envs')]);
      setOv(o);
      const stopped = (e.items || []).filter((x) => !x.running);
      setEnvs(stopped);
      setTargetEnvId((prev) => (prev && stopped.some((s) => s.id === prev) ? prev : stopped[0]?.id || ''));
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setEnvsLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshTick]);

  const runClean = async (kind: string, description: string): Promise<void> => {
    const ok = await confirmAction({ title: '确认执行数据清理', message: description, danger: kind !== 'log' });
    if (!ok) {
      return;
    }
    try {
      const r = await request<{ taskId?: string }>('/storage/clean', { method: 'POST', body: { kind, envId: targetEnvId } });
      if (r.taskId) {
        openTask(r.taskId);
      }
      else { showToast('清理已完成', 'success'); await load(); }
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Card title="数据清理">
      <p className="text-xs text-slate-500 mb-4">以下操作仅清理日志、缓存、临时目录与孤儿数据，不影响已安装的程序与配置。环境删除与重置请在「环境管理」中操作，系统会自动备份。</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line"><th className="py-2 px-2">清理项目</th><th className="px-2">作用与影响</th><th className="px-2">操作</th></tr></thead>
          <tbody>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">运行日志（当前 {formatBytes(ov?.log.size)}）</td>
              <td className="px-2 text-xs text-slate-500">清空 dsh.log 内容，不影响运行中的进程与配置。</td>
              <td className="px-2"><div className="flex gap-2"><a href="/__admin/api/storage/download-log" className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 bg-white">下载日志</a><Button size="sm" onClick={() => runClean('log', '确认清空 DSH 运行日志？')}>清空日志</Button></div></td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">插件诊断日志</td>
              <td className="px-2 text-xs text-slate-500">清理未运行环境 profile 下的 .plugin-manager/logs 诊断日志，不改动依赖与锁文件。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('plugin-logs', '确认清理全部未运行环境的插件诊断日志？')}>清理诊断日志</Button></td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">安装临时目录（{ov?.tempDirs.count || 0} 个）</td>
              <td className="px-2 text-xs text-slate-500">删除在线安装中断或失败遗留的临时目录，不影响已安装程序。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('temp-dirs', '确认删除安装临时目录？')}>清理临时目录</Button></td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">环境孤儿依赖</td>
              <td className="px-2 text-xs text-slate-500">对选定的未运行环境执行 pnpm prune，清理 package.json 未引用的多余依赖。</td>
              <td className="px-2">
                {envsLoading ? (
                  <span className="text-xs text-slate-400">正在扫描未运行环境…</span>
                ) : envs.length ? (
                  <div className="flex items-center gap-2">
                    <Select className="w-44" value={targetEnvId} onChange={(e) => setTargetEnvId(e.target.value)}>{envs.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
                    <Button size="sm" disabled={!targetEnvId} onClick={() => runClean('prune-deps', '对所选环境执行 pnpm prune 清理多余依赖？')}>执行清理</Button>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">暂无未运行环境</span>
                )}
              </td>
            </tr>
            <tr className="border-b border-slate-100">
              <td className="py-3 px-2 font-medium">包管理缓存（{formatBytes(ov?.pnpmStore.size)}）</td>
              <td className="px-2 text-xs text-slate-500">执行 pnpm store prune 清理共享缓存，不影响已安装插件。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('prune-store', '确认清理 pnpm 全局下载缓存？')}>清理包缓存</Button></td>
            </tr>
            <tr>
              <td className="py-3 px-2 font-medium">未引用程序版本</td>
              <td className="px-2 text-xs text-slate-500">删除未被任何环境引用的在线安装程序版本，预装版本保留。</td>
              <td className="px-2"><Button size="sm" onClick={() => runClean('prune-programs', '确认清理未被引用的程序版本？')}>清理未引用版本</Button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
