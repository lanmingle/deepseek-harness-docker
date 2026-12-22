// 设置-常规设置子页：npm 源查看/修改/默认恢复/连通测试与公开路径前缀管理
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { showToast } from '@/stores/feedbackStore';

export function GeneralSettingsPage() {
  const [registry, setRegistry] = useState('');
  const [effective, setEffective] = useState('');
  const [testMsg, setTestMsg] = useState('');
  const [prefixInput, setPrefixInput] = useState('');
  const [prefixes, setPrefixes] = useState<string[]>([]);

  useEffect(() => {
    void request<{ registry: { effective: string; saved: string | null }; publicPathPrefixes: string[] }>('/settings').then((r) => {
      setRegistry(r.registry.saved || '');
      setEffective(r.registry.effective);
      setPrefixes(r.publicPathPrefixes || []);
    }).catch((e: unknown) => {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    });
  }, []);

  const handleSaveRegistry = async (value: string): Promise<void> => {
    try {
      const r = await request<{ registry: { effective: string } }>('/settings/registry', { method: 'POST', body: { registry: value } });
      setEffective(r.registry.effective);
      setRegistry(value ? r.registry.effective : '');
      showToast('npm 源已更新', 'success');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleTestRegistry = async (): Promise<void> => {
    setTestMsg('测试中…');
    try {
      const r = await request<{ ok: boolean; status?: number; latencyMs: number; error?: string }>('/settings/registry/test', { method: 'POST', body: { registry: registry || effective } });
      setTestMsg(r.ok ? `连接成功：HTTP ${r.status}，延迟 ${r.latencyMs} ms` : `连接失败：${r.error || ''}（${r.latencyMs} ms）`);
    } catch (e: unknown) {
      setTestMsg(`连接失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleSavePrefixes = async (next: string[]): Promise<void> => {
    try {
      const r = await request<{ publicPathPrefixes: string[] }>('/settings/public-prefixes', { method: 'POST', body: { prefixes: next } });
      setPrefixes(r.publicPathPrefixes);
      setPrefixInput('');
      showToast('公开路径前缀已更新', 'success');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <>
      <Card title="npm 源设置">
        <p className="text-xs text-slate-500 mb-3">当前生效源：<code>{effective}</code>（修改后同时作用于 DSH 程序安装与插件安装）</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="!w-80" value={registry} onChange={(e) => setRegistry(e.target.value)} placeholder="例如 https://registry.npmmirror.com（留空使用默认源）" />
          <Button variant="primary" onClick={() => handleSaveRegistry(registry.trim())}>保存设置</Button>
          <Button onClick={() => handleSaveRegistry('')}>恢复默认</Button>
          <Button onClick={handleTestRegistry}>测试连通性</Button>
        </div>
        {testMsg && <p className="text-xs text-slate-600 mt-2">{testMsg}</p>}
      </Card>

      <Card title="公开路径前缀">
        <p className="text-xs text-slate-500 mb-3">默认所有非 /__admin 路径均需登录后访问。若移动端应用（如 /api/mobile/）或 Webhook 回调需匿名访问插件，可在此添加路径前缀；插件自身鉴权仍然生效。</p>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Input className="!w-80" value={prefixInput} onChange={(e) => setPrefixInput(e.target.value)} placeholder="例如 /api/mobile/" />
          <Button variant="primary" onClick={() => prefixInput.trim() && void handleSavePrefixes([...prefixes, prefixInput.trim()])}>添加前缀</Button>
        </div>
        <div className="space-y-1.5">
          {prefixes.map((p) => (
            <div key={p} className="flex items-center justify-between px-3 py-2 rounded-lg border border-line text-sm">
              <code>{p}</code>
              <Button size="sm" variant="danger" onClick={() => handleSavePrefixes(prefixes.filter((x) => x !== p))}>删除</Button>
            </div>
          ))}
          {!prefixes.length && <p className="text-xs text-slate-400">当前未配置公开路径前缀。</p>}
        </div>
      </Card>
    </>
  );
}
