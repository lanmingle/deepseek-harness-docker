// 编辑环境名称、备注与工作目录弹窗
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

export function EditEnvDialog(props: EditEnvDialogProps) {
  const { env, onClose, onSaved } = props;
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [workDir, setWorkDir] = useState('');
  useEffect(() => {
    if (!env) {
      return;
    }
    setName(env.name);
    setNote(env.note || '');
    setWorkDir(env.workDir);
  }, [env]);

  if (!env) {
    return null;
  }

  const handleSave = async (): Promise<void> => {
    try {
      await request(`/envs/${env.id}`, { method: 'PATCH', body: { name, note, workDir } });
      showToast('环境信息已保存', 'success');
      onClose();
      await onSaved();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Modal open={Boolean(env)} title={`编辑环境：${env.name}`} onClose={onClose}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSave} confirmText="保存" />}>
      <div className="space-y-3">
        <div><label className="block text-xs font-medium mb-1">环境名称</label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><label className="block text-xs font-medium mb-1">备注</label><Input value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <div><label className="block text-xs font-medium mb-1">工作目录（绝对路径，运行中的环境不可修改）</label><Input value={workDir} disabled={env.running} onChange={(e) => setWorkDir(e.target.value)} /></div>
      </div>
    </Modal>
  );
}
