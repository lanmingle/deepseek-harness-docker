// 跨环境插件清单同步弹窗：预览变更后执行合并或完全一致同步
import { useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

// 配置对象字段项
interface PlanRow {
  // 配置对象字段项
  /** name 字段说明 */
  name: string;
  // 配置对象字段项
  /** action 字段说明 */
  action: string;
  // 配置对象字段项
  /** from 字段说明 */
  from?: string | null;
  // 配置对象字段项
  /** to 字段说明 */
  to?: string | null;
}

// 配置对象字段项
interface PluginSyncDialogProps {
  // 配置对象字段项
  /** sourceEnv 字段说明 */
  sourceEnv: { id: string; name: string; dshVersion: string } | null;
  // 配置对象字段项
  /** envs 字段说明 */
  envs: EnvInfo[];
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
}

/** 渲染 PluginSyncDialog 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function PluginSyncDialog(props: PluginSyncDialogProps) {
  // 待处理的值，供后续处理使用
  const { sourceEnv, envs, onClose } = props;
  // 局部变量 others 用于当前步骤处理
  const others = sourceEnv ? envs.filter((e) => e.id !== sourceEnv.id) : [];
  // 待处理的值，供后续处理使用
  const [targetEnvId, setTargetEnvId] = useState('');
  // 待处理的值，供后续处理使用
  const [mode, setMode] = useState<'merge' | 'exact'>('merge');
  // 待处理的值，供后续处理使用
  const [onIncompat, setOnIncompat] = useState<'best' | 'skip'>('best');
  // 待处理的值，供后续处理使用
  const [plan, setPlan] = useState<PlanRow[]>([]);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!sourceEnv) {
    return null;
  }
  // 局部变量 effectiveTarget 用于当前步骤处理
  const effectiveTarget = others.some((o) => o.id === targetEnvId) ? targetEnvId : (others[0]?.id || '');

  /** handlePreview 处理逻辑。
   * @returns 处理结果
   */
  const handlePreview = async (): Promise<void> => {
    // 调用返回的结果对象，供后续处理使用
    const r = await request<{ plan: PlanRow[] }>('/plugins/sync', { method: 'POST', body: { sourceEnvId: sourceEnv.id, targetEnvId: effectiveTarget, mode, onIncompat, dryRun: true } });
    /** setPlan 字段配置 */
    setPlan(r.plan || []);
  };

  /** handleExecute 处理逻辑。
   * @returns 处理结果
   */
  const handleExecute = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!effectiveTarget) { showToast('暂无可同步的目标环境', 'error'); return; }
    // 调用返回的结果对象，供后续处理使用
    const r = await request<{ taskId: string }>('/plugins/sync', { method: 'POST', body: { sourceEnvId: sourceEnv.id, targetEnvId: effectiveTarget, mode, onIncompat, dryRun: false } });
    /** onClose 字段配置 */
    onClose();
    /** openTask 字段配置 */
    openTask(r.taskId);
  };

  /** return  字段配置 */
  return (
    <Modal open={Boolean(sourceEnv)} title={`同步插件清单（来源：${sourceEnv.name}）`} onClose={onClose} maxWidth={700}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleExecute} confirmText="执行同步" />}>
      <div className="space-y-3 text-sm">
        <div><label className="block text-xs mb-1">目标环境</label>
          <Select className="w-full" value={effectiveTarget} onChange={(e) => setTargetEnvId(e.target.value)}>{others.map((e) => <option key={e.id} value={e.id}>{e.name} (DSH {e.dshVersion})</option>)}</Select>
        </div>
        <div><label className="block text-xs mb-1">同步模式</label>
          <Select className="w-full" value={mode} onChange={(e) => setMode(e.target.value as 'merge' | 'exact')}>
            <option value="merge">合并同步（补充缺失项并更新版本不一致项，保留目标环境其余插件）</option>
            <option value="exact">完全同步（卸载目标环境多余的第三方插件）</option>
          </Select>
        </div>
        <div><label className="block text-xs mb-1">不兼容项处理</label>
          <Select className="w-full" value={onIncompat} onChange={(e) => setOnIncompat(e.target.value as 'best' | 'skip')}>
            <option value="best">自动更换为兼容目标 DSH 的版本</option>
            <option value="skip">跳过不兼容项并在结果中列出</option>
          </Select>
        </div>
        <Button size="sm" onClick={handlePreview}>预览变更</Button>
        {plan.length > 0 && (
          <div className="max-h-56 overflow-y-auto border border-line rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50"><tr><th className="py-1.5 px-2 text-left">插件</th><th className="text-left">动作</th><th className="text-left">变更</th></tr></thead>
              <tbody>{plan.map((p) => <tr key={p.name} className="border-t border-slate-100"><td className="py-1 px-2 font-mono">{p.name}</td><td>{p.action}</td><td className="text-slate-500">{p.from || '-'} → {p.to || '-'}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}
