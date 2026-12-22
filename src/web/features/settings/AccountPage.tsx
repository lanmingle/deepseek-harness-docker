// 设置-账号安全子页：修改管理密码（未托管时）与退出登录
import { useEffect, useState } from 'react';

import { useNavigate } from 'react-router';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { useI18n } from '@/shared/i18n';
import { showToast } from '@/stores/feedbackStore';

export function AccountPage() {
  const [envManaged, setEnvManaged] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const { t } = useI18n();
  const navigate = useNavigate();

  useEffect(() => {
    void request<{ envManaged: boolean }>('/auth/me').then((r) => setEnvManaged(Boolean(r.envManaged)));
  }, []);

  const handleChange = async (): Promise<void> => {
    if (!newPassword.trim()) { showToast('新密码不能为空', 'error'); return; }
    try {
      await request('/auth/password', { method: 'POST', body: { oldPassword, newPassword } });
      showToast('密码已修改，请重新登录', 'success');
      setTimeout(() => navigate(ROUTES_LOGIN, { replace: true }), 800);
    } catch (e: unknown) {
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  return (
    <Card title="修改管理密码">
      {envManaged ? (
        <p className="text-xs text-slate-500">当前密码由环境变量 ADMIN_PASSWORD 托管，页面修改功能已禁用；如需更换，请修改容器环境变量后重建容器。</p>
      ) : (
        <div className="max-w-md space-y-3">
          <p className="text-xs text-slate-500">修改后当前登录会话将失效，需要重新登录。</p>
          <div><label className="block text-xs font-medium mb-1">当前密码</label><Input type="password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} /></div>
          <div><label className="block text-xs font-medium mb-1">新密码</label><Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></div>
          <Button variant="primary" onClick={handleChange}>修改密码</Button>
        </div>
      )}
    </Card>
  );
}

const ROUTES_LOGIN = '/login';
