// 独立「工具配置」菜单页：本地常用工具默认配置文件 CRUD、SSH 密钥管理、自定义配置登记与历史备份恢复
import { useCallback, useEffect, useRef, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input, Textarea } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import type { ToolProfileDetail, ToolProfileMeta } from '@/shared/types';
import { formatBytes, formatTime } from '@/shared/utils/format';
import { confirmAction, showToast } from '@/stores/feedbackStore';

const MAVEN_ALIYUN_TEMPLATE = `<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:schemaLocation="http://maven.apache.org/SETTINGS/1.0.0 https://maven.apache.org/xsd/settings-1.0.0.xsd">
  <mirrors>
    <mirror>
      <id>aliyun-public</id>
      <mirrorOf>central</mirrorOf>
      <name>Aliyun Maven Public Mirror</name>
      <url>https://maven.aliyun.com/repository/public</url>
    </mirror>
  </mirrors>
</settings>
`;

const NPM_SAMPLE_TEMPLATE = 'registry=https://registry.npmmirror.com\n';

interface CustomDialogState {
  open: boolean;
  id?: string;
  name: string;
  path: string;
  note: string;
}

interface ProfileBackupItem {
  fileName: string;
  size: number;
  createdAt: string;
}

/** 有未保存修改时拦截浏览器关闭与刷新，并返回页面内放弃修改确认函数。
 * @param hasDirty 是否存在未保存修改
 * @returns 页面内确认函数，无修改时直接返回 true
 */
const useDirtyBlocker = (hasDirty: boolean): ((message?: string) => Promise<boolean>) => {
  useEffect(() => {
    if (!hasDirty) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasDirty]);

  return useCallback(async (message = '有未保存修改，确认放弃吗？'): Promise<boolean> => {
    if (!hasDirty) {
      return true;
    }
    return confirmAction({ title: '未保存修改', message, danger: true });
  }, [hasDirty]);
};

/** 复制文本到剪贴板，非安全上下文或剪贴板 API 失败时回退到隐藏 textarea + execCommand。
 * @param text 待复制的文本
 * @returns 复制成功返回 true，失败返回 false
 */
const copyTextToClipboard = async (text: string): Promise<boolean> => {
  const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // 剪贴板 API 被拒绝或非安全上下文时继续尝试旧版复制方案
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-1000px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    try {
      textarea.focus();
      textarea.select();
      return typeof document.execCommand === 'function' && document.execCommand('copy');
    } finally {
      if (textarea.parentNode) {
        textarea.parentNode.removeChild(textarea);
      }
    }
  } catch {
    return false;
  }
};

interface ProfileBackupsModalProps {
  /** 当前工具配置档案标识 */
  profileKey: string;
  /** 弹窗是否打开 */
  open: boolean;
  /** 关闭弹窗回调 */
  onClose: () => void;
  /** 备份恢复完成回调 */
  onRestored: () => Promise<void>;
}

/** 渲染历史备份列表弹窗 ProfileBackupsModal 组件。
 * @param props 组件 Props 属性对象
 */
export function ProfileBackupsModal(props: ProfileBackupsModalProps) {
  const { profileKey, open, onClose, onRestored } = props;
  const [items, setItems] = useState<ProfileBackupItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    if (!profileKey) {
      return;
    }
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;
    setLoading(true);
    setLoadError('');
    try {
      const r = await request<{ items?: ProfileBackupItem[] }>(`/tool-configs/backups/${encodeURIComponent(profileKey)}`);
      if (loadSeqRef.current !== seq) {
        return;
      }
      setItems(r.items || []);
    } catch (e: unknown) {
      if (loadSeqRef.current !== seq) {
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      setLoadError(message);
      showToast(message, 'error');
    } finally {
      if (loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [profileKey]);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, load]);

  const handleRestore = async (item: ProfileBackupItem): Promise<void> => {
    if (busyAction) {
      return;
    }
    setBusyAction(`restore:${item.fileName}`);
    try {
      const ok = await confirmAction({ title: '恢复备份', message: `使用备份 ${item.fileName} 覆盖当前配置？当前内容会先自动备份一次。` });
      if (!ok) {
        return;
      }
      await request(`/tool-configs/restore/${encodeURIComponent(profileKey)}`, { method: 'POST', body: { fileName: item.fileName } });
      showToast('已恢复所选备份', 'success');
      onClose();
      await onRestored();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (item: ProfileBackupItem): Promise<void> => {
    if (busyAction) {
      return;
    }
    setBusyAction(`delete:${item.fileName}`);
    try {
      const ok = await confirmAction({ title: '删除历史备份', message: `确认删除备份「${item.fileName}」？此操作不可恢复。`, danger: true });
      if (!ok) {
        return;
      }
      await request(`/tool-configs/backups/${encodeURIComponent(profileKey)}`, { method: 'DELETE', body: { fileName: item.fileName } });
      showToast('备份已删除', 'success');
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const busy = busyAction !== null;

  return (
    <Modal open={open} title="历史备份" onClose={onClose} maxWidth={700} footer={<Button onClick={onClose}>关闭</Button>}>
      <p className="text-xs text-slate-500 mb-3">每次保存配置前自动保留最近 10 份历史备份。</p>
      {loading && <p className="text-xs text-slate-500 py-2">正在加载历史备份…</p>}
      {!loading && loadError && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-red-600 py-2">
          <span className="break-all">加载失败：{loadError}</span>
          <Button size="sm" onClick={() => void load()}>重试</Button>
        </div>
      )}
      {!loading && !loadError && (
        <div className="space-y-2">
          {items.map((b) => (
            <div key={b.fileName} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-line text-xs">
              <div><code>{b.fileName}</code> <span className="text-slate-500">({formatBytes(b.size)} · {formatTime(b.createdAt)})</span></div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="primary" disabled={busy} onClick={() => { void handleRestore(b); }}>{busyAction === `restore:${b.fileName}` ? '恢复中…' : '恢复'}</Button>
                <Button size="sm" variant="danger" disabled={busy} onClick={() => { void handleDelete(b); }}>{busyAction === `delete:${b.fileName}` ? '删除中…' : '删除'}</Button>
              </div>
            </div>
          ))}
          {!items.length && <p className="text-xs text-slate-400">暂无历史备份，首次保存后将自动生成。</p>}
        </div>
      )}
    </Modal>
  );
}

/** 打开 SSH 配置编辑器回调类型 */
type OpenSshConfigHandler = (key: string) => void;

interface SshKeyManagerPanelProps {
  /** 切换到 SSH 配置档案的回调 */
  onOpenSshConfig: OpenSshConfigHandler;
}

/** 渲染 SSH 密钥与授权公钥管理面板 SshKeyManagerPanel 组件。
 * @param props 组件 Props 属性对象
 */
export function SshKeyManagerPanel(props: SshKeyManagerPanelProps) {
  const { onOpenSshConfig } = props;
  const [detail, setDetail] = useState<ToolProfileDetail | null>(null);
  const [newPub, setNewPub] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError('');
    try {
      const r = await request<ToolProfileDetail>('/tool-configs/detail/ssh-authorized');
      setDetail(r);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e);
      setLoadError(message);
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleGenerateKey = async (): Promise<void> => {
    if (busyKey) {
      return;
    }
    setBusyKey('generate');
    try {
      const r = await request<{ publicKey: string; fingerprint: string }>('/tool-configs/ssh/generate-key', { method: 'POST', body: { comment: `dsh-${Date.now()}` } });
      showToast(`已生成新密钥对：${r.fingerprint}`, 'success');
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyPublicKey = async (publicKey: string): Promise<void> => {
    const copied = await copyTextToClipboard(publicKey);
    showToast(copied ? '公钥已复制到剪贴板' : '浏览器剪贴板不可用，请手动选中复制文本', copied ? 'success' : 'error');
  };

  const handleAuthorizeKey = async (fileName: string, publicKey: string): Promise<void> => {
    if (busyKey) {
      return;
    }
    setBusyKey(`authorize:${fileName}`);
    try {
      await request('/tool-configs/ssh/authorized-keys', { method: 'POST', body: { publicKey } });
      showToast('已加入 authorized_keys', 'success');
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveAuthorized = async (index: number, line: string): Promise<void> => {
    if (busyKey) {
      return;
    }
    setBusyKey(`remove:${index}`);
    try {
      const preview = line.length > 48 ? `${line.slice(0, 48)}…` : line;
      const ok = await confirmAction({ title: '删除授权公钥', message: `确认删除授权公钥「${preview}」？`, danger: true });
      if (!ok) {
        return;
      }
      await request('/tool-configs/ssh/authorized-keys', { method: 'POST', body: { action: 'remove', index } });
      showToast('已删除授权公钥', 'success');
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddAuthorized = async (): Promise<void> => {
    if (busyKey) {
      return;
    }
    const trimmed = newPub.trim();
    if (!trimmed) {
      showToast('请输入公钥内容', 'error');
      return;
    }
    setBusyKey('add-authorized');
    try {
      await request('/tool-configs/ssh/authorized-keys', { method: 'POST', body: { publicKey: trimmed } });
      setNewPub('');
      showToast('已添加授权公钥', 'success');
      await load();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const busy = busyKey !== null;

  return (
    <>
      <Card title="SSH 密钥与公钥" actions={<>
        <Button size="sm" disabled={busy} onClick={() => onOpenSshConfig('ssh-config')}>编辑 SSH 配置</Button>
        <Button size="sm" variant="primary" disabled={busy} onClick={() => { void handleGenerateKey(); }}>{busyKey === 'generate' ? '生成中…' : '生成 ED25519 密钥对'}</Button>
      </>}>
        <p className="text-xs text-slate-500 mb-3">密钥存放于 <code>/root/.ssh</code>，生成后可复制公钥或直接加入 authorized_keys。</p>
        {loading && !detail && <p className="text-xs text-slate-500 mb-3">正在加载 SSH 密钥信息…</p>}
        {!loading && loadError && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-red-600 mb-3">
            <span className="break-all">加载失败：{loadError}</span>
            <Button size="sm" onClick={() => { void load(); }}>重试</Button>
          </div>
        )}
        <div className="space-y-3">
          {(detail?.sshPublicKeys || []).map((k) => (
            <div key={k.file} className="p-3 rounded-lg border border-line text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><strong className="font-mono text-sm">{k.file}</strong> {k.privateExists ? <Badge tone="green">含私钥</Badge> : <Badge tone="gray">仅公钥</Badge>} <span className="text-slate-500 ml-2">{k.fingerprint}</span></div>
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => { void handleCopyPublicKey(k.publicKey); }}>复制公钥</Button>
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => { void handleAuthorizeKey(k.file, k.publicKey); }}>{busyKey === `authorize:${k.file}` ? '加入中…' : '加入 authorized_keys'}</Button>
                </div>
              </div>
              <div className="font-mono bg-slate-50 p-2 rounded break-all select-all">{k.publicKey}</div>
            </div>
          ))}
          {!(detail?.sshPublicKeys || []).length && !loading && !loadError && <p className="text-xs text-slate-500">尚未生成 SSH 密钥，点击「生成 ED25519 密钥对」创建。</p>}
        </div>
      </Card>

      <Card title="authorized_keys 授权公钥">
        <p className="text-xs text-slate-500 mb-3">可直接在此添加或删除授权公钥（供容器内自建 sshd 或其它校验工具使用，镜像默认未运行 SSH 服务端）；也可在「常用工具配置 → ssh-authorized」中编辑完整内容。</p>
        <div className="space-y-2 mb-3">
          {(detail?.authorizedLines || []).map((line, idx) => (
            <div key={`${idx}-${line.slice(0, 24)}`} className="flex items-center gap-2 text-xs">
              <span className="font-mono bg-slate-50 px-2 py-1.5 rounded flex-1 truncate" title={line}>{line}</span>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => { void handleRemoveAuthorized(idx, line); }}>{busyKey === `remove:${idx}` ? '删除中…' : '删除'}</Button>
            </div>
          ))}
          {!(detail?.authorizedLines || []).length && !loading && !loadError && <p className="text-xs text-slate-400">暂无授权公钥。</p>}
        </div>
        <div className="flex gap-2">
          <Input placeholder="粘贴公钥内容（ssh-ed25519 或 ssh-rsa）" value={newPub} disabled={busy} onChange={(e) => setNewPub(e.target.value)} />
          <Button variant="primary" disabled={busy} onClick={() => { void handleAddAuthorized(); }}>{busyKey === 'add-authorized' ? '添加中…' : '添加授权公钥'}</Button>
        </div>
      </Card>
    </>
  );
}

/** 渲染工具配置页 ToolConfigsPage 组件。
 */
export function ToolConfigsPage() {
  const [tab, setTab] = useState<'builtin' | 'ssh' | 'custom'>('builtin');
  const [builtins, setBuiltins] = useState<ToolProfileMeta[]>([]);
  const [customList, setCustomList] = useState<ToolProfileMeta[]>([]);
  const [selectedKey, setSelectedKey] = useState('maven-settings');
  const [detail, setDetail] = useState<ToolProfileDetail | null>(null);
  const [content, setContent] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [customDialog, setCustomDialog] = useState<CustomDialogState>({ open: false, name: '', path: '', note: '' });
  const [customSaving, setCustomSaving] = useState(false);
  const [removingCustomId, setRemovingCustomId] = useState<string | null>(null);
  const detailSeqRef = useRef(0);

  const isDirty = Boolean(detail) && content !== (detail?.content ?? '');
  const confirmDiscardIfDirty = useDirtyBlocker(isDirty);

  const loadLists = useCallback(async (): Promise<void> => {
    try {
      const r = await request<{ builtins?: ToolProfileMeta[]; custom?: ToolProfileMeta[] }>('/tool-configs');
      setBuiltins(r.builtins || []);
      setCustomList(r.custom || []);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, []);

  const loadDetail = useCallback(async (key: string): Promise<void> => {
    if (!key) {
      return;
    }
    const seq = detailSeqRef.current + 1;
    detailSeqRef.current = seq;
    setDetailLoading(true);
    try {
      const r = await request<ToolProfileDetail>(`/tool-configs/detail/${encodeURIComponent(key)}`);
      if (detailSeqRef.current !== seq) {
        return;
      }
      setDetail(r);
      setContent(r.content || '');
      setSelectedKey(key);
    } catch (e: unknown) {
      if (detailSeqRef.current !== seq) {
        return;
      }
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      if (detailSeqRef.current === seq) {
        setDetailLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadLists();
    void loadDetail('maven-settings');
  }, [loadLists, loadDetail]);

  const handleSave = useCallback(async (): Promise<void> => {
    if (!detail || detailLoading || saving) {
      return;
    }
    const saveKey = detail.key;
    const saveContent = content;
    if (saveContent === detail.content) {
      return;
    }
    setSaving(true);
    try {
      await request(`/tool-configs/save/${encodeURIComponent(saveKey)}`, { method: 'PUT', body: { content: saveContent } });
      // 保存成功仅把基线内容更新为已保存文本，保存期间的新输入继续保持未保存状态
      setDetail((prev) => (prev && prev.key === saveKey ? { ...prev, content: saveContent, exists: true } : prev));
      showToast('配置已保存', 'success');
      await loadLists();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSaving(false);
    }
  }, [detail, content, detailLoading, saving, loadLists]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') {
        return;
      }
      event.preventDefault();
      if (tab === 'builtin' && !customDialog.open && !backupsOpen && isDirty && !saving && !detailLoading) {
        void handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [tab, customDialog.open, backupsOpen, isDirty, saving, detailLoading, handleSave]);

  const handleSelectProfile = async (key: string): Promise<void> => {
    if (saving) {
      showToast('正在保存配置，请稍候再切换', 'info');
      return;
    }
    if (isDirty) {
      const ok = await confirmDiscardIfDirty('当前配置有未保存修改，确认放弃？');
      if (!ok) {
        return;
      }
    }
    await loadDetail(key);
  };

  const handleOpenSshConfig = async (key: string): Promise<void> => {
    if (saving) {
      showToast('正在保存配置，请稍候再切换', 'info');
      return;
    }
    if (isDirty) {
      const ok = await confirmDiscardIfDirty('当前配置有未保存修改，确认放弃？');
      if (!ok) {
        return;
      }
    }
    setTab('builtin');
    await loadDetail(key);
  };

  const handleEditCustomProfile = async (item: ToolProfileMeta): Promise<void> => {
    if (saving) {
      showToast('正在保存配置，请稍候再切换', 'info');
      return;
    }
    if (isDirty) {
      const ok = await confirmDiscardIfDirty('当前配置有未保存修改，确认放弃？');
      if (!ok) {
        return;
      }
    }
    setTab('builtin');
    await loadDetail(item.key);
  };

  const handleCopyPath = async (pathText: string): Promise<void> => {
    const copied = await copyTextToClipboard(pathText);
    showToast(copied ? '路径已复制到剪贴板' : '浏览器剪贴板不可用，请手动选中复制路径', copied ? 'success' : 'error');
  };

  const handleFillMavenTemplate = async (): Promise<void> => {
    if (isDirty) {
      const ok = await confirmAction({ title: '替换配置内容', message: '当前配置有未保存修改，确认放弃并填入模板？', danger: true });
      if (!ok) {
        return;
      }
    }
    setContent(MAVEN_ALIYUN_TEMPLATE);
  };

  const handleAppendNpmMirror = (): void => {
    setContent((prev) => (prev.trim() ? prev.trimEnd() + '\n' : '') + NPM_SAMPLE_TEMPLATE);
  };

  const closeCustomDialog = (): void => {
    if (!customSaving) {
      setCustomDialog({ open: false, name: '', path: '', note: '' });
    }
  };

  const handleSaveCustomMeta = async (): Promise<void> => {
    if (customSaving) {
      return;
    }
    const paths = customDialog.path.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!paths.length) {
      showToast('请填写至少一个配置文件路径', 'error');
      return;
    }
    setCustomSaving(true);
    try {
      const payload = { name: customDialog.name, path: paths[0], paths, note: customDialog.note };
      if (customDialog.id) {
        await request(`/tool-configs/custom/${customDialog.id}`, { method: 'PATCH', body: payload });
      } else {
        await request('/tool-configs/custom', { method: 'POST', body: payload });
      }
      showToast('自定义配置项已保存', 'success');
      setCustomDialog({ open: false, name: '', path: '', note: '' });
      await loadLists();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setCustomSaving(false);
    }
  };

  const handleRemoveCustom = async (item: ToolProfileMeta): Promise<void> => {
    if (removingCustomId || !item.id) {
      return;
    }
    const id = item.id;
    const ok = await confirmAction({ title: '删除自定义配置登记', message: `确认移除「${item.name}」的登记记录？磁盘文件不会被删除。`, danger: true });
    if (!ok) {
      return;
    }
    setRemovingCustomId(id);
    try {
      await request(`/tool-configs/custom/${id}`, { method: 'DELETE' });
      showToast('已移除登记', 'success');
      await loadLists();
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setRemovingCustomId(null);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-4">
        <Button variant={tab === 'builtin' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('builtin')}>常用工具配置</Button>
        <Button variant={tab === 'ssh' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('ssh')}>SSH 密钥管理</Button>
        <Button variant={tab === 'custom' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('custom')}>自定义配置</Button>
      </div>

      {tab === 'ssh' ? <SshKeyManagerPanel onOpenSshConfig={(k) => { void handleOpenSshConfig(k); }} /> : null}

      {tab === 'custom' ? (
        <Card title="自定义配置管理" actions={<>
          <Button size="sm" variant="primary" onClick={() => setCustomDialog({ open: true, name: '', path: '', note: '' })}>登记配置</Button>
        </>}>
          <p className="text-xs text-slate-500 mb-3">登记任意绝对路径的配置文件以进行内容编辑、保存前自动备份与历史恢复；一个档案可配置多个候选路径，优先使用首个已存在的文件。</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b border-line"><th className="py-2">名称</th><th>配置文件路径</th><th>状态</th><th>大小</th><th>备注</th><th>操作</th></tr></thead>
              <tbody>
                {customList.map((c) => (
                  <tr key={c.key} className="border-b border-slate-100">
                    <td className="py-2 font-medium">{c.name}</td>
                    <td className="font-mono text-xs">
                      <div>{c.path}</div>
                      {(c.candidates?.length || 0) > 1 && <div className="text-[11px] text-slate-400">共 {c.candidates?.length} 个候选路径</div>}
                    </td>
                    <td>{c.exists ? <Badge tone="green">已存在</Badge> : <Badge tone="gray">未创建</Badge>}</td>
                    <td className="text-xs">{formatBytes(c.size)}</td><td className="text-xs text-slate-500">{c.note}</td>
                    <td><div className="flex flex-wrap gap-1.5 py-1">
                      <Button size="sm" variant="primary" disabled={saving} onClick={() => { void handleEditCustomProfile(c); }}>编辑</Button>
                      <Button size="sm" onClick={() => setCustomDialog({ open: true, id: c.id, name: c.name, path: ((c.candidates && c.candidates.length ? c.candidates : [c.path])).join('\n'), note: c.note || '' })}>编辑登记</Button>
                      <Button size="sm" variant="danger" disabled={removingCustomId !== null} onClick={() => { void handleRemoveCustom(c); }}>{removingCustomId === c.id ? '移除中…' : '移除登记'}</Button>
                    </div></td>
                  </tr>
                ))}
                {!customList.length && <tr><td colSpan={6} className="py-5 text-center text-xs text-slate-400">暂未登记自定义配置，可登记 /work/.env 或 ~/.condarc 等路径进行编辑与备份</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {tab === 'builtin' ? (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <Card title="配置档案" className="lg:col-span-1">
            <div className="space-y-1.5">
              {builtins.map((p) => (
                <button key={p.key} type="button" disabled={saving} onClick={() => { void handleSelectProfile(p.key); }} className={`w-full text-left px-3 py-2 rounded-lg text-xs cursor-pointer border disabled:opacity-60 disabled:cursor-not-allowed ${selectedKey === p.key ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-transparent hover:bg-slate-50'}`}>
                  <div className="font-medium">{p.name}</div>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">{p.path}</div>
                </button>
              ))}
              {customList.length > 0 && <div className="pt-2 border-t border-line text-xs text-slate-500">已登记的自定义配置：</div>}
              {customList.map((c) => (
                <button key={c.key} type="button" disabled={saving} onClick={() => { void handleSelectProfile(c.key); }} className={`w-full text-left px-3 py-2 rounded-lg text-xs cursor-pointer border disabled:opacity-60 disabled:cursor-not-allowed ${selectedKey === c.key ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-transparent hover:bg-slate-50'}`}>
                  <div className="font-medium">{c.name}</div><div className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">{c.path}</div>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-400 mt-3">支持通过 /data/tool-profiles.json 扩展新的工具档案，无需修改代码。</p>
          </Card>

          <Card title={detail ? `配置内容：${detail.name}` : '配置内容'} className="lg:col-span-3"
            actions={detail ? <>
              <Button size="sm" disabled={detailLoading || saving} onClick={() => { void handleSelectProfile(detail.key); }}>重新读取</Button>
              <Button size="sm" disabled={detailLoading || saving} onClick={() => setBackupsOpen(true)}>历史备份</Button>
              <Button size="sm" variant="primary" disabled={detailLoading || saving || !isDirty} onClick={() => { void handleSave(); }}>{saving ? '保存中…' : '保存配置'}</Button>
            </> : undefined}>
            {detailLoading ? (
              <p className="text-xs text-slate-400 py-6 text-center">正在读取配置内容…</p>
            ) : detail ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-slate-600 break-all">{detail.path}</span>
                    <Button size="sm" onClick={() => { void handleCopyPath(detail.path); }}>复制路径</Button>
                  </span>
                  <span className="flex items-center gap-2">
                    {isDirty && <Badge tone="yellow">未保存</Badge>}
                    {detail.exists ? <Badge tone="green">已存在</Badge> : <Badge tone="yellow">未创建（保存时自动生成）</Badge>}
                    <span className="text-slate-400">{detail.mtime ? `修改于 ${formatTime(detail.mtime)}` : ''}</span>
                  </span>
                </div>
                <p className="text-xs text-slate-500 mb-3">{detail.hint} 保存前将自动备份当前内容。</p>
                <div className="flex flex-wrap gap-2 mb-2">
                  {detail.key === 'maven-settings' && <Button size="sm" disabled={saving} onClick={() => { void handleFillMavenTemplate(); }}>填入阿里云 Maven 镜像模板</Button>}
                  {detail.key.startsWith('npm-') && <Button size="sm" disabled={saving} onClick={handleAppendNpmMirror}>追加 npmmirror 源配置</Button>}
                </div>
                <Textarea rows={20} value={content} disabled={saving} onChange={(e) => setContent(e.target.value)} />
              </>
            ) : <p className="text-xs text-slate-400">请从左侧选择配置档案开始编辑。</p>}
          </Card>
        </div>
      ) : null}

      <ProfileBackupsModal
        profileKey={detail?.key || ''}
        open={backupsOpen}
        onClose={() => setBackupsOpen(false)}
        onRestored={async () => {
          if (detail) {
            await loadDetail(detail.key);
          }
          await loadLists();
        }}
      />

      <Modal open={customDialog.open} title={customDialog.id ? '编辑登记信息' : '登记自定义配置'} onClose={closeCustomDialog}
        footer={<ModalFooter onCancel={closeCustomDialog} onConfirm={() => void handleSaveCustomMeta()} confirmText={customSaving ? '保存中…' : '保存'} disabled={customSaving} />}>
        <div className="space-y-3">
          <div><label className="block text-xs mb-1">名称</label><Input value={customDialog.name} onChange={(e) => setCustomDialog({ ...customDialog, name: e.target.value })} placeholder="例如：项目环境变量" /></div>
          <div><label className="block text-xs mb-1">配置文件路径（每行一个候选路径，自动选用首个已存在的文件）</label><Textarea rows={3} value={customDialog.path} onChange={(e) => setCustomDialog({ ...customDialog, path: e.target.value })} placeholder="/work/.env&#10;/root/.condarc" /></div>
          <div><label className="block text-xs mb-1">备注</label><Input value={customDialog.note} onChange={(e) => setCustomDialog({ ...customDialog, note: e.target.value })} /></div>
        </div>
      </Modal>
    </div>
  );
}
