// 版本管理独立菜单页：管理 /usr/local/opt/dsh 下的 DSH 程序版本库（安装、查询、删除、清理未引用）
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import type { ProgramInfo } from '@/shared/types';
import { formatBytes, formatTime } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

interface RemoteVersionsData {
  distTags: Record<string, string> | null;
  versions: { version: string; publishedAt: string | null }[];
  error: string | null;
  fromCache?: boolean;
  cachedAt?: string | null;
}

export function VersionsPage() {
  const [items, setItems] = useState<ProgramInfo[]>([]);
  const [preset, setPreset] = useState('');
  const [q, setQ] = useState('');
  const [onlyUnused, setOnlyUnused] = useState(false);
  const [installSpec, setInstallSpec] = useState('');
  const [remote, setRemote] = useState<RemoteVersionsData | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const openTask = useTaskStore((s) => s.openTask);
  const refreshTick = useTaskStore((s) => s.refreshTick);

  const load = useCallback(async (): Promise<void> => {
    try {
      const r = await request<{ items: ProgramInfo[]; presetVersion: string }>('/dsh-versions');
      setItems(r.items || []);
      setPreset(r.presetVersion || '');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshTick]);

  const loadRemote = useCallback(async (force: boolean, notify: boolean): Promise<void> => {
    try {
      const r = await request<RemoteVersionsData>(`/dsh-versions/remote${force ? '?refresh=1' : ''}`);
      setRemote(r);
      if (notify) {
        if (r.error) {
          showToast(r.error, 'error');
        }
        else {
          showToast('远端版本列表已更新', 'success');
        }
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      // 请求失败也写入错误状态，供页面渲染错误行与重试入口
      setRemote((prev) => ({
        distTags: prev?.distTags ?? null,
        versions: prev?.versions ?? [],
        error: message,
        fromCache: prev?.fromCache,
        cachedAt: prev?.cachedAt,
      }));
      if (notify) {
        showToast(message, 'error');
      }
    }
  }, []);

  // 首次进入页面默认加载远端版本（优先使用数据卷缓存，不重复请求远端）
  useEffect(() => { void loadRemote(false, false); }, [loadRemote]);

  // 程序列表刷新后剔除已不存在、已引用或预装的勾选项，避免批量删除携带无效目录
  useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((name) => items.some((p) => p.dirName === name && p.usedByCount === 0 && !p.isPreset));
      return next.length === prev.length ? prev : next;
    });
  }, [items]);

  const filtered = items.filter((p) => {
    if (onlyUnused && p.usedByCount > 0) {
      return false;
    }
    return !q || p.dirName.includes(q) || p.version.includes(q);
  });

  const selectable = filtered.filter((p) => p.usedByCount === 0 && !p.isPreset);
  const allSelected = selectable.length > 0 && selectable.every((p) => selected.includes(p.dirName));
  const someSelected = selectable.some((p) => selected.includes(p.dirName));

  // 合并已安装目录、远端标签与远端版本并按 value 去重，避免 datalist option key 冲突
  const dlOptions = new Map<string, string>();
  items.forEach((p) => dlOptions.set(p.dirName, '已安装'));
  const distTags = remote?.distTags || null;
  if (distTags) {
    Object.entries(distTags).forEach(([k, v]) => {
      if (v) {
        dlOptions.set(v, k);
      }
    });
  }
  (remote?.versions || []).slice(0, 40).forEach((v) => {
    if (!dlOptions.has(v.version)) {
      dlOptions.set(v.version, '远端版本');
    }
  });

  const handleLoadRemote = async (): Promise<void> => {
    await loadRemote(true, true);
  };

  const handleInstall = async (): Promise<void> => {
    if (!installSpec.trim()) { showToast('请输入要安装的版本号或标签', 'error'); return; }
    try {
      const r = await request<{ taskId: string }>('/dsh-versions/install', { method: 'POST', body: { version: installSpec.trim() } });
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleDeleteOne = async (dirName: string): Promise<void> => {
    const ok = await confirmAction({ title: '删除 DSH 程序版本', message: `确认删除程序目录 ${dirName}？被环境引用的版本不可删除。`, danger: true });
    if (!ok) {
      return;
    }
    try {
      const r = await request<{ ok: boolean; failed?: { reason: string }[] }>(`/dsh-versions/${encodeURIComponent(dirName)}`, { method: 'DELETE' });
      if (!r.ok && r.failed?.length) {
        showToast(r.failed.map((f) => f.reason).join('\n'), 'error');
      }
      else {
        showToast('程序版本已删除', 'success');
      }
      setSelected([]);
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleBatchDelete = async (): Promise<void> => {
    if (!selected.length) { showToast('请先勾选要删除的程序版本', 'error'); return; }
    const ok = await confirmAction({ title: '批量删除程序版本', message: `确认删除勾选的 ${selected.length} 个程序目录？`, danger: true });
    if (!ok) {
      return;
    }
    try {
      const r = await request<{ succeeded: string[]; failed: { reason: string }[] }>('/dsh-versions/batch-delete', { method: 'POST', body: { versions: selected } });
      showToast(`删除完成：成功 ${r.succeeded.length} 个，失败 ${r.failed.length} 个`, r.failed.length ? 'error' : 'success');
      setSelected([]);
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handlePruneUnused = async (): Promise<void> => {
    const ok = await confirmAction({ title: '清理未引用程序版本', message: '将删除所有未被环境引用的非预装程序目录，预装版本保留。确认继续？', danger: true });
    if (!ok) {
      return;
    }
    try {
      const r = await request<{ succeeded: string[] }>('/dsh-versions/prune-unused', { method: 'POST' });
      showToast(`已清理 ${r.succeeded.length} 个未使用程序目录`, 'success');
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Card
      title="版本管理"
      actions={<><Button size="sm" onClick={() => void handleLoadRemote()}>拉取远端版本</Button><Button size="sm" onClick={() => void handlePruneUnused()}>清理未引用版本</Button></>}
    >
      <p className="text-xs text-slate-500 mb-3">管理 /usr/local/opt/dsh 下的 DSH 程序版本，与运行环境数据相互独立。程序库可并存多个版本，同一时间仅运行一个 DSH 实例；被环境引用的版本不可删除。</p>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Input className="!w-72" list="ver-datalist" value={installSpec} onChange={(e) => setInstallSpec(e.target.value)} placeholder={`输入版本号或标签（预装 ${preset}）`} />
        <datalist id="ver-datalist">
          {Array.from(dlOptions.entries()).map(([value, label]) => <option key={value} value={value} label={label} />)}
        </datalist>
        <Button variant="primary" onClick={() => void handleInstall()}>安装程序版本</Button>
        <span className="text-xs text-slate-400">|</span>
        <Input className="!w-48" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索版本号" />
        <Select value={onlyUnused ? 'unused' : 'all'} onChange={(e) => setOnlyUnused(e.target.value === 'unused')}>
          <option value="all">全部程序版本</option>
          <option value="unused">仅未引用</option>
        </Select>
        <Button size="sm" variant="danger" onClick={() => void handleBatchDelete()}>批量删除</Button>
      </div>
      {remote?.error && (
        <div className="mb-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>远端版本获取失败：{remote.error}</span>
          <Button size="sm" onClick={() => void handleLoadRemote()}>重试</Button>
        </div>
      )}
      {remote && (remote.distTags || remote.fromCache) && (
        <div className="text-xs text-slate-500 mb-3">
          {remote.distTags ? `远端版本标签：${Object.entries(remote.distTags).map(([k, v]) => `${k}=${v}`).join('，')}` : ''}
          {remote.fromCache ? `（缓存数据，生成于 ${remote.cachedAt ? formatTime(remote.cachedAt) : '未知时间'}，点击「拉取远端版本」刷新）` : ''}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line">
            <th className="py-2 px-2">
              <input
                type="checkbox"
                checked={allSelected}
                ref={(el) => {
                  if (el) {
                    el.indeterminate = someSelected && !allSelected;
                  }
                }}
                onChange={(e) => setSelected(e.target.checked ? selectable.map((p) => p.dirName) : [])}
              />
            </th>
            <th className="px-2">目录名称</th><th className="px-2">程序版本</th><th className="px-2">类型</th><th className="px-2">占用大小</th><th className="px-2">引用环境</th><th className="px-2">操作</th>
          </tr></thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={p.dirName} className="border-b border-slate-100">
                <td className="py-2.5 px-2"><input type="checkbox" disabled={p.usedByCount > 0 || p.isPreset} checked={selected.includes(p.dirName)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.dirName] : selected.filter((x) => x !== p.dirName))} /></td>
                <td className="px-2 font-mono text-xs">{p.dirName}</td>
                <td className="px-2 text-xs">{p.version}</td>
                <td className="px-2">{p.isPreset ? <Badge tone="blue">镜像预装</Badge> : <Badge tone="gray">在线安装</Badge>}</td>
                <td className="px-2 text-xs">{formatBytes(p.size)}</td>
                <td className="px-2">{p.usedBy.length ? p.usedBy.map((u) => <Badge key={u.id} tone="gray">{u.name}</Badge>) : <span className="text-xs text-slate-400">未引用</span>}</td>
                <td className="px-2"><Button size="sm" variant="danger" disabled={p.usedByCount > 0 || p.isPreset} onClick={() => void handleDeleteOne(p.dirName)}>删除</Button></td>
              </tr>
            ))}
            {!filtered.length && <tr><td colSpan={7} className="py-4 text-center text-xs text-slate-400">暂无匹配的程序版本</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
