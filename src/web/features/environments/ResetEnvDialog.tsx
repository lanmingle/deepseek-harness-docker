// 重置环境数据弹窗：可重置为镜像默认模板或从其它环境克隆覆盖，执行前自动备份当前数据
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

interface ResetEnvDialogProps {
  env: EnvInfo | null;
  envs: EnvInfo[];
  onClose: () => void;
}

export function ResetEnvDialog(props: ResetEnvDialogProps) {
  const { env, envs, onClose } = props;
  const [mode, setMode] = useState<'template' | 'clone'>('template');
  const [sourceEnvId, setSourceEnvId] = useState('');
  const [includeSessions, setIncludeSessions] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const openTask = useTaskStore((s) => s.openTask);

  useEffect(() => {
    if (!env) {
      return;
    }
    setMode('template');
    setSourceEnvId('');
    setIncludeSessions(true);
    setSubmitting(false);
  }, [env?.id]);

  if (!env) {
    return null;
  }
  const others = envs.filter((e) => e.id !== env.id);
  const effectiveSource = others.some((o) => o.id === sourceEnvId) ? sourceEnvId : (others[0]?.id || '');

  const handleReset = async (): Promise<void> => {
    if (submitting) {
      return;
    }
    if (mode === 'clone' && (!effectiveSource || effectiveSource === env.id)) {
      showToast('请选择有效的克隆源环境', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const r = await request<{ taskId: string }>(`/envs/${env.id}/reset`, {
        method: 'POST',
        body: { mode, sourceEnvId: mode === 'clone' ? effectiveSource : undefined, includeSessions },
      });
      onClose();
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={Boolean(env)} title={`重置环境数据：${env.name}`} onClose={onClose}
      footer={<ModalFooter danger onCancel={onClose} onConfirm={handleReset} confirmText="确认重置" disabled={submitting} />}>
      <div className="p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs mb-3">重置前将自动备份当前数据，可在「存储管理」中恢复。</div>
      <label className="flex items-center gap-2 text-sm mb-2"><input type="radio" checked={mode === 'template'} disabled={submitting} onChange={() => setMode('template')} />重置为镜像默认模板</label>
      <label className="flex items-center gap-2 text-sm mb-2"><input type="radio" checked={mode === 'clone'} disabled={!others.length || submitting} onChange={() => setMode('clone')} />从其他环境克隆数据</label>
      {mode === 'clone' && (
        <div className="pl-6 space-y-2">
          <Select className="w-full" value={effectiveSource} disabled={submitting} onChange={(e) => setSourceEnvId(e.target.value)}>
            {others.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.dshVersion})</option>)}
          </Select>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={includeSessions} disabled={submitting} onChange={(e) => setIncludeSessions(e.target.checked)} />包含历史会话</label>
        </div>
      )}
    </Modal>
  );
}
