// 跨环境插件同步弹窗：先预览变更，参数变化后必须重新预览才能执行合并或完全同步
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Modal } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo } from '@/shared/types';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

interface PlanRow {
  name: string;
  action: string;
  from?: string | null;
  to?: string | null;
  reason?: string;
}

const ACTION_LABELS: Record<string, string> = {
  install: '安装',
  update: '更新',
  remove: '卸载',
  skip: '跳过',
  incompatible: '不兼容跳过',
};

interface PluginSyncDialogProps {
  sourceEnv: { id: string; name: string; dshVersion: string } | null;
  envs: EnvInfo[];
  onClose: () => void;
}

export function PluginSyncDialog(props: PluginSyncDialogProps) {
  const { sourceEnv, envs, onClose } = props;
  const [targetEnvId, setTargetEnvId] = useState('');
  const [mode, setMode] = useState<'merge' | 'exact'>('merge');
  const [onIncompat, setOnIncompat] = useState<'best' | 'skip'>('best');
  const [plan, setPlan] = useState<PlanRow[] | null>(null);
  const [previewKey, setPreviewKey] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const openTask = useTaskStore((s) => s.openTask);

  // 每次打开或切换来源环境时重置参数与预览，避免用旧预览结果执行新参数
  useEffect(() => {
    setTargetEnvId('');
    setMode('merge');
    setOnIncompat('best');
    setPlan(null);
    setPreviewKey('');
    setPreviewing(false);
    setSubmitting(false);
  }, [sourceEnv?.id]);

  if (!sourceEnv) {
    return null;
  }
  const others = envs.filter((e) => e.id !== sourceEnv.id);
  const effectiveTarget = others.some((o) => o.id === targetEnvId) ? targetEnvId : (others[0]?.id || '');
  const currentKey = `${sourceEnv.id}|${effectiveTarget}|${mode}|${onIncompat}`;
  // 预览结果与当前参数键绑定，任一参数变化都会使预览过期
  const previewStale = plan === null || previewKey !== currentKey;

  const handlePreview = async (): Promise<void> => {
    if (previewing || submitting) {
      return;
    }
    if (!effectiveTarget) {
      showToast('暂无可同步的目标环境', 'error');
      return;
    }
    setPreviewing(true);
    try {
      const r = await request<{ plan: PlanRow[] }>('/plugins/sync', { method: 'POST', body: { sourceEnvId: sourceEnv.id, targetEnvId: effectiveTarget, mode, onIncompat, dryRun: true } });
      setPlan(r.plan || []);
      setPreviewKey(currentKey);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setPreviewing(false);
    }
  };

  const handleExecute = async (): Promise<void> => {
    if (submitting) {
      return;
    }
    if (!effectiveTarget) {
      showToast('暂无可同步的目标环境', 'error');
      return;
    }
    if (plan === null || previewKey !== currentKey) {
      showToast('同步参数已变化或尚未预览，请先点击「预览变更」', 'error');
      return;
    }
    if (mode === 'exact') {
      const removeCount = plan.filter((p) => p.action === 'remove').length;
      if (removeCount > 0) {
        const ok = await confirmAction({ title: '完全同步确认', message: `完全同步将卸载目标环境中多余的 ${removeCount} 个第三方插件，确认执行？`, danger: true });
        if (!ok) {
          return;
        }
      }
    }
    setSubmitting(true);
    try {
      const r = await request<{ taskId: string }>('/plugins/sync', { method: 'POST', body: { sourceEnvId: sourceEnv.id, targetEnvId: effectiveTarget, mode, onIncompat, dryRun: false } });
      onClose();
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={Boolean(sourceEnv)} title={`同步插件清单（来源：${sourceEnv.name}）`} onClose={onClose} maxWidth={700}
      footer={<>
        <Button variant="secondary" disabled={submitting} onClick={onClose}>取消</Button>
        <Button variant="primary" disabled={!effectiveTarget || previewing || submitting || previewStale} onClick={handleExecute}>{submitting ? '同步中…' : '执行同步'}</Button>
      </>}>
      <div className="space-y-3 text-sm">
        {!others.length && <div className="p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs">至少需要两个运行环境才能同步插件清单，请先新建另一个环境。</div>}
        <div><label className="block text-xs mb-1">目标环境</label>
          <Select className="w-full" value={effectiveTarget} disabled={!others.length || submitting} onChange={(e) => setTargetEnvId(e.target.value)}>{others.map((e) => <option key={e.id} value={e.id}>{e.name} (DSH {e.dshVersion})</option>)}</Select>
        </div>
        <div><label className="block text-xs mb-1">同步模式</label>
          <Select className="w-full" value={mode} disabled={submitting} onChange={(e) => setMode(e.target.value as 'merge' | 'exact')}>
            <option value="merge">合并同步（补充缺失项并更新版本不一致项，保留目标环境其余插件）</option>
            <option value="exact">完全同步（卸载目标环境多余的第三方插件）</option>
          </Select>
        </div>
        <div><label className="block text-xs mb-1">不兼容项处理</label>
          <Select className="w-full" value={onIncompat} disabled={submitting} onChange={(e) => setOnIncompat(e.target.value as 'best' | 'skip')}>
            <option value="best">自动更换为兼容目标 DSH 的版本</option>
            <option value="skip">跳过不兼容项并在结果中列出</option>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={!effectiveTarget || previewing || submitting} onClick={handlePreview}>{previewing ? '预览中…' : '预览变更'}</Button>
          {plan !== null && previewKey !== currentKey && <span className="text-xs text-amber-700">参数已变化，请重新预览后再执行。</span>}
          {plan === null && effectiveTarget && <span className="text-xs text-slate-400">执行前需先预览当前参数下的同步变更。</span>}
        </div>
        {plan !== null && plan.length === 0 && <p className="text-xs text-slate-500">预览结果：无变更，无需同步。</p>}
        {plan !== null && plan.length > 0 && (
          <div className="max-h-56 overflow-y-auto border border-line rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50"><tr><th className="py-1.5 px-2 text-left">插件</th><th className="text-left">动作</th><th className="text-left">说明</th><th className="text-left">变更</th></tr></thead>
              <tbody>{plan.map((p) => <tr key={p.name} className="border-t border-slate-100"><td className="py-1 px-2 font-mono">{p.name}</td><td>{ACTION_LABELS[p.action] || p.action}</td><td className="text-slate-500">{p.reason || '-'}</td><td className="text-slate-500">{p.from || '-'} → {p.to || '-'}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
