// 插件版本更换（升级/降级）弹窗：拉取远端发布版本并逐版本标注兼容性
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { CompatBadge } from '@/shared/components/ui/StatusBadge';
import { showToast, confirmAction } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

// 配置对象字段项
interface VersionItem {
  // 配置对象字段项
  /** version 字段说明 */
  version: string;
  // 配置对象字段项
  /** publishedAt 字段说明 */
  publishedAt: string | null;
  // 配置对象字段项
  /** compat 字段说明 */
  compat: string;
  // 配置对象字段项
  /** tags 字段说明 */
  tags: string[];
  // 配置对象字段项
  /** prerelease 字段说明 */
  prerelease: boolean;
}

// 配置对象字段项
interface PluginVersionDialogProps {
  // 配置对象字段项
  /** envId 字段说明 */
  envId: string;
  // 配置对象字段项
  /** name 字段说明 */
  name: string | null;
  // 配置对象字段项
  /** currentVersion 字段说明 */
  currentVersion: string;
  /** handle 函数的业务处理逻辑。
   */
  onClose: () => void;
}

/** 渲染 PluginVersionDialog 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function PluginVersionDialog(props: PluginVersionDialogProps) {
  // 待处理的值，供后续处理使用
  const { envId, name, currentVersion, onClose } = props;
  // 待处理的值，供后续处理使用
  const [versions, setVersions] = useState<VersionItem[]>([]);
  // 待处理的值，供后续处理使用
  const [target, setTarget] = useState('');
  // 待处理的值，供后续处理使用
  const [loading, setLoading] = useState(false);
  // 局部变量 openTask 用于当前步骤处理
  const openTask = useTaskStore((s) => s.openTask);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!name) {
      return;
    }
    /** setTarget 字段配置 */
    setTarget('');
    /** setLoading 字段配置 */
    setLoading(true);
    request<{ versions: VersionItem[] }>(`/plugins/versions?envId=${encodeURIComponent(envId)}&name=${encodeURIComponent(name)}`)
      .then((r) => setVersions(r.versions || []))
      .catch((e: unknown) => showToast(e instanceof Error ? e.message : String(e), 'error'))
      .finally(() => setLoading(false));
  }, [name, envId]);

  /** handlePickBest 处理逻辑。
   */
  const handlePickBest = (): void => {
    // 局部变量 found 用于当前步骤处理
    const found = versions.find((v) => v.compat === 'compatible' && !v.prerelease) || versions.find((v) => v.compat === 'compatible');
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (found) {
      /** setTarget 字段配置 */
      setTarget(found.version);
    }
    else {
      /** showToast 字段配置 */
      showToast('未找到声明兼容的版本', 'error');
    }
  };

  /** handleSubmit 处理逻辑。
   * @returns 处理结果
   */
  const handleSubmit = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!name || !target.trim()) { showToast('请选择或输入目标版本号', 'error'); return; }
    // 局部变量 chosen 用于当前步骤处理
    const chosen = versions.find((v) => v.version === target.trim());
    // 局部变量 exempt 用于当前步骤处理
    let exempt = false;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (chosen && chosen.compat === 'incompatible') {
      exempt = await confirmAction({ title: '版本不兼容确认', message: `${name}@${target} 声明与当前环境 DSH 不兼容。是否授权豁免强行安装？`, danger: true });
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!exempt) {
        return;
      }
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ taskId: string }>('/plugins/update', { method: 'POST', body: { envId, name, version: target.trim(), exempt } });
      /** onClose 字段配置 */
      onClose();
      /** openTask 字段配置 */
      openTask(r.taskId, { envId, spec: `${name}@${target.trim()}`, saveExact: true });
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <Modal open={Boolean(name)} title={`插件版本升级 / 降级：${name || ''}`} onClose={onClose} maxWidth={760}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSubmit} confirmText="切换到此版本" />}>
      <p className="text-xs text-slate-500 mb-3">当前已装版本：<strong>{currentVersion}</strong>（高于当前为升级，低于当前为降级）</p>
      <div className="flex flex-wrap gap-2 mb-3">
        <Input className="!w-56" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="选择或输入目标版本号" />
        <button type="button" className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white cursor-pointer" onClick={handlePickBest}>自动选兼容最新版</button>
      </div>
      <div className="max-h-72 overflow-y-auto border border-line rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500"><tr><th className="py-1.5 px-2 text-left"></th><th className="text-left">版本</th><th className="text-left">标签/时间</th><th className="text-left">兼容</th><th className="text-left">方向</th></tr></thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.version} className="border-t border-slate-100">
                <td className="py-1.5 px-2"><input type="radio" name="pv-pick" checked={target === v.version} onChange={() => setTarget(v.version)} /></td>
                <td className="font-mono">{v.version}</td>
                <td>{v.tags.map((t) => <Badge key={t} tone="blue">{t}</Badge>)} <span className="text-slate-400">{(v.publishedAt || '').slice(0, 10)}</span></td>
                <td><CompatBadge status={v.compat} /></td>
                <td className="text-slate-500">{v.version === currentVersion ? '当前已装' : '可切换'}</td>
              </tr>
            ))}
            {loading && <tr><td colSpan={5} className="py-4 text-center text-slate-400">加载版本列表中...</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
