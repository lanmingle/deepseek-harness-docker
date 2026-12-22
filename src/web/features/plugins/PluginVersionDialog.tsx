// 插件版本更换（升级/降级）弹窗：拉取远端发布版本并逐版本标注兼容性
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { CompatBadge } from '@/shared/components/ui/StatusBadge';
import { showToast, confirmAction } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

interface VersionItem {
  version: string;
  publishedAt: string | null;
  compat: string;
  tags: string[];
  prerelease: boolean;
}

interface PluginVersionDialogProps {
  envId: string;
  name: string | null;
  currentVersion: string;
  onClose: () => void;
}

export function PluginVersionDialog(props: PluginVersionDialogProps) {
  const { envId, name, currentVersion, onClose } = props;
  const [versions, setVersions] = useState<VersionItem[]>([]);
  const [target, setTarget] = useState('');
  const [loading, setLoading] = useState(false);
  const openTask = useTaskStore((s) => s.openTask);

  useEffect(() => {
    if (!name) {
      return;
    }
    setTarget('');
    setLoading(true);
    request<{ versions: VersionItem[] }>(`/plugins/versions?envId=${encodeURIComponent(envId)}&name=${encodeURIComponent(name)}`)
      .then((r) => setVersions(r.versions || []))
      .catch((e: unknown) => showToast(e instanceof Error ? e.message : String(e), 'error'))
      .finally(() => setLoading(false));
  }, [name, envId]);

  const handlePickBest = (): void => {
    const found = versions.find((v) => v.compat === 'compatible' && !v.prerelease) || versions.find((v) => v.compat === 'compatible');
    if (found) {
      setTarget(found.version);
    }
    else {
      showToast('未找到声明兼容的版本', 'error');
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (!name || !target.trim()) { showToast('请选择或输入目标版本号', 'error'); return; }
    const chosen = versions.find((v) => v.version === target.trim());
    let exempt = false;
    if (chosen && chosen.compat === 'incompatible') {
      exempt = await confirmAction({ title: '版本不兼容确认', message: `${name}@${target} 声明与当前环境 DSH 不兼容，是否授权豁免并安装？`, danger: true });
      if (!exempt) {
        return;
      }
    }
    try {
      const r = await request<{ taskId: string }>('/plugins/update', { method: 'POST', body: { envId, name, version: target.trim(), exempt } });
      onClose();
      openTask(r.taskId, { envId, spec: `${name}@${target.trim()}`, saveExact: true });
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Modal open={Boolean(name)} title={`变更插件版本：${name || ''}`} onClose={onClose} maxWidth={760}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSubmit} confirmText="确认切换" />}>
      <p className="text-xs text-slate-500 mb-3">当前版本：<strong>{currentVersion}</strong>（高于当前版本为升级，低于当前版本为降级）</p>
      <div className="flex flex-wrap gap-2 mb-3">
        <Input className="!w-56" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="选择或输入目标版本号" />
        <button type="button" className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white cursor-pointer" onClick={handlePickBest}>选择兼容的最新版本</button>
      </div>
      <div className="max-h-72 overflow-y-auto border border-line rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500"><tr><th className="py-1.5 px-2 text-left"></th><th className="text-left">版本</th><th className="text-left">标签与时间</th><th className="text-left">兼容</th><th className="text-left">方向</th></tr></thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.version} className="border-t border-slate-100">
                <td className="py-1.5 px-2"><input type="radio" name="pv-pick" checked={target === v.version} onChange={() => setTarget(v.version)} /></td>
                <td className="font-mono">{v.version}</td>
                <td>{v.tags.map((t) => <Badge key={t} tone="blue">{t}</Badge>)} <span className="text-slate-400">{(v.publishedAt || '').slice(0, 10)}</span></td>
                <td><CompatBadge status={v.compat} /></td>
                <td className="text-slate-500">{v.version === currentVersion ? '当前版本' : '可切换'}</td>
              </tr>
            ))}
            {loading && <tr><td colSpan={5} className="py-4 text-center text-slate-400">正在加载版本列表…</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
