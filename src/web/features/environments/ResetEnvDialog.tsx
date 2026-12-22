// 重置环境数据弹窗：重置为镜像默认模板或从其它环境复制覆盖（自动备份）
import { useState } from 'react';

import { request } from '@/shared/api/client';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { Select } from '@/shared/components/ui/Select';
import type { EnvInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

// 配置对象字段项
interface ResetEnvDialogProps {
  // 配置对象字段项
  /** env 字段说明 */
  env: EnvInfo | null;
  // 配置对象字段项
  /** envs 字段说明 */
  envs: EnvInfo[];
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
}

/** 渲染 ResetEnvDialog 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function ResetEnvDialog(props: ResetEnvDialogProps) {
  // 待处理的值，供后续处理使用
  const { env, envs, onClose } = props;
  // 待处理的值，供后续处理使用
  const [mode, setMode] = useState<'template' | 'clone'>('template');
  // 待处理的值，供后续处理使用
  const [sourceEnvId, setSourceEnvId] = useState('');
  // 待处理的值，供后续处理使用
  const [includeSessions, setIncludeSessions] = useState(true);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!env) {
    return null;
  }
  // 局部变量 others 用于当前步骤处理
  const others = envs.filter((e) => e.id !== env.id);

  /** handleReset 处理逻辑。
   * @returns 处理结果
   */
  const handleReset = async (): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ taskId: string }>(`/envs/${env.id}/reset`, {
        // 配置对象字段项
        /** method 字段配置 */
        method: 'POST',
        // 配置对象字段项
        /** body 字段配置 */
        body: { mode, sourceEnvId: sourceEnvId || others[0]?.id, includeSessions },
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
    <Modal open={Boolean(env)} title={`重置环境数据：${env.name}`} onClose={onClose}
      footer={<ModalFooter danger onCancel={onClose} onConfirm={handleReset} confirmText="确认重置（自动备份）" />}>
      <div className="p-2.5 rounded-lg bg-amber-50 text-amber-800 text-xs mb-3">原数据会先自动移入备份库（可在「存储管理」页恢复）。</div>
      <label className="flex items-center gap-2 text-sm mb-2"><input type="radio" checked={mode === 'template'} onChange={() => setMode('template')} />重置为镜像默认模板</label>
      <label className="flex items-center gap-2 text-sm mb-2"><input type="radio" checked={mode === 'clone'} disabled={!others.length} onChange={() => setMode('clone')} />从其它环境复制数据覆盖</label>
      {mode === 'clone' && (
        <div className="pl-6 space-y-2">
          <Select className="w-full" value={sourceEnvId || others[0]?.id || ''} onChange={(e) => setSourceEnvId(e.target.value)}>
            {others.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.dshVersion})</option>)}
          </Select>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={includeSessions} onChange={(e) => setIncludeSessions(e.target.checked)} />包含历史会话</label>
        </div>
      )}
    </Modal>
  );
}
