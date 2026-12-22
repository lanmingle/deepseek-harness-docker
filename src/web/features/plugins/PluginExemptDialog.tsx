// 插件版本豁免授予与撤销弹窗
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import type { PluginItem } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';

// 配置对象字段项
interface PluginExemptDialogProps {
  // 配置对象字段项
  /** envId 字段说明 */
  envId: string;
  // 配置对象字段项
  /** item 字段说明 */
  item: PluginItem | null;
  // 配置对象字段项
  /** dshVersion 字段说明 */
  dshVersion: string;
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
  /** handle 函数的业务处理逻辑。
   */
  onChanged: () => Promise<void>;
}

/** 渲染 PluginExemptDialog 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function PluginExemptDialog(props: PluginExemptDialogProps) {
  // 待处理的值，供后续处理使用
  const { envId, item, dshVersion, onClose, onChanged } = props;
  // 待处理的值，供后续处理使用
  const [keyInput, setKeyInput] = useState('');
  // 待处理的值，供后续处理使用
  const [verInput, setVerInput] = useState(dshVersion);
  // 待处理的值，供后续处理使用
  const [risk, setRisk] = useState(false);
  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!item) {
      return;
    }
    /** setKeyInput 字段配置 */
    setKeyInput(`${item.name}@${item.version}`);
    /** setVerInput 字段配置 */
    setVerInput(dshVersion);
    /** setRisk 字段配置 */
    setRisk(false);
  }, [item, dshVersion]);

  /** handleGrant 处理逻辑。
   * @returns 处理结果
   */
  const handleGrant = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!risk) { showToast('请先勾选确认风险声明', 'error'); return; }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      await request('/plugins/exemptions', { method: 'POST', body: { envId, key: keyInput.trim(), dshVersions: [verInput.trim()], grant: true } });
      /** showToast 字段配置 */
      showToast('已写入版本豁免，重启环境后生效', 'success');
      await onChanged();
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleRevoke 处理逻辑。
   * @param key 键名标识
   * @param vers vers 入参
   * @returns 处理结果
   */
  const handleRevoke = async (key: string, vers: string[]): Promise<void> => {
    await request('/plugins/exemptions', { method: 'POST', body: { envId, key, dshVersions: vers, grant: false } });
    /** showToast 字段配置 */
    showToast('已撤销对应豁免');
    await onChanged();
    /** onClose 字段配置 */
    onClose();
  };

  /** return  字段配置 */
  return (
    <Modal open={Boolean(item)} title={`版本豁免管理：${item?.name || ''}`} onClose={onClose} maxWidth={660}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleGrant} confirmText="授予豁免" />}>
      <div className="space-y-2 mb-4">
        {(item?.allExemptionsForPackage || []).map((row) => (
          <div key={row.key} className="flex items-center justify-between p-2 rounded-lg border border-line text-xs">
            <div><code>{row.key}</code> → <span>{row.versions.join(', ')}</span></div>
            <Button size="sm" variant="danger" onClick={() => handleRevoke(row.key, row.versions)}>撤销</Button>
          </div>
        ))}
        {!(item?.allExemptionsForPackage || []).length && <p className="text-xs text-slate-400">暂无豁免记录。</p>}
      </div>
      <div className="flex flex-wrap gap-3 mb-3">
        <div className="flex-1 min-w-52"><label className="block text-xs mb-1">豁免键（包名@精确版本）</label><Input value={keyInput} onChange={(e) => setKeyInput(e.target.value)} /></div>
        <div><label className="block text-xs mb-1">允许的 DSH 精确版本</label><Input className="!w-40" value={verInput} onChange={(e) => setVerInput(e.target.value)} /></div>
      </div>
      <label className="flex items-center gap-2 text-xs text-amber-700"><input type="checkbox" checked={risk} onChange={(e) => setRisk(e.target.checked)} />我已了解不兼容插件可能导致功能异常或崩溃，确认授权此精确组合</label>
    </Modal>
  );
}
