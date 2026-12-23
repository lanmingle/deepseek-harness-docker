// 环境升级/降级改绑版本弹窗：支持派生新环境或原地改绑，内置四种插件策略与降级说明
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo, ProgramInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { PreflightTable, STRATEGY_OPTIONS, type PreflightData } from './EnvShared';

type ChangeMode = 'derive' | 'inplace';
type PluginStrategy = 'disable' | 'replace' | 'exempt' | 'keep';

interface ChangeVersionDialogProps {
  env: EnvInfo | null;
  onClose: () => void;
  programs: ProgramInfo[];
}

export function ChangeVersionDialog(props: ChangeVersionDialogProps) {
  const { env, onClose, programs } = props;
  const [targetVersion, setTargetVersion] = useState('');
  const [mode, setMode] = useState<ChangeMode>('derive');
  const [strategy, setStrategy] = useState<PluginStrategy>('disable');
  const [newName, setNewName] = useState('');
  const [switchAfter, setSwitchAfter] = useState(false);
  const [pf, setPf] = useState<PreflightData | null>(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const openTask = useTaskStore((s) => s.openTask);

  // 依赖 env?.id 而非 env 对象引用：列表刷新不会重置用户已输入内容
  useEffect(() => {
    if (!env) {
      return;
    }
    setTargetVersion('');
    setMode('derive');
    setStrategy('disable');
    setNewName('');
    setSwitchAfter(false);
    setPf(null);
    setChecking(false);
    setSubmitting(false);
  }, [env?.id]);

  if (!env) {
    return null;
  }

  const versionOptions = Array.from(new Set(programs.map((p) => p.dirName).filter((v) => Boolean(v))));

  const handleTargetChange = (value: string): void => {
    setTargetVersion(value);
    setPf(null);
  };

  const handleModeChange = (next: ChangeMode): void => {
    setMode(next);
    // 原地变更时保持原运行状态：运行中的环境默认勾选变更后启动，派生默认不切换
    setSwitchAfter(next === 'inplace' ? Boolean(env.running) : false);
  };

  const handleCheck = async (): Promise<void> => {
    if (checking || submitting) {
      return;
    }
    const target = targetVersion.trim();
    if (!target) {
      showToast('请输入目标 DSH 版本', 'error');
      return;
    }
    setChecking(true);
    try {
      const r = await request<PreflightData>('/envs/preflight', { method: 'POST', body: { source: 'env', sourceEnvId: env.id, targetDshVersion: target } });
      setPf(r);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setChecking(false);
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (submitting || checking) {
      return;
    }
    const target = targetVersion.trim();
    if (!target) {
      showToast('请输入目标 DSH 版本', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const r = await request<{ taskId: string }>(`/envs/${env.id}/change-version`, {
        method: 'POST',
        body: {
          targetVersion: target,
          mode,
          pluginStrategy: strategy,
          newName: mode === 'derive' ? newName.trim() : undefined,
          switchAfter,
        },
      });
      onClose();
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={Boolean(env)} title={`变更环境 DSH 版本：${env.name}`} onClose={onClose} maxWidth={700}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSubmit} confirmText="确认变更" disabled={submitting || checking} />}>
      <div className="p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs mb-3">当前绑定版本：{env.dshVersion}。支持升级与降级；原地变更前将自动备份当前环境。</div>
      <label className="block text-xs font-medium mb-1">目标 DSH 版本</label>
      <Input className="mb-3" list="cv-versions" value={targetVersion} onChange={(e) => handleTargetChange(e.target.value)} placeholder="输入目标版本号，例如 0.3.0-rc.4" />
      <datalist id="cv-versions">{versionOptions.map((v) => <option key={v} value={v} />)}</datalist>
      <div className="space-y-2 mb-3 text-sm">
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={mode === 'derive'} onChange={() => handleModeChange('derive')} />
          <div><strong>派生新环境（推荐）</strong><div className="text-xs text-slate-500">保留原环境不变，复制数据并创建新环境</div></div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={mode === 'inplace'} onChange={() => handleModeChange('inplace')} />
          <div><strong>原地变更当前环境版本</strong><div className="text-xs text-slate-500">直接修改当前环境绑定版本，执行前自动完整备份</div></div>
        </label>
      </div>
      {mode === 'derive' && <div className="mb-3"><label className="block text-xs font-medium mb-1">新环境名称</label><Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="留空时使用目标版本号" /></div>}
      <div className="mb-3"><label className="block text-xs font-medium mb-1">插件兼容处理策略</label>
        <Select className="w-full" value={strategy} onChange={(e) => setStrategy(e.target.value as PluginStrategy)}>
          {STRATEGY_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
      </div>
      <label className="flex items-center gap-2 text-sm mb-3">
        <input type="checkbox" checked={switchAfter} onChange={(e) => setSwitchAfter(e.target.checked)} />
        {mode === 'derive' ? '变更完成后立即切换到新环境' : '变更完成后启动该环境（当前运行中时会自动重启）'}
      </label>
      <Button variant="secondary" size="sm" disabled={checking || submitting} onClick={handleCheck}>{checking ? '检查中…' : '先检查插件兼容性'}</Button>
      {pf ? <PreflightTable data={pf} /> : null}
    </Modal>
  );
}
