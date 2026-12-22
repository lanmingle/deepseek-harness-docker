// 在线文本文件查看与编辑保存弹窗组件
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Textarea } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { showToast } from '@/stores/feedbackStore';

// 配置对象字段项
interface TextFileDialogProps {
  // 配置对象字段项
  /** filePath 字段说明 */
  filePath: string | null;
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
  /** handle 函数的业务处理逻辑。
   */
  onSaved: () => Promise<void>;
}

/** 渲染 TextFileDialog 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function TextFileDialog(props: TextFileDialogProps) {
  // 待处理的值，供后续处理使用
  const { filePath, onClose, onSaved } = props;
  // 待处理的值，供后续处理使用
  const [content, setContent] = useState('');
  // 待处理的值，供后续处理使用
  const [loading, setLoading] = useState(false);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!filePath) {
      return;
    }
    /** setLoading 字段配置 */
    setLoading(true);
    request<{ content: string }>(`/files/read?path=${encodeURIComponent(filePath)}`)
      .then((r) => setContent(r.content || ''))
      .catch((e: unknown) => { showToast(e instanceof Error ? e.message : String(e), 'error'); })
      .finally(() => setLoading(false));
  }, [filePath]);

  /** handleSave 处理逻辑。
   * @returns 处理结果
   */
  const handleSave = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!filePath) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      await request('/files/write', { method: 'PUT', body: { path: filePath, content } });
      /** showToast 字段配置 */
      showToast('文件已保存', 'success');
      /** onClose 字段配置 */
      onClose();
      await onSaved();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <Modal open={Boolean(filePath)} title="弹窗编辑文件" onClose={onClose} maxWidth={960}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSave} confirmText="保存文件" />}>
      <p className="text-xs font-mono text-slate-500 mb-2 break-all">{filePath || ''}</p>
      {loading ? <p className="text-xs text-slate-500">正在读取文件内容…</p> : <Textarea rows={22} value={content} onChange={(e) => setContent(e.target.value)} />}
    </Modal>
  );
}
