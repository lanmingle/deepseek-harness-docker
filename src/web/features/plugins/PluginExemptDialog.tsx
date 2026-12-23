// 插件版本豁免弹窗：按「包名@精确版本 + DSH 精确版本」管理 compatibility.json 豁免记录
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { CompatBadge } from '@/shared/components/ui/StatusBadge';
import type { PluginItem } from '@/shared/types';
import { showToast } from '@/stores/feedbackStore';

interface PluginExemptDialogProps {
  envId: string;
  item: PluginItem | null;
  dshVersion: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export function PluginExemptDialog(props: PluginExemptDialogProps) {
  const { envId, item, dshVersion, onClose, onChanged } = props;
  const [keyInput, setKeyInput] = useState('');
  const [verInput, setVerInput] = useState('');
  const [risk, setRisk] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [revokingKey, setRevokingKey] = useState<string | null>(null);

  // 只依赖名称、版本与目标 DSH 版本，列表刷新生成新 item 对象时不会重置正在输入的内容
  useEffect(() => {
    if (!item) {
      setKeyInput('');
      setVerInput(dshVersion || '');
      setRisk(false);
      setSubmitting(false);
      setRevokingKey(null);
      return;
    }
    setKeyInput(`${item.name}@${item.version}`);
    setVerInput(dshVersion);
    setRisk(false);
    setSubmitting(false);
    setRevokingKey(null);
  }, [item?.name, item?.version, dshVersion]);

  const handleGrant = async (): Promise<void> => {
    if (submitting || !item) {
      return;
    }
    const key = keyInput.trim();
    const ver = verInput.trim();
    if (!key) {
      showToast('请填写豁免键（包名@精确版本）', 'error');
      return;
    }
    const at = key.lastIndexOf('@');
    if (at <= 0 || at === key.length - 1) {
      showToast('豁免键格式应为「包名@精确版本」', 'error');
      return;
    }
    if (!ver) {
      showToast('请填写适用的 DSH 精确版本', 'error');
      return;
    }
    if (!risk) {
      showToast('请先勾选风险确认项', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await request('/plugins/exemptions', { method: 'POST', body: { envId, key, dshVersions: [ver], grant: true } });
      showToast('已写入版本豁免，重启环境后生效', 'success');
      setRisk(false);
      await onChanged();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (key: string, versions: string[]): Promise<void> => {
    if (revokingKey) {
      return;
    }
    setRevokingKey(key);
    try {
      await request('/plugins/exemptions', { method: 'POST', body: { envId, key, dshVersions: versions, grant: false } });
      showToast('已撤销对应豁免', 'success');
      await onChanged();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setRevokingKey(null);
    }
  };

  const exemptions = item?.allExemptionsForPackage || [];

  return (
    <Modal open={Boolean(item)} title={`版本豁免管理：${item?.name || ''}`} onClose={onClose} maxWidth={660}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleGrant} confirmText="授予豁免" disabled={submitting} />}>
      {item ? (
        <div className="flex flex-wrap items-center gap-2 mb-3 text-xs">
          <code className="font-mono">{item.name}@{item.version}</code>
          <CompatBadge status={item.compat} />
          {item.requirement ? <span className="text-slate-500 truncate max-w-72" title={item.requirement}>{item.requirement}</span> : null}
        </div>
      ) : null}
      <div className="space-y-2 mb-4">
        {exemptions.map((row) => (
          <div key={row.key} className="flex items-center justify-between p-2 rounded-lg border border-line text-xs">
            <div><code>{row.key}</code> → <span>{row.versions.join(', ')}</span></div>
            <Button size="sm" variant="danger" disabled={revokingKey !== null} onClick={() => handleRevoke(row.key, row.versions)}>{revokingKey === row.key ? '撤销中…' : '撤销'}</Button>
          </div>
        ))}
        {!exemptions.length && <p className="text-xs text-slate-400">暂无豁免记录。</p>}
      </div>
      <div className="flex flex-wrap gap-3 mb-3">
        <div className="flex-1 min-w-52"><label className="block text-xs mb-1">豁免键（包名@精确版本）</label><Input value={keyInput} disabled={submitting} onChange={(e) => setKeyInput(e.target.value)} /></div>
        <div><label className="block text-xs mb-1">适用的 DSH 精确版本</label><Input className="!w-40" value={verInput} disabled={submitting} onChange={(e) => setVerInput(e.target.value)} /></div>
      </div>
      <label className="flex items-center gap-2 text-xs text-amber-700"><input type="checkbox" checked={risk} disabled={submitting} onChange={(e) => setRisk(e.target.checked)} />我已了解不兼容插件可能导致功能异常或崩溃，确认授权此精确组合</label>
      <p className="text-xs text-slate-400 mt-2">豁免仅对写入的「包名@精确版本 + DSH 精确版本」组合生效，升级插件或 DSH 后需重新授权；授予或撤销后需重启环境生效。</p>
    </Modal>
  );
}
