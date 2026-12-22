// 环境升级/降级改绑版本弹窗（支持派生新环境或原地改绑，内置三种插件策略与降级说明）
import { useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo, ProgramInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { STRATEGY_OPTIONS, PreflightTable } from './EnvShared';

interface ChangeVersionDialogProps {
  env: EnvInfo | null;
  onClose: () => void;
  programs: ProgramInfo[];
}

export function ChangeVersionDialog(props: ChangeVersionDialogProps) {
  const { env, onClose, programs } = props;
  const [targetVersion, setTargetVersion] = useState('');
  const [mode, setMode] = useState<'derive' | 'inplace'>('derive');
  const [strategy, setStrategy] = useState<'disable' | 'replace' | 'exempt' | 'keep'>('disable');
  const [newName, setNewName] = useState('');
  const [pf, setPf] = useState<unknown>(null);
  const openTask = useTaskStore((s) => s.openTask);

  if (!env) {
    return null;
  }

  const handleCheck = async (): Promise<void> => {
    if (!targetVersion.trim()) { showToast('请输入目标 DSH 版本', 'error'); return; }
    const r = await request('/envs/preflight', { method: 'POST', body: { sourceEnvId: env.id, targetDshVersion: targetVersion.trim() } });
    setPf(r);
  };

  const handleSubmit = async (): Promise<void> => {
    if (!targetVersion.trim()) { showToast('请输入目标 DSH 版本', 'error'); return; }
    try {
      const r = await request<{ taskId: string }>(`/envs/${env.id}/change-version`, {
        method: 'POST',
        body: { targetVersion: targetVersion.trim(), mode, pluginStrategy: strategy, newName, switchAfter: true },
      });
      onClose();
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Modal open={Boolean(env)} title={`变更环境 DSH 版本：${env.name}`} onClose={onClose} maxWidth={700}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSubmit} confirmText="确认变更" />}>
      <div className="p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs mb-3">当前绑定版本：{env.dshVersion}。支持升级与降级；原地变更前将自动备份当前环境。</div>
      <label className="block text-xs font-medium mb-1">目标 DSH 版本</label>
      <Input className="mb-3" list="cv-versions" value={targetVersion} onChange={(e) => setTargetVersion(e.target.value)} placeholder="输入目标版本号，例如 0.3.0-rc.4" />
      <datalist id="cv-versions">{programs.map((p) => <option key={p.dirName} value={p.dirName} />)}</datalist>
      <div className="space-y-2 mb-3 text-sm">
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={mode === 'derive'} onChange={() => setMode('derive')} />
          <div><strong>派生新环境（推荐）</strong><div className="text-xs text-slate-500">保留原环境不变，复制数据并创建新环境</div></div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={mode === 'inplace'} onChange={() => setMode('inplace')} />
          <div><strong>原地变更当前环境版本</strong><div className="text-xs text-slate-500">直接修改当前环境绑定版本，执行前自动完整备份</div></div>
        </label>
      </div>
      {mode === 'derive' && <div className="mb-3"><label className="block text-xs font-medium mb-1">新环境名称</label><Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="留空时使用目标版本号" /></div>}
      <div className="mb-3"><label className="block text-xs font-medium mb-1">插件兼容处理策略</label>
        <Select className="w-full" value={strategy} onChange={(e) => setStrategy(e.target.value as typeof strategy)}>
          {STRATEGY_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
      </div>
      <Button variant="secondary" size="sm" onClick={handleCheck}>先检查插件兼容性</Button>
      {pf ? <PreflightTable data={pf as never} /> : null}
    </Modal>
  );
}
