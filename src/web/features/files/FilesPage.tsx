// 文件管理页：左侧懒加载目录树，右侧文件列表与多标签内嵌编辑器共享同一份草稿状态
import { useCallback, useEffect, useRef, useState } from 'react';

import { useNavigate } from 'react-router';

import { API_BASE, ROUTES } from '@/config/constants';
import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import type { FileEntry, FileListPayload } from '@/shared/types';
import { formatBytes, formatTime } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useSystemStore } from '@/stores/systemStore';

import { DirectoryTree } from './DirectoryTree';
import { FileEditorPanel } from './FileEditorPanel';

interface EditorDraft {
  /** 当前草稿文本 */
  content: string;
  /** 最近一次读取或保存成功的基线文本，用于判断未保存修改 */
  original: string;
  /** 是否正在读取文件内容 */
  loading: boolean;
  /** 是否正在保存 */
  saving: boolean;
  /** 读取失败的中文错误信息 */
  loadError: string;
  /** 受保护文件只读展示，禁止修改 */
  readOnly: boolean;
}

interface TabsState {
  /** 已打开的编辑器标签路径列表 */
  open: string[];
  /** 当前激活标签路径 */
  active: string | null;
}

interface FormModalState {
  kind: 'mkdir' | 'touch' | 'rename';
  target?: FileEntry;
  title: string;
}

interface UploadResponse {
  ok?: boolean;
  error?: string;
  written?: string[];
  failed?: { path?: string; filename?: string; reason?: string; error?: string }[];
}

const EMPTY_DRAFT: EditorDraft = { content: '', original: '', loading: false, saving: false, loadError: '', readOnly: false };

/** 提取完整路径末段名称用于提示文案。
 * @param fullPath 完整文件路径
 * @returns 路径末段名称，空路径时返回原值
 */
const baseNameOf = (fullPath: string): string => {
  const parts = fullPath.split('/').filter(Boolean);
  return parts[parts.length - 1] || fullPath;
};

/** 生成标签显示文本：文件名前附带最近一级目录，便于区分同名文件。
 * @param fullPath 完整文件路径
 * @returns 带目录前缀的标签文本
 */
const tabLabelOf = (fullPath: string): string => {
  const parts = fullPath.split('/').filter(Boolean);
  if (parts.length <= 1) {
    return parts[0] || fullPath;
  }
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
};

/** 判断路径是否等于目标路径或位于目标目录前缀内（按路径分隔符边界匹配）。
 * @param filePath 待判断的文件路径
 * @param targetPath 目录或文件路径
 * @returns 命中目标本身或子路径返回 true
 */
const isSameOrUnder = (filePath: string, targetPath: string): boolean => {
  const normalized = targetPath.replace(/\/+$/, '');
  if (!normalized) {
    return filePath.startsWith('/');
  }
  return filePath === normalized || filePath.startsWith(`${normalized}/`);
};

/** 将重命名或移动前的路径映射为移动后的路径。
 * @param filePath 需要映射的路径
 * @param from 移动前路径
 * @param to 移动后路径
 * @returns 映射后的路径，不相关路径原样返回
 */
const remapPath = (filePath: string, from: string, to: string): string => {
  if (filePath === from) {
    return to;
  }
  if (filePath.startsWith(`${from}/`)) {
    return `${to}${filePath.slice(from.length)}`;
  }
  return filePath;
};

/** 有未保存修改时拦截浏览器关闭与刷新，并返回页面内放弃修改确认函数。
 * @param hasDirty 是否存在未保存修改
 * @returns 页面内确认函数，无修改时直接返回 true
 */
const useDirtyBlocker = (hasDirty: boolean): ((message?: string) => Promise<boolean>) => {
  useEffect(() => {
    if (!hasDirty) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasDirty]);

  return useCallback(async (message = '有未保存修改，确认放弃吗？'): Promise<boolean> => {
    if (!hasDirty) {
      return true;
    }
    return confirmAction({ title: '未保存修改', message, danger: true });
  }, [hasDirty]);
};

/** 渲染双栏文件管理 FilesPage 组件。
 */
export function FilesPage() {
  const [dirPath, setDirPath] = useState('');
  const [inputPath, setInputPath] = useState('');
  const [data, setData] = useState<FileListPayload | null>(null);
  const [dirLoading, setDirLoading] = useState(false);
  const [dirError, setDirError] = useState<{ target: string; message: string } | null>(null);
  const [treeRefresh, setTreeRefresh] = useState(0);
  const [tabsState, setTabsState] = useState<TabsState>({ open: [], active: null });
  const [drafts, setDrafts] = useState<Record<string, EditorDraft>>({});
  const [formModal, setFormModal] = useState<FormModalState | null>(null);
  const [formValue, setFormValue] = useState('');
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dirSeqRef = useRef(0);
  const dirPathRef = useRef('');
  const draftSeqRef = useRef<Record<string, number>>({});
  const trackedDraftRef = useRef<Set<string>>(new Set());
  const navigate = useNavigate();
  const workDir = useSystemStore((s) => {
    const raw = s.status?.envInfo?.workDir;
    return typeof raw === 'string' && raw.trim() ? raw : '/work';
  });
  const dataDir = useSystemStore((s) => {
    const raw = s.status?.envInfo?.dataDir;
    return typeof raw === 'string' && raw.trim() ? raw : '/data';
  });

  const hasDirty = tabsState.open.some((p) => {
    const draft = drafts[p];
    return Boolean(draft) && draft.content !== draft.original;
  });
  const confirmDiscard = useDirtyBlocker(hasDirty);

  const loadDir = useCallback(async (target: string): Promise<void> => {
    const seq = dirSeqRef.current + 1;
    dirSeqRef.current = seq;
    setDirLoading(true);
    setDirError(null);
    try {
      const r = await request<FileListPayload>(`/files/list?path=${encodeURIComponent(target)}`);
      if (dirSeqRef.current !== seq) {
        return;
      }
      setData(r);
      dirPathRef.current = r.path;
      setDirPath(r.path);
      setInputPath(r.path);
    } catch (e: unknown) {
      if (dirSeqRef.current !== seq) {
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      setDirError({ target, message });
      showToast(message, 'error');
    } finally {
      if (dirSeqRef.current === seq) {
        setDirLoading(false);
      }
    }
  }, []);

  useEffect(() => { void loadDir(''); }, [loadDir]);

  // 仅在当前浏览目录未变化时刷新列表，避免异步保存完成把用户拉回旧目录
  const refreshCurrentDir = useCallback((target: string): void => {
    if (dirPathRef.current === target) {
      void loadDir(target);
    }
  }, [loadDir]);

  const loadDraft = useCallback(async (filePath: string, readOnly: boolean): Promise<void> => {
    const seq = (draftSeqRef.current[filePath] || 0) + 1;
    draftSeqRef.current[filePath] = seq;
    setDrafts((prev) => ({
      ...prev,
      [filePath]: { content: '', original: '', loading: true, saving: false, loadError: '', readOnly },
    }));
    try {
      const r = await request<{ content?: string }>(`/files/read?path=${encodeURIComponent(filePath)}`);
      if (draftSeqRef.current[filePath] !== seq) {
        return;
      }
      const text = r.content || '';
      setDrafts((prev) => ({
        ...prev,
        [filePath]: { content: text, original: text, loading: false, saving: false, loadError: '', readOnly },
      }));
    } catch (e: unknown) {
      if (draftSeqRef.current[filePath] !== seq) {
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      setDrafts((prev) => ({
        ...prev,
        [filePath]: { content: '', original: '', loading: false, saving: false, loadError: message, readOnly },
      }));
    }
  }, []);

  const openEditorTab = (filePath: string, readOnly: boolean): void => {
    setTabsState((prev) => {
      if (prev.open.includes(filePath)) {
        return prev.active === filePath ? prev : { ...prev, active: filePath };
      }
      return { open: [...prev.open, filePath], active: filePath };
    });
    if (!trackedDraftRef.current.has(filePath)) {
      trackedDraftRef.current.add(filePath);
      void loadDraft(filePath, readOnly);
    }
  };

  const removeTabs = useCallback((predicate: (filePath: string) => boolean): void => {
    setTabsState((prev) => {
      const remaining = prev.open.filter((p) => !predicate(p));
      if (remaining.length === prev.open.length) {
        return prev;
      }
      const active = prev.active !== null && remaining.includes(prev.active)
        ? prev.active
        : (remaining.length ? remaining[remaining.length - 1] : null);
      return { open: remaining, active };
    });
    const removedPaths: string[] = [];
    for (const key of Object.keys(draftSeqRef.current)) {
      if (predicate(key) && !removedPaths.includes(key)) {
        removedPaths.push(key);
      }
    }
    for (const tracked of Array.from(trackedDraftRef.current)) {
      if (predicate(tracked) && !removedPaths.includes(tracked)) {
        removedPaths.push(tracked);
      }
    }
    for (const p of removedPaths) {
      draftSeqRef.current[p] = (draftSeqRef.current[p] || 0) + 1;
      trackedDraftRef.current.delete(p);
    }
    setDrafts((prev) => {
      let changed = false;
      const next: Record<string, EditorDraft> = {};
      for (const [key, value] of Object.entries(prev)) {
        if (predicate(key)) {
          changed = true;
        } else {
          next[key] = value;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const closeEditorTab = async (filePath: string): Promise<void> => {
    const draft = drafts[filePath];
    if (draft && draft.content !== draft.original) {
      const ok = await confirmDiscard(`「${baseNameOf(filePath)}」有未保存修改，确认放弃吗？`);
      if (!ok) {
        return;
      }
    }
    removeTabs((p) => p === filePath);
  };

  const handleDraftChange = useCallback((filePath: string, nextContent: string): void => {
    setDrafts((prev) => {
      const cur = prev[filePath];
      if (!cur || cur.readOnly || cur.content === nextContent) {
        return prev;
      }
      return { ...prev, [filePath]: { ...cur, content: nextContent } };
    });
  }, []);

  const handleDraftSave = useCallback(async (filePath: string): Promise<void> => {
    const draft = drafts[filePath];
    if (!draft || draft.saving || draft.loading || draft.loadError || draft.readOnly) {
      return;
    }
    if (draft.content === draft.original) {
      return;
    }
    const contentToSave = draft.content;
    setDrafts((prev) => {
      const cur = prev[filePath];
      if (!cur) {
        return prev;
      }
      return { ...prev, [filePath]: { ...cur, saving: true } };
    });
    try {
      await request('/files/write', { method: 'PUT', body: { path: filePath, content: contentToSave, onlyNew: false } });
      setDrafts((prev) => {
        const cur = prev[filePath];
        if (!cur) {
          return prev;
        }
        // 保存成功仅更新基线内容，保存期间的新输入仍保持未保存状态
        return { ...prev, [filePath]: { ...cur, saving: false, original: contentToSave } };
      });
      showToast('文件已保存', 'success');
      refreshCurrentDir(dirPathRef.current);
    } catch (e: unknown) {
      setDrafts((prev) => {
        const cur = prev[filePath];
        if (!cur) {
          return prev;
        }
        return { ...prev, [filePath]: { ...cur, saving: false } };
      });
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, [drafts, refreshCurrentDir]);

  const handleDraftRetry = (filePath: string): void => {
    const draft = drafts[filePath];
    trackedDraftRef.current.add(filePath);
    void loadDraft(filePath, Boolean(draft?.readOnly));
  };

  const applyRename = (from: string, to: string): void => {
    if (from === to) {
      return;
    }
    setTabsState((prev) => ({
      open: prev.open.map((p) => remapPath(p, from, to)),
      active: prev.active ? remapPath(prev.active, from, to) : null,
    }));
    setDrafts((prev) => {
      const next: Record<string, EditorDraft> = {};
      for (const [key, value] of Object.entries(prev)) {
        next[remapPath(key, from, to)] = value;
      }
      return next;
    });
    const remappedTracked = new Set<string>();
    for (const tracked of trackedDraftRef.current) {
      remappedTracked.add(remapPath(tracked, from, to));
    }
    trackedDraftRef.current = remappedTracked;
    const nextSeq: Record<string, number> = {};
    for (const [key, value] of Object.entries(draftSeqRef.current)) {
      const mapped = remapPath(key, from, to);
      if (mapped === key) {
        nextSeq[key] = value;
      } else {
        nextSeq[mapped] = value + 1;
      }
    }
    draftSeqRef.current = nextSeq;
    // 正在读取中的草稿在路径变更后重新加载，避免遗留加载态
    for (const [key, value] of Object.entries(drafts)) {
      if (value.loading) {
        const mapped = remapPath(key, from, to);
        trackedDraftRef.current.add(mapped);
        void loadDraft(mapped, value.readOnly);
      }
    }
  };

  const handleOpenForm = (kind: FormModalState['kind'], target?: FileEntry): void => {
    const titleMap: Record<FormModalState['kind'], string> = { mkdir: '新建目录', touch: '新建文件', rename: '重命名或移动' };
    setFormModal({ kind, target, title: titleMap[kind] });
    setFormValue(kind === 'rename' && target ? target.name : '');
  };

  const handleSubmitForm = async (): Promise<void> => {
    if (!formModal || !data || formSubmitting) {
      return;
    }
    const name = formValue.trim();
    if (!name) {
      showToast('请输入名称', 'error');
      return;
    }
    setFormSubmitting(true);
    try {
      if (formModal.kind === 'mkdir') {
        await request('/files/mkdir', { method: 'POST', body: { path: data.path, name } });
        showToast('目录已创建', 'success');
      } else if (formModal.kind === 'touch') {
        const full = `${data.path.replace(/\/$/, '')}/${name.replace(/^\/+/, '')}`;
        await request('/files/write', { method: 'PUT', body: { path: full, content: '', onlyNew: true } });
        showToast('文件已创建', 'success');
      } else if (formModal.target) {
        if (formModal.target.protected) {
          showToast('受保护文件不可修改', 'error');
          return;
        }
        const base = formModal.target.path.slice(0, formModal.target.path.length - formModal.target.name.length).replace(/\/$/, '');
        const to = name.startsWith('/') ? name : `${base}/${name}`;
        const r = await request<{ from?: string; to?: string }>('/files/rename', { method: 'POST', body: { from: formModal.target.path, to } });
        const from = r.from || formModal.target.path;
        const target = r.to || to;
        applyRename(from, target);
        showToast('重命名或移动完成', 'success');
      }
      setFormModal(null);
      setTreeRefresh((n) => n + 1);
      refreshCurrentDir(data.path);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleDelete = async (entry: FileEntry): Promise<void> => {
    if (entry.protected) {
      showToast('受保护文件不可修改', 'error');
      return;
    }
    if (deletingPath) {
      return;
    }
    const affectedTabs = tabsState.open.filter((p) => isSameOrUnder(p, entry.path));
    const dirtyCount = affectedTabs.filter((p) => {
      const draft = drafts[p];
      return Boolean(draft) && draft.content !== draft.original;
    }).length;
    const tabNote = affectedTabs.length
      ? `将同时关闭 ${affectedTabs.length} 个已打开标签${dirtyCount ? `（其中 ${dirtyCount} 个有未保存修改，确认放弃吗？）` : '。'}`
      : '';
    const ok = await confirmAction({
      title: '删除确认',
      message: `确认删除${entry.isDir ? '文件夹' : '文件'}「${entry.name}」？此操作不可恢复。${tabNote}`,
      danger: true,
    });
    if (!ok) {
      return;
    }
    setDeletingPath(entry.path);
    try {
      const r = await request<{ ok: boolean; failed?: { path: string; reason: string }[] }>('/files/delete', { method: 'POST', body: { paths: [entry.path] } });
      if (!r.ok) {
        showToast(r.failed?.[0]?.reason || '删除失败', 'error');
        return;
      }
      removeTabs((p) => isSameOrUnder(p, entry.path));
      showToast('已删除', 'success');
      setTreeRefresh((n) => n + 1);
      refreshCurrentDir(dirPathRef.current);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setDeletingPath(null);
    }
  };

  const handleUpload = async (files: FileList | null): Promise<void> => {
    if (!files || !files.length || !data || uploading) {
      return;
    }
    const form = new FormData();
    form.append('dir', data.path);
    Array.from(files).forEach((f) => form.append('files', f, f.name));
    setUploading(true);
    try {
      const r = await request<UploadResponse>('/files/upload', { form });
      const writtenCount = r.written?.length || 0;
      const failed = r.failed || [];
      if (failed.length || r.ok === false) {
        const reason = failed[0]?.reason || failed[0]?.error || r.error || '上传失败';
        showToast(writtenCount ? `已上传 ${writtenCount} 个文件，失败 ${failed.length || 1} 个：${reason}` : reason, 'error');
      } else {
        showToast(`已上传 ${writtenCount} 个文件`, 'success');
      }
      setTreeRefresh((n) => n + 1);
      refreshCurrentDir(dirPathRef.current);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleOpenTerminal = (targetDir: string): void => {
    // 通过路由 state 一次性传递目标目录，终端页消费后立即清除
    navigate(ROUTES.terminal, { state: { cwd: targetDir } });
  };

  const crumbs = dirPath.split('/').filter(Boolean);

  return (
    <div className="flex flex-col lg:flex-row gap-4 items-start">
      <Card className="w-full lg:w-72 shrink-0 lg:!mb-0" title="目录导航" actions={<span className="text-[11px] text-slate-400">点击箭头展开子目录</span>}>
        <div className="flex flex-wrap gap-1.5 mb-3">
          <Button size="sm" onClick={() => void loadDir(workDir)}>工作区 {workDir}</Button>
          <Button size="sm" onClick={() => void loadDir(dataDir)}>数据目录 {dataDir}</Button>
        </div>
        <DirectoryTree currentPath={dirPath} onSelect={(p) => void loadDir(p)} refreshKey={treeRefresh} />
      </Card>

      <div className="flex-1 min-w-0 w-full space-y-4">
        <Card className="!mb-0" title="文件列表" actions={<>
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={(e) => { void handleUpload(e.target.files); }} />
          <Button size="sm" disabled={uploading} onClick={() => fileInputRef.current?.click()}>{uploading ? '上传中…' : '上传文件'}</Button>
          <Button size="sm" onClick={() => handleOpenForm('touch')}>新建文件</Button>
          <Button size="sm" onClick={() => handleOpenForm('mkdir')}>新建目录</Button>
        </>}>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <Input className="flex-1 min-w-[200px] !w-auto font-mono text-xs" value={inputPath} onChange={(e) => setInputPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') {
              void loadDir(inputPath);
            } }} placeholder="输入绝对路径后按回车跳转" />
            <Button size="sm" variant="primary" onClick={() => void loadDir(inputPath)}>跳转</Button>
            <Button size="sm" onClick={() => { if (data) {
              void loadDir(data.parent);
            } }}>上级</Button>
            <Button size="sm" onClick={() => void loadDir(dirPath || workDir)}>刷新</Button>
            <Button size="sm" onClick={() => handleOpenTerminal(dirPath || workDir)}>打开终端</Button>
            {dirLoading && <span className="text-[11px] text-slate-400">目录加载中…</span>}
          </div>
          <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600 mb-3 px-2.5 py-2 bg-slate-50 rounded-lg font-mono">
            <button type="button" className="text-blue-600 hover:underline cursor-pointer" onClick={() => void loadDir('/')}>根目录</button>
            {crumbs.map((c, idx) => {
              const target = '/' + crumbs.slice(0, idx + 1).join('/');
              return <span key={target}>/ <button type="button" className="text-blue-600 hover:underline cursor-pointer" onClick={() => void loadDir(target)}>{c}</button></span>;
            })}
          </div>

          {dirError ? (
            <div className="flex flex-wrap items-center gap-2 p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
              <span className="break-all">目录加载失败：{dirError.message}</span>
              <Button size="sm" onClick={() => void loadDir(dirError.target)}>重试</Button>
            </div>
          ) : (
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
                    <tr key={entry.path} className={`border-b border-slate-100 hover:bg-slate-50 ${tabsState.active === entry.path ? 'bg-blue-50/60' : ''}`}>
                      <td className="py-2 px-3">
                        {entry.isDir ? (
                          <button type="button" className="text-blue-700 hover:underline font-medium cursor-pointer flex items-center gap-1.5 text-left" onClick={() => void loadDir(entry.path)}>
                            <span>📁</span><span>{entry.name}</span>{entry.isSymlink && <span className="text-xs text-slate-400">↗</span>}
                            {entry.protected && <Badge tone="yellow">受保护</Badge>}
                          </button>
                        ) : entry.editable ? (
                          <button type="button" className="text-slate-800 hover:text-blue-600 cursor-pointer flex items-center gap-1.5 text-left" onClick={() => openEditorTab(entry.path, Boolean(entry.protected))}>
                            <span>📄</span><span>{entry.name}</span>{entry.isSymlink && <span className="text-xs text-slate-400">↗</span>}
                            {entry.protected && <Badge tone="yellow">受保护</Badge>}
                          </button>
                        ) : (
                          <span className="text-slate-500 flex items-center gap-1.5" title="该文件不支持在线文本编辑，请下载后查看">
                            <span>📄</span><span>{entry.name}</span>{entry.isSymlink && <span className="text-xs text-slate-400">↗</span>}
                            {entry.protected && <Badge tone="yellow">受保护</Badge>}
                          </span>
                        )}
                      </td>
                      <td className="text-xs">{entry.isDir ? '—' : formatBytes(entry.size)}</td>
                      <td className="text-xs font-mono text-slate-500">{entry.mode}</td>
                      <td className="text-xs text-slate-500">{formatTime(entry.mtime)}</td>
                      <td>
                        <div className="flex flex-wrap gap-1 py-1 pr-2">
                          {entry.isDir && <Button size="sm" onClick={() => handleOpenTerminal(entry.path)}>终端</Button>}
                          {!entry.isDir && entry.editable && <Button size="sm" onClick={() => openEditorTab(entry.path, Boolean(entry.protected))}>编辑</Button>}
                          {!entry.isDir && <a className="px-2 py-1 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-50" href={`${API_BASE}/files/download?path=${encodeURIComponent(entry.path)}`}>下载</a>}
                          <Button size="sm" disabled={Boolean(entry.protected)} title={entry.protected ? '受保护文件不可修改' : undefined} onClick={() => handleOpenForm('rename', entry)}>重命名</Button>
                          <Button size="sm" variant="danger" disabled={Boolean(entry.protected) || deletingPath !== null} title={entry.protected ? '受保护文件不可修改' : undefined} onClick={() => void handleDelete(entry)}>{deletingPath === entry.path ? '删除中…' : '删除'}</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {data && !data.entries.length && <tr><td colSpan={5} className="py-8 text-center text-xs text-slate-400">当前目录暂无文件</td></tr>}
                  {!data && dirLoading && <tr><td colSpan={5} className="py-8 text-center text-xs text-slate-400">正在加载目录…</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[11px] text-slate-400 mt-2">说明：点击目录名称进入下级目录；点击文件名称或「编辑」在下方编辑器中打开，支持多标签切换与 Ctrl+S 保存；受保护项禁止重命名与删除。</p>
        </Card>

        {tabsState.open.length > 0 && (
          <Card className="!mb-0" title="在线编辑器" actions={<span className="text-xs text-slate-400">多标签编辑，切换标签保留未保存内容</span>}>
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 rounded-lg p-1">
              {tabsState.open.map((p) => {
                const draft = drafts[p] || EMPTY_DRAFT;
                return (
                  <div key={p} className={`flex items-center rounded-md text-xs cursor-pointer ${tabsState.active === p ? 'bg-white shadow text-blue-700 font-medium' : 'text-slate-600 hover:bg-white/70'}`}>
                    <button type="button" className="px-3 py-1.5 cursor-pointer max-w-48 truncate" title={p} onClick={() => setTabsState((prev) => ({ ...prev, active: p }))}>
                      {tabLabelOf(p)}
                      {draft.content !== draft.original && <span className="ml-1 text-amber-600">•</span>}
                    </button>
                    <button type="button" aria-label={`关闭标签 ${tabLabelOf(p)}`} className="pr-2 text-slate-400 hover:text-red-600 cursor-pointer" onClick={() => { void closeEditorTab(p); }}>×</button>
                  </div>
                );
              })}
            </div>
            <div className="border border-line rounded-b-lg mt-2 overflow-hidden">
              {tabsState.open.map((p) => {
                const draft = drafts[p] || EMPTY_DRAFT;
                return (
                  <FileEditorPanel
                    key={p}
                    filePath={p}
                    active={tabsState.active === p}
                    content={draft.content}
                    loading={draft.loading}
                    loadError={draft.loadError}
                    dirty={draft.content !== draft.original}
                    saving={draft.saving}
                    readOnly={draft.readOnly}
                    onContentChange={handleDraftChange}
                    onSave={(fp) => { void handleDraftSave(fp); }}
                    onRetry={handleDraftRetry}
                    onClose={(fp) => { void closeEditorTab(fp); }}
                  />
                );
              })}
            </div>
          </Card>
        )}
      </div>

      <Modal
        open={Boolean(formModal)}
        title={formModal?.title || ''}
        onClose={() => { if (!formSubmitting) {
          setFormModal(null);
        } }}
        footer={<ModalFooter onCancel={() => setFormModal(null)} onConfirm={() => void handleSubmitForm()} confirmText={formSubmitting ? '提交中…' : '确认'} disabled={formSubmitting} />}
      >
        <label className="block text-xs mb-1">{formModal?.kind === 'rename' ? '新名称（输入绝对路径可移动位置）' : '名称'}</label>
        <Input autoFocus value={formValue} onChange={(e) => setFormValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !formSubmitting) {
          void handleSubmitForm();
        } }} />
      </Modal>
    </div>
  );
}
