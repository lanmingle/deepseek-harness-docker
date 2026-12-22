// 独立「环境管理」菜单页：管理多套独立数据与插件的运行环境（CRUD、切换、克隆、升降级）
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { DshStateBadge } from '@/shared/components/ui/StatusBadge';
import type { EnvInfo, ProgramInfo } from '@/shared/types';
import { formatBytes } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useSystemStore } from '@/stores/systemStore';
import { useTaskStore } from '@/stores/taskStore';

import { ChangeVersionDialog } from './ChangeVersionDialog';
import { CreateEnvDialog } from './CreateEnvDialog';
import { EditEnvDialog } from './EditEnvDialog';
import { ResetEnvDialog } from './ResetEnvDialog';

// 配置对象字段项
interface PreflightItem {
  // 配置对象字段项
  /** name 字段说明 */
  name: string;
  // 配置对象字段项
  /** compat 字段说明 */
  compat: string;
}

/** 渲染 EnvironmentsPage 对应的 React 界面组件。
 */
export function EnvironmentsPage() {
  // 待处理的值，供后续处理使用
  const [envs, setEnvs] = useState<EnvInfo[]>([]);
  // 待处理的值，供后续处理使用
  const [programs, setPrograms] = useState<ProgramInfo[]>([]);
  // 待处理的值，供后续处理使用
  const [q, setQ] = useState('');
  // 待处理的值，供后续处理使用
  const [filter, setFilter] = useState('all');
  // 待处理的值，供后续处理使用
  const [selected, setSelected] = useState<string[]>([]);
  // 待处理的值，供后续处理使用
  const [dialog, setDialog] = useState<{ type: 'create' | 'clone' | 'change' | 'edit' | 'reset'; env?: EnvInfo } | null>(null);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);
  // 局部变量 refreshTick 用于当前步骤处理
  const refreshTick = useTaskStore((s) => s.refreshTick);
  // 局部变量 presetVersion 用于当前步骤处理
  const presetVersion = useSystemStore((s) => s.status?.presetVersion);

  // 局部变量 load 用于当前步骤处理
  const load = useCallback(async (): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 待处理的值，供后续处理使用
      const [e, p] = await Promise.all([request<{ items: EnvInfo[] }>('/envs'), request<{ items: ProgramInfo[] }>('/dsh-versions')]);
      /** setEnvs 字段配置 */
      setEnvs(e.items || []);
      /** setPrograms 字段配置 */
      setPrograms(p.items || []);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (err: unknown) {
      /** showToast 字段配置 */
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  }, []);

  /** useEffect 字段配置 */
  useEffect(() => { void load(); }, [load, refreshTick]);

  /** handleSwitch 处理逻辑。
   * @param env env 入参
   * @returns 处理结果
   */
  const handleSwitch = async (env: EnvInfo): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 pf 用于当前步骤处理
      const pf = await request<{ items: PreflightItem[] }>('/envs/preflight', { method: 'POST', body: { sourceEnvId: env.id, targetDshVersion: env.dshVersion } });
      // 局部变量 incompatible 用于当前步骤处理
      const incompatible = (pf.items || []).filter((x) => x.compat === 'incompatible');
      // 局部变量 disableIncompatible 用于当前步骤处理
      let disableIncompatible = false;
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (incompatible.length > 0) {
        // 局部变量 ok 用于当前步骤处理
        const ok = await confirmAction({
          // 配置对象字段项
          /** title 字段配置 */
          title: '切换前插件兼容提示',
          // 配置对象字段项
          /** message 字段配置 */
          message: `目标环境有 ${incompatible.length} 个插件声明与 ${env.dshVersion} 不兼容。确认后将暂时停用这些插件再启动（保留依赖与配置）。`,
        });
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!ok) {
          return;
        }
        disableIncompatible = true;
      }
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ taskId: string }>(`/envs/${env.id}/switch`, { method: 'POST', body: { disableIncompatible } });
      /** openTask 字段配置 */
      openTask(r.taskId);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleDeleteOne 处理逻辑。
   * @param env env 入参
   * @returns 处理结果
   */
  const handleDeleteOne = async (env: EnvInfo): Promise<void> => {
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '删除运行环境', message: `确认删除环境「${env.name}」？数据会先移入备份库（可在「存储管理」恢复）。`, danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 局部变量 r 用于当前步骤处理
      const r = await request<{ ok: boolean; failed?: { reason: string }[] }>(`/envs/${env.id}`, { method: 'DELETE' });
      // 后端业务失败仍返回 HTTP 200，需要检查 ok 字段并提示原因
      // 控制分支处理说明
      /** if  字段配置 */
      if (!r.ok) {
        /** showToast 字段配置 */
        showToast(r.failed?.[0]?.reason || '删除环境失败', 'error');
        return;
      }
      /** showToast 字段配置 */
      showToast('环境已删除并移入备份', 'success');
      await load();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (err: unknown) {
      /** showToast 字段配置 */
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  /** handleBatchDelete 处理逻辑。
   * @returns 处理结果
   */
  const handleBatchDelete = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!selected.length) { showToast('请先勾选环境', 'error'); return; }
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '批量删除环境', message: `确认删除选中的 ${selected.length} 套环境？数据会移入备份库。`, danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ succeeded: string[]; failed: { reason: string }[] }>('/envs/batch-delete', { method: 'POST', body: { ids: selected, backup: true } });
      /** showToast 字段配置 */
      showToast(`批量删除完成：成功 ${r.succeeded.length}，失败 ${r.failed.length}`, r.failed.length ? 'error' : 'success');
      /** setSelected 字段配置 */
      setSelected([]);
      await load();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (err: unknown) {
      /** showToast 字段配置 */
      showToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  // 局部变量 filtered 用于当前步骤处理
  const filtered = envs.filter((e) => {
    // 局部变量 matchQ 用于当前步骤处理
    const matchQ = !q || e.name.includes(q) || e.dshVersion.includes(q) || (e.note || '').includes(q);
    // 局部变量 matchF 用于当前步骤处理
    const matchF = filter === 'all' || (filter === 'running' && e.running) || (filter === 'stopped' && !e.running);
    return matchQ && matchF;
  });

  /** return  字段配置 */
  return (
    <>
      <Card
        title="环境管理"
        actions={<>
          <Button variant="primary" size="sm" onClick={() => setDialog({ type: 'create' })}>新建环境</Button>
          <Button variant="danger" size="sm" onClick={handleBatchDelete}>批量删除</Button>
        </>}
      >
        <p className="text-xs text-slate-500 mb-3">每个运行环境拥有独立数据目录、插件组合与 DSH 版本绑定；同一时间仅运行当前激活环境。</p>
        <div className="mb-3 p-3 rounded-lg bg-blue-50 text-blue-800 text-xs">单实例模式：切换环境时先停止当前 DSH 进程组，再启动目标环境，确保同一时间仅运行一个 DSH 实例。</div>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Input className="!w-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索名称、版本或备注" />
          <Select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">全部状态</option><option value="running">运行中</option><option value="stopped">未运行</option>
          </Select>
          <Button size="sm" onClick={() => void load()}>刷新</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line">
              <th className="py-2 px-2"></th><th className="px-2">环境名称</th><th className="px-2">绑定版本</th><th className="px-2">状态</th><th className="px-2">数据占用</th><th className="px-2">工作目录</th><th className="px-2">操作</th>
            </tr></thead>
            <tbody>
              {filtered.map((e) => {
                // 局部变量 canDelete 用于当前步骤处理
                const canDelete = !e.running && !e.isCurrent;
                /** return  字段配置 */
                return (
                  <tr key={e.id} className="border-b border-slate-100 align-middle">
                    <td className="py-2.5 px-2"><input type="checkbox" disabled={!canDelete} checked={selected.includes(e.id)} onChange={(ev) => setSelected(ev.target.checked ? [...selected, e.id] : selected.filter((x) => x !== e.id))} /></td>
                    <td className="px-2"><div className="font-medium">{e.name}</div><div className="text-xs text-slate-400">{e.id}{e.note ? ` · ${e.note}` : ''}</div></td>
                    <td className="px-2"><Badge tone="blue">{e.dshVersion || '-'}</Badge></td>
                    <td className="px-2">{e.dirExists ? (e.running ? <DshStateBadge state={e.httpReady ? 'running' : 'starting'} httpReady={e.httpReady} /> : <Badge tone="gray">已停止</Badge>) : <Badge tone="red">数据缺失</Badge>}</td>
                    <td className="px-2 text-xs">{formatBytes(e.size)}</td>
                    <td className="px-2 text-xs font-mono">{e.workDir}</td>
                    <td className="px-2">
                      <div className="flex flex-wrap gap-1.5 py-1">
                        <Button size="sm" variant="primary" disabled={e.running} onClick={() => handleSwitch(e)}>切换</Button>
                        <Button size="sm" onClick={() => setDialog({ type: 'change', env: e })}>变更版本</Button>
                        <Button size="sm" onClick={() => setDialog({ type: 'clone', env: e })}>克隆</Button>
                        <Button size="sm" onClick={() => setDialog({ type: 'edit', env: e })}>编辑</Button>
                        <Button size="sm" disabled={e.running} onClick={() => setDialog({ type: 'reset', env: e })}>重置</Button>
                        <Button size="sm" variant="danger" disabled={!canDelete} onClick={() => handleDeleteOne(e)}>删除</Button>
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
