// 被测对象：前端基础组件 Button、Badge 与 Modal（React 19 + tailwind-variants 渲染与弹窗栈测试）
import type { ReactNode } from 'react';

import { afterEach, describe, expect, it } from '@rstest/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Modal } from '@/shared/components/ui/Modal';

afterEach(() => {
  // 清理 Testing Library 挂载的 DOM 节点避免跨用例污染
  cleanup();
});

describe('UI 组件渲染', () => {
  it('Button 默认渲染 secondary 变体与点击回调触发', () => {
    let clicked = 0;
    render(<Button onClick={() => { clicked += 1; }}>保存配置</Button>);
    const btn = screen.getByRole('button', { name: '保存配置' });
    expect(btn.className.includes('bg-white')).toBe(true);
    expect(btn.className.includes('bg-brand')).toBe(false);
    fireEvent.click(btn);
    expect(clicked).toBe(1);
  });

  it('Badge 渲染不同语气颜色类名且内容正确', () => {
    const { container } = render(<Badge tone="green">运行中</Badge>);
    expect(container.textContent).toBe('运行中');
    expect(container.querySelector('span')?.className.includes('bg-green-100')).toBe(true);
  });

  it('Modal 受控 open 时渲染标题并支持关闭按钮触发 onClose', () => {
    let closed = false;
    render(<Modal open title="编辑配置" onClose={() => { closed = true; }} footer={<span>底栏</span>}>{'正文内容' as ReactNode}</Modal>);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('编辑配置')).toBeTruthy();
    expect(screen.getByText('正文内容')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('关闭'));
    expect(closed).toBe(true);
  });

  it('叠放 Modal 按 Esc 只关闭栈顶弹窗', () => {
    let bottomClosed = 0;
    let topClosed = 0;
    render(
      <>
        <Modal open title="底层弹窗" onClose={() => { bottomClosed += 1; }}>底层正文</Modal>
        <Modal open title="顶层弹窗" onClose={() => { topClosed += 1; }}>顶层正文</Modal>
      </>,
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(topClosed).toBe(1);
    expect(bottomClosed).toBe(0);
  });

  it('中文输入法组合态按 Esc 不关闭 Modal', () => {
    let closed = 0;
    render(<Modal open title="输入法弹窗" onClose={() => { closed += 1; }}>组合输入正文</Modal>);
    const composingEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(composingEvent, 'isComposing', { value: true });
    window.dispatchEvent(composingEvent);
    const keyCodeEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(keyCodeEvent, 'keyCode', { value: 229 });
    window.dispatchEvent(keyCodeEvent);
    expect(closed).toBe(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(closed).toBe(1);
  });
});
