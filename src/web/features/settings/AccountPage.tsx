// 设置-账号安全子页：修改管理密码（未托管时）与退出登录
import { useEffect, useState } from 'react';

import { useNavigate } from 'react-router';

import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { useI18n } from '@/shared/i18n';
import { showToast } from '@/stores/feedbackStore';

/** 渲染 AccountPage 对应的 React 界面组件。
 */
export function AccountPage() {
  // 待处理的值，供后续处理使用
  const [envManaged, setEnvManaged] = useState(false);
  // 待处理的值，供后续处理使用
  const [oldPassword, setOldPassword] = useState('');
  // 待处理的值，供后续处理使用
  const [newPassword, setNewPassword] = useState('');
  // 待处理的值，供后续处理使用
  const { t } = useI18n();
  // 局部变量 navigate 用于当前步骤处理
  const navigate = useNavigate();

  /** useEffect 字段配置 */
  useEffect(() => {
    void request<{ envManaged: boolean }>('/auth/me').then((r) => setEnvManaged(Boolean(r.envManaged)));
  }, []);

  /** handleChange 处理逻辑。
   * @returns 处理结果
   */
  const handleChange = async (): Promise<void> => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!newPassword.trim()) { showToast('新密码不能为空', 'error'); return; }
    // 尝试执行下方操作，异常时交由捕获块处理
    try {
      await request('/auth/password', { method: 'POST', body: { oldPassword, newPassword } });
      /** showToast 字段配置 */
      showToast('密码已修改，请重新登录', 'success');
      /** setTimeout 字段配置 */
      setTimeout(() => navigate(ROUTES_LOGIN, { replace: true }), 800);
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch (e: unknown) {
      /** showToast 字段配置 */
      showToast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** return  字段配置 */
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

// 局部变量 ROUTES_LOGIN 用于当前步骤处理
const ROUTES_LOGIN = '/login';
