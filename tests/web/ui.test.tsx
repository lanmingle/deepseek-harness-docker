// 被测对象：前端基础组件 Button 与 Badge（React 19 + tailwind-variants 变体渲染测试）
import type { ReactNode } from 'react';

import { afterEach, describe, expect, it } from '@rstest/core';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';

import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Modal } from '@/shared/components/ui/Modal';

afterEach(() => {
  // 清理 Testing Library 挂载的 DOM 节点避免跨用例污染
  /** cleanup 字段配置 */
  cleanup();
});

describe('UI 组件渲染', () => {
  /** it 字段配置 */
  it('Button 默认渲染主变体与点击回调触发', () => {
    // 局部变量 clicked 用于当前步骤处理
    let clicked = 0;
    /** render 字段配置 */
    render(<Button variant="primary" onClick={() => { clicked += 1; }}>保存配置</Button>);
    // 局部变量 btn 用于当前步骤处理
    const btn = screen.getByRole('button', { name: '保存配置' });
    /** expect 字段配置 */
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    /** expect 字段配置 */
    expect(clicked).toBe(1);
  });

  /** it 字段配置 */
  it('Badge 渲染不同语气颜色类名且内容正确', () => {
    // 待处理的值，供后续处理使用
    const { container } = render(<Badge tone="green">运行中</Badge>);
    /** expect 字段配置 */
    expect(container.textContent).toBe('运行中');
    /** expect 字段配置 */
    expect(container.querySelector('span')?.className.includes('bg-green-100')).toBe(true);
  });

  /** it 字段配置 */
  it('Modal 受控 open 时渲染标题并支持关闭按钮触发 onClose', () => {
    // 局部变量 closed 用于当前步骤处理
    let closed = false;
    /** render 字段配置 */
    render(<Modal open title="编辑配置" onClose={() => { closed = true; }} footer={<span>底栏</span>}>{'正文内容' as ReactNode}</Modal>);
    /** expect 字段配置 */
    expect(screen.getByText('编辑配置')).toBeTruthy();
    /** expect 字段配置 */
    expect(screen.getByText('正文内容')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('close'));
    /** expect 字段配置 */
    expect(closed).toBe(true);
  });
});
