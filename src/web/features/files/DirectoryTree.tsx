// 左侧目录树组件：懒加载子目录、支持展开折叠与当前路径自动同步展开
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import type { FileEntry, FileListPayload } from '@/shared/types';

/** 执行对应的处理逻辑。
 */
export interface DirectoryTreeProps {
  /** 当前右侧正在浏览的目录绝对路径 */
  currentPath: string;
  /** 选中某个目录时触发的回调。
   * @param dirPath dirPath 入参
   */
  onSelect: (dirPath: string) => void;
  /** 外部刷新计数器，递增时强制重新加载树缓存 */
  refreshKey: number;
}

// 当前语句或控制分支的作用说明
interface TreeNodeProps {
  /** 当前节点完整目录路径 */
  nodePath: string;
  /** 当前节点显示名称 */
  name: string;
  /** 当前缩进层级深度 */
  depth: number;
  /** 展开状态映射表 */
  expandedMap: Record<string, boolean>;
  /** 目录子项缓存映射表 */
  dirsMap: Record<string, FileEntry[]>;
  /** 正在加载中的目录列表 */
  loadingList: string[];
  /** 当前选中目录路径 */
  selectedPath: string;
  /** 切换展开或收起回调。
   * @param dirPath dirPath 入参
   */
  onToggle: (dirPath: string) => void;
  /** 选中目录回调。
   * @param dirPath dirPath 入参
   */
  onSelectDir: (dirPath: string) => void;
}

// 模块顶层内部子组件：保持稳定组件类型，避免重渲染时子树被卸载
/** TreeNode 处理逻辑。
 * @param props 组件 Props 属性对象
 */
function TreeNode(props: TreeNodeProps) {
  // 当前语句或控制分支的作用说明
  const { nodePath, name, depth, expandedMap, dirsMap, loadingList, selectedPath, onToggle, onSelectDir } = props;
  // 当前语句或控制分支的作用说明
  const isExpanded = Boolean(expandedMap[nodePath]);
  // 当前语句或控制分支的作用说明
  const children = dirsMap[nodePath] || [];
  // 当前语句或控制分支的作用说明
  const isLoading = loadingList.includes(nodePath);
  // 当前语句或控制分支的作用说明
  const isSelected = selectedPath === nodePath;
  // 当前语句或控制分支的作用说明
  const indentLeft = `${depth * 14 + 6}px`;

  /** return  字段配置 */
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
          {isLoading && <div className="text-[11px] text-slate-400 py-1" style={{ paddingLeft: `${(depth + 1) * 14 + 12}px` }}>加载中...</div>}
          {!isLoading && children.length === 0 && dirsMap[nodePath] && (
            <div className="text-[11px] text-slate-300 py-0.5" style={{ paddingLeft: `${(depth + 1) * 14 + 12}px` }}>（无子目录）</div>
          )}
          {children.map((child) => (
            <TreeNode
              key={child.path}
              nodePath={child.path}
              name={child.name}
              depth={depth + 1}
              expandedMap={expandedMap}
              dirsMap={dirsMap}
              loadingList={loadingList}
              selectedPath={selectedPath}
              onToggle={onToggle}
              onSelectDir={onSelectDir}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** 渲染目录树 DirectoryTree 组件。
 * @param props 组件 Props 属性对象
 */
export function DirectoryTree(props: DirectoryTreeProps) {
  // 当前语句或控制分支的作用说明
  const { currentPath, onSelect, refreshKey } = props;
  // 当前语句或控制分支的作用说明
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({ '/': true });
  // 当前语句或控制分支的作用说明
  const [dirsMap, setDirsMap] = useState<Record<string, FileEntry[]>>({});
  // 当前语句或控制分支的作用说明
  const [loadingList, setLoadingList] = useState<string[]>([]);

  // 当前语句或控制分支的作用说明
  const loadDirs = useCallback(async (dirPath: string, force = false): Promise<void> => {
    /** if  字段配置 */
    if (!force && dirsMap[dirPath]) {
      return;
    }
    /** setLoadingList 字段配置 */
    setLoadingList((prev) => (prev.includes(dirPath) ? prev : [...prev, dirPath]));
    // 当前语句或控制分支的作用说明
    try {
      // 当前语句或控制分支的作用说明
      const r = await request<FileListPayload>(`/files/list?path=${encodeURIComponent(dirPath)}`);
      // 当前语句或控制分支的作用说明
      const subDirs = (r.entries || []).filter((e) => e.isDir).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      /** setDirsMap 字段配置 */
      setDirsMap((prev) => ({ ...prev, [dirPath]: subDirs }));
    // 当前语句或控制分支的作用说明
    } catch {
      /** setDirsMap 字段配置 */
      setDirsMap((prev) => ({ ...prev, [dirPath]: prev[dirPath] || [] }));
    // 当前语句或控制分支的作用说明
    } finally {
      /** setLoadingList 字段配置 */
      setLoadingList((prev) => prev.filter((p) => p !== dirPath));
    }
  }, [dirsMap]);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 初次挂载或外部刷新时重置缓存并展开根目录与当前路径祖先链
    /** setDirsMap 字段配置 */
    setDirsMap({});
    // 当前语句或控制分支的作用说明
    const ancestors = buildAncestors(currentPath || '/');
    // 当前语句或控制分支的作用说明
    const nextExpanded: Record<string, boolean> = { '/': true };
    ancestors.forEach((p) => { nextExpanded[p] = true; });
    /** setExpandedMap 字段配置 */
    setExpandedMap(nextExpanded);
    ancestors.forEach((p) => { void loadDirs(p, true); });
    // 仅在 refreshKey 变化时整体刷新，路径切换走下方增量展开逻辑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 当前浏览目录变化时自动展开其祖先链并确保加载
    const ancestors = buildAncestors(currentPath || '/');
    /** setExpandedMap 字段配置 */
    setExpandedMap((prev) => {
      // 当前语句或控制分支的作用说明
      const next = { ...prev };
      ancestors.forEach((p) => { next[p] = true; });
      return next;
    });
    ancestors.forEach((p) => { void loadDirs(p, false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPath]);

  /** handleToggle 处理逻辑。
   * @param dirPath dirPath 入参
   */
  const handleToggle = (dirPath: string): void => {
    /** setExpandedMap 字段配置 */
    setExpandedMap((prev) => {
      // 当前语句或控制分支的作用说明
      const nextVal = !prev[dirPath];
      /** if  字段配置 */
      if (nextVal) {
        void loadDirs(dirPath, false);
      }
      return { ...prev, [dirPath]: nextVal };
    });
  };

  // 当前语句或控制分支的作用说明
  const rootChildren = dirsMap['/'] || [];

  /** return  字段配置 */
  return (
    <div className="text-xs">
      <div className="flex items-center gap-1 mb-2 pb-2 border-b border-slate-100">
        <button type="button" className={`flex-1 text-left px-2 py-1.5 rounded-md font-medium cursor-pointer ${currentPath === '/' ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-slate-100'}`} onClick={() => onSelect('/')}>
          🗂 根目录（/）
        </button>
        <button type="button" title="刷新目录树" className="px-2 py-1 text-slate-500 hover:text-blue-600 cursor-pointer" onClick={() => { void loadDirs(currentPath || '/', true); void loadDirs('/', true); }}>
          ⟳
        </button>
      </div>
      <div className="max-h-[560px] overflow-auto pr-1">
        {loadingList.includes('/') && rootChildren.length === 0 ? (
          <div className="text-xs text-slate-400 py-3 text-center">正在加载根目录...</div>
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
              selectedPath={currentPath}
              onToggle={handleToggle}
              onSelectDir={onSelect}
            />
          ))
        )}
      </div>
    </div>
  );
}

/** 根据绝对路径生成包含根目录在内的全部祖先目录路径数组。
 * @param target target 入参
 * @returns 处理结果
 */
const buildAncestors = (target: string): string[] => {
  // 当前语句或控制分支的作用说明
  const clean = target.replace(/\/+$/, '') || '/';
  // 当前语句或控制分支的作用说明
  const parts = clean.split('/').filter(Boolean);
  // 当前语句或控制分支的作用说明
  const out: string[] = ['/'];
  // 当前语句或控制分支的作用说明
  let cur = '';
  /** for  字段配置 */
  for (const part of parts) {
    cur += `/${part}`;
    /** if  字段配置 */
    if (!out.includes(cur)) {
      out.push(cur);
    }
  }
  return out;
};
