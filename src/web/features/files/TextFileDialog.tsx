// 放大编辑弹窗：纯受控展示，与内嵌编辑器共享父层同一份草稿与保存逻辑
import { Button } from '@/shared/components/ui/Button';
import { Textarea } from '@/shared/components/ui/Input';
import { Modal } from '@/shared/components/ui/Modal';

/** 放大编辑弹窗属性；内容与保存状态由父层持有，取消仅关闭弹窗并保留草稿。 */
export interface TextFileDialogProps {
  open: boolean;
  filePath: string;
  content: string;
  loading?: boolean;
  loadError?: string;
  dirty?: boolean;
  saving: boolean;
  readOnly?: boolean;
  onChange: (content: string) => void;
  onSave: () => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function TextFileDialog(props: TextFileDialogProps) {
  const { open, filePath, content, loading = false, loadError = '', dirty = true, saving, readOnly = false, onChange, onSave, onRetry, onClose } = props;
  const saveDisabled = loading || Boolean(loadError) || saving || readOnly || !dirty;

  return (
    <Modal
      open={open}
      title="弹窗编辑文件"
      onClose={onClose}
      maxWidth={960}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>取消</Button>
          <Button variant="primary" disabled={saveDisabled} title={readOnly ? '受保护文件不可修改' : undefined} onClick={onSave}>{saving ? '保存中…' : '保存文件'}</Button>
        </>
      )}
    >
      <p className="text-xs font-mono text-slate-500 mb-2 break-all">{filePath}</p>
      {loading && <p className="text-xs text-slate-500">正在读取文件内容…</p>}
      {!loading && loadError && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-red-600">
          <span>读取失败：{loadError}</span>
          {onRetry && <Button size="sm" onClick={onRetry}>重试</Button>}
        </div>
      )}
      {!loading && !loadError && (
        <>
          {readOnly && <p className="text-xs text-amber-700 mb-2">受保护文件不可修改，仅支持查看与下载。</p>}
          <Textarea rows={22} value={content} readOnly={readOnly} spellCheck={false} onChange={(e) => { onChange(e.target.value); }} />
        </>
      )}
    </Modal>
  );
}
