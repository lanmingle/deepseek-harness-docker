// 编辑环境名称、备注与工作目录弹窗
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import type { EnvInfo } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';

// 配置对象字段项
interface EditEnvDialogProps {
  // 配置对象字段项
  /** env 字段说明 */
  env: EnvInfo | null;
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
  /** handle 函数的业务处理逻辑。
   */
  onSaved: () => Promise<void>;
}

/** 渲染 EditEnvDialog 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function EditEnvDialog(props: EditEnvDialogProps) {
  // 待处理的值，供后续处理使用
  const { env, onClose, onSaved } = props;
  // 待处理的值，供后续处理使用
  const [name, setName] = useState('');
  // 待处理的值，供后续处理使用
  const [note, setNote] = useState('');
  // 待处理的值，供后续处理使用
  const [workDir, setWorkDir] = useState('');
  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!env) {
      return;
    }
    /** setName 字段配置 */
    setName(env.name);
    /** setNote 字段配置 */
    setNote(env.note || '');
    /** setWorkDir 字段配置 */
    setWorkDir(env.workDir);
  }, [env]);

  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (!env) {
    return null;
  }

  /** handleSave 处理逻辑。
   * @returns 处理结果
   */
  const handleSave = async (): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      await request(`/envs/${env.id}`, { method: 'PATCH', body: { name, note, workDir } });
      /** showToast 字段配置 */
      showToast('环境信息已保存', 'success');
      /** onClose 字段配置 */
      onClose();
      await onSaved();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <Modal open={Boolean(env)} title={`编辑环境：${env.name}`} onClose={onClose}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSave} confirmText="保存" />}>
      <div className="space-y-3">
        <div><label className="block text-xs font-medium mb-1">环境名称</label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><label className="block text-xs font-medium mb-1">备注</label><Input value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <div><label className="block text-xs font-medium mb-1">工作目录（绝对路径，运行中的环境不可修改）</label><Input value={workDir} disabled={env.running} onChange={(e) => setWorkDir(e.target.value)} /></div>
      </div>
    </Modal>
  );
}
