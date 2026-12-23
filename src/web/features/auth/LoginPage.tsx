// 登录页面组件：渲染密码登录表单，登录成功后回跳来源地址
import { useEffect, useState, type FormEvent } from 'react';

import { useSearchParams } from 'react-router';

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

  useEffect(() => {
    document.title = `${t('loginTitle')} - ${t('appName')}`;
    return () => {
      document.title = t('appName');
    };
  }, [t]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await request('/auth/login', { method: 'POST', body: { password } });
      // 回跳地址按当前 origin 解析校验，剔除跨站与控制字符注入，仅保留同源站内路径
      const raw = params.get('from') || '';
      let target = `${ROUTER_BASENAME}${ROUTES.overview}`;
      if (raw) {
        try {
          const url = new URL(raw, window.location.origin);
          const loginPath = `${ROUTER_BASENAME}${ROUTES.login}`;
          if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === window.location.origin && !url.pathname.startsWith(loginPath)) {
            target = url.pathname + url.search + url.hash;
          }
        } catch {
          // 无法解析的回跳地址忽略并回退到概览页
        }
      }
      window.location.assign(target);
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
