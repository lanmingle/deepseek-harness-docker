// 新建与克隆运行环境弹窗：选择版本、数据来源、工作目录、插件策略并支持预检
import { useEffect, useRef, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo, ProgramInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

import { PreflightTable, STRATEGY_OPTIONS, type PreflightData } from './EnvShared';

type EnvSource = 'clone' | 'template' | 'blank';
type PluginStrategy = 'disable' | 'replace' | 'exempt' | 'keep';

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
  const [source, setSource] = useState<EnvSource>(cloneFromId ? 'clone' : 'template');
  const [sourceEnvId, setSourceEnvId] = useState('');
  const [includeSessions, setIncludeSessions] = useState(true);
  const [workDirMode, setWorkDirMode] = useState<'shared' | 'own'>('shared');
  const [strategy, setStrategy] = useState<PluginStrategy>('disable');
  const [switchAfter, setSwitchAfter] = useState(false);
  const [preflight, setPreflight] = useState<PreflightData | null>(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const openTask = useTaskStore((s) => s.openTask);
  const prevOpenRef = useRef(false);
  const prevCloneRef = useRef<string | null>(null);

  // 仅在打开边沿或克隆源变化时完整初始化，避免 envs/presetVersion 晚到冲掉已输入内容
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    const prevClone = prevCloneRef.current;
    const nextClone = cloneFromId || null;
    prevOpenRef.current = open;
    prevCloneRef.current = nextClone;
    if (!open || (wasOpen && prevClone === nextClone)) {
      return;
    }
    const preset = nextClone ? envs.find((e) => e.id === nextClone) : undefined;
    setName(preset ? `${preset.name}-副本` : '');
    setVersion(preset?.dshVersion || presetVersion || '');
    setSource(nextClone ? 'clone' : 'template');
    setSourceEnvId(nextClone || envs.find((e) => e.isCurrent)?.id || envs[0]?.id || '');
    setIncludeSessions(true);
    setWorkDirMode('shared');
    setStrategy('disable');
    setSwitchAfter(false);
    setPreflight(null);
    setChecking(false);
    setSubmitting(false);
  }, [open, cloneFromId, envs, presetVersion]);

  // 弹窗已打开时，晚到的环境列表或预置版本只补齐仍为空的字段，不覆盖用户输入
  useEffect(() => {
    if (!open) {
      return;
    }
    const preset = cloneFromId ? envs.find((e) => e.id === cloneFromId) : undefined;
    setSourceEnvId((prev) => prev || (cloneFromId || envs.find((e) => e.isCurrent)?.id || envs[0]?.id || ''));
    setVersion((prev) => prev || (preset?.dshVersion || presetVersion || ''));
    setName((prev) => prev || (preset ? `${preset.name}-副本` : ''));
  }, [open, envs, presetVersion, cloneFromId]);

  const versionOptions = Array.from(new Set(programs.map((p) => p.dirName).filter((v) => Boolean(v))));

  const handleVersionChange = (value: string): void => {
    setVersion(value);
    setPreflight(null);
  };

  const handleSourceChange = (next: EnvSource): void => {
    setSource(next);
    setPreflight(null);
  };

  const handleSourceEnvChange = (value: string): void => {
    setSourceEnvId(value);
    setPreflight(null);
  };

  const handlePreflight = async (): Promise<void> => {
    if (checking || submitting) {
      return;
    }
    const target = version.trim();
    if (!target) {
      showToast('请先填写目标 DSH 版本', 'error');
      return;
    }
    if (source === 'clone' && !sourceEnvId) {
      showToast('请先选择克隆源环境', 'error');
      return;
    }
    setChecking(true);
    try {
      const body: { source: 'env' | 'template' | 'blank'; sourceEnvId?: string; targetDshVersion: string } = {
        source: source === 'clone' ? 'env' : source,
        targetDshVersion: target,
      };
      if (source === 'clone') {
        body.sourceEnvId = sourceEnvId;
      }
      const r = await request<PreflightData>('/envs/preflight', { method: 'POST', body });
      setPreflight(r);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setChecking(false);
    }
  };

  const handleCreate = async (): Promise<void> => {
    if (submitting || checking) {
      return;
    }
    const target = version.trim();
    if (!target) {
      showToast('请填写 DSH 版本', 'error');
      return;
    }
    if (source === 'clone' && !sourceEnvId) {
      showToast('请先选择克隆源环境', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const r = await request<{ taskId: string }>('/envs', {
        method: 'POST',
        body: {
          name: name.trim() || target,
          dshVersion: target,
          source,
          workDirMode,
          switchAfter,
          ...(source === 'clone' ? { sourceEnvId, includeSessions, pluginStrategy: strategy } : {}),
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
    <Modal open={open} title={clonePreset ? '克隆运行环境' : '新建运行环境'} onClose={onClose} maxWidth={740}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleCreate} confirmText="创建环境" disabled={submitting || checking} />}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div><label className="block text-xs font-medium mb-1">环境名称</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="留空时使用版本号命名" /></div>
        <div><label className="block text-xs font-medium mb-1">DSH 版本</label><Input list="ce-versions" value={version} onChange={(e) => handleVersionChange(e.target.value)} /></div>
        <datalist id="ce-versions">{versionOptions.map((v) => <option key={v} value={v} />)}</datalist>
      </div>
      <div className="space-y-2 mb-3 text-sm">
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'clone'} disabled={!envs.length} onChange={() => handleSourceChange('clone')} />
          <div className="flex-1"><strong>克隆现有环境数据</strong>
            {envs.length ? (
              <div className="flex flex-wrap items-center gap-3 mt-1.5">
                <Select className="w-56" value={sourceEnvId} onChange={(e) => handleSourceEnvChange(e.target.value)}>{envs.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.dshVersion})</option>)}</Select>
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={includeSessions} onChange={(e) => setIncludeSessions(e.target.checked)} />包含历史会话</label>
              </div>
            ) : (
              <div className="text-xs text-slate-400 mt-1">暂无可克隆的现有环境</div>
            )}
          </div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'template'} onChange={() => handleSourceChange('template')} />
          <div><strong>使用镜像默认模板初始化</strong><div className="text-xs text-slate-500">包含默认预装插件，不含模型密钥与历史会话</div></div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'blank'} onChange={() => handleSourceChange('blank')} />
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
          <Select value={strategy} onChange={(e) => setStrategy(e.target.value as PluginStrategy)} className="w-full mb-1">
            {STRATEGY_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
          <p className="text-xs text-slate-500">{STRATEGY_OPTIONS.find((s) => s.value === strategy)?.desc}</p>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" checked={switchAfter} onChange={(e) => setSwitchAfter(e.target.checked)} />创建完成后立即切换到该环境</label>
      <div className="flex items-center justify-between mt-2"><Button variant="secondary" size="sm" disabled={checking || submitting} onClick={handlePreflight}>{checking ? '检查中…' : '先检查插件兼容性'}</Button></div>
      {preflight ? <PreflightTable data={preflight} /> : null}
    </Modal>
  );
}
