// 独立「工具配置」菜单页：本地常用工具默认配置文件 CRUD、SSH 密钥管理、自定义配置登记与历史备份恢复
import { useCallback, useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input, Textarea } from '@/shared/components/ui/Input';
import { Modal, ModalFooter } from '@/shared/components/ui/Modal';
import { useI18n } from '@/shared/i18n';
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

interface ProfileBackupsModalProps {
  /** 当前工具配置档案标识 */
  profileKey: string;
  /** 弹窗是否打开 */
  open: boolean;
  /** 关闭弹窗回调。
   */
  onClose: () => void;
  /** 备份恢复完成回调。
   */
  onRestored: () => Promise<void>;
}

function ProfileBackupsModal(props: ProfileBackupsModalProps) {
  const [items, setItems] = useState<{ fileName: string; size: number; createdAt: string }[]>([]);
  const { lang } = useI18n();
  const { profileKey, open, onClose, onRestored } = props;

  const load = useCallback(async (): Promise<void> => {
    if (!profileKey) {
      return;
    }
    const r = await request<{ items: { fileName: string; size: number; createdAt: string }[] }>(`/tool-configs/backups/${encodeURIComponent(profileKey)}`);
    setItems(r.items || []);
  }, [profileKey]);

  useEffect(() => { if (open) {
    void load();
  } }, [open, load]);

  return (
    <Modal open={open} title="历史备份" onClose={onClose} maxWidth={700} footer={<ModalFooter onCancel={onClose} onConfirm={onClose} confirmText="关闭" />}>
      <p className="text-xs text-slate-500 mb-3">每次保存配置前自动保留最近 10 份历史备份。</p>
      <div className="space-y-2">
        {items.map((b) => (
          <div key={b.fileName} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-line text-xs">
            <div><code>{b.fileName}</code> <span className="text-slate-500">({formatBytes(b.size)} · {formatTime(b.createdAt, lang)})</span></div>
            <div className="flex gap-1.5">
              <Button size="sm" variant="primary" onClick={async () => {
                const ok = await confirmAction({ title: '恢复备份', message: `使用备份 ${b.fileName} 覆盖当前配置？当前内容会先自动备份一次。` });
                if (!ok) {
                  return;
                }
                await request(`/tool-configs/restore/${encodeURIComponent(profileKey)}`, { method: 'POST', body: { fileName: b.fileName } });
                showToast('已恢复所选备份', 'success');
                onClose();
                await onRestored();
              }}>恢复</Button>
              <Button size="sm" variant="danger" onClick={async () => {
                await request(`/tool-configs/backups/${encodeURIComponent(profileKey)}`, { method: 'DELETE', body: { fileName: b.fileName } });
                await load();
              }}>删除</Button>
            </div>
          </div>
        ))}
        {!items.length && <p className="text-xs text-slate-400">暂无历史备份，首次保存后将自动生成。</p>}
      </div>
    </Modal>
  );
}

/** 打开 SSH 配置编辑器回调类型 */
type OpenSshConfigHandler = (key: string) => void;

interface SshKeyManagerPanelProps {
  /** 切换到 SSH 配置档案的回调 */
  onOpenSshConfig: OpenSshConfigHandler;
}

function SshKeyManagerPanel(props: SshKeyManagerPanelProps) {
  const [detail, setDetail] = useState<ToolProfileDetail | null>(null);

  const load = useCallback(async (): Promise<void> => {
    const r = await request<ToolProfileDetail>('/tool-configs/detail/ssh-authorized');
    setDetail(r);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const [newPub, setNewPub] = useState('');

  const copyText = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('公钥已复制到剪贴板', 'success');
    } catch {
      showToast('浏览器剪贴板不可用，请手动选中复制文本', 'error');
    }
  };

  return (
    <>
      <Card title="SSH 密钥与公钥" actions={<>
        <Button size="sm" onClick={() => props.onOpenSshConfig('ssh-config')}>编辑 SSH 配置</Button>
        <Button size="sm" variant="primary" onClick={async () => {
          try {
            const r = await request<{ publicKey: string; fingerprint: string }>('/tool-configs/ssh/generate-key', { method: 'POST', body: { comment: `dsh-${Date.now()}` } });
            showToast(`已生成新密钥对：${r.fingerprint}`, 'success');
            await load();
          } catch (e: unknown) { showToast(e instanceof Error ? e.message : String(e), 'error'); }
        }}>生成 ED25519 密钥对</Button>
      </>}>
        <p className="text-xs text-slate-500 mb-3">密钥存放于 <code>/root/.ssh</code>，生成后可复制公钥或直接加入 authorized_keys。</p>
        <div className="space-y-3">
          {(detail?.sshPublicKeys || []).map((k) => (
            <div key={k.file} className="p-3 rounded-lg border border-line text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><strong className="font-mono text-sm">{k.file}</strong> {k.privateExists ? <Badge tone="green">含私钥</Badge> : <Badge tone="gray">仅公钥</Badge>} <span className="text-slate-500 ml-2">{k.fingerprint}</span></div>
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => copyText(k.publicKey)}>复制公钥</Button>
                  <Button size="sm" variant="primary" onClick={async () => {
                    await request('/tool-configs/ssh/authorized-keys', { method: 'POST', body: { publicKey: k.publicKey } });
                    showToast('已加入 authorized_keys', 'success');
                    await load();
                  }}>加入 authorized_keys</Button>
                </div>
              </div>
              <div className="font-mono bg-slate-50 p-2 rounded break-all select-all">{k.publicKey}</div>
            </div>
          ))}
          {!(detail?.sshPublicKeys || []).length && <p className="text-xs text-slate-500">尚未生成 SSH 密钥，点击「生成 ED25519 密钥对」创建。</p>}
        </div>
      </Card>

      <Card title="authorized_keys 授权公钥">
        <p className="text-xs text-slate-500 mb-3">可直接在此添加或删除授权公钥，也可在「常用工具配置 → ssh-authorized」中编辑完整内容。</p>
        <div className="space-y-2 mb-3">
          {(detail?.authorizedLines || []).map((line, idx) => (
            <div key={`${idx}-${line.slice(0, 24)}`} className="flex items-center gap-2 text-xs">
              <span className="font-mono bg-slate-50 px-2 py-1.5 rounded flex-1 truncate" title={line}>{line}</span>
              <Button size="sm" variant="danger" onClick={async () => {
                await request('/tool-configs/ssh/authorized-keys', { method: 'POST', body: { action: 'remove', index: idx } });
                await load();
              }}>删除</Button>
            </div>
          ))}
          {!(detail?.authorizedLines || []).length && <p className="text-xs text-slate-400">暂无授权公钥。</p>}
        </div>
        <div className="flex gap-2">
          <Input placeholder="粘贴公钥内容（ssh-ed25519 或 ssh-rsa）" value={newPub} onChange={(e) => setNewPub(e.target.value)} />
          <Button variant="primary" onClick={async () => {
            if (!newPub.trim()) {
              return;
            }
            try {
              await request('/tool-configs/ssh/authorized-keys', { method: 'POST', body: { publicKey: newPub.trim() } });
              setNewPub('');
              showToast('已添加授权公钥', 'success');
              await load();
            } catch (e: unknown) { showToast(e instanceof Error ? e.message : String(e), 'error'); }
          }}>添加授权公钥</Button>
        </div>
      </Card>
    </>
  );
}

export function ToolConfigsPage() {
  const [tab, setTab] = useState<'builtin' | 'ssh' | 'custom'>('builtin');
  const [builtins, setBuiltins] = useState<ToolProfileMeta[]>([]);
  const [customList, setCustomList] = useState<ToolProfileMeta[]>([]);
  const [selectedKey, setSelectedKey] = useState('maven-settings');
  const [detail, setDetail] = useState<ToolProfileDetail | null>(null);
  const [content, setContent] = useState('');
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [customDialog, setCustomDialog] = useState<{ open: boolean; id?: string; name: string; path: string; note: string }>({ open: false, name: '', path: '', note: '' });

  const loadLists = useCallback(async (): Promise<void> => {
    const r = await request<{ builtins: ToolProfileMeta[]; custom: ToolProfileMeta[] }>('/tool-configs');
    setBuiltins(r.builtins || []);
    setCustomList(r.custom || []);
  }, []);

  const loadDetail = useCallback(async (key: string): Promise<void> => {
    if (!key) {
      return;
    }
    try {
      const r = await request<ToolProfileDetail>(`/tool-configs/detail/${encodeURIComponent(key)}`);
      setDetail(r);
      setContent(r.content || '');
      setSelectedKey(key);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  }, []);

  useEffect(() => { void loadLists(); void loadDetail('maven-settings'); }, [loadLists, loadDetail]);

  const handleSave = async (): Promise<void> => {
    if (!detail) {
      return;
    }
    try {
      await request(`/tool-configs/save/${encodeURIComponent(detail.key)}`, { method: 'PUT', body: { content } });
      showToast('配置已保存', 'success');
      await loadLists();
      await loadDetail(detail.key);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleSaveCustomMeta = async (): Promise<void> => {
    const paths = customDialog.path.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!paths.length) {
      showToast('请填写至少一个配置文件路径', 'error');
      return;
    }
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
    }
  };

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-4">
        <Button variant={tab === 'builtin' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('builtin')}>常用工具配置</Button>
        <Button variant={tab === 'ssh' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('ssh')}>SSH 密钥管理</Button>
        <Button variant={tab === 'custom' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('custom')}>自定义配置</Button>
      </div>

      {tab === 'ssh' ? <SshKeyManagerPanel onOpenSshConfig={(k) => { setTab('builtin'); void loadDetail(k); }} /> : null}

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
                      <Button size="sm" variant="primary" onClick={() => { setTab('builtin'); void loadDetail(c.key); }}>编辑</Button>
                      <Button size="sm" onClick={() => setCustomDialog({ open: true, id: c.id, name: c.name, path: ((c.candidates && c.candidates.length ? c.candidates : [c.path])).join('\n'), note: c.note || '' })}>编辑登记</Button>
                      <Button size="sm" variant="danger" onClick={async () => {
                        const ok = await confirmAction({ title: '删除自定义配置登记', message: `确认移除「${c.name}」的登记记录？磁盘文件默认保留。`, danger: true });
                        if (!ok) {
                          return;
                        }
                        await request(`/tool-configs/custom/${c.id}`, { method: 'DELETE' });
                        await loadLists();
                      }}>移除登记</Button>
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
                <button key={p.key} type="button" onClick={() => loadDetail(p.key)} className={`w-full text-left px-3 py-2 rounded-lg text-xs cursor-pointer border ${selectedKey === p.key ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-transparent hover:bg-slate-50'}`}>
                  <div className="font-medium">{p.name}</div>
                  <div className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">{p.path}</div>
                </button>
              ))}
              {customList.length > 0 && <div className="pt-2 border-t border-line text-xs text-slate-500">已登记的自定义配置：</div>}
              {customList.map((c) => (
                <button key={c.key} type="button" onClick={() => loadDetail(c.key)} className={`w-full text-left px-3 py-2 rounded-lg text-xs cursor-pointer border ${selectedKey === c.key ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-transparent hover:bg-slate-50'}`}>
                  <div className="font-medium">{c.name}</div><div className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">{c.path}</div>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-400 mt-3">支持通过 /data/tool-profiles.json 扩展新的工具档案，无需修改代码。</p>
          </Card>

          <Card title={detail ? `配置内容：${detail.name}` : '配置内容'} className="lg:col-span-3"
            actions={detail ? <>
              <Button size="sm" onClick={() => loadDetail(detail.key)}>重新读取</Button>
              <Button size="sm" onClick={() => setBackupsOpen(true)}>历史备份</Button>
              <Button size="sm" variant="primary" onClick={handleSave}>保存配置</Button>
            </> : undefined}>
            {detail ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
                  <span className="font-mono text-slate-600 break-all">{detail.path}</span>
                  <span className="flex items-center gap-2">
                    {detail.exists ? <Badge tone="green">已存在</Badge> : <Badge tone="yellow">未创建（保存时自动生成）</Badge>}
                    <span className="text-slate-400">{detail.mtime ? `修改于 ${detail.mtime.slice(0, 19).replace('T', ' ')}` : ''}</span>
                  </span>
                </div>
                <p className="text-xs text-slate-500 mb-3">{detail.hint} 保存前将自动备份当前内容。</p>
                <div className="flex flex-wrap gap-2 mb-2">
                  {detail.key === 'maven-settings' && <Button size="sm" onClick={() => setContent(MAVEN_ALIYUN_TEMPLATE)}>填入阿里云 Maven 镜像模板</Button>}
                  {detail.key.startsWith('npm-') && <Button size="sm" onClick={() => setContent((content.trim() ? content.trimEnd() + '\n' : '') + NPM_SAMPLE_TEMPLATE)}>追加 npmmirror 源配置</Button>}
                </div>
                <Textarea rows={20} value={content} onChange={(e) => setContent(e.target.value)} />
              </>
            ) : <p className="text-xs text-slate-400">请从左侧选择配置档案开始编辑。</p>}
          </Card>
        </div>
      ) : null}

      <ProfileBackupsModal profileKey={detail?.key || ''} open={backupsOpen} onClose={() => setBackupsOpen(false)} onRestored={async () => { await loadDetail(selectedKey); }} />

      <Modal open={customDialog.open} title={customDialog.id ? '编辑登记信息' : '登记自定义配置'} onClose={() => setCustomDialog({ open: false, name: '', path: '', note: '' })}
        footer={<ModalFooter onCancel={() => setCustomDialog({ open: false, name: '', path: '', note: '' })} onConfirm={handleSaveCustomMeta} confirmText="保存" />}>
        <div className="space-y-3">
          <div><label className="block text-xs mb-1">名称</label><Input value={customDialog.name} onChange={(e) => setCustomDialog({ ...customDialog, name: e.target.value })} placeholder="例如：项目环境变量" /></div>
          <div><label className="block text-xs mb-1">配置文件路径（每行一个候选路径，自动选用首个已存在的文件）</label><Textarea rows={3} value={customDialog.path} onChange={(e) => setCustomDialog({ ...customDialog, path: e.target.value })} placeholder="/work/.env&#10;/root/.condarc" /></div>
          <div><label className="block text-xs mb-1">备注</label><Input value={customDialog.note} onChange={(e) => setCustomDialog({ ...customDialog, note: e.target.value })} /></div>
        </div>
      </Modal>
    </div>
  );
}
