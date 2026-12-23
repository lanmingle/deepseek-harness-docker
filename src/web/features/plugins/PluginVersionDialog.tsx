// 插件版本更换弹窗：拉取远端发布版本，逐项标注兼容性、弃用状态与升级/降级方向
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { CompatBadge } from '@/shared/components/ui/StatusBadge';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useTaskStore } from '@/stores/taskStore';

interface VersionItem {
  version: string;
  publishedAt: string | null;
  compat: string;
  tags: string[];
  prerelease: boolean;
  deprecated?: boolean;
}

interface ParsedVersion {
  parts: number[];
  pre: string;
}

const parseVersion = (value: string): ParsedVersion => {
  const cleaned = value.trim().replace(/^v/i, '');
  const [core, ...rest] = cleaned.split('-');
  const parts = core.split('.').map((x) => {
    const n = Number.parseInt(x, 10);
    return Number.isNaN(n) ? 0 : n;
  });
  return { parts, pre: rest.join('-') };
};

// 按核心段数值比较版本；无预发布标识的正式版高于同版本号的预发布版
const compareVersions = (a: string, b: string): number => {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.parts.length, pb.parts.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa.parts[i] || 0) - (pb.parts[i] || 0);
    if (diff !== 0) {
      return diff;
    }
  }
  if (!pa.pre && pb.pre) {
    return 1;
  }
  if (pa.pre && !pb.pre) {
    return -1;
  }
  return pa.pre.localeCompare(pb.pre);
};

const directionLabel = (version: string, current: string): string => {
  if (version === current) {
    return '当前版本';
  }
  if (!current) {
    return '可切换';
  }
  const cmp = compareVersions(version, current);
  if (cmp > 0) {
    return '升级';
  }
  if (cmp < 0) {
    return '降级';
  }
  return '可切换';
};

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
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const openTask = useTaskStore((s) => s.openTask);

  useEffect(() => {
    setTarget('');
    setSubmitting(false);
  }, [name, envId]);

  useEffect(() => {
    setError('');
    if (!name) {
      setVersions([]);
      setLoading(false);
      return;
    }
    setVersions([]);
    setLoading(true);
    let cancelled = false;
    request<{ versions: VersionItem[] }>(`/plugins/versions?envId=${encodeURIComponent(envId)}&name=${encodeURIComponent(name)}`)
      .then((r) => {
        if (!cancelled) {
          setVersions(r.versions || []);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e);
          setError(msg || '加载版本列表失败');
          showToast(msg || '加载版本列表失败', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, [name, envId, reloadTick]);

  const handlePickBest = (): void => {
    const found = versions.find((v) => v.compat === 'compatible' && !v.prerelease && !v.deprecated)
      || versions.find((v) => v.compat === 'compatible' && !v.deprecated);
    if (found) {
      setTarget(found.version);
    } else {
      showToast('未找到声明兼容的版本', 'error');
    }
  };

  const handleSubmit = async (): Promise<void> => {
    if (!name || submitting) {
      return;
    }
    const version = target.trim();
    if (!version) {
      showToast('请选择或输入目标版本号', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const picked = versions.find((v) => v.version === version);
      let exempt = false;
      if (picked && picked.compat === 'incompatible') {
        exempt = await confirmAction({ title: '版本不兼容确认', message: `${name}@${version} 声明与当前环境 DSH 不兼容，是否授权豁免并安装？`, danger: true });
        if (!exempt) {
          return;
        }
      }
      const r = await request<{ taskId: string }>('/plugins/update', { method: 'POST', body: { envId, name, version, exempt } });
      onClose();
      openTask(r.taskId, { envId, spec: `${name}@${version}`, saveExact: true });
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const manualTarget = target.trim();
  const chosen = versions.find((v) => v.version === manualTarget);
  const listReady = !loading && !error && versions.length > 0;
  const isManualVersion = Boolean(manualTarget) && listReady && !chosen;

  return (
    <Modal open={Boolean(name)} title={`变更插件版本：${name || ''}`} onClose={onClose} maxWidth={760}
      footer={<ModalFooter onCancel={onClose} onConfirm={handleSubmit} confirmText="确认切换" disabled={submitting} />}>
      <p className="text-xs text-slate-500 mb-3">当前版本：<strong>{currentVersion}</strong>（高于当前版本为升级，低于当前版本为降级）</p>
      <div className="flex flex-wrap gap-2 mb-2">
        <Input className="!w-56" value={target} disabled={submitting} onChange={(e) => setTarget(e.target.value)} placeholder="选择或输入目标版本号" />
        <Button size="sm" disabled={loading || submitting} onClick={handlePickBest}>选择兼容的最新版本</Button>
      </div>
      {isManualVersion && <p className="text-xs text-amber-700 mb-2">该版本不在远端版本列表中，将按手动输入版本尝试安装，未校验兼容性。</p>}
      {chosen?.deprecated && <p className="text-xs text-amber-700 mb-2">所选版本已被上游标记为弃用，请谨慎使用。</p>}
      {chosen && chosen.compat === 'incompatible' && <p className="text-xs text-red-600 mb-2">所选版本声明与当前环境 DSH 不兼容，提交时需确认豁免。</p>}
      <div className="max-h-72 overflow-y-auto border border-line rounded-lg">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 text-slate-500"><tr><th className="py-1.5 px-2 text-left"></th><th className="text-left">版本</th><th className="text-left">标签与时间</th><th className="text-left">兼容</th><th className="text-left">方向</th></tr></thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.version} className="border-t border-slate-100">
                <td className="py-1.5 px-2"><input type="radio" name="pv-pick" checked={target === v.version} disabled={submitting} onChange={() => setTarget(v.version)} /></td>
                <td className="font-mono">{v.version}{v.deprecated && <span className="ml-1.5"><Badge tone="yellow">已弃用</Badge></span>}</td>
                <td>{v.tags.map((t) => <Badge key={t} tone="blue">{t}</Badge>)} <span className="text-slate-400">{(v.publishedAt || '').slice(0, 10)}</span></td>
                <td><CompatBadge status={v.compat} /></td>
                <td className="text-slate-500">{directionLabel(v.version, currentVersion)}</td>
              </tr>
            ))}
            {loading && <tr><td colSpan={5} className="py-4 text-center text-slate-400">正在加载版本列表…</td></tr>}
            {!loading && error && (
              <tr><td colSpan={5} className="py-4 text-center text-red-600">加载版本列表失败：{error} <Button size="sm" disabled={submitting} onClick={() => setReloadTick((t) => t + 1)}>重试</Button></td></tr>
            )}
            {!loading && !error && !versions.length && <tr><td colSpan={5} className="py-4 text-center text-slate-400">暂无可选版本，可直接在上方手动输入版本号</td></tr>}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
