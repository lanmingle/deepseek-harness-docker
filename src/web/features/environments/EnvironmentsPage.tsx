// 独立「环境管理」菜单页：管理多套独立数据与插件的运行环境（CRUD、切换、克隆、升降级）
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { DshStateBadge } from '@/shared/components/ui/StatusBadge';
import { useI18n } from '@/shared/i18n';
import type { EnvInfo, ProgramInfo } from '@/shared/types';
import { formatBytes } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useSystemStore } from '@/stores/systemStore';
import { useTaskStore } from '@/stores/taskStore';

import { ChangeVersionDialog } from './ChangeVersionDialog';
import { CreateEnvDialog } from './CreateEnvDialog';
import { EditEnvDialog } from './EditEnvDialog';
import type { PreflightData } from './EnvShared';
import { ResetEnvDialog } from './ResetEnvDialog';

// procState/template 字段由后端环境视图返回，这里用交叉类型兼容共享类型补齐前后的声明形态
type EnvView = EnvInfo & { procState?: string; template?: string };

export function EnvironmentsPage() {
  const { t } = useI18n();
  const [envs, setEnvs] = useState<EnvView[]>([]);
  const [programs, setPrograms] = useState<ProgramInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [dialog, setDialog] = useState<{ type: 'create' | 'clone' | 'change' | 'edit' | 'reset'; env?: EnvView } | null>(null);
  const openTask = useTaskStore((s) => s.openTask);
  const refreshTick = useTaskStore((s) => s.refreshTick);
  const presetVersion = useSystemStore((s) => s.status?.presetVersion);

  const load = useCallback(async (): Promise<void> => {
    try {
      const [e, p] = await Promise.all([request<{ items: EnvView[] }>('/envs'), request<{ items: ProgramInfo[] }>('/dsh-versions')]);
      const list = e.items || [];
      setEnvs(list);
      setPrograms(p.items || []);
      // 列表刷新后清理已不存在的勾选项，避免对已删除环境执行批量操作
      setSelected((prev) => {
        const next = prev.filter((id) => list.some((item) => item.id === id));
        return next.length === prev.length ? prev : next;
      });
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load, refreshTick]);

  const markPending = (key: string, on: boolean): void => {
    setPending((prev) => (on ? (prev.includes(key) ? prev : [...prev, key]) : prev.filter((item) => item !== key)));
  };

  const isPending = (key: string): boolean => pending.includes(key);

  const handleSwitch = async (env: EnvView): Promise<void> => {
    const key = `switch:${env.id}`;
    if (isPending(key)) {
      return;
    }
    markPending(key, true);
    try {
      const pf = await request<PreflightData>('/envs/preflight', { method: 'POST', body: { source: 'env', sourceEnvId: env.id, targetDshVersion: env.dshVersion } });
      const incompatible = (pf.items || []).filter((x) => x.compat === 'incompatible');
      let disableIncompatible = false;
      if (incompatible.length > 0) {
        const ok = await confirmAction({
          title: '切换前插件兼容提示',
          message: `目标环境有 ${incompatible.length} 个插件声明与 ${env.dshVersion} 不兼容。确认后将从启用列表停用这些插件再启动（保留依赖与配置，可稍后重新启用）。`,
          danger: true,
        });
        if (!ok) {
          return;
        }
        disableIncompatible = true;
      }
      const r = await request<{ taskId: string }>(`/envs/${env.id}/switch`, { method: 'POST', body: { disableIncompatible } });
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      markPending(key, false);
    }
  };

  const handleDeleteOne = async (env: EnvView): Promise<void> => {
    const key = `delete:${env.id}`;
    if (isPending(key)) {
      return;
    }
    markPending(key, true);
    try {
      const ok = await confirmAction({ title: '删除运行环境', message: `确认删除环境「${env.name}」？数据会先移入备份库（可在「存储管理」恢复）。`, danger: true });
      if (!ok) {
        return;
      }
      const r = await request<{ ok: boolean; failed?: { target?: string; reason: string }[] }>(`/envs/${env.id}`, { method: 'DELETE' });
      // 后端业务失败仍可能返回 HTTP 200，需要检查 ok 字段并提示原因
      if (!r.ok) {
        showToast(r.failed?.[0]?.reason || '删除环境失败', 'error');
        return;
      }
      showToast('环境已删除并移入备份', 'success');
      setSelected((prev) => prev.filter((id) => id !== env.id));
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      markPending(key, false);
    }
  };

  const handleBatchDelete = async (): Promise<void> => {
    if (!selected.length) {
      showToast('请先勾选环境', 'error');
      return;
    }
    if (isPending('batch-delete')) {
      return;
    }
    markPending('batch-delete', true);
    try {
      const ok = await confirmAction({ title: '批量删除环境', message: `确认删除选中的 ${selected.length} 套环境？数据会移入备份库。`, danger: true });
      if (!ok) {
        return;
      }
      const r = await request<{ succeeded: string[]; failed: { target?: string; reason: string }[] }>('/envs/batch-delete', { method: 'POST', body: { ids: selected, backup: true } });
      const failed = r.failed || [];
      const failedReason = failed.length ? `（${failed.map((f) => f.reason).filter(Boolean).join('；') || '部分失败'}）` : '';
      showToast(`批量删除完成：成功 ${r.succeeded?.length || 0}，失败 ${failed.length}${failedReason}`, failed.length ? 'error' : 'success');
      setSelected([]);
      await load();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      markPending('batch-delete', false);
    }
  };

  const matchesFilter = (env: EnvView): boolean => {
    if (filter === 'running') {
      return env.running;
    }
    if (filter === 'stopped') {
      return !env.running && env.procState !== 'error';
    }
    if (filter === 'error') {
      return env.procState === 'error';
    }
    return true;
  };

  const canDeleteEnv = (env: EnvView): boolean => !env.running && !env.isCurrent && env.procState !== 'starting';

  const filtered = envs.filter((e) => {
    const matchQ = !q || e.name.includes(q) || e.dshVersion.includes(q) || (e.note || '').includes(q);
    return matchQ && matchesFilter(e);
  });
  const deletableFiltered = filtered.filter((e) => canDeleteEnv(e));
  const allDeletableSelected = deletableFiltered.length > 0 && deletableFiltered.every((e) => selected.includes(e.id));

  const toggleSelectAll = (checked: boolean): void => {
    if (checked) {
      setSelected((prev) => Array.from(new Set([...prev, ...deletableFiltered.map((e) => e.id)])));
    } else {
      setSelected((prev) => prev.filter((id) => !deletableFiltered.some((e) => e.id === id)));
    }
  };

  return (
    <>
      <Card
        title="环境管理"
        actions={<>
          <Button variant="primary" size="sm" onClick={() => setDialog({ type: 'create' })}>新建环境</Button>
          <Button variant="danger" size="sm" disabled={isPending('batch-delete')} onClick={handleBatchDelete}>批量删除</Button>
        </>}
      >
        <p className="text-xs text-slate-500 mb-3">每个运行环境拥有独立数据目录、插件组合与 DSH 版本绑定；同一时间仅运行当前激活环境。</p>
        <div className="mb-3 p-3 rounded-lg bg-blue-50 text-blue-800 text-xs">单实例模式：切换环境时先停止当前 DSH 进程组，再启动目标环境，确保同一时间仅运行一个 DSH 实例。</div>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Input className="!w-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索名称、版本或备注" />
          <Select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">全部状态</option><option value="running">运行中</option><option value="stopped">未运行</option><option value="error">异常</option>
          </Select>
          <Button size="sm" onClick={() => void load()}>刷新</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line">
              <th className="py-2 px-2">
                <input type="checkbox" aria-label="全选可删除环境" disabled={!deletableFiltered.length} checked={allDeletableSelected} onChange={(ev) => toggleSelectAll(ev.target.checked)} />
              </th>
              <th className="px-2">环境名称</th><th className="px-2">绑定版本</th><th className="px-2">状态</th><th className="px-2">数据占用</th><th className="px-2">工作目录</th><th className="px-2">操作</th>
            </tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="py-6 text-center text-xs text-slate-400">{t('loading')}</td></tr>
              ) : !filtered.length ? (
                <tr><td colSpan={7} className="py-6 text-center text-xs text-slate-400">{envs.length ? '没有符合条件的环境' : '暂无环境，可点击「新建环境」创建'}</td></tr>
              ) : filtered.map((e) => {
                const starting = e.procState === 'starting';
                const errored = e.procState === 'error';
                const canDelete = canDeleteEnv(e);
                const switchKey = `switch:${e.id}`;
                const deleteKey = `delete:${e.id}`;
                const rowBusy = isPending(switchKey) || isPending(deleteKey);
                return (
                  <tr key={e.id} className="border-b border-slate-100 align-middle">
                    <td className="py-2.5 px-2"><input type="checkbox" disabled={!canDelete} checked={selected.includes(e.id)} onChange={(ev) => setSelected(ev.target.checked ? [...selected, e.id] : selected.filter((x) => x !== e.id))} /></td>
                    <td className="px-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium">{e.name}</span>
                        {e.isCurrent && <Badge tone="green">当前环境</Badge>}
                        {Boolean(presetVersion) && e.dshVersion === presetVersion && <Badge tone="blue">预装</Badge>}
                        {e.template === 'official' && <Badge tone="gray">官方空白模板</Badge>}
                      </div>
                      <div className="text-xs text-slate-400">{e.id}{e.note ? ` · ${e.note}` : ''}</div>
                    </td>
                    <td className="px-2"><Badge tone="blue">{e.dshVersion || '-'}</Badge></td>
                    <td className="px-2">
                      {!e.dirExists ? <Badge tone="red">数据缺失</Badge>
                        : errored ? <Badge tone="red">异常</Badge>
                        : e.running ? <DshStateBadge state={e.httpReady ? 'running' : 'starting'} httpReady={e.httpReady} />
                        : starting ? <Badge tone="yellow">启动中…</Badge>
                        : <Badge tone="gray">已停止</Badge>}
                    </td>
                    <td className="px-2 text-xs">{formatBytes(e.size)}</td>
                    <td className="px-2 text-xs font-mono">{e.workDir}</td>
                    <td className="px-2">
                      <div className="flex flex-wrap gap-1.5 py-1">
                        <Button size="sm" variant="primary" disabled={e.running || starting || rowBusy} onClick={() => handleSwitch(e)}>{isPending(switchKey) ? '切换中…' : '切换'}</Button>
                        <Button size="sm" disabled={starting || rowBusy} onClick={() => setDialog({ type: 'change', env: e })}>变更版本</Button>
                        <Button size="sm" disabled={rowBusy} onClick={() => setDialog({ type: 'clone', env: e })}>克隆</Button>
                        <Button size="sm" disabled={rowBusy} onClick={() => setDialog({ type: 'edit', env: e })}>编辑</Button>
                        <Button size="sm" disabled={e.running || starting || rowBusy} onClick={() => setDialog({ type: 'reset', env: e })}>重置</Button>
                        <Button size="sm" variant="danger" disabled={!canDelete || rowBusy} onClick={() => handleDeleteOne(e)}>{isPending(deleteKey) ? '删除中…' : '删除'}</Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <CreateEnvDialog
        open={dialog?.type === 'create' || dialog?.type === 'clone'}
        onClose={() => setDialog(null)}
        programs={programs}
        envs={envs}
        cloneFromId={dialog?.type === 'clone' ? dialog.env?.id : null}
        presetVersion={presetVersion}
      />
      <ChangeVersionDialog env={dialog?.type === 'change' ? dialog.env || null : null} onClose={() => setDialog(null)} programs={programs} />
      <EditEnvDialog env={dialog?.type === 'edit' ? dialog.env || null : null} onClose={() => setDialog(null)} onSaved={load} />
      <ResetEnvDialog env={dialog?.type === 'reset' ? dialog.env || null : null} envs={envs} onClose={() => setDialog(null)} />
    </>
  );
}
