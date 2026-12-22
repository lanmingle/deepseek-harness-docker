// 右侧内嵌文本编辑器面板：直接在文件管理页内编辑保存，支持多标签并存与快捷键保存
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Textarea } from '@/shared/components/ui/Input';
import { showToast } from '@/stores/feedbackStore';

/** 执行对应的处理逻辑。
 */
export interface FileEditorPanelProps {
  /** 正在编辑的文件绝对路径 */
  filePath: string;
  /** 当前标签是否处于激活可见状态 */
  active: boolean;
  /** 外部触发的重新加载版本号（如弹窗编辑保存后同步刷新） */
  revision?: number;
  /** 关闭当前编辑器标签回调。
   * @param filePath 文件绝对路径
   */
  onClose: (filePath: string) => void | Promise<void>;
  /** 保存成功后刷新文件列表回调。
   */
  onSaved: () => void;
  /** 放大到弹窗编辑器回调。
   * @param filePath 文件绝对路径
   */
  onOpenModal: (filePath: string) => void;
  /** 未保存状态变化回调。
   * @param dirty 是否处于未保存状态
   */
  onDirtyChange?: (dirty: boolean) => void;
}

/** 渲染内嵌编辑器 FileEditorPanel 组件。
 * @param props 组件 Props 属性对象
 */
export function FileEditorPanel(props: FileEditorPanelProps) {
  // 当前语句或控制分支的作用说明
  const { filePath, active, revision = 0, onClose, onSaved, onOpenModal, onDirtyChange } = props;
  // 当前语句或控制分支的作用说明
  const [content, setContent] = useState('');
  // 当前语句或控制分支的作用说明
  const [original, setOriginal] = useState('');
  // 当前语句或控制分支的作用说明
  const [loading, setLoading] = useState(true);
  // 当前语句或控制分支的作用说明
  const [saving, setSaving] = useState(false);
  // 当前语句或控制分支的作用说明
  const [loadError, setLoadError] = useState('');

  /** useEffect 字段配置 */
  useEffect(() => {
    // 当前语句或控制分支的作用说明
    let cancelled = false;
    /** setLoading 字段配置 */
    setLoading(true);
    /** setLoadError 字段配置 */
    setLoadError('');
    request<{ content?: string; error?: string }>(`/files/read?path=${encodeURIComponent(filePath)}`)
      .then((r) => {
        /** if  字段配置 */
        if (cancelled) {
          return;
        }
        // 当前语句或控制分支的作用说明
        const text = r.content || '';
        /** setContent 字段配置 */
        setContent(text);
        /** setOriginal 字段配置 */
        setOriginal(text);
      })
      .catch((e: unknown) => {
        /** if  字段配置 */
        if (!cancelled) {
          /** setLoadError 字段配置 */
          setLoadError(e instanceof Error ? e.message : String(e));
        }
      })
      .finally(() => {
        /** if  字段配置 */
        if (!cancelled) {
          /** setLoading 字段配置 */
          setLoading(false);
        }
      });
    /** return  字段配置 */
    return () => { cancelled = true; };
  }, [filePath, revision]);

  // 当前语句或控制分支的作用说明
  const handleSave = useCallback(async (): Promise<void> => {
    /** if  字段配置 */
    if (saving) {
      return;
    }
    /** setSaving 字段配置 */
    setSaving(true);
    // 当前语句或控制分支的作用说明
    try {
      await request('/files/write', { method: 'PUT', body: { path: filePath, content, onlyNew: false } });
      /** setOriginal 字段配置 */
      setOriginal(content);
      /** showToast 字段配置 */
      showToast('文件已保存', 'success');
      /** onSaved 字段配置 */
      onSaved();
    // 当前语句或控制分支的作用说明
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    // 当前语句或控制分支的作用说明
    } finally {
      /** setSaving 字段配置 */
      setSaving(false);
    }
  }, [filePath, content, saving, onSaved]);

  // 当前语句或控制分支的作用说明
  const isDirty = content !== original;
  // 当前语句或控制分支的作用说明
  const lineCount = content ? content.split('\n').length : 0;

  // 未保存状态变化时通知外层用于关闭前确认
  /** useEffect 字段配置 */
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  /** return  字段配置 */
  return (
    <div className={`${active ? 'block' : 'hidden'} border-t border-line`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-xs text-slate-700 truncate" title={filePath}>{filePath}</span>
          {isDirty && <Badge tone="yellow">未保存</Badge>}
          <span className="text-[11px] text-slate-400">{lineCount} 行 · {content.length} 字符</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="primary" disabled={saving || !isDirty} onClick={() => { void handleSave(); }}>{saving ? '保存中' : '保存'}</Button>
          <Button size="sm" onClick={() => onOpenModal(filePath)}>放大编辑</Button>
          <a className="px-2 py-1 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50" href={`/__admin/api/files/download?path=${encodeURIComponent(filePath)}`}>下载</a>
          <Button size="sm" variant="ghost" onClick={() => { void onClose(filePath); }}>关闭</Button>
        </div>
      </div>
      {loading && <div className="p-6 text-center text-xs text-slate-400">正在读取文件内容...</div>}
      {!loading && loadError && <div className="p-4 text-xs text-red-600">{loadError}</div>}
      {!loading && !loadError && (
        <Textarea
          className="!rounded-none !border-0 !ring-0 !shadow-none font-mono text-xs leading-5 h-64 resize-y focus:!ring-0"
          value={content}
          spellCheck={false}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={(e) => {
            /** if  字段配置 */
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              void handleSave();
            }
          }}
        />
      )}
    </div>
  );
}
