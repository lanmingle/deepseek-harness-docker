// 在线文本文件查看与编辑保存弹窗组件
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Textarea } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { showToast } from '@/stores/feedbackStore';

interface TextFileDialogProps {
  filePath: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function TextFileDialog(props: TextFileDialogProps) {
  const { filePath, onClose, onSaved } = props;
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!filePath) {
      return;
    }
    setLoading(true);
    request<{ content: string }>(`/files/read?path=${encodeURIComponent(filePath)}`)
      .then((r) => setContent(r.content || ''))
      .catch((e: unknown) => { showToast(e instanceof Error ? e.message : String(e), 'error'); })
      .finally(() => setLoading(false));
  }, [filePath]);

  const handleSave = async (): Promise<void> => {
    if (!filePath) {
      return;
    }
    try {
      await request('/files/write', { method: 'PUT', body: { path: filePath, content } });
      showToast('文件已保存', 'success');
      onClose();
      await onSaved();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Modal open={Boolean(filePath)} title="弹窗编辑文件" onClose={onClose} maxWidth={960}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSave} confirmText="保存文件" />}>
      <p className="text-xs font-mono text-slate-500 mb-2 break-all">{filePath || ''}</p>
      {loading ? <p className="text-xs text-slate-500">正在读取文件内容…</p> : <Textarea rows={22} value={content} onChange={(e) => setContent(e.target.value)} />}
    </Modal>
  );
}
