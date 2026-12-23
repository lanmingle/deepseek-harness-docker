// 设置-账号安全子页：修改管理密码（未由环境变量托管时可用）
import { useEffect, useState } from 'react';

import { useNavigate } from 'react-router';

import { ROUTES } from '@/config/constants';
import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { showToast } from '@/stores/feedbackStore';

export function AccountPage() {
  const [envManaged, setEnvManaged] = useState(false);
  const [meLoading, setMeLoading] = useState(true);
  const [meError, setMeError] = useState('');
  const [meTick, setMeTick] = useState(0);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    setMeLoading(true);
    setMeError('');
    request<{ envManaged: boolean }>('/auth/me')
      .then((r) => {
        if (!cancelled) {
          setEnvManaged(Boolean(r.envManaged));
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          const msg = (e instanceof Error ? e.message : String(e)) || '读取账号信息失败';
          setMeError(msg);
          showToast(msg, 'error');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setMeLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, [meTick]);

  const handleChange = async (): Promise<void> => {
    if (saving) {
      return;
    }
    if (!newPassword.trim()) {
      showToast('新密码不能为空', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('两次输入的新密码不一致', 'error');
      return;
    }
    setSaving(true);
    try {
      await request('/auth/password', { method: 'POST', body: { oldPassword, newPassword } });
      showToast('密码已修改，请重新登录', 'success');
      navigate(ROUTES.login, { replace: true });
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="修改管理密码">
      {meLoading ? (
        <p className="text-xs text-slate-500">正在读取账号信息…</p>
      ) : meError ? (
        <div className="flex items-center gap-2 text-xs text-red-600">
          <span>读取账号信息失败：{meError}</span>
          <Button size="sm" onClick={() => setMeTick((t) => t + 1)}>重试</Button>
        </div>
      ) : envManaged ? (
        <p className="text-xs text-slate-500">当前密码由环境变量 ADMIN_PASSWORD 托管，页面修改功能已禁用；如需更换，请修改容器环境变量后重建容器。</p>
      ) : (
        <div className="max-w-md space-y-3">
          <p className="text-xs text-slate-500">修改后当前登录会话将失效，需要重新登录。</p>
          <div><label className="block text-xs font-medium mb-1" htmlFor="account-old-password">当前密码</label><Input id="account-old-password" name="current-password" type="password" autoComplete="current-password" value={oldPassword} disabled={saving} onChange={(e) => setOldPassword(e.target.value)} /></div>
          <div><label className="block text-xs font-medium mb-1" htmlFor="account-new-password">新密码</label><Input id="account-new-password" name="new-password" type="password" autoComplete="new-password" value={newPassword} disabled={saving} onChange={(e) => setNewPassword(e.target.value)} /></div>
          <div><label className="block text-xs font-medium mb-1" htmlFor="account-confirm-password">确认新密码</label><Input id="account-confirm-password" name="confirm-password" type="password" autoComplete="new-password" value={confirmPassword} disabled={saving} onChange={(e) => setConfirmPassword(e.target.value)} /></div>
          <Button variant="primary" disabled={saving} onClick={handleChange}>{saving ? '保存中…' : '修改密码'}</Button>
        </div>
      )}
    </Card>
  );
}
