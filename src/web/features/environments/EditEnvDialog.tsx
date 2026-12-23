// 编辑环境名称、备注与工作目录的弹窗，仅提交实际发生变化的字段
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import type { EnvInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';

interface EditEnvDialogProps {
  env: EnvInfo | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

interface EditEnvPatch {
  name?: string;
  note?: string;
  workDir?: string;
}

export function EditEnvDialog(props: EditEnvDialogProps) {
  const { env, onClose, onSaved } = props;
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [workDir, setWorkDir] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!env) {
      return;
    }
    setName(env.name);
    setNote(env.note || '');
    setWorkDir(env.workDir);
    setSubmitting(false);
  }, [env?.id]);

  if (!env) {
    return null;
  }

  const handleSave = async (): Promise<void> => {
    if (submitting) {
      return;
    }
    const nextName = name.trim();
    if (!nextName) {
      showToast('环境名称不能为空', 'error');
      return;
    }
    const patch: EditEnvPatch = {};
    if (nextName !== env.name) {
      patch.name = nextName;
    }
    if (note !== (env.note || '')) {
      patch.note = note;
    }
    const nextWorkDir = workDir.trim();
    if (nextWorkDir !== env.workDir) {
      if (!nextWorkDir || !nextWorkDir.startsWith('/')) {
        showToast('工作目录必须是绝对路径（以 / 开头）', 'error');
        return;
      }
      patch.workDir = nextWorkDir;
    }
    if (Object.keys(patch).length === 0) {
      showToast('未检测到需要保存的修改');
      return;
    }
    setSubmitting(true);
    try {
      await request(`/envs/${env.id}`, { method: 'PATCH', body: patch });
      showToast('环境信息已保存', 'success');
      onClose();
      await onSaved();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={Boolean(env)} title={`编辑环境：${env.name}`} onClose={onClose}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSave} confirmText="保存" disabled={submitting} />}>
      <div className="space-y-3">
        <div><label className="block text-xs font-medium mb-1">环境名称</label><Input value={name} disabled={submitting} onChange={(e) => setName(e.target.value)} /></div>
        <div><label className="block text-xs font-medium mb-1">备注</label><Input value={note} disabled={submitting} onChange={(e) => setNote(e.target.value)} /></div>
        <div><label className="block text-xs font-medium mb-1">工作目录（绝对路径，运行中的环境不可修改）</label><Input value={workDir} disabled={env.running || submitting} onChange={(e) => setWorkDir(e.target.value)} placeholder="例如 /work" /></div>
      </div>
    </Modal>
  );
}
