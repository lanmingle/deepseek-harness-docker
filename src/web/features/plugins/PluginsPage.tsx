// 插件管理页：按环境维护第三方插件与官方可选组件（安装、启停、改版本、豁免、同步与安全模式）
import { useCallback, useEffect, useRef, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { CompatBadge } from '@/shared/components/ui/StatusBadge';
import { useI18n } from '@/shared/i18n';
import type { EnvInfo, PluginItem, PluginsPayload } from '@/shared/types';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { PluginExemptDialog } from './PluginExemptDialog';
import { PluginSyncDialog } from './PluginSyncDialog';
import { PluginVersionDialog } from './PluginVersionDialog';

// 兼容旧后端响应可能省略 initialized 字段，页面以 initialized !== false 判断是否已初始化
type PluginsPayloadCompat = PluginsPayload & { initialized?: boolean };

interface ToggleResponse {
  rejected?: string[];
  reasons?: Record<string, string> | { name: string; reason: string }[];
  reason?: string;
  restartRequired?: boolean;
}

const pickRejectReason = (r: ToggleResponse, name: string): string => {
  if (Array.isArray(r.reasons)) {
    const hit = r.reasons.find((item) => item.name === name);
    return hit?.reason || r.reason || '';
  }
  return r.reasons?.[name] || r.reason || '';
};

export function PluginsPage() {
  const { t } = useI18n();
  const [envs, setEnvs] = useState<EnvInfo[]>([]);
  const [envId, setEnvId] = useState('');
  const [data, setData] = useState<PluginsPayloadCompat | null>(null);
  const [dataEnvId, setDataEnvId] = useState('');
  const [pluginsLoading, setPluginsLoading] = useState(false);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [spec, setSpec] = useState('');
  const [batchText, setBatchText] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [verTargetName, setVerTargetName] = useState<string | null>(null);
  const [exTargetName, setExTargetName] = useState<string | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [toggling, setToggling] = useState<string[]>([]);
  const [installing, setInstalling] = useState(false);
  const [batchInstalling, setBatchInstalling] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [safeModeBusy, setSafeModeBusy] = useState(false);
  const openTask = useTaskStore((s) => s.openTask);
  const refreshTick = useTaskStore((s) => s.refreshTick);
  // 环境与插件列表请求代次及挂载标记，用于丢弃旧环境响应并避免卸载后写状态
  const envsSeqRef = useRef(0);
  const pluginsSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const loadEnvs = useCallback(async (): Promise<void> => {
    const seq = ++envsSeqRef.current;
    try {
      const e = await request<{ items: EnvInfo[] }>('/envs');
      if (!mountedRef.current || seq !== envsSeqRef.current) {
        return;
      }
      const list = e.items || [];
      setEnvs(list);
      setEnvId((prev) => (prev && list.some((x) => x.id === prev) ? prev : (list.find((x) => x.isCurrent)?.id || list[0]?.id || '')));
    } catch (err: unknown) {
      if (seq === envsSeqRef.current) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    }
  }, []);

  const loadPlugins = useCallback(async (targetEnvId: string): Promise<void> => {
    const seq = ++pluginsSeqRef.current;
    if (!targetEnvId) {
      setData(null);
      setDataEnvId('');
      setPluginsLoading(false);
      return;
    }
    setPluginsLoading(true);
    try {
      const p = await request<PluginsPayloadCompat>(`/plugins?envId=${encodeURIComponent(targetEnvId)}`);
      if (!mountedRef.current || seq !== pluginsSeqRef.current) {
        return;
      }
      setData(p);
      setDataEnvId(targetEnvId);
    } catch (err: unknown) {
      if (mountedRef.current && seq === pluginsSeqRef.current) {
        setData(null);
        setDataEnvId('');
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    } finally {
      if (mountedRef.current && seq === pluginsSeqRef.current) {
        setPluginsLoading(false);
      }
    }
  }, []);

  // 卸载时递增代次并标记未挂载，使所有在途请求的返回失效
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      envsSeqRef.current += 1;
      pluginsSeqRef.current += 1;
    };
  }, []);

  useEffect(() => { void loadEnvs(); }, [loadEnvs, refreshTick]);
  useEffect(() => { void loadPlugins(envId); }, [loadPlugins, envId, refreshTick]);

  // 切换环境时清空旧环境数据、勾选项与弹窗目标，避免把 A 环境插件挂到 B 环境下操作
  useEffect(() => {
    setData(null);
    setDataEnvId('');
    setSelected([]);
    setVerTargetName(null);
    setExTargetName(null);
  }, [envId]);

  // 插件列表变化后剔除已不存在的勾选项，并关闭目标已消失的弹窗
  useEffect(() => {
    if (!data) {
      return;
    }
    const names = new Set((data.plugins || []).map((p) => p.name));
    setSelected((prev) => {
      const next = prev.filter((n) => names.has(n));
      return next.length === prev.length ? prev : next;
    });
    setVerTargetName((prev) => (prev && !names.has(prev) ? null : prev));
    setExTargetName((prev) => (prev && !names.has(prev) ? null : prev));
  }, [data]);

  const currentEnvMeta = envs.find((e) => e.id === envId);
  // 只采用与当前 envId 匹配的数据，避免切换环境的渲染间隙展示旧环境插件
  const activeData = data && dataEnvId === envId ? data : null;
  const plugins = activeData?.plugins || [];
  const initialized = activeData?.initialized !== false;
  const canWrite = Boolean(envId) && Boolean(activeData) && initialized;
  const verTarget = verTargetName ? plugins.find((p) => p.name === verTargetName) || null : null;
  const exTarget = exTargetName ? plugins.find((p) => p.name === exTargetName) || null : null;

  const handleExemptChanged = useCallback(async (): Promise<void> => {
    await Promise.all([loadEnvs(), loadPlugins(envId)]);
  }, [loadEnvs, loadPlugins, envId]);

  const handleInstall = async (): Promise<void> => {
    if (installing) {
      return;
    }
    if (!canWrite) {
      showToast('当前环境不可写入插件', 'error');
      return;
    }
    const cleanSpec = spec.trim();
    if (!cleanSpec) {
      showToast('请输入插件包名或 包@版本', 'error');
      return;
    }
    setInstalling(true);
    try {
      const saveExact = !cleanSpec.includes('@', cleanSpec.startsWith('@') ? 1 : 0);
      const r = await request<{ taskId: string }>('/plugins/install', { method: 'POST', body: { envId, spec: cleanSpec, saveExact } });
      openTask(r.taskId, { envId, spec: cleanSpec, saveExact });
      setSpec('');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setInstalling(false);
    }
  };

  const handleToggle = async (item: PluginItem): Promise<void> => {
    if (!canWrite || toggling.includes(item.name)) {
      return;
    }
    if (item.enabled && item.protected) {
      showToast(`${item.name} 受核心保护，不可禁用`, 'error');
      return;
    }
    setToggling((prev) => [...prev, item.name]);
    try {
      const r = await request<ToggleResponse>('/plugins/toggle', { method: 'POST', body: { envId, changes: [{ name: item.name, enabled: !item.enabled, kind: item.kind }] } });
      const rejectReason = pickRejectReason(r, item.name);
      if (rejectReason || r.rejected?.includes(item.name)) {
        showToast(rejectReason || `${item.name} 受核心保护，不可${item.enabled ? '禁用' : '启用'}`, 'error');
        return;
      }
      showToast(`${item.name} 已${item.enabled ? '禁用' : '启用'}${r.restartRequired ? '（重启对应环境后完全生效）' : ''}`);
      await loadPlugins(envId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setToggling((prev) => prev.filter((n) => n !== item.name));
    }
  };

  const handleRemove = async (name: string): Promise<void> => {
    if (!canWrite) {
      return;
    }
    const ok = await confirmAction({ title: '卸载插件', message: `确认卸载插件 ${name}？插件配置与私有数据默认保留。`, danger: true });
    if (!ok) {
      return;
    }
    try {
      const r = await request<{ taskId: string }>('/plugins/remove', { method: 'POST', body: { envId, names: [name] } });
      setSelected((prev) => prev.filter((n) => n !== name));
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleBatch = async (action: 'enable' | 'disable' | 'upgrade-compatible' | 'remove'): Promise<void> => {
    if (!canWrite || batchBusy) {
      return;
    }
    if (!selected.length) {
      showToast('请先勾选第三方插件', 'error');
      return;
    }
    if (action === 'remove') {
      const ok = await confirmAction({ title: '批量卸载插件', message: `确认卸载选中的 ${selected.length} 个插件？插件配置与私有数据默认保留。`, danger: true });
      if (!ok) {
        return;
      }
    }
    setBatchBusy(true);
    try {
      const r = await request<{ taskId: string }>('/plugins/batch', { method: 'POST', body: { envId, action, names: selected } });
      setSelected([]);
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBatchBusy(false);
    }
  };

  const handleSafeMode = async (mode: 'disable' | 'restore'): Promise<void> => {
    if (!canWrite || safeModeBusy) {
      return;
    }
    if (mode === 'disable') {
      const ok = await confirmAction({ title: '停用全部第三方插件', message: '将暂时从启用列表移除该环境全部第三方插件（保留插件包与配置），并重启该环境以恢复纯净状态。', danger: true });
      if (!ok) {
        return;
      }
    }
    setSafeModeBusy(true);
    try {
      const r = await request<{ count?: number }>('/plugins/safe-mode', { method: 'POST', body: { envId, mode } });
      showToast(mode === 'disable' ? `已停用 ${r.count || 0} 个第三方插件` : `已恢复 ${r.count || 0} 个插件选择`, 'success');
      await loadPlugins(envId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSafeModeBusy(false);
    }
  };

  const handleBatchInstall = async (): Promise<void> => {
    if (!canWrite || batchInstalling) {
      return;
    }
    const specs = batchText.split(/[\s,，]+/).map((s) => s.trim()).filter(Boolean);
    if (!specs.length) {
      showToast('请先填写要安装的插件清单', 'error');
      return;
    }
    setBatchInstalling(true);
    try {
      const r = await request<{ taskId: string }>('/plugins/install-batch', { method: 'POST', body: { envId, specs } });
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBatchInstalling(false);
    }
  };

  const thirdFiltered = plugins.filter((p) => {
    if (q && !p.name.toLowerCase().includes(q.toLowerCase())) {
      return false;
    }
    if (statusFilter === 'enabled') {
      return p.enabled;
    }
    if (statusFilter === 'disabled') {
      return !p.enabled;
    }
    if (statusFilter === 'incompatible') {
      return p.compat === 'incompatible';
    }
    if (statusFilter === 'exempted') {
      return p.compat === 'exempted';
    }
    return true;
  });
  const allFilteredSelected = thirdFiltered.length > 0 && thirdFiltered.every((p) => selected.includes(p.name));

  const toggleSelectAll = (checked: boolean): void => {
    if (checked) {
      setSelected((prev) => Array.from(new Set([...prev, ...thirdFiltered.map((p) => p.name)])));
    } else {
      setSelected((prev) => prev.filter((n) => !thirdFiltered.some((p) => p.name === n)));
    }
  };

  return (
    <>
      <Card
        title="插件管理"
        actions={<>
          <Select value={envId} disabled={!envs.length} onChange={(e) => setEnvId(e.target.value)}>
            {envs.map((e) => <option key={e.id} value={e.id}>{e.name} (DSH {e.dshVersion})</option>)}
          </Select>
          <Button size="sm" onClick={() => { void loadEnvs(); void loadPlugins(envId); }}>刷新</Button>
          <a href="/" target="_blank" rel="noopener" className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white">DSH 原生插件页</a>
        </>}
      >
        <p className="text-xs text-slate-500 mb-3">按环境维护插件版本、启用状态与兼容性；核心组件受保护，不可禁用。</p>
        {currentEnvMeta && envId !== (envs.find((e) => e.isCurrent)?.id || '') && <div className="mb-3 p-2.5 rounded-lg bg-blue-50 text-blue-800 text-xs">当前正在管理非激活环境的插件，操作仅写入该环境数据目录，不影响正在运行的 DSH。</div>}
        {activeData && activeData.initialized === false && <div className="mb-3 p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs">插件目录尚未初始化，部分信息可能不完整；请先启动该环境完成 profile 初始化后再管理插件。</div>}
        {!envs.length && <div className="mb-3 p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs">暂无可管理的运行环境，请先在「环境管理」中创建环境。</div>}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Input className="!w-72" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="输入插件包名或“包名@版本”" />
          <Button variant="primary" size="sm" disabled={!canWrite || installing} onClick={handleInstall}>{installing ? '提交中…' : '安装插件'}</Button>
          <Button size="sm" disabled={!canWrite || envs.length < 2} onClick={() => setSyncOpen(true)}>同步插件到其他环境</Button>
          <Button size="sm" disabled={!canWrite || safeModeBusy} onClick={() => handleSafeMode('disable')}>停用全部第三方插件</Button>
          <Button size="sm" disabled={!canWrite || safeModeBusy} onClick={() => handleSafeMode('restore')}>恢复停用前插件</Button>
        </div>
        <details className="mb-3 text-xs">
          <summary className="cursor-pointer text-blue-600">按清单批量安装（每行一个“包名@版本”，或空格分隔）</summary>
          <textarea rows={3} value={batchText} onChange={(e) => setBatchText(e.target.value)} placeholder="每行一个“包名@版本”" className="w-full mt-2 p-2 rounded-lg border border-slate-300 font-mono" />
          <div className="flex gap-2 mt-1.5">
            <Button size="sm" disabled={!canWrite} onClick={() => setBatchText((activeData?.defaultPlugins || []).join('\n'))}>填入镜像默认插件清单</Button>
            <Button size="sm" variant="primary" disabled={!canWrite || batchInstalling} onClick={handleBatchInstall}>{batchInstalling ? '提交中…' : '批量安装'}</Button>
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
          <Input className="!w-44" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索插件名称" />
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">全部状态</option><option value="enabled">已启用</option><option value="disabled">已禁用</option><option value="incompatible">不兼容</option><option value="exempted">已豁免</option>
          </Select>
          <span className="text-slate-400">|</span>
          <Button size="sm" disabled={!canWrite || batchBusy} onClick={() => handleBatch('enable')}>批量启用</Button>
          <Button size="sm" disabled={!canWrite || batchBusy} onClick={() => handleBatch('disable')}>批量禁用</Button>
          <Button size="sm" disabled={!canWrite || batchBusy} onClick={() => handleBatch('upgrade-compatible')}>升级到兼容版本</Button>
          <Button size="sm" variant="danger" disabled={!canWrite || batchBusy} onClick={() => handleBatch('remove')}>批量卸载</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line">
              <th className="py-2 px-2"><input type="checkbox" aria-label="全选插件" disabled={!canWrite || !thirdFiltered.length} checked={allFilteredSelected} onChange={(e) => toggleSelectAll(e.target.checked)} /></th>
              <th className="px-2">插件包名</th><th className="px-2">版本</th><th className="px-2">启用</th><th className="px-2">兼容状态</th><th className="px-2">操作</th>
            </tr></thead>
            <tbody>
              {pluginsLoading ? (
                <tr><td colSpan={6} className="py-4 text-center text-xs text-slate-400">{t('loading')}</td></tr>
              ) : !thirdFiltered.length ? (
                <tr><td colSpan={6} className="py-4 text-center text-xs text-slate-400">{plugins.length ? '没有符合筛选条件的插件' : '该环境暂无可管理的第三方插件'}</td></tr>
              ) : thirdFiltered.map((p) => {
                const toggleLocked = p.protected && p.enabled;
                return (
                  <tr key={p.name} className="border-b border-slate-100">
                    <td className="py-2 px-2"><input type="checkbox" disabled={!canWrite} checked={selected.includes(p.name)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.name] : selected.filter((x) => x !== p.name))} /></td>
                    <td className="px-2 font-mono text-xs font-medium">{p.name}</td>
                    <td className="px-2 font-mono text-xs">{p.version}</td>
                    <td className="px-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-blue-600 cursor-pointer"
                          checked={p.enabled}
                          disabled={!canWrite || toggling.includes(p.name) || toggleLocked}
                          title={toggleLocked ? '核心组件受保护，不可禁用' : undefined}
                          onChange={() => handleToggle(p)}
                        />
                        {!p.enabled && <Badge tone="gray">已禁用</Badge>}
                      </div>
                    </td>
                    <td className="px-2"><CompatBadge status={p.compat} /><div className="text-[11px] text-slate-400 max-w-52 truncate" title={p.requirement}>{p.requirement}</div></td>
                    <td className="px-2"><div className="flex flex-wrap gap-1.5"><Button size="sm" disabled={!canWrite} onClick={() => setVerTargetName(p.name)}>变更版本</Button><Button size="sm" disabled={!canWrite} onClick={() => setExTargetName(p.name)}>豁免</Button><Button size="sm" variant="danger" disabled={!canWrite} onClick={() => handleRemove(p.name)}>卸载</Button></div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="官方可选组件（随 DSH 自带，无需下载）">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500 border-b border-line"><th className="py-1.5">包名</th><th>版本</th><th>启用</th></tr></thead>
            <tbody>{(activeData?.optionals || []).map((o) => (
              <tr key={o.name} className="border-b border-slate-100">
                <td className="py-1.5 font-mono">{o.name}</td><td>{o.version}</td>
                <td>
                  <div className="flex items-center gap-1.5">
                    <input type="checkbox" className="w-4 h-4 accent-blue-600 cursor-pointer" checked={o.enabled} disabled={!canWrite || toggling.includes(o.name)} onChange={() => handleToggle({ ...o, kind: 'official-optional' })} />
                    {!o.enabled && <Badge tone="gray">已禁用</Badge>}
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>

      <Card title="核心保护组件（只读，不可禁用）">
        <div className="flex flex-wrap gap-1.5">{(activeData?.core || []).map((c) => <Badge key={c.name} tone="gray">🔒 {c.name}</Badge>)}</div>
      </Card>

      <PluginVersionDialog envId={envId} name={verTarget?.name || null} currentVersion={verTarget?.version || ''} onClose={() => setVerTargetName(null)} />
      <PluginExemptDialog envId={envId} item={exTarget} dshVersion={currentEnvMeta?.dshVersion || ''} onClose={() => setExTargetName(null)} onChanged={handleExemptChanged} />
      <PluginSyncDialog sourceEnv={syncOpen ? currentEnvMeta || null : null} envs={envs} onClose={() => setSyncOpen(false)} />
    </>
  );
}
