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

// 配置对象字段项
interface CreateEnvDialogProps {
  // 配置对象字段项
  /** open 字段说明 */
  open: boolean;
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
  // 配置对象字段项
  /** programs 字段说明 */
  programs: ProgramInfo[];
  // 配置对象字段项
  /** envs 字段说明 */
  envs: EnvInfo[];
  // 配置对象字段项
  /** cloneFromId 字段说明 */
  cloneFromId?: string | null;
  // 配置对象字段项
  /** presetVersion 字段说明 */
  presetVersion?: string;
}

/** 渲染 CreateEnvDialog 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function CreateEnvDialog(props: CreateEnvDialogProps) {
  // 待处理的值，供后续处理使用
  const { open, onClose, programs, envs, cloneFromId, presetVersion } = props;
  // 局部变量 clonePreset 用于当前步骤处理
  const clonePreset = cloneFromId ? envs.find((e) => e.id === cloneFromId) : undefined;
  // 待处理的值，供后续处理使用
  const [name, setName] = useState('');
  // 待处理的值，供后续处理使用
  const [version, setVersion] = useState('');
  // 待处理的值，供后续处理使用
  const [source, setSource] = useState<'clone' | 'template' | 'blank'>('clone');
  // 待处理的值，供后续处理使用
  const [sourceEnvId, setSourceEnvId] = useState('');
  // 待处理的值，供后续处理使用
  const [includeSessions, setIncludeSessions] = useState(true);
  // 待处理的值，供后续处理使用
  const [workDirMode, setWorkDirMode] = useState<'shared' | 'own'>('shared');
  // 待处理的值，供后续处理使用
  const [strategy, setStrategy] = useState<'disable' | 'replace' | 'exempt' | 'keep'>('disable');
  // 待处理的值，供后续处理使用
  const [switchAfter, setSwitchAfter] = useState(false);
  // 待处理的值，供后续处理使用
  const [preflight, setPreflight] = useState<unknown>(null);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 每次弹窗打开时按是否克隆预设初始化表单默认值
    // 控制分支处理说明
    /** if  字段配置 */
    if (!open) {
      return;
    }
    /** setName 字段配置 */
    setName(clonePreset ? `${clonePreset.name}-副本` : '');
    /** setVersion 字段配置 */
    setVersion(clonePreset?.dshVersion || presetVersion || '');
    /** setSource 字段配置 */
    setSource('clone');
    /** setSourceEnvId 字段配置 */
    setSourceEnvId(cloneFromId || envs.find((e) => e.isCurrent)?.id || envs[0]?.id || '');
    /** setIncludeSessions 字段配置 */
    setIncludeSessions(true);
    /** setPreflight 字段配置 */
    setPreflight(null);
  }, [open, cloneFromId, presetVersion]);

  /** handlePreflight 处理逻辑。
   * @returns 处理结果
   */
  const handlePreflight = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!version.trim()) { showToast('请先填写目标 DSH 版本', 'error'); return; }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request('/envs/preflight', { method: 'POST', body: { sourceEnvId: source === 'clone' ? sourceEnvId : (envs[0]?.id || ''), targetDshVersion: version.trim() } });
      /** setPreflight 字段配置 */
      setPreflight(r);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleCreate 处理逻辑。
   * @returns 处理结果
   */
  const handleCreate = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!version.trim()) { showToast('请填写 DSH 版本', 'error'); return; }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ taskId: string }>('/envs', {
        // 配置对象字段项
        /** method 字段配置 */
        method: 'POST',
        // 配置对象字段项
        /** body 字段配置 */
        body: {
          // 配置对象字段项
          /** name 字段配置 */
          name: name.trim() || version.trim(), dshVersion: version.trim(), source, sourceEnvId, includeSessions,
          workDirMode, switchAfter, pluginStrategy: strategy,
        },
      });
      /** onClose 字段配置 */
      onClose();
      /** openTask 字段配置 */
      openTask(r.taskId);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <Modal open={open} title={clonePreset ? '克隆运行环境' : '新建 / 派生运行环境'} onClose={onClose} maxWidth={740}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleCreate} confirmText="创建环境" />}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div><label className="block text-xs font-medium mb-1">环境名称</label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="留空则用版本号命名" /></div>
        <div><label className="block text-xs font-medium mb-1">DSH 版本（更高升级/更低降级）</label><Input list="ce-versions" value={version} onChange={(e) => setVersion(e.target.value)} /></div>
        <datalist id="ce-versions">{programs.map((p) => <option key={p.dirName} value={p.dirName} />)}</datalist>
      </div>
      <div className="space-y-2 mb-3 text-sm">
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'clone'} onChange={() => setSource('clone')} />
          <div className="flex-1"><strong>复制现有环境的数据（升级/克隆推荐）</strong>
            <div className="flex flex-wrap items-center gap-3 mt-1.5">
              <Select className="w-56" value={sourceEnvId} onChange={(e) => setSourceEnvId(e.target.value)}>{envs.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.dshVersion})</option>)}</Select>
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={includeSessions} onChange={(e) => setIncludeSessions(e.target.checked)} />包含历史会话</label>
            </div>
          </div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'template'} onChange={() => setSource('template')} />
          <div><strong>使用镜像默认模板初始化</strong><div className="text-xs text-slate-500">带默认预装插件，不含旧模型 Key 与历史会话</div></div>
        </label>
        <label className="flex items-start gap-2 p-2.5 rounded-lg border border-line cursor-pointer">
          <input type="radio" className="mt-1" checked={source === 'blank'} onChange={() => setSource('blank')} />
          <div><strong>全新空白官方环境</strong><div className="text-xs text-slate-500">由 DSH 原生初始化官方 profile，不预装第三方插件</div></div>
        </label>
      </div>
      <div className="mb-3"><label className="block text-xs font-medium mb-1">工作目录</label>
        <Select value={workDirMode} onChange={(e) => setWorkDirMode(e.target.value as 'shared' | 'own')}>
          <option value="shared">共享工作目录（/work）</option><option value="own">该环境独立工作目录</option>
        </Select>
      </div>
      {source === 'clone' && (
        <div className="mb-3"><div className="text-xs font-medium mb-1">跨版本插件处理策略</div>
          <Select value={strategy} onChange={(e) => setStrategy(e.target.value as typeof strategy)} className="w-full mb-1">
            {STRATEGY_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
          <p className="text-xs text-slate-500">{STRATEGY_OPTIONS.find((s) => s.value === strategy)?.desc}</p>
        </div>
      )}
      <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" checked={switchAfter} onChange={(e) => setSwitchAfter(e.target.checked)} />创建完成后立即切换到此环境</label>
      <div className="flex items-center justify-between mt-2"><Button variant="secondary" size="sm" onClick={handlePreflight}>先检查插件兼容性</Button></div>
      {preflight ? <PreflightTable data={preflight as never} /> : null}
    </Modal>
  );
}
