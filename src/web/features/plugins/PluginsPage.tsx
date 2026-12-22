// 独立「插件管理」菜单页：按环境管理第三方插件与官方可选 bundle（CRUD、升降、批量、豁免、安全模式）
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { CompatBadge } from '@/shared/components/ui/StatusBadge';
import type { EnvInfo, PluginItem, PluginsPayload } from '@/shared/types';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { PluginExemptDialog } from './PluginExemptDialog';
import { PluginSyncDialog } from './PluginSyncDialog';
import { PluginVersionDialog } from './PluginVersionDialog';

/** 渲染 PluginsPage 对应的 React 界面组件。
 */
export function PluginsPage() {
  // 待处理的值，供后续处理使用
  const [envs, setEnvs] = useState<EnvInfo[]>([]);
  // 待处理的值，供后续处理使用
  const [envId, setEnvId] = useState('');
  // 待处理的值，供后续处理使用
  const [data, setData] = useState<PluginsPayload | null>(null);
  // 待处理的值，供后续处理使用
  const [q, setQ] = useState('');
  // 待处理的值，供后续处理使用
  const [statusFilter, setStatusFilter] = useState('all');
  // 待处理的值，供后续处理使用
  const [spec, setSpec] = useState('');
  // 待处理的值，供后续处理使用
  const [batchText, setBatchText] = useState('');
  // 待处理的值，供后续处理使用
  const [selected, setSelected] = useState<string[]>([]);
  // 待处理的值，供后续处理使用
  const [verTarget, setVerTarget] = useState<PluginItem | null>(null);
  // 待处理的值，供后续处理使用
  const [exTarget, setExTarget] = useState<PluginItem | null>(null);
  // 待处理的值，供后续处理使用
  const [syncOpen, setSyncOpen] = useState(false);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);
  // 局部变量 refreshTick 用于当前步骤处理
  const refreshTick = useTaskStore((s) => s.refreshTick);

  // 局部变量 load 用于当前步骤处理
  const load = useCallback(async (): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 e 用于当前步骤处理
      const e = await request<{ items: EnvInfo[] }>('/envs');
      // 列表数据集合，供后续处理使用
      const list = e.items || [];
      /** setEnvs 字段配置 */
      setEnvs(list);
      // 局部变量 currentId 用于当前步骤处理
      const currentId = envId && list.some((x) => x.id === envId) ? envId : (list.find((x) => x.isCurrent)?.id || list[0]?.id || '');
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (currentId) {
        /** setEnvId 字段配置 */
        setEnvId(currentId);
        // 目标路径或参数对象，供后续处理使用
        const p = await request<PluginsPayload>(`/plugins?envId=${encodeURIComponent(currentId)}`);
        /** setData 字段配置 */
        setData(p);
      }
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (err: unknown) {
      /** showToast 字段配置 */
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [envId]);

  /** useEffect 字段配置 */
  useEffect(() => { void load(); }, [load, refreshTick]);

  // 局部变量 currentEnvMeta 用于当前步骤处理
  const currentEnvMeta = envs.find((e) => e.id === envId);

  /** handleInstall 处理逻辑。
   * @returns 处理结果
   */
  const handleInstall = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!spec.trim()) { showToast('请输入插件包名或 包@版本', 'error'); return; }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      // 局部变量 saveExact 用于当前步骤处理
      const saveExact = !spec.includes('@', spec.startsWith('@') ? 1 : 0);
      // 局部变量 r 用于当前步骤处理
      const r = await request<{ taskId: string }>('/plugins/install', { method: 'POST', body: { envId, spec: spec.trim(), saveExact } });
      /** openTask 字段配置 */
      openTask(r.taskId, { envId, spec: spec.trim(), saveExact });
      /** setSpec 字段配置 */
      setSpec('');
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleToggle 处理逻辑。
   * @param item item 入参
   * @returns 处理结果
   */
  const handleToggle = async (item: PluginItem): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 r 用于当前步骤处理
      const r = await request<{ rejected?: string[]; restartRequired?: boolean }>('/plugins/toggle', { method: 'POST', body: { envId, changes: [{ name: item.name, enabled: !item.enabled, kind: item.kind }] } });
      // 被核心保护拒绝时提示失败，不显示成功
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (r.rejected?.includes(item.name)) {
        /** showToast 字段配置 */
        showToast(`${item.name} 受核心保护，不可禁用`, 'error');
        return;
      }
      /** showToast 字段配置 */
      showToast(`${item.name} 已${item.enabled ? '禁用' : '启用'}${r.restartRequired ? '（重启对应环境后完全生效）' : ''}`);
      await load();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleRemove 处理逻辑。
   * @param name 名称标识
   * @returns 处理结果
   */
  const handleRemove = async (name: string): Promise<void> => {
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '卸载插件', message: `确认卸载插件 ${name}？插件配置与私有数据默认保留。`, danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 调用返回的结果对象，供后续处理使用
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 r 用于当前步骤处理
      const r = await request<{ taskId: string }>('/plugins/remove', { method: 'POST', body: { envId, names: [name] } });
      /** openTask 字段配置 */
      openTask(r.taskId);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleBatch 处理逻辑。
   * @param action action 入参
   * @returns 处理结果
   */
  const handleBatch = async (action: string): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!selected.length) { showToast('请先勾选第三方插件', 'error'); return; }
    // 调用返回的结果对象，供后续处理使用
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 r 用于当前步骤处理
      const r = await request<{ taskId: string }>('/plugins/batch', { method: 'POST', body: { envId, action, names: selected } });
      /** setSelected 字段配置 */
      setSelected([]);
      /** openTask 字段配置 */
      openTask(r.taskId);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleSafeMode 处理逻辑。
   * @param mode 操作执行模式
   * @returns 处理结果
   */
  const handleSafeMode = async (mode: 'disable' | 'restore'): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (mode === 'disable') {
      // 局部变量 ok 用于当前步骤处理
      const ok = await confirmAction({ title: '停用全部第三方插件', message: '将暂时移出该环境全部第三方插件（保留插件包与配置），并重启该环境以恢复纯净状态。', danger: true });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!ok) {
        return;
      }
    }
    // 调用返回的结果对象，供后续处理使用
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 r 用于当前步骤处理
      const r = await request<{ count?: number }>('/plugins/safe-mode', { method: 'POST', body: { envId, mode } });
      /** showToast 字段配置 */
      showToast(mode === 'disable' ? `已停用 ${r.count || 0} 个第三方插件` : `已恢复 ${r.count || 0} 个插件选择`, 'success');
      await load();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  // 局部变量 thirdFiltered 用于当前步骤处理
  const thirdFiltered = (data?.plugins || []).filter((p) => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (q && !p.name.toLowerCase().includes(q.toLowerCase())) {
      return false;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (statusFilter === 'enabled') {
      return p.enabled;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (statusFilter === 'disabled') {
      return !p.enabled;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (statusFilter === 'incompatible') {
      return p.compat === 'incompatible';
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (statusFilter === 'exempted') {
      return p.compat === 'exempted';
    }
    return true;
  });

  /** return  字段配置 */
  return (
    <>
      <Card
        title="插件管理"
        actions={<>
          <Select value={envId} onChange={(e) => { setEnvId(e.target.value); setSelected([]); }}>
            {envs.map((e) => <option key={e.id} value={e.id}>{e.name} (DSH {e.dshVersion})</option>)}
          </Select>
          <Button size="sm" onClick={() => void load()}>刷新</Button>
          <a href="/" target="_blank" rel="noopener" className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white">DSH 原生插件页</a>
        </>}
      >
        <p className="text-xs text-slate-500 mb-3">按环境维护插件版本、启用状态与兼容性；核心组件受保护，不可禁用。</p>
        {currentEnvMeta && envId !== (envs.find((e) => e.isCurrent)?.id || '') && <div className="mb-3 p-2.5 rounded-lg bg-blue-50 text-blue-800 text-xs">当前正在管理非激活环境的插件，操作仅写入该环境数据目录，不影响正在运行的 DSH。</div>}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Input className="!w-72" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="输入插件包名或“包名@版本”" />
          <Button variant="primary" size="sm" onClick={handleInstall}>安装插件</Button>
          <Button size="sm" onClick={() => setSyncOpen(true)}>同步插件到其他环境</Button>
          <Button size="sm" onClick={() => handleSafeMode('disable')}>停用全部第三方插件</Button>
          <Button size="sm" onClick={() => handleSafeMode('restore')}>恢复停用前插件</Button>
        </div>
        <details className="mb-3 text-xs">
          <summary className="cursor-pointer text-blue-600">按清单批量安装（每行一个“包名@版本”，或空格分隔）</summary>
          <textarea rows={3} value={batchText} onChange={(e) => setBatchText(e.target.value)} placeholder="每行一个“包名@版本”" className="w-full mt-2 p-2 rounded-lg border border-slate-300 font-mono" />
          <div className="flex gap-2 mt-1.5">
            <Button size="sm" onClick={() => setBatchText((data?.defaultPlugins || []).join('\n'))}>填入镜像默认插件清单</Button>
            <Button size="sm" variant="primary" onClick={async () => {
              // 局部变量 specs 用于当前步骤处理
              const specs = batchText.split(/[\s,，]+/).map((s) => s.trim()).filter(Boolean);
              // 条件满足时执行对应分支处理
              // 控制分支处理说明
              /** if  字段配置 */
              if (!specs.length) {
                return;
              }
              // 尝试执行下方操作，异常时交由捕获块处理
              try {
                // 局部变量 r 用于当前步骤处理
                const r = await request<{ taskId: string }>('/plugins/install-batch', { method: 'POST', body: { envId, specs } });
                /** openTask 字段配置 */
                openTask(r.taskId);
              // 捕获上方操作抛出的异常并执行恢复或错误处理
              } catch (e: unknown) {
                /** showToast 字段配置 */
                showToast(e instanceof Error ? e.message : String(e), 'error');
              }
            }}>批量安装</Button>
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
          <Input className="!w-44" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索插件名称" />
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">全部状态</option><option value="enabled">已启用</option><option value="disabled">已禁用</option><option value="incompatible">不兼容</option><option value="exempted">已豁免</option>
          </Select>
          <span className="text-slate-400">|</span>
          <Button size="sm" onClick={() => handleBatch('enable')}>批量启用</Button>
          <Button size="sm" onClick={() => handleBatch('disable')}>批量禁用</Button>
          <Button size="sm" onClick={() => handleBatch('upgrade-compatible')}>升级到兼容版本</Button>
          <Button size="sm" variant="danger" onClick={() => handleBatch('remove')}>批量卸载</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line"><th className="py-2 px-2"></th><th className="px-2">插件包名</th><th className="px-2">版本</th><th className="px-2">启用</th><th className="px-2">兼容状态</th><th className="px-2">操作</th></tr></thead>
            <tbody>
              {thirdFiltered.map((p) => (
                <tr key={p.name} className="border-b border-slate-100">
                  <td className="py-2 px-2"><input type="checkbox" checked={selected.includes(p.name)} onChange={(e) => setSelected(e.target.checked ? [...selected, p.name] : selected.filter((x) => x !== p.name))} /></td>
                  <td className="px-2 font-mono text-xs font-medium">{p.name}</td>
                  <td className="px-2 font-mono text-xs">{p.version}</td>
                  <td className="px-2"><input type="checkbox" className="w-4 h-4 accent-blue-600 cursor-pointer" checked={p.enabled} onChange={() => handleToggle(p)} /></td>
                  <td className="px-2"><CompatBadge status={p.compat} /><div className="text-[11px] text-slate-400 max-w-52 truncate" title={p.requirement}>{p.requirement}</div></td>
                  <td className="px-2"><div className="flex flex-wrap gap-1.5"><Button size="sm" onClick={() => setVerTarget(p)}>变更版本</Button><Button size="sm" onClick={() => setExTarget(p)}>豁免</Button><Button size="sm" variant="danger" onClick={() => handleRemove(p.name)}>卸载</Button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="官方可选组件（随 DSH 自带，无需下载）">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500 border-b border-line"><th className="py-1.5">包名</th><th>版本</th><th>启用</th></tr></thead>
            <tbody>{(data?.optionals || []).map((o) => (
              <tr key={o.name} className="border-b border-slate-100">
                <td className="py-1.5 font-mono">{o.name}</td><td>{o.version}</td>
                <td><input type="checkbox" className="w-4 h-4 accent-blue-600 cursor-pointer" checked={o.enabled} onChange={() => handleToggle({ ...o, kind: 'official-optional' })} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Card>

      <Card title="核心保护组件（只读，不可禁用）">
        <div className="flex flex-wrap gap-1.5">{(data?.core || []).map((c) => <Badge key={c.name} tone="gray">🔒 {c.name}</Badge>)}</div>
      </Card>

      <PluginVersionDialog envId={envId} name={verTarget?.name || null} currentVersion={verTarget?.version || ''} onClose={() => setVerTarget(null)} />
      <PluginExemptDialog envId={envId} item={exTarget} dshVersion={currentEnvMeta?.dshVersion || ''} onClose={() => setExTarget(null)} onChanged={load} />
      <PluginSyncDialog sourceEnv={syncOpen ? currentEnvMeta || null : null} envs={envs} onClose={() => setSyncOpen(false)} />
    </>
  );
}
