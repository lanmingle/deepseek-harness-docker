// 新建/克隆/派生环境弹窗组件
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo, ProgramInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { PreflightTable, STRATEGY_OPTIONS } from './EnvShared';

interface CreateEnvDialogProps {
  open: boolean;
  onClose: () => void;
  programs: ProgramInfo[];
  envs: EnvInfo[];
  cloneFromId?: string | null;
  presetVersion?: string;
}

export function CreateEnvDialog(props: CreateEnvDialogProps) {
  const { open, onClose, programs, envs, cloneFromId, presetVersion } = props;
  const clonePreset = cloneFromId ? envs.find((e) => e.id === cloneFromId) : undefined;
  const [name, setName] = useState('');
  const [version, setVersion] = useState('');
  const [source, setSource] = useState<'clone' | 'template' | 'blank'>('clone');
  const [sourceEnvId, setSourceEnvId] = useState('');
  const [includeSessions, setIncludeSessions] = useState(true);
  const [workDirMode, setWorkDirMode] = useState<'shared' | 'own'>('shared');
  const [strategy, setStrategy] = useState<'disable' | 'replace' | 'exempt' | 'keep'>('disable');
  const [switchAfter, setSwitchAfter] = useState(false);
  const [preflight, setPreflight] = useState<unknown>(null);
  const openTask = useTaskStore((s) => s.openTask);

  useEffect(() => {
    // 每次弹窗打开时按是否克隆预设初始化表单默认值
    if (!open) {
      return;
    }
    setName(clonePreset ? `${clonePreset.name}-副本` : '');
    setVersion(clonePreset?.dshVersion || presetVersion || '');
    setSource('clone');
    setSourceEnvId(cloneFromId || envs.find((e) => e.isCurrent)?.id || envs[0]?.id || '');
    setIncludeSessions(true);
    setPreflight(null);
  }, [open, cloneFromId, presetVersion]);

  const handlePreflight = async (): Promise<void> => {
    if (!version.trim()) { showToast('请先填写目标 DSH 版本', 'error'); return; }
    try {
      const r = await request('/envs/preflight', { method: 'POST', body: { sourceEnvId: source === 'clone' ? sourceEnvId : (envs[0]?.id || ''), targetDshVersion: version.trim() } });
      setPreflight(r);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleCreate = async (): Promise<void> => {
    if (!version.trim()) { showToast('请填写 DSH 版本', 'error'); return; }
    try {
      const r = await request<{ taskId: string }>('/envs', {
        method: 'POST',
        body: {
          name: name.trim() || version.trim(), dshVersion: version.trim(), source, sourceEnvId, includeSessions,
          workDirMode, switchAfter, pluginStrategy: strategy,
        },
      });
      onClose();
      openTask(r.taskId);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Modal open={open} title={clonePreset ? '克隆运行环境' : '新建运行环境'} onClose={onClose} maxWidth={740}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleCreate} confirmText="创建环境" />}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div><label className="block text-xs font-medium mb-1">环境名称</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="留空时使用版本号命名" /></div>
        <div><label className="block text-xs font-medium mb-1">DSH 版本</label><Input list="ce-versions" value={version} onChange={(e) => setVersion(e.target.value)} /></div>
        <datalist id="ce-versions">{programs.map((p) => <option key={p.dirName} value={p.dirName} />)}</datalist>
      </div>
      <div className="space-y-2 mb-3 text-sm">
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'clone'} onChange={() => setSource('clone')} />
          <div className="flex-1"><strong>克隆现有环境数据</strong>
            <div className="flex flex-wrap items-center gap-3 mt-1.5">
              <Select className="w-56" value={sourceEnvId} onChange={(e) => setSourceEnvId(e.target.value)}>{envs.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.dshVersion})</option>)}</Select>
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={includeSessions} onChange={(e) => setIncludeSessions(e.target.checked)} />包含历史会话</label>
            </div>
          </div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'template'} onChange={() => setSource('template')} />
          <div><strong>使用镜像默认模板初始化</strong><div className="text-xs text-slate-500">包含默认预装插件，不含模型密钥与历史会话</div></div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'blank'} onChange={() => setSource('blank')} />
          <div><strong>空白官方环境</strong><div className="text-xs text-slate-500">由 DSH 原生初始化 profile，不预装第三方插件</div></div>
        </label>
      </div>
      <div className="mb-3"><label className="block text-xs font-medium mb-1">工作目录</label>
        <Select value={workDirMode} onChange={(e) => setWorkDirMode(e.target.value as 'shared' | 'own')}>
          <option value="shared">共享工作目录（/work）</option><option value="own">独立工作目录</option>
        </Select>
      </div>
      {source === 'clone' && (
        <div className="mb-3"><div className="text-xs font-medium mb-1">跨版本插件策略</div>
          <Select value={strategy} onChange={(e) => setStrategy(e.target.value as typeof strategy)} className="w-full mb-1">
            {STRATEGY_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
          <p className="text-xs text-slate-500">{STRATEGY_OPTIONS.find((s) => s.value === strategy)?.desc}</p>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" checked={switchAfter} onChange={(e) => setSwitchAfter(e.target.checked)} />创建完成后立即切换到该环境</label>
      <div className="flex items-center justify-between mt-2"><Button variant="secondary" size="sm" onClick={handlePreflight}>先检查插件兼容性</Button></div>
      {preflight ? <PreflightTable data={preflight as never} /> : null}
    </Modal>
  );
}
