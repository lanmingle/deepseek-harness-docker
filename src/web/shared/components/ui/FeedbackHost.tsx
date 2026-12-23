// 全局 Toast 与 Promise 确认弹窗宿主，消费 feedbackStore 渲染到页面顶层
import { useI18n } from '@/shared/i18n';
import { useFeedbackStore } from '@/stores/feedbackStore';

import { Button } from './Button';
import { Modal } from './Modal';

const TOAST_TONE_CLASS: Record<string, string> = {
  info: 'bg-slate-800 text-white',
  success: 'bg-green-600 text-white',
  error: 'bg-red-600 text-white',
};

export function FeedbackHost() {
  const toasts = useFeedbackStore((s) => s.toasts);
  const confirm = useFeedbackStore((s) => s.confirm);
  const dismissToast = useFeedbackStore((s) => s.dismissToast);
  const answerConfirm = useFeedbackStore((s) => s.answerConfirm);
  const { t } = useI18n();

  return (
    <>
      <div className="fixed top-4 right-4 z-[80] flex flex-col gap-2 max-w-md pointer-events-none">
        {toasts.map((item) => (
          <div key={item.id} onClick={() => dismissToast(item.id)} className={`pointer-events-auto cursor-pointer px-4 py-2.5 rounded-lg shadow-lg text-sm whitespace-pre-wrap ${TOAST_TONE_CLASS[item.tone]}`}>
            {item.message}
          </div>
        ))}
      </div>
      <Modal
        open={Boolean(confirm)}
        title={confirm?.title || ''}
        onClose={() => answerConfirm(false)}
        maxWidth={448}
        footer={(
          <>
            <Button variant="secondary" onClick={() => answerConfirm(false)}>{t('cancel')}</Button>
            <Button variant={confirm?.danger ? 'solidDanger' : 'primary'} onClick={() => answerConfirm(true)}>
              {confirm?.confirmText || t('confirm')}
            </Button>
          </>
        )}
      >
        <p className="text-sm text-slate-700 whitespace-pre-wrap">{confirm?.message || ''}</p>
      </Modal>
    </>
  );
}
