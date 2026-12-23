// 右侧内嵌文本编辑器面板：展示并编辑父层共享草稿，支持快捷键保存与放大弹窗编辑
import { useEffect, useState } from 'react';

import { API_BASE } from '@/config/constants';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Textarea } from '@/shared/components/ui/Input';

import { TextFileDialog } from './TextFileDialog';

export interface FileEditorPanelProps {
  /** 正在编辑的文件绝对路径 */
  filePath: string;
  /** 当前标签是否处于激活可见状态 */
  active: boolean;
  /** 当前草稿内容 */
  content: string;
  /** 是否正在读取文件内容 */
  loading: boolean;
  /** 读取失败的中文错误信息 */
  loadError: string;
  /** 草稿是否存在未保存修改 */
  dirty: boolean;
  /** 是否正在保存 */
  saving: boolean;
  /** 文件是否受保护（只读展示，不可修改） */
  readOnly: boolean;
  /** 草稿内容变更回调。
   * @param filePath 文件绝对路径
   * @param content 新的文本内容
   */
  onContentChange: (filePath: string, content: string) => void;
  /** 保存草稿回调。
   * @param filePath 文件绝对路径
   */
  onSave: (filePath: string) => void;
  /** 读取失败后重试回调。
   * @param filePath 文件绝对路径
   */
  onRetry: (filePath: string) => void;
  /** 关闭当前标签回调。
   * @param filePath 文件绝对路径
   */
  onClose: (filePath: string) => void;
}

/** 渲染内嵌编辑器 FileEditorPanel 组件。
 * @param props 组件 Props 属性对象
 */
export function FileEditorPanel(props: FileEditorPanelProps) {
  const { filePath, active, content, loading, loadError, dirty, saving, readOnly, onContentChange, onSave, onRetry, onClose } = props;
  const [expanded, setExpanded] = useState(false);

  // 标签切走时收起放大弹窗，避免隐藏标签的弹窗仍悬浮在页面上
  useEffect(() => {
    if (!active) {
      setExpanded(false);
    }
  }, [active]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') {
        return;
      }
      event.preventDefault();
      if (dirty && !saving && !loading && !loadError && !readOnly) {
        onSave(filePath);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, dirty, saving, loading, loadError, readOnly, filePath, onSave]);

  const saveDisabled = saving || loading || Boolean(loadError) || readOnly || !dirty;
  const lineCount = content ? content.split('\n').length : 0;

  return (
    <div className={`${active ? 'block' : 'hidden'} border-t border-line`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-xs text-slate-700 truncate" title={filePath}>{filePath}</span>
          {readOnly && <Badge tone="yellow">受保护</Badge>}
          {dirty && <Badge tone="yellow">未保存</Badge>}
          <span className="text-[11px] text-slate-400">{lineCount} 行 · {content.length} 字符</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="primary" disabled={saveDisabled} title={readOnly ? '受保护文件不可修改' : undefined} onClick={() => { onSave(filePath); }}>{saving ? '保存中…' : '保存'}</Button>
          <Button size="sm" onClick={() => setExpanded(true)}>弹窗编辑</Button>
          <a className="px-2 py-1 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50" href={`${API_BASE}/files/download?path=${encodeURIComponent(filePath)}`}>下载</a>
          <Button size="sm" variant="ghost" onClick={() => { onClose(filePath); }}>关闭</Button>
        </div>
      </div>
      {loading && <div className="p-6 text-center text-xs text-slate-400">正在读取文件内容…</div>}
      {!loading && loadError && (
        <div className="flex flex-wrap items-center gap-2 p-4 text-xs text-red-600">
          <span>读取失败：{loadError}</span>
          <Button size="sm" onClick={() => { onRetry(filePath); }}>重试</Button>
        </div>
      )}
      {!loading && !loadError && (
        <>
          {readOnly && <div className="px-3 pt-2 text-xs text-amber-700">受保护文件不可修改，仅支持查看与下载。</div>}
          <Textarea
            className="!rounded-none !border-0 !ring-0 !shadow-none font-mono text-xs leading-5 h-64 resize-y focus:!ring-0"
            value={content}
            spellCheck={false}
            readOnly={readOnly}
            onChange={(e) => { onContentChange(filePath, e.target.value); }}
          />
        </>
      )}
      <TextFileDialog
        open={expanded}
        filePath={filePath}
        content={content}
        loading={loading}
        loadError={loadError}
        dirty={dirty}
        saving={saving}
        readOnly={readOnly}
        onChange={(next) => { onContentChange(filePath, next); }}
        onSave={() => { onSave(filePath); }}
        onRetry={() => { onRetry(filePath); }}
        onClose={() => { setExpanded(false); }}
      />
    </div>
  );
}
