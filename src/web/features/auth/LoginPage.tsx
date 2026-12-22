// 登录页面组件：渲染密码登录表单，登录成功后回跳来源地址
import { useEffect, useState, type FormEvent } from 'react';

import { useNavigate, useSearchParams } from 'react-router';

import { ROUTER_BASENAME, ROUTES } from '@/config/constants';
import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { useI18n } from '@/shared/i18n';

export function LoginPage() {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [params] = useSearchParams();
  const navigate = useNavigate();

  useEffect(() => {
    document.title = `${t('loginTitle')} - ${t('appName')}`;
  }, [t]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await request('/auth/login', { method: 'POST', body: { password } });
      // 来源路径统一为站内绝对路径（含 /__admin 前缀或 DSH 根路径）
      const from = params.get('from') || '';
      // 仅接受以单斜杠开头且非登录页自身的站内路径，防止开放重定向与循环跳转
      const safeTarget = from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/\\') && !from.startsWith('/__admin/login')
        ? from
        : `${ROUTER_BASENAME}${ROUTES.overview}`;
      window.location.assign(safeTarget);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : '登录失败，请检查密码后重试');
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-slate-50 to-slate-100 p-4">
      <Card className="w-full max-w-sm !mb-0 shadow-xl">
        <div className="flex items-center justify-center mb-5">
          <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-medium">DSH 管理后台</span>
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
