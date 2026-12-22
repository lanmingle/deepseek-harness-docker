// 版本管理独立菜单页：管理 /usr/local/opt/dsh 下的 DSH 程序版本库（安装、查询、删除、清理未引用）
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import type { ProgramInfo } from '@/shared/types';
import { formatBytes } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

// 配置对象字段项
interface RemoteVersionsData {
  // 配置对象字段项
  /** distTags 字段说明 */
  distTags: Record<string, string> | null;
  // 配置对象字段项
  /** versions 字段说明 */
  versions: { version: string; publishedAt: string | null }[];
  // 配置对象字段项
  /** error 字段说明 */
  error: string | null;
  // 配置对象字段项
  /** fromCache 字段说明 */
  fromCache?: boolean;
  // 配置对象字段项
  /** cachedAt 字段说明 */
  cachedAt?: string | null;
}

/** 渲染 VersionsPage 对应的 React 界面组件。
 */
export function VersionsPage() {
  // 待处理的值，供后续处理使用
  const [items, setItems] = useState<ProgramInfo[]>([]);
  // 待处理的值，供后续处理使用
  const [preset, setPreset] = useState('');
  // 待处理的值，供后续处理使用
  const [q, setQ] = useState('');
  // 待处理的值，供后续处理使用
  const [onlyUnused, setOnlyUnused] = useState(false);
  // 待处理的值，供后续处理使用
  const [installSpec, setInstallSpec] = useState('');
  // 待处理的值，供后续处理使用
  const [remote, setRemote] = useState<RemoteVersionsData | null>(null);
  // 待处理的值，供后续处理使用
  const [selected, setSelected] = useState<string[]>([]);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);
  // 局部变量 refreshTick 用于当前步骤处理
  const refreshTick = useTaskStore((s) => s.refreshTick);

  // 局部变量 load 用于当前步骤处理
  const load = useCallback(async (): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ items: ProgramInfo[]; presetVersion: string }>('/dsh-versions');
      /** setItems 字段配置 */
      setItems(r.items || []);
      /** setPreset 字段配置 */
      setPreset(r.presetVersion || '');
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, []);

  /** useEffect 字段配置 */
  useEffect(() => { void load(); }, [load, refreshTick]);

  // 局部变量 filtered 用于当前步骤处理
  const filtered = items.filter((p) => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (onlyUnused && p.usedByCount > 0) {
      return false;
    }
    return !q || p.dirName.includes(q) || p.version.includes(q);
  });

  /** loadRemote 处理逻辑。
   * @param force 是否强制向远端刷新
   * @param notify 是否展示结果提示
   */
  const loadRemote = useCallback(async (force: boolean, notify: boolean): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<RemoteVersionsData>(`/dsh-versions/remote${force ? '?refresh=1' : ''}`);
      /** setRemote 字段配置 */
      setRemote(r);
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (notify) {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (r.error) {
          /** showToast 字段配置 */
          showToast(r.error, 'error');
        }
        else {
          /** showToast 字段配置 */
          showToast('远端版本列表已更新', 'success');
        }
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (notify) {
        /** showToast 字段配置 */
        showToast(e instanceof Error ? e.message : String(e), 'error');
      }
    }
  }, []);

  // 首次进入页面默认加载远端版本（优先使用数据卷缓存，不重复请求远端）
  /** useEffect 字段配置 */
  useEffect(() => { void loadRemote(false, false); }, [loadRemote]);

  /** handleLoadRemote 处理逻辑。
   * @returns 处理结果
   */
  const handleLoadRemote = async (): Promise<void> => {
    await loadRemote(true, true);
  };

  /** handleInstall 处理逻辑。
   * @returns 处理结果
   */
  const handleInstall = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!installSpec.trim()) { showToast('请输入要安装的版本号或 tag', 'error'); return; }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ taskId: string }>('/dsh-versions/install', { method: 'POST', body: { version: installSpec.trim() } });
      /** openTask 字段配置 */
      openTask(r.taskId);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleDeleteOne 处理逻辑。
   * @param dirName dirName 入参
   * @returns 处理结果
   */
  const handleDeleteOne = async (dirName: string): Promise<void> => {
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '删除 DSH 程序版本', message: `确认删除程序目录 ${dirName}？被环境引用的版本不可删除。`, danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ ok: boolean; failed?: { reason: string }[] }>(`/dsh-versions/${encodeURIComponent(dirName)}`, { method: 'DELETE' });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!r.ok && r.failed?.length) {
        /** showToast 字段配置 */
        showToast(r.failed.map((f) => f.reason).join('\n'), 'error', );
      }
      else {
        /** showToast 字段配置 */
        showToast('程序版本已删除', 'success');
      }
      /** setSelected 字段配置 */
      setSelected([]);
      await load();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleBatchDelete 处理逻辑。
   * @returns 处理结果
   */
  const handleBatchDelete = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!selected.length) { showToast('请先勾选要删除的程序版本', 'error'); return; }
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '批量删除程序版本', message: `确认删除勾选的 ${selected.length} 个程序目录？`, danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 调用返回的结果对象，供后续处理使用
    const r = await request<{ succeeded: string[]; failed: { reason: string }[] }>('/dsh-versions/batch-delete', { method: 'POST', body: { versions: selected } });
    /** showToast 字段配置 */
    showToast(`删除完成：成功 ${r.succeeded.length} 个，失败 ${r.failed.length} 个`, r.failed.length ? 'error' : 'success');
    /** setSelected 字段配置 */
    setSelected([]);
    await load();
  };

  /** handlePruneUnused 处理逻辑。
   * @returns 处理结果
   */
  const handlePruneUnused = async (): Promise<void> => {
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '清理未使用程序版本', message: '将删除所有「无任何环境引用」的非预装程序目录以释放磁盘（预装版本跳过）。是否继续？', danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 调用返回的结果对象，供后续处理使用
    const r = await request<{ succeeded: string[] }>('/dsh-versions/prune-unused', { method: 'POST' });
    /** showToast 字段配置 */
    showToast(`已清理 ${r.succeeded.length} 个未使用程序目录`, 'success');
    await load();
  };

  /** return  字段配置 */
  return (
    <Card
      title="DSH 版本管理（程序版本库 /usr/local/opt/dsh/<版本>）"
      actions={<><Button size="sm" onClick={handleLoadRemote}>拉取远端版本</Button><Button size="sm" onClick={handlePruneUnused}>清理未使用版本</Button></>}
    >
      <div className="mb-3 p-3 rounded-lg bg-blue-50 text-blue-800 text-xs">说明：此页只管理 DSH 程序文件本身（与运行环境解耦）。程序库可并存多个版本，但同一时间只运行一个 DSH 实例（见「环境管理」）。被任何环境引用的程序版本不可删除。</div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Input className="!w-72" list="ver-datalist" value={installSpec} onChange={(e) => setInstallSpec(e.target.value)} placeholder={`输入版本或 tag（预装 ${preset}）`} />
        <datalist id="ver-datalist">
          {items.map((p) => <option key={p.dirName} value={p.dirName} />)}
          {remote && Object.values(remote.distTags || {}).map((v) => <option key={v} value={v} />)}
          {remote && (remote.versions || []).slice(0, 40).map((v) => <option key={v.version} value={v.version} />)}
        </datalist>
        <Button variant="primary" onClick={handleInstall}>在线安装程序版本</Button>
        <span className="text-xs text-slate-400">|</span>
        <Input className="!w-48" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索版本号..." />
        <Select value={onlyUnused ? 'unused' : 'all'} onChange={(e) => setOnlyUnused(e.target.value === 'unused')}>
          <option value="all">全部程序版本</option>
          <option value="unused">仅未使用</option>
        </Select>
        <Button size="sm" variant="danger" onClick={handleBatchDelete}>批量删除选中</Button>
      </div>
      {remote?.distTags && <div className="text-xs text-slate-500 mb-3">远端标签：{Object.entries(remote.distTags).map(([k, v]) => `${k}=${v}`).join('，')}{remote.fromCache ? '（来自缓存，点击「拉取远端版本」更新）' : ''}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line">
            <th className="py-2 px-2"><input type="checkbox" onChange={(e) => setSelected(e.target.checked ? filtered.filter((p) => p.usedByCount === 0).map((p) => p.dirName) : [])} /></th>
            <th className="px-2">目录版本</th><th className="px-2">包版本号</th><th className="px-2">类型</th><th className="px-2">占用大小</th><th className="px-2">被引用环境</th><th className="px-2">操作</th>
          </tr></thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.dirName} className="border-b border-slate-100">
                <td className="py-2.5 px-2"><input type="checkbox" disabled={p.usedByCount > 0} checked={selected.includes(p.dirName)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.dirName] : selected.filter((x) => x !== p.dirName))} /></td>
                <td className="px-2 font-mono text-xs">{p.dirName}</td>
                <td className="px-2 text-xs">{p.version}</td>
                <td className="px-2">{p.isPreset ? <Badge tone="blue">镜像预装</Badge> : <Badge tone="gray">在线安装</Badge>}</td>
                <td className="px-2 text-xs">{formatBytes(p.size)}</td>
                <td className="px-2">{p.usedBy.length ? p.usedBy.map((u) => <Badge key={u.id} tone="gray">{u.name}</Badge>) : <span className="text-xs text-slate-400">未引用</span>}</td>
                <td className="px-2"><Button size="sm" variant="danger" disabled={p.usedByCount > 0} onClick={() => handleDeleteOne(p.dirName)}>删除</Button></td>
              </tr>
            ))}
            {!filtered.length && <tr><td colSpan={7} className="py-4 text-center text-xs text-slate-400">无匹配的程序版本</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
