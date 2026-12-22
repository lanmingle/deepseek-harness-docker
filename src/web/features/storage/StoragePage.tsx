// 独立「存储管理」菜单页：展示磁盘与各数据目录占用明细、管理备份恢复与备份清理（垃圾清理由设置页承担）
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { useI18n } from '@/shared/i18n';
import type { BackupItem, StorageOverview } from '@/shared/types';
import { formatBytes, formatTime } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

/** 渲染 StoragePage 对应的 React 界面组件。
 */
export function StoragePage() {
  // 待处理的值，供后续处理使用
  const [ov, setOv] = useState<StorageOverview | null>(null);
  // 待处理的值，供后续处理使用
  const [backups, setBackups] = useState<BackupItem[]>([]);
  // 待处理的值，供后续处理使用
  const [restoreTarget, setRestoreTarget] = useState<BackupItem | null>(null);
  // 待处理的值，供后续处理使用
  const [newEnvName, setNewEnvName] = useState('');
  // 待处理的值，供后续处理使用
  const { lang } = useI18n();
  // 局部变量 refreshTick 用于当前步骤处理
  const refreshTick = useTaskStore((s) => s.refreshTick);

  // 局部变量 load 用于当前步骤处理
  const load = useCallback(async (): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 待处理的值，供后续处理使用
      const [o, b] = await Promise.all([request<StorageOverview>('/storage/overview'), request<{ items: BackupItem[] }>('/backups')]);
      /** setOv 字段配置 */
      setOv(o);
      /** setBackups 字段配置 */
      setBackups(b.items || []);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, []);

  /** useEffect 字段配置 */
  useEffect(() => { void load(); }, [load, refreshTick]);

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!ov) {
    return <Card>加载中…</Card>;
  }

  // 局部变量 pct 用于当前步骤处理
  const pct = ov.disk.total > 0 ? Math.min(100, Math.round((ov.disk.used / ov.disk.total) * 100)) : 0;

  /** handleOpenRestore 处理逻辑。
   * @param b b 入参
   */
  const handleOpenRestore = (b: BackupItem): void => {
    /** setRestoreTarget 字段配置 */
    setRestoreTarget(b);
    /** setNewEnvName 字段配置 */
    setNewEnvName(`${b.envName}-恢复`);
  };

  /** handleRestore 处理逻辑。
   * @returns 处理结果
   */
  const handleRestore = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!restoreTarget) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      await request(`/backups/${encodeURIComponent(restoreTarget.dirName)}/restore`, { method: 'POST', body: { name: newEnvName } });
      /** showToast 字段配置 */
      showToast('已从备份恢复为新环境，可在「环境管理」中切换', 'success');
      /** setRestoreTarget 字段配置 */
      setRestoreTarget(null);
      await load();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleDeleteBackup 处理逻辑。
   * @param dirName dirName 入参
   * @returns 处理结果
   */
  const handleDeleteBackup = async (dirName: string): Promise<void> => {
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '删除备份', message: `确认永久删除备份 ${dirName}？此操作不可恢复。`, danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      await request(`/backups/${encodeURIComponent(dirName)}`, { method: 'DELETE' });
      await load();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <>
      <Card title="存储管理" actions={<Button size="sm" onClick={() => void load()}>刷新</Button>}>
        {ov.disk.freeRatio < 0.1 && <div className="mb-3 p-2.5 rounded-lg bg-red-50 text-red-700 text-xs">磁盘剩余空间低于 10%，请前往「系统设置 → 数据清理」释放空间。</div>}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
          <div className="p-3 rounded-lg border border-line"><div className="text-xs text-slate-500">数据卷总容量</div><div className="text-lg font-semibold">{formatBytes(ov.disk.total)}</div></div>
          <div className="p-3 rounded-lg border border-line"><div className="text-xs text-slate-500">已使用（{pct}%）</div><div className="text-lg font-semibold">{formatBytes(ov.disk.used)}</div></div>
          <div className="p-3 rounded-lg border border-line"><div className="text-xs text-slate-500">剩余可用</div><div className="text-lg font-semibold">{formatBytes(ov.disk.avail)}</div></div>
          <div className="p-3 rounded-lg border border-line"><div className="text-xs text-slate-500">备份数量与占用</div><div className="text-lg font-semibold">{ov.backups.count} / {formatBytes(ov.backups.size)}</div></div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b border-line"><th className="py-2">环境数据目录</th><th>总占用</th><th>插件目录</th><th>配置与数据</th></tr></thead>
              <tbody>{ov.envs.map((e) => <tr key={e.id} className="border-b border-slate-100"><td className="py-2">{e.name}</td><td>{formatBytes(e.size)}</td><td>{formatBytes(e.pluginDirSize)}</td><td>{formatBytes(e.otherSize)}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b border-line"><th className="py-2">程序与缓存目录</th><th>大小</th></tr></thead>
              <tbody>
                {ov.programs.map((p) => <tr key={p.dirName} className="border-b border-slate-100"><td className="py-2 font-mono text-xs">/usr/local/opt/dsh/{p.dirName}</td><td>{formatBytes(p.size)}</td></tr>)}
                <tr className="border-b border-slate-100"><td className="py-2 font-mono text-xs">{ov.pnpmStore.path}</td><td>{formatBytes(ov.pnpmStore.size)}</td></tr>
                <tr><td className="py-2 font-mono text-xs">{ov.log.path}</td><td>{formatBytes(ov.log.size)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      <Card title="备份管理">
        <p className="text-xs text-slate-500 mb-3">删除或重置环境时自动生成备份，可恢复为新的运行环境。</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 bg-slate-50 border-b border-line"><th className="py-2 px-2">原环境名</th><th>版本</th><th>时间</th><th>原因</th><th>大小</th><th>操作</th></tr></thead>
            <tbody>
              {backups.map((b) => (
                <tr key={b.dirName} className="border-b border-slate-100">
                  <td className="py-2 px-2 font-medium">{b.envName}</td><td className="text-xs">{b.dshVersion}</td><td className="text-xs">{formatTime(b.createdAt, lang)}</td><td className="text-xs text-slate-500">{b.reason}</td><td className="text-xs">{formatBytes(b.size)}</td>
                  <td><div className="flex gap-1.5"><Button size="sm" variant="primary" onClick={() => handleOpenRestore(b)}>恢复为新环境</Button><Button size="sm" variant="danger" onClick={() => handleDeleteBackup(b.dirName)}>删除</Button></div></td>
                </tr>
              ))}
              {!backups.length && <tr><td colSpan={6} className="py-4 text-center text-xs text-slate-400">暂无备份</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={Boolean(restoreTarget)} title="从备份恢复环境" onClose={() => setRestoreTarget(null)}
        footer={<ModalFooter onCancel={() => setRestoreTarget(null)} onConfirm={handleRestore} confirmText="恢复" />}>
        <label className="block text-xs font-medium mb-1">新环境名称</label>
        <Input value={newEnvName} onChange={(e) => setNewEnvName(e.target.value)} />
        <p className="text-xs text-slate-500 mt-2">恢复操作不会覆盖现有环境，新环境默认为未运行状态，可在「环境管理」中切换。</p>
      </Modal>
    </>
  );
}
