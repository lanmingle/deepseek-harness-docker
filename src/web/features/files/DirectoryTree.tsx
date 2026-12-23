// 左侧目录树组件：懒加载子目录、展开折叠缓存、并发请求合并与失败重试
import { useCallback, useEffect, useRef, useState } from 'react';

import { request } from '@/shared/api/client';
import type { FileEntry, FileListPayload } from '@/shared/types';

export interface DirectoryTreeProps {
  /** 当前右侧正在浏览的目录绝对路径 */
  currentPath: string;
  /** 选中某个目录时触发的回调。
   * @param dirPath 被选中的目录绝对路径
   */
  onSelect: (dirPath: string) => void;
  /** 外部刷新计数器，递增时强制重新加载树缓存 */
  refreshKey: number;
}

interface TreeNodeProps {
  /** 当前节点完整目录路径 */
  nodePath: string;
  /** 当前节点显示名称 */
  name: string;
  /** 当前缩进层级深度 */
  depth: number;
  expandedMap: Record<string, boolean>;
  dirsMap: Record<string, FileEntry[]>;
  loadingList: string[];
  errorsMap: Record<string, string>;
  selectedPath: string;
  onToggle: (dirPath: string) => void;
  onSelectDir: (dirPath: string) => void;
  onRetry: (dirPath: string) => void;
}

// 模块顶层内部子组件：保持稳定组件类型，避免每次渲染生成新组件类型导致子树卸载
const TreeNode = (props: TreeNodeProps) => {
  const { nodePath, name, depth, expandedMap, dirsMap, loadingList, errorsMap, selectedPath, onToggle, onSelectDir, onRetry } = props;
  const isExpanded = Boolean(expandedMap[nodePath]);
  const children = dirsMap[nodePath] || [];
  const isLoading = loadingList.includes(nodePath);
  const error = errorsMap[nodePath] || '';
  const isSelected = selectedPath === nodePath;
  const indentLeft = `${depth * 14 + 6}px`;
  const childIndent = `${(depth + 1) * 14 + 12}px`;

  return (
    <div>
      <div className={`flex items-center rounded-md py-1 pr-2 text-xs cursor-pointer select-none ${isSelected ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-700 hover:bg-slate-100'}`} style={{ paddingLeft: indentLeft }}>
        <button type="button" aria-label={isExpanded ? `收起 ${name}` : `展开 ${name}`} className="w-4 h-4 flex items-center justify-center text-slate-400 hover:text-blue-600 shrink-0 cursor-pointer" onClick={(e) => { e.stopPropagation(); onToggle(nodePath); }}>
          {isExpanded ? '▾' : '▸'}
        </button>
        <button type="button" className="flex items-center gap-1.5 ml-1 min-w-0 flex-1 text-left cursor-pointer" onClick={() => onSelectDir(nodePath)} title={nodePath}>
          <span className="shrink-0">📁</span>
          <span className="truncate">{name}</span>
        </button>
      </div>
      {isExpanded && (
        <div>
          {isLoading && <div className="text-[11px] text-slate-400 py-1" style={{ paddingLeft: childIndent }}>加载中…</div>}
          {!isLoading && error && (
            <div className="flex items-center gap-1.5 py-1 text-[11px] text-red-600" style={{ paddingLeft: childIndent }}>
              <span className="truncate" title={error}>加载失败：{error}</span>
              <button type="button" className="text-blue-600 hover:underline shrink-0 cursor-pointer" onClick={() => onRetry(nodePath)}>重试</button>
            </div>
          )}
          {!isLoading && !error && children.length === 0 && dirsMap[nodePath] && (
            <div className="text-[11px] text-slate-300 py-0.5" style={{ paddingLeft: childIndent }}>暂无子目录</div>
          )}
          {!error && children.map((child) => (
            <TreeNode
              key={child.path}
              nodePath={child.path}
              name={child.name}
              depth={depth + 1}
              expandedMap={expandedMap}
              dirsMap={dirsMap}
              loadingList={loadingList}
              errorsMap={errorsMap}
              selectedPath={selectedPath}
              onToggle={onToggle}
              onSelectDir={onSelectDir}
              onRetry={onRetry}
            />
          ))}
        </div>
      )}
    </div>
  );
};

/** 渲染目录树 DirectoryTree 组件。
 * @param props 组件 Props 属性对象
 */
export function DirectoryTree(props: DirectoryTreeProps) {
  const { currentPath, onSelect, refreshKey } = props;
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({ '/': true });
  const [dirsMap, setDirsMap] = useState<Record<string, FileEntry[]>>({});
  const [loadingList, setLoadingList] = useState<string[]>([]);
  const [errorsMap, setErrorsMap] = useState<Record<string, string>>({});
  // 子目录缓存、在途 Promise 与请求代次保存在 ref 中，使 loadDirs 引用稳定并可合并并发请求
  const cacheRef = useRef<Record<string, FileEntry[]>>({});
  const inflightRef = useRef<Record<string, Promise<void>>>({});
  const seqRef = useRef<Record<string, number>>({});

  const loadDirs = useCallback(async (dirPath: string, force = false): Promise<void> => {
    if (!force && cacheRef.current[dirPath]) {
      return;
    }
    const inflight = inflightRef.current[dirPath];
    if (!force && inflight) {
      return inflight;
    }
    const seq = (seqRef.current[dirPath] || 0) + 1;
    seqRef.current[dirPath] = seq;
    setLoadingList((prev) => (prev.includes(dirPath) ? prev : [...prev, dirPath]));
    setErrorsMap((prev) => {
      if (!(dirPath in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[dirPath];
      return next;
    });
    const task = (async (): Promise<void> => {
      try {
        const r = await request<FileListPayload>(`/files/list?path=${encodeURIComponent(dirPath)}`);
        if (seqRef.current[dirPath] !== seq) {
          return;
        }
        const subDirs = (r.entries || []).filter((e) => e.isDir).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        cacheRef.current[dirPath] = subDirs;
        setDirsMap((prev) => ({ ...prev, [dirPath]: subDirs }));
      } catch (e: unknown) {
        if (seqRef.current[dirPath] !== seq) {
          return;
        }
        const message = e instanceof Error ? e.message : String(e);
        // 加载失败不缓存空数组，改为记录错误信息供节点内展示并重试
        delete cacheRef.current[dirPath];
        setDirsMap((prev) => {
          if (!(dirPath in prev)) {
            return prev;
          }
          const next = { ...prev };
          delete next[dirPath];
          return next;
        });
        setErrorsMap((prev) => ({ ...prev, [dirPath]: message }));
      } finally {
        if (seqRef.current[dirPath] === seq) {
          delete inflightRef.current[dirPath];
          setLoadingList((prev) => (prev.includes(dirPath) ? prev.filter((p) => p !== dirPath) : prev));
        }
      }
    })();
    inflightRef.current[dirPath] = task;
    return task;
  }, []);

  const reloadAll = useCallback((paths: string[]): void => {
    // 递增全部在途请求代次使其结果被忽略，再清空缓存重拉根目录、当前祖先与已展开目录
    const nextSeq: Record<string, number> = {};
    for (const key of Object.keys(seqRef.current)) {
      nextSeq[key] = seqRef.current[key] + 1;
    }
    seqRef.current = nextSeq;
    inflightRef.current = {};
    cacheRef.current = {};
    setDirsMap({});
    setLoadingList([]);
    setErrorsMap({});
    Array.from(new Set(['/', ...paths])).forEach((p) => {
      void loadDirs(p, true);
    });
  }, [loadDirs]);

  useEffect(() => {
    const ancestors = buildAncestors(currentPath || '/');
    const expandedPaths = Object.keys(expandedMap).filter((k) => expandedMap[k]);
    setExpandedMap((prev) => {
      const next = { ...prev };
      ancestors.forEach((p) => { next[p] = true; });
      return next;
    });
    reloadAll([...ancestors, ...expandedPaths]);
    // 仅 refreshKey 变化时整树重置重载；currentPath 变化由下方增量展开逻辑处理
  }, [refreshKey, reloadAll]);

  useEffect(() => {
    // 当前浏览目录变化时自动展开其祖先链并确保加载（在途请求与缓存会合并重复调用）
    const ancestors = buildAncestors(currentPath || '/');
    setExpandedMap((prev) => {
      let changed = false;
      const next = { ...prev };
      ancestors.forEach((p) => {
        if (!next[p]) {
          next[p] = true;
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    ancestors.forEach((p) => { void loadDirs(p, false); });
  }, [currentPath, loadDirs]);

  const handleToggle = (dirPath: string): void => {
    const nextVal = !expandedMap[dirPath];
    setExpandedMap((prev) => ({ ...prev, [dirPath]: nextVal }));
    if (nextVal) {
      void loadDirs(dirPath, false);
    }
  };

  const handleRetry = (dirPath: string): void => {
    void loadDirs(dirPath, true);
  };

  const handleRefresh = (): void => {
    const ancestors = buildAncestors(currentPath || '/');
    const expandedPaths = Object.keys(expandedMap).filter((k) => expandedMap[k]);
    reloadAll([...ancestors, ...expandedPaths]);
  };

  const rootChildren = dirsMap['/'] || [];
  const rootLoading = loadingList.includes('/');
  const rootError = errorsMap['/'] || '';

  return (
    <div className="text-xs">
      <div className="flex items-center gap-1 mb-2 pb-2 border-b border-slate-100">
        <button type="button" className={`flex-1 text-left px-2 py-1.5 rounded-md font-medium cursor-pointer ${currentPath === '/' ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-100'}`} onClick={() => onSelect('/')}>
          根目录
        </button>
        <button type="button" title="刷新目录树" aria-label="刷新目录树" className="px-2 py-1 text-slate-500 hover:text-blue-600 cursor-pointer" onClick={handleRefresh}>
          ⟳
        </button>
      </div>
      <div className="max-h-[560px] overflow-auto pr-1">
        {rootLoading && rootChildren.length === 0 ? (
          <div className="text-xs text-slate-400 py-3 text-center">正在加载根目录…</div>
        ) : rootError && rootChildren.length === 0 ? (
          <div className="text-xs text-red-600 py-3 text-center space-y-1">
            <div className="break-all">根目录加载失败：{rootError}</div>
            <button type="button" className="text-blue-600 hover:underline cursor-pointer" onClick={() => handleRetry('/')}>重试</button>
          </div>
        ) : (
          rootChildren.map((child) => (
            <TreeNode
              key={child.path}
              nodePath={child.path}
              name={child.name}
              depth={0}
              expandedMap={expandedMap}
              dirsMap={dirsMap}
              loadingList={loadingList}
              errorsMap={errorsMap}
              selectedPath={currentPath}
              onToggle={handleToggle}
              onSelectDir={onSelect}
              onRetry={handleRetry}
            />
          ))
        )}
      </div>
    </div>
  );
}

/** 根据绝对路径生成包含根目录在内的全部祖先目录路径数组。
 * @param target 目标目录绝对路径
 * @returns 从根目录到目标目录的祖先路径数组
 */
const buildAncestors = (target: string): string[] => {
  const clean = target.replace(/\/+$/, '') || '/';
  const parts = clean.split('/').filter(Boolean);
  const out: string[] = ['/'];
  let cur = '';
  for (const part of parts) {
    cur += `/${part}`;
    if (!out.includes(cur)) {
      out.push(cur);
    }
  }
  return out;
};
