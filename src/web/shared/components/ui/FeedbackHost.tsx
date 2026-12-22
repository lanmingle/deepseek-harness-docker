// 全局 Toast 通知与 Promise 确认弹窗宿主组件（消费 feedbackStore 渲染）
import { useI18n } from '@/shared/i18n';
import { useFeedbackStore } from '@/stores/feedbackStore';

import { Button } from './Button';

export function FeedbackHost() {
  const toasts = useFeedbackStore((s) => s.toasts);
  const confirm = useFeedbackStore((s) => s.confirm);
  const dismissToast = useFeedbackStore((s) => s.dismissToast);
  const answerConfirm = useFeedbackStore((s) => s.answerConfirm);
  const { t } = useI18n();

  const toneBg: Record<string, string> = {
    info: 'bg-slate-800 text-white',
    success: 'bg-green-600 text-white',
    error: 'bg-red-600 text-white',
  };

  return (
    <>
      <div className="fixed top-4 right-4 z-[80] flex flex-col gap-2 max-w-md pointer-events-none">
        {toasts.map((item) => (
          <div key={item.id} onClick={() => dismissToast(item.id)} className={`pointer-events-auto cursor-pointer px-4 py-2.5 rounded-lg shadow-lg text-sm whitespace-pre-wrap ${toneBg[item.tone]}`}>
            {item.message}
          </div>
        ))}
      </div>
      {confirm ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-5">
            <h3 className="text-base font-semibold mb-3">{confirm.title}</h3>
            <p className="text-sm text-slate-700 whitespace-pre-wrap mb-5">{confirm.message}</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => answerConfirm(false)}>{t('cancel')}</Button>
              <Button variant={confirm.danger ? 'solidDanger' : 'primary'} onClick={() => answerConfirm(true)}>{confirm.confirmText || t('confirm')}</Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
