// 设置-常规设置子页：npm 源查看/修改/默认恢复/连通测试与公开路径前缀管理
import { useEffect, useState } from 'react';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { showToast } from '@/stores/feedbackStore';

/** 渲染 GeneralSettingsPage 对应的 React 界面组件。
 */
export function GeneralSettingsPage() {
  // 待处理的值，供后续处理使用
  const [registry, setRegistry] = useState('');
  // 待处理的值，供后续处理使用
  const [effective, setEffective] = useState('');
  // 待处理的值，供后续处理使用
  const [testMsg, setTestMsg] = useState('');
  // 待处理的值，供后续处理使用
  const [prefixInput, setPrefixInput] = useState('');
  // 待处理的值，供后续处理使用
  const [prefixes, setPrefixes] = useState<string[]>([]);

  /** useEffect 字段配置 */
  useEffect(() => {
    void request<{ registry: { effective: string; saved: string | null }; publicPathPrefixes: string[] }>('/settings').then((r) => {
      /** setRegistry 字段配置 */
      setRegistry(r.registry.saved || '');
      /** setEffective 字段配置 */
      setEffective(r.registry.effective);
      /** setPrefixes 字段配置 */
      setPrefixes(r.publicPathPrefixes || []);
    }).catch((e: unknown) => {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    });
  }, []);

  /** handleSaveRegistry 处理逻辑。
   * @param value 目标值
   * @returns 处理结果
   */
  const handleSaveRegistry = async (value: string): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ registry: { effective: string } }>('/settings/registry', { method: 'POST', body: { registry: value } });
      /** setEffective 字段配置 */
      setEffective(r.registry.effective);
      /** setRegistry 字段配置 */
      setRegistry(value ? r.registry.effective : '');
      /** showToast 字段配置 */
      showToast('npm 源已更新', 'success');
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** handleTestRegistry 处理逻辑。
   * @returns 处理结果
   */
  const handleTestRegistry = async (): Promise<void> => {
    /** setTestMsg 字段配置 */
    setTestMsg('测试中...');
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ ok: boolean; status?: number; latencyMs: number; error?: string }>('/settings/registry/test', { method: 'POST', body: { registry: registry || effective } });
      /** setTestMsg 字段配置 */
      setTestMsg(r.ok ? `连接成功！HTTP ${r.status}，延迟 ${r.latencyMs} ms` : `连接失败：${r.error || ''} (${r.latencyMs}ms)`);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** setTestMsg 字段配置 */
      setTestMsg(`连接失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** handleSavePrefixes 处理逻辑。
   * @param next next 入参
   * @returns 处理结果
   */
  const handleSavePrefixes = async (next: string[]): Promise<void> => {
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      // 调用返回的结果对象，供后续处理使用
      const r = await request<{ publicPathPrefixes: string[] }>('/settings/public-prefixes', { method: 'POST', body: { prefixes: next } });
      /** setPrefixes 字段配置 */
      setPrefixes(r.publicPathPrefixes);
      /** setPrefixInput 字段配置 */
      setPrefixInput('');
      /** showToast 字段配置 */
      showToast('公开路径前缀已更新', 'success');
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
  return (
    <>
      <Card title="npm 源设置">
        <p className="text-xs text-slate-500 mb-3">当前生效源：<code>{effective}</code>（修改后同时作用于程序安装与插件安装）</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="!w-80" value={registry} onChange={(e) => setRegistry(e.target.value)} placeholder="例如 https://registry.npmmirror.com（留空为默认源）" />
          <Button variant="primary" onClick={() => handleSaveRegistry(registry.trim())}>保存源</Button>
          <Button onClick={() => handleSaveRegistry('')}>恢复默认</Button>
          <Button onClick={handleTestRegistry}>测试连通性</Button>
        </div>
        {testMsg && <p className="text-xs text-slate-600 mt-2">{testMsg}</p>}
      </Card>

      <Card title="公开路径前缀（免管理台登录直接透传给 DSH）">
        <p className="text-xs text-slate-500 mb-3">默认所有非 /__admin 路径都需要登录 Cookie。若手机 App 直连（如 /api/mobile/）或 webhook 回调需要匿名直达插件，可添加前缀放行（插件自身鉴权仍生效）。</p>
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
          {!prefixes.length && <p className="text-xs text-slate-400">当前为空：全部非管理路由均需登录后访问。</p>}
        </div>
      </Card>
    </>
  );
}
