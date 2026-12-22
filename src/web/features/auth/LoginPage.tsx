// 登录页面组件：渲染密码登录表单，登录成功后回跳来源地址
import { useEffect, useState, type FormEvent } from 'react';

import { useNavigate, useSearchParams } from 'react-router';

import { ROUTER_BASENAME, ROUTES } from '@/config/constants';
import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { useI18n } from '@/shared/i18n';

/** 渲染 LoginPage 对应的 React 界面组件。
 */
export function LoginPage() {
  // 待处理的值，供后续处理使用
  const { t } = useI18n();
  // 待处理的值，供后续处理使用
  const [password, setPassword] = useState('');
  // 待处理的值，供后续处理使用
  const [error, setError] = useState('');
  // 待处理的值，供后续处理使用
  const [submitting, setSubmitting] = useState(false);
  // 待处理的值，供后续处理使用
  const [params] = useSearchParams();
  // 局部变量 navigate 用于当前步骤处理
  const navigate = useNavigate();

  /** useEffect 字段配置 */
  useEffect(() => {
    document.title = `${t('loginTitle')} - ${t('appName')}`;
  }, [t]);

  /** handleSubmit 处理逻辑。
   * @param event event 入参
   * @returns 处理结果
   */
  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    /** setSubmitting 字段配置 */
    setSubmitting(true);
    /** setError 字段配置 */
    setError('');
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      await request('/auth/login', { method: 'POST', body: { password } });
      // 来源路径统一为站内绝对路径（含 /__admin 前缀或 DSH 根路径）
      // 局部变量 from 用于当前步骤处理
      const from = params.get('from') || '';
      // 仅接受以单斜杠开头且非登录页自身的站内路径，防止开放重定向与循环跳转
      // 局部变量 safeTarget 用于当前步骤处理
      const safeTarget = from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/\\') && !from.startsWith('/__admin/login')
        ? from
        : `${ROUTER_BASENAME}${ROUTES.overview}`;
      window.location.assign(safeTarget);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** setError 字段配置 */
      setError(e instanceof Error ? e.message : '登录失败，请检查密码后重试');
      /** setSubmitting 字段配置 */
      setSubmitting(false);
    }
  };

  /** return  字段配置 */
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-slate-50 to-slate-100 p-4">
      <Card className="w-full max-w-sm !mb-0 shadow-xl">
        <div className="flex items-center justify-center mb-5">
          <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium">DSH Admin</span>
        </div>
        <h1 className="text-xl font-semibold mb-1">{t('loginTitle')}</h1>
        <p className="text-xs text-slate-500 mb-6">{t('loginSubtitle')}</p>
        <form onSubmit={handleSubmit}>
          <label className="block text-sm font-medium mb-1.5" htmlFor="login-password">{t('password')}</label>
          <Input id="login-password" type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('passwordPlaceholder')} />
          <div className="min-h-5 text-xs text-red-600 mt-2">{error}</div>
          <Button type="submit" variant="primary" disabled={submitting} className="w-full mt-2">
            {submitting ? t('loggingIn') : t('loginAction')}
          </Button>
        </form>
      </Card>
    </div>
  );
}
