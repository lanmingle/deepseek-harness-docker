// 设置-常规设置子页：npm 源查看与修改、默认恢复、连通测试，以及公开路径前缀管理
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { confirmAction, showToast } from '@/stores/feedbackStore';

interface RegistryInfo {
  default?: string;
  saved: string | null;
  effective: string;
}

interface SettingsResponse {
  registry: RegistryInfo;
  publicPathPrefixes: string[];
}

interface RegistryTestResponse {
  ok: boolean;
  status?: number;
  latencyMs: number;
  error?: string | null;
}

interface TestResult {
  tone: 'ok' | 'fail' | 'pending';
  message: string;
}

export function GeneralSettingsPage() {
  const [registry, setRegistry] = useState('');
  const [effective, setEffective] = useState('');
  const [registrySavedHint, setRegistrySavedHint] = useState(false);
  const [savingRegistry, setSavingRegistry] = useState(false);
  const [testingRegistry, setTestingRegistry] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [prefixInput, setPrefixInput] = useState('');
  const [prefixes, setPrefixes] = useState<string[]>([]);
  const [savingPrefixes, setSavingPrefixes] = useState(false);
  const registryEditedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    request<SettingsResponse>('/settings')
      .then((r) => {
        if (cancelled) {
          return;
        }
        // 输入框以已保存值为准（saved 为 null 时留空），用户已编辑时不被晚到的响应覆盖
        if (!registryEditedRef.current) {
          setRegistry(r.registry.saved || '');
        }
        setEffective(r.registry.effective);
        setPrefixes(r.publicPathPrefixes || []);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          showToast(e instanceof Error ? e.message : String(e), 'error');
        }
      });
    return () => { cancelled = true; };
  }, []);

  const handleRegistryChange = (value: string): void => {
    registryEditedRef.current = true;
    setRegistry(value);
    setRegistrySavedHint(false);
  };

  const handleSaveRegistry = async (value: string): Promise<void> => {
    if (savingRegistry) {
      return;
    }
    const cleaned = value.trim().replace(/\/+$/, '');
    if (cleaned && !/^https?:\/\//i.test(cleaned)) {
      showToast('npm 源必须以 http:// 或 https:// 开头', 'error');
      return;
    }
    setSavingRegistry(true);
    try {
      const r = await request<{ registry: RegistryInfo }>('/settings/registry', { method: 'POST', body: { registry: cleaned } });
      setEffective(r.registry.effective);
      setRegistry(r.registry.saved || '');
      registryEditedRef.current = false;
      setRegistrySavedHint(true);
      setTestResult(null);
      showToast('npm 源已保存', 'success');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSavingRegistry(false);
    }
  };

  const handleTestRegistry = async (): Promise<void> => {
    if (testingRegistry) {
      return;
    }
    setTestingRegistry(true);
    setTestResult({ tone: 'pending', message: '正在测试连通性…' });
    try {
      const r = await request<RegistryTestResponse>('/settings/registry/test', { method: 'POST', body: { registry: registry.trim() || effective } });
      if (r.ok) {
        setTestResult({ tone: 'ok', message: `连接成功：HTTP ${r.status}，延迟 ${r.latencyMs} ms` });
      } else {
        setTestResult({ tone: 'fail', message: `连接失败：${r.error || '未知错误'}（${r.latencyMs} ms）` });
      }
    } catch (e: unknown) {
      setTestResult({ tone: 'fail', message: `连接失败：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setTestingRegistry(false);
    }
  };

  const handleSavePrefixes = async (next: string[], addedValue: string): Promise<void> => {
    if (savingPrefixes) {
      return;
    }
    setSavingPrefixes(true);
    try {
      const r = await request<{ publicPathPrefixes: string[] }>('/settings/public-prefixes', { method: 'POST', body: { prefixes: next } });
      setPrefixes(r.publicPathPrefixes || []);
      if (addedValue) {
        setPrefixInput('');
      }
      showToast('公开路径前缀已更新', 'success');
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSavingPrefixes(false);
    }
  };

  const handleAddPrefix = async (): Promise<void> => {
    if (savingPrefixes) {
      return;
    }
    const value = prefixInput.trim();
    if (!value) {
      showToast('请输入路径前缀，例如 /api/mobile/', 'error');
      return;
    }
    if (prefixes.includes(value)) {
      showToast('该路径前缀已存在', 'error');
      return;
    }
    const ok = await confirmAction({
      title: '添加公开路径前缀',
      message: `添加「${value}」后将立即允许未登录请求访问该前缀下的插件路径（插件自身鉴权仍然生效），确认添加？`,
      danger: true,
    });
    if (!ok) {
      return;
    }
    await handleSavePrefixes([...prefixes, value], value);
  };

  const handleRemovePrefix = async (value: string): Promise<void> => {
    if (savingPrefixes) {
      return;
    }
    const ok = await confirmAction({
      title: '删除公开路径前缀',
      message: `删除「${value}」后将立即要求登录后才能访问该前缀下的路径，确认删除？`,
      danger: true,
    });
    if (!ok) {
      return;
    }
    await handleSavePrefixes(prefixes.filter((x) => x !== value), '');
  };

  const handlePrefixKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    // 输入法组合态按回车只确认候选词，不提交前缀
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void handleAddPrefix();
    }
  };

  const testMsgClass = testResult?.tone === 'ok' ? 'text-green-600' : testResult?.tone === 'fail' ? 'text-red-600' : 'text-slate-500';

  return (
    <>
      <Card title="npm 源设置">
        <p className="text-xs text-slate-500 mb-3">当前生效源：<code>{effective}</code>（修改后同时作用于 DSH 程序安装与插件安装）</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="!w-80" value={registry} disabled={savingRegistry} onChange={(e) => handleRegistryChange(e.target.value)} placeholder="例如 https://registry.npmmirror.com（留空使用默认源）" />
          <Button variant="primary" disabled={savingRegistry} onClick={() => handleSaveRegistry(registry)}>{savingRegistry ? '保存中…' : '保存设置'}</Button>
          <Button disabled={savingRegistry} onClick={() => handleSaveRegistry('')}>恢复默认</Button>
          <Button disabled={testingRegistry || savingRegistry} onClick={handleTestRegistry}>{testingRegistry ? '测试中…' : '测试连通性'}</Button>
          {registrySavedHint && <span className="text-xs text-green-600">已保存</span>}
        </div>
        {testResult && <p className={`text-xs mt-2 ${testMsgClass}`}>{testResult.message}</p>}
      </Card>

      <Card title="公开路径前缀">
        <p className="text-xs text-slate-500 mb-3">默认所有非 /__admin 路径均需登录后访问。若移动端应用（如 /api/mobile/）或 Webhook 回调需匿名访问插件，可在此添加路径前缀；插件自身鉴权仍然生效。增删前缀会立即改变匿名访问范围。</p>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Input className="!w-80" value={prefixInput} disabled={savingPrefixes} onChange={(e) => setPrefixInput(e.target.value)} onKeyDown={handlePrefixKeyDown} placeholder="例如 /api/mobile/（回车添加）" />
          <Button variant="primary" disabled={savingPrefixes} onClick={handleAddPrefix}>{savingPrefixes ? '保存中…' : '添加前缀'}</Button>
        </div>
        <div className="space-y-1.5">
          {prefixes.map((p) => (
            <div key={p} className="flex items-center justify-between px-3 py-2 rounded-lg border border-line text-sm">
              <code>{p}</code>
              <Button size="sm" variant="danger" disabled={savingPrefixes} onClick={() => handleRemovePrefix(p)}>删除</Button>
            </div>
          ))}
          {!prefixes.length && <p className="text-xs text-slate-400">当前未配置公开路径前缀。</p>}
        </div>
      </Card>
    </>
  );
}
