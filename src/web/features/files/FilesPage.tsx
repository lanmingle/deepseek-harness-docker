// 文件管理页：左侧懒加载目录树，右侧上方文件列表与下方多标签内嵌编辑器联动
import { useCallback, useEffect, useRef, useState } from 'react';

import { useNavigate } from 'react-router';

import { ROUTES } from '@/config/constants';
import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { useI18n } from '@/shared/i18n';
import type { FileEntry, FileListPayload } from '@/shared/types';
import { formatBytes, formatTime } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useFeedbackStore } from '@/stores/feedbackStore';

import { DirectoryTree } from './DirectoryTree';
import { FileEditorPanel } from './FileEditorPanel';
import { TextFileDialog } from './TextFileDialog';

/** 从完整路径中提取文件名部分用于标签显示。
 * @param fullPath fullPath 入参
 * @returns 处理结果
 */
const baseNameOf = (fullPath: string): string => {
  // 当前语句或控制分支的作用说明
  const parts = fullPath.split('/').filter(Boolean);
  return parts[parts.length - 1] || fullPath;
};

/** 渲染双栏文件管理 FilesPage 组件。
 */
export function FilesPage() {
  // 当前语句或控制分支的作用说明
  const [dirPath, setDirPath] = useState('');
  // 当前语句或控制分支的作用说明
  const [inputPath, setInputPath] = useState('');
  // 当前语句或控制分支的作用说明
  const [data, setData] = useState<FileListPayload | null>(null);
  // 当前语句或控制分支的作用说明
  const [treeRefresh, setTreeRefresh] = useState(0);
  // 当前语句或控制分支的作用说明
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  // 当前语句或控制分支的作用说明
  const [activeTab, setActiveTab] = useState<string | null>(null);
  // 当前语句或控制分支的作用说明
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({});
  // 当前语句或控制分支的作用说明
  const [editorRevisions, setEditorRevisions] = useState<Record<string, number>>({});
  // 当前语句或控制分支的作用说明
  const [dialogFile, setDialogFile] = useState<string | null>(null);
  // 当前语句或控制分支的作用说明
  const [formModal, setFormModal] = useState<{ kind: 'mkdir' | 'touch' | 'rename'; target?: FileEntry; title: string } | null>(null);
  // 当前语句或控制分支的作用说明
  const [formValue, setFormValue] = useState('');
  // 当前语句或控制分支的作用说明
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 当前语句或控制分支的作用说明
  const navigate = useNavigate();
  // 当前语句或控制分支的作用说明
  const { lang } = useI18n();
  // 当前语句或控制分支的作用说明
  const setPendingCwd = useFeedbackStore((s) => s.setPendingTerminalCwd);

  // 当前语句或控制分支的作用说明
  const loadDir = useCallback(async (target: string): Promise<void> => {
    // 当前语句或控制分支的作用说明
    try {
      // 当前语句或控制分支的作用说明
      const r = await request<FileListPayload>(`/files/list?path=${encodeURIComponent(target)}`);
      /** setData 字段配置 */
      setData(r);
      /** setDirPath 字段配置 */
      setDirPath(r.path);
      /** setInputPath 字段配置 */
      setInputPath(r.path);
    // 当前语句或控制分支的作用说明
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, []);

  /** useEffect 字段配置 */
  useEffect(() => { void loadDir(''); }, [loadDir]);

  /** openEditorTab 处理逻辑。
   * @param filePath 文件绝对路径
   */
  const openEditorTab = (filePath: string): void => {
    /** setOpenTabs 字段配置 */
    setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
    /** setActiveTab 字段配置 */
    setActiveTab(filePath);
  };

  /** removeEditorTab 处理逻辑。
   * @param filePath 文件绝对路径
   */
  const removeEditorTab = (filePath: string): void => {
    /** setOpenTabs 字段配置 */
    setOpenTabs((prev) => {
      // 当前语句或控制分支的作用说明
      const next = prev.filter((p) => p !== filePath);
      /** if  字段配置 */
      if (activeTab === filePath) {
        /** setActiveTab 字段配置 */
        setActiveTab(next.length ? next[next.length - 1] : null);
      }
      return next;
    });
    /** setDirtyMap 字段配置 */
    setDirtyMap((prev) => {
      // 当前语句或控制分支的作用说明
      const next = { ...prev };
      delete next[filePath];
      return next;
    });
  };

  /** closeEditorTab 处理逻辑。
   * @param filePath 文件绝对路径
   * @returns 处理结果
   */
  const closeEditorTab = async (filePath: string): Promise<void> => {
    // 存在未保存修改时先确认，避免静默丢失内容
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (dirtyMap[filePath]) {
      // 局部变量 ok 用于当前步骤处理
      const ok = await confirmAction({ title: '关闭未保存文件', message: `「${baseNameOf(filePath)}」存在未保存修改，确认放弃修改并关闭？`, danger: true });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!ok) {
        return;
      }
    }
    /** removeEditorTab 字段配置 */
    removeEditorTab(filePath);
  };

  /** handleOpenForm 处理逻辑。
   * @param kind kind 入参
   * @param target target 入参
   */
  const handleOpenForm = (kind: 'mkdir' | 'touch' | 'rename', target?: FileEntry): void => {
    // 当前语句或控制分支的作用说明
    const titleMap = { mkdir: '新建文件夹', touch: '新建文本文件', rename: '重命名 / 移动路径' };
    /** setFormModal 字段配置 */
    setFormModal({ kind, target, title: titleMap[kind] });
    /** setFormValue 字段配置 */
    setFormValue(kind === 'rename' && target ? target.name : '');
  };

  /** handleSubmitForm 处理逻辑。
   * @returns 处理结果
   */
  const handleSubmitForm = async (): Promise<void> => {
    /** if  字段配置 */
    if (!formModal || !data) {
      return;
    }
    // 当前语句或控制分支的作用说明
    try {
      /** if  字段配置 */
      if (formModal.kind === 'mkdir') {
        await request('/files/mkdir', { method: 'POST', body: { path: data.path, name: formValue.trim() } });
      // 当前语句或控制分支的作用说明
      } else if (formModal.kind === 'touch') {
        // 当前语句或控制分支的作用说明
        const full = `${data.path.replace(/\/$/, '')}/${formValue.trim().replace(/^\/+/, '')}`;
        await request('/files/write', { method: 'PUT', body: { path: full, content: '', onlyNew: true } });
      // 当前语句或控制分支的作用说明
      } else if (formModal.kind === 'rename' && formModal.target) {
        // 当前语句或控制分支的作用说明
        const base = formModal.target.path.slice(0, formModal.target.path.length - formModal.target.name.length).replace(/\/$/, '');
        // 当前语句或控制分支的作用说明
        const to = formValue.trim().startsWith('/') ? formValue.trim() : `${base}/${formValue.trim()}`;
        await request('/files/rename', { method: 'POST', body: { from: formModal.target.path, to } });
      }
      /** showToast 字段配置 */
      showToast('操作完成', 'success');
      /** setFormModal 字段配置 */
      setFormModal(null);
      /** setTreeRefresh 字段配置 */
      setTreeRefresh((n) => n + 1);
      await loadDir(data.path);
    // 当前语句或控制分支的作用说明
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleDelete 处理逻辑。
   * @param entry entry 入参
   * @returns 处理结果
   */
  const handleDelete = async (entry: FileEntry): Promise<void> => {
    // 当前语句或控制分支的作用说明
    const ok = await confirmAction({ title: '删除确认', message: `确认删除${entry.isDir ? '文件夹' : '文件'}「${entry.name}」？此操作不可恢复。`, danger: true });
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 当前语句或控制分支的作用说明
    try {
      // 局部变量 r 用于当前步骤处理
      const r = await request<{ ok: boolean; failed?: { path: string; reason: string }[] }>('/files/delete', { method: 'POST', body: { paths: [entry.path] } });
      // 后端业务失败时以 HTTP 200 返回 ok=false，需要显式检查并提示真实原因
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!r.ok) {
        /** showToast 字段配置 */
        showToast(r.failed?.[0]?.reason || '删除失败', 'error');
        return;
      }
      /** showToast 字段配置 */
      showToast('已删除', 'success');
      /** removeEditorTab 字段配置 */
      removeEditorTab(entry.path);
      /** setTreeRefresh 字段配置 */
      setTreeRefresh((n) => n + 1);
      /** if  字段配置 */
      if (data) {
        await loadDir(data.path);
      }
    // 当前语句或控制分支的作用说明
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleUpload 处理逻辑。
   * @param files files 入参
   * @returns 处理结果
   */
  const handleUpload = async (files: FileList | null): Promise<void> => {
    /** if  字段配置 */
    if (!files || !files.length || !data) {
      return;
    }
    // 当前语句或控制分支的作用说明
    const form = new FormData();
    form.append('dir', data.path);
    Array.from(files).forEach((f) => form.append('files', f, f.name));
    // 当前语句或控制分支的作用说明
    try {
      // 当前语句或控制分支的作用说明
      const r = await request<{ written: string[] }>('/files/upload', { form });
      /** showToast 字段配置 */
      showToast(`已上传 ${r.written.length} 个文件`, 'success');
      await loadDir(data.path);
    // 当前语句或控制分支的作用说明
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    // 当前语句或控制分支的作用说明
    } finally {
      /** if  字段配置 */
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  /** handleOpenTerminal 处理逻辑。
   * @param targetDir targetDir 入参
   */
  const handleOpenTerminal = (targetDir: string): void => {
    /** setPendingCwd 字段配置 */
    setPendingCwd(targetDir);
    /** navigate 字段配置 */
    navigate(ROUTES.terminal);
  };

  // 当前语句或控制分支的作用说明
  const crumbs = dirPath.split('/').filter(Boolean);

  /** return  字段配置 */
  return (
    <div className="flex flex-col lg:flex-row gap-4 items-start">
      <Card className="w-full lg:w-72 shrink-0 lg:!mb-0" title="目录导航" actions={<span className="text-[11px] text-slate-400">点击箭头展开</span>}>
        <div className="flex flex-wrap gap-1.5 mb-3">
          <Button size="sm" onClick={() => void loadDir('/work')}>/work 工作区</Button>
          <Button size="sm" onClick={() => void loadDir('/data')}>/data 数据</Button>
        </div>
        <DirectoryTree currentPath={dirPath} onSelect={(p) => void loadDir(p)} refreshKey={treeRefresh} />
      </Card>

      <div className="flex-1 min-w-0 w-full space-y-4">
        <Card className="!mb-0" title="文件列表" actions={<>
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => { void handleUpload(e.target.files); }} />
          <Button size="sm" onClick={() => fileInputRef.current?.click()}>上传文件</Button>
          <Button size="sm" onClick={() => handleOpenForm('touch')}>新建文件</Button>
          <Button size="sm" onClick={() => handleOpenForm('mkdir')}>新建目录</Button>
        </>}>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <Input className="flex-1 min-w-[200px] !w-auto font-mono text-xs" value={inputPath} onChange={(e) => setInputPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') {
              void loadDir(inputPath);
            } }} placeholder="输入绝对路径回车跳转" />
            <Button size="sm" variant="primary" onClick={() => void loadDir(inputPath)}>跳转</Button>
            <Button size="sm" onClick={() => data && void loadDir(data.parent)}>上级</Button>
            <Button size="sm" onClick={() => void loadDir(dirPath || '/work')}>刷新</Button>
            <Button size="sm" onClick={() => handleOpenTerminal(dirPath || '/work')}>在此打开终端</Button>
          </div>
          <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600 mb-3 px-2.5 py-2 bg-slate-50 rounded-lg font-mono">
            <button type="button" className="text-blue-600 hover:underline cursor-pointer" onClick={() => void loadDir('/')}>根 /</button>
            {crumbs.map((c, idx) => {
              // 当前语句或控制分支的作用说明
              const target = '/' + crumbs.slice(0, idx + 1).join('/');
              return <span key={target}>/ <button type="button" className="text-blue-600 hover:underline cursor-pointer" onClick={() => void loadDir(target)}>{c}</button></span>;
            })}
          </div>

          <div className="overflow-x-auto border border-line rounded-lg">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line">
                  <th className="py-2 px-3">名称</th>
                  <th className="w-24">大小</th>
                  <th className="w-24">权限</th>
                  <th className="w-44">修改时间</th>
                  <th className="w-64">操作</th>
                </tr>
              </thead>
              <tbody>
                {(data?.entries || []).map((entry) => (
                  <tr key={entry.path} className={`border-b border-slate-100 hover:bg-slate-50 ${activeTab === entry.path ? 'bg-blue-50/60' : ''}`}>
                    <td className="py-2 px-3">
                      {entry.isDir ? (
                        <button type="button" className="text-blue-700 hover:underline font-medium cursor-pointer flex items-center gap-1.5 text-left" onClick={() => void loadDir(entry.path)}>
                          <span>📁</span><span>{entry.name}</span>{entry.isSymlink && <span className="text-xs text-slate-400">↗</span>}
                        </button>
                      ) : (
                        <button type="button" className="text-slate-800 hover:text-blue-600 cursor-pointer flex items-center gap-1.5 text-left" onClick={() => { if (entry.editable) {
                          /** openEditorTab 字段配置 */
                          openEditorTab(entry.path);
                        } }}>
                          <span>📄</span><span>{entry.name}</span>{entry.isSymlink && <span className="text-xs text-slate-400">↗</span>}
                        </button>
                      )}
                    </td>
                    <td className="text-xs">{entry.isDir ? '—' : formatBytes(entry.size)}</td>
                    <td className="text-xs font-mono text-slate-500">{entry.mode}</td>
                    <td className="text-xs text-slate-500">{formatTime(entry.mtime, lang)}</td>
                    <td>
                      <div className="flex flex-wrap gap-1 py-1 pr-2">
                        {entry.isDir && <Button size="sm" onClick={() => handleOpenTerminal(entry.path)}>终端</Button>}
                        {!entry.isDir && entry.editable && <Button size="sm" onClick={() => openEditorTab(entry.path)}>编辑</Button>}
                        {!entry.isDir && <a className="px-2 py-1 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50" href={`/__admin/api/files/download?path=${encodeURIComponent(entry.path)}`}>下载</a>}
                        <Button size="sm" onClick={() => handleOpenForm('rename', entry)}>重命名</Button>
                        <Button size="sm" variant="danger" onClick={() => void handleDelete(entry)}>删除</Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {data && !data.entries.length && <tr><td colSpan={5} className="py-8 text-center text-xs text-slate-400">当前目录为空</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-400 mt-2">提示：点击目录进入下级；点击文件「编辑」会在下方内嵌编辑器中打开，可同时打开多个文件标签切换编辑，支持 Ctrl+S 快捷保存。</p>
        </Card>

        {openTabs.length > 0 && (
          <Card className="!mb-0" title="在线编辑器" actions={<span className="text-xs text-slate-400">多标签编辑 · 切换标签自动保留未保存内容</span>}>
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 rounded-lg p-1">
              {openTabs.map((p) => (
                <div key={p} className={`flex items-center rounded-md text-xs cursor-pointer ${activeTab === p ? 'bg-white shadow text-blue-700 font-medium' : 'text-slate-600 hover:bg-white/70'}`}>
                  <button type="button" className="px-3 py-1.5 cursor-pointer max-w-48 truncate" title={p} onClick={() => setActiveTab(p)}>{baseNameOf(p)}</button>
                  <button type="button" aria-label={`关闭标签 ${baseNameOf(p)}`} className="pr-2 text-slate-400 hover:text-red-600 cursor-pointer" onClick={() => { void closeEditorTab(p); }}>×</button>
                </div>
              ))}
            </div>
            <div className="border border-line rounded-b-lg mt-2 overflow-hidden">
              {openTabs.map((p) => (
                <FileEditorPanel
                  key={p}
                  filePath={p}
                  active={activeTab === p}
                  revision={editorRevisions[p] || 0}
                  onClose={closeEditorTab}
                  onDirtyChange={(dirty) => setDirtyMap((prev) => (prev[p] === dirty ? prev : { ...prev, [p]: dirty }))}
                  onSaved={() => { if (data) {
                    void loadDir(data.path);
                  } }}
                  onOpenModal={(fp) => setDialogFile(fp)}
                />
              ))}
            </div>
          </Card>
        )}
      </div>

      <Modal open={Boolean(formModal)} title={formModal?.title || ''} onClose={() => setFormModal(null)}
        footer={<ModalFooter onCancel={() => setFormModal(null)} onConfirm={() => void handleSubmitForm()} confirmText="确认" />}>
        <label className="block text-xs mb-1">{formModal?.kind === 'rename' ? '新名称（或输入绝对路径用于移动）' : '名称'}</label>
        <Input autoFocus value={formValue} onChange={(e) => setFormValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') {
          void handleSubmitForm();
        } }} />
      </Modal>
      <TextFileDialog filePath={dialogFile} onClose={() => setDialogFile(null)} onSaved={async () => {
        // 弹窗保存后递增内联面板版本号，使其重新读取磁盘内容保持两处一致
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (dialogFile) {
          /** setEditorRevisions 字段配置 */
          setEditorRevisions((prev) => ({ ...prev, [dialogFile]: (prev[dialogFile] || 0) + 1 }));
        }
        /** if  字段配置 */
        if (data) {
          await loadDir(data.path);
        }
      }} />
    </div>
  );
}
