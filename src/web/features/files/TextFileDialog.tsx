// 放大编辑弹窗组件：纯受控展示，与内嵌编辑器共享父层同一份草稿与保存逻辑
import { Button } from '@/shared/components/ui/Button';
import { Textarea } from '@/shared/components/ui/Input';
import { Modal } from '@/shared/components/ui/Modal';

export interface TextFileDialogProps {
  /** 弹窗是否打开 */
  open: boolean;
  /** 当前草稿对应的文件绝对路径 */
  filePath: string;
  /** 当前草稿内容 */
  content: string;
  /** 是否正在读取文件内容 */
  loading?: boolean;
  /** 读取失败的中文错误信息 */
  loadError?: string;
  /** 草稿是否存在未保存修改 */
  dirty?: boolean;
  /** 是否正在保存 */
  saving: boolean;
  /** 文件是否受保护（只读展示，不可修改） */
  readOnly?: boolean;
  /** 内容变更回调。
   * @param content 新的文本内容
   */
  onChange: (content: string) => void;
  /** 保存回调 */
  onSave: () => void;
  /** 读取失败后重试回调 */
  onRetry?: () => void;
  /** 关闭弹窗回调 */
  onClose: () => void;
}

/** 渲染放大编辑弹窗 TextFileDialog 组件。
 * @param props 组件 Props 属性对象
 */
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
