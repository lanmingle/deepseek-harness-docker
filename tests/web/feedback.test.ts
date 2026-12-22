// 被测对象：feedbackStore 的 Promise 确认弹窗 action 与 Toast action
import { beforeEach, describe, expect, it } from '@rstest/core';

import { useFeedbackStore } from '@/stores/feedbackStore';

beforeEach(() => {
  // 每个用例开始前重置反馈 store 到干净默认状态
  useFeedbackStore.setState({ toasts: [], confirm: null });
});

describe('feedbackStore actions', () => {
  /** it 字段配置 */
  it('pushToast 添加通知并支持 dismissToast 移除', () => {
    useFeedbackStore.getState().pushToast('操作成功', 'success');
    // 列表数据集合，供后续处理使用
    const list = useFeedbackStore.getState().toasts;
    /** expect 字段配置 */
    expect(list.length).toBe(1);
    /** expect 字段配置 */
    expect(list[0].message).toBe('操作成功');
    useFeedbackStore.getState().dismissToast(list[0].id);
    /** expect 字段配置 */
    expect(useFeedbackStore.getState().toasts.length).toBe(0);
  });

  /** it 字段配置 */
  it('askConfirm 在用户确认后 resolve(true)', async () => {
    // 目标路径或参数对象，供后续处理使用
    const p = useFeedbackStore.getState().askConfirm({ title: '确认', message: '删除？' });
    /** expect 字段配置 */
    expect(useFeedbackStore.getState().confirm?.title).toBe('确认');
    useFeedbackStore.getState().answerConfirm(true);
    // 调用返回的结果对象，供后续处理使用
    const r = await p;
    /** expect 字段配置 */
    expect(r).toBe(true);
    /** expect 字段配置 */
    expect(useFeedbackStore.getState().confirm).toBe(null);
  });
});
