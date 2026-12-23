// 独立「终端命令」菜单页：管理多个 PTY 终端会话标签，离开页面后保留标签与会话并在返回时自动恢复
import { useEffect, useRef, useState } from 'react';

import { useLocation, useNavigate } from 'react-router';

import { ROUTES } from '@/config/constants';
import { request } from '@/shared/api/client';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { type TerminalTab, useTerminalStore } from '@/stores/terminalStore';

import { TerminalView } from './TerminalView';

/** 生成新的终端标签唯一键。
 * @returns 标签唯一键
 */
const createTabKey = (): string => `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/** 按现有标签标题中的最大编号递增生成新标题，避免删除中间标签后重名。
 * @param tabs 当前标签列表
 * @returns 新的标签标题
 */
const nextTerminalTitle = (tabs: TerminalTab[]): string => {
  let max = 0;
  for (const tab of tabs) {
    const match = /^终端\s+(\d+)$/.exec(tab.title);
    if (match) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > max) {
        max = num;
      }
    }
  }
  return `终端 ${max + 1}`;
};

/** 渲染终端命令页面对应的 React 界面组件。
 */
export function TerminalPage() {
  const tabs = useTerminalStore((s) => s.tabs);
  const activeKey = useTerminalStore((s) => s.activeKey);
  const setTabs = useTerminalStore((s) => s.setTabs);
  const setActiveKey = useTerminalStore((s) => s.setActiveKey);
  const updateTab = useTerminalStore((s) => s.updateTab);
  const bumpNonce = useTerminalStore((s) => s.bumpNonce);
  const [closingKey, setClosingKey] = useState<string | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // 记录已消费的路由 state 对象引用，防止 StrictMode 双执行重复创建标签
  const consumedStateRef = useRef<unknown>(null);

  useEffect(() => {
    // 读取 store 最新状态，防止 StrictMode 双执行时用旧闭包覆盖新建的路由标签
    const current = useTerminalStore.getState();
    if (current.tabs.length === 0) {
      const key = createTabKey();
      setTabs([{ key, sessionId: null, cwd: '/work', title: '终端 1', nonce: 0 }]);
      setActiveKey(key);
      return;
    }
    // 激活标签失效时回退到第一个标签
    if (!current.tabs.some((t) => t.key === current.activeKey)) {
      setActiveKey(current.tabs[0].key);
    }
  }, [tabs, activeKey, setTabs, setActiveKey]);

  useEffect(() => {
    // 消费文件管理器通过路由 state 传来的一次性目录参数，新建标签后清除 state
    const rawState: unknown = location.state;
    if (rawState === null || rawState === undefined) {
      consumedStateRef.current = null;
      return;
    }
    if (consumedStateRef.current === rawState) {
      return;
    }
    const cwd = typeof rawState === 'object' && typeof (rawState as { cwd?: unknown }).cwd === 'string'
      ? (rawState as { cwd: string }).cwd
      : '';
    if (!cwd) {
      return;
    }
    consumedStateRef.current = rawState;
    const key = createTabKey();
    setTabs((prev) => [...prev, { key, sessionId: null, cwd, title: nextTerminalTitle(prev), nonce: 0 }]);
    setActiveKey(key);
    navigate(ROUTES.terminal, { replace: true, state: null });
  }, [location.state, navigate, setTabs, setActiveKey]);

  /** 新建终端标签。
   */
  const handleNewTab = (): void => {
    const key = createTabKey();
    setTabs((prev) => [...prev, { key, sessionId: null, cwd: '/work', title: nextTerminalTitle(prev), nonce: 0 }]);
    setActiveKey(key);
  };

  /** 关闭终端标签并在确认后通过后端接口终止对应会话。
   * @param tab 终端标签对象
   * @returns 确认并关闭完成后的异步结果
   */
  const handleCloseTab = async (tab: TerminalTab): Promise<void> => {
    if (closingKey) {
      return;
    }
    setClosingKey(tab.key);
    try {
      const isLast = tabs.length <= 1;
      const message = isLast
        ? `关闭后该会话中的交互进程将被终止，确认关闭「${tab.title}」？关闭最后一个标签时会自动保留一个空白终端。`
        : `关闭后该会话中的交互进程将被终止，确认关闭「${tab.title}」？`;
      const ok = await confirmAction({ title: '关闭终端会话', message, danger: true });
      if (!ok) {
        return;
      }
      // 会话已建立时调用受鉴权的 REST 接口立即终止对应 PTY
      if (tab.sessionId) {
        try {
          const r = await request<{ ok?: boolean }>('/terminal/kill', { method: 'POST', body: { id: tab.sessionId } });
          if (r.ok === false) {
            showToast('服务端未找到该终端会话，可能已退出', 'info');
          }
        } catch (e: unknown) {
          showToast(`终止会话请求失败：${e instanceof Error ? e.message : String(e)}，无连接会话将在 5 分钟后自动回收`, 'error');
        }
      }
      const current = useTerminalStore.getState();
      const next = current.tabs.filter((t) => t.key !== tab.key);
      if (!next.length) {
        // 最后一个标签关闭后自动保留一个空白终端
        const freshKey = createTabKey();
        setTabs([{ key: freshKey, sessionId: null, cwd: '/work', title: '终端 1', nonce: 0 }]);
        setActiveKey(freshKey);
        return;
      }
      setTabs(next);
      if (current.activeKey === tab.key) {
        setActiveKey(next[0].key);
      }
    } finally {
      setClosingKey(null);
    }
  };

  /** 重新连接当前激活的终端标签。
   */
  const handleReconnect = (): void => {
    if (!activeKey) {
      showToast('当前没有可重连的终端标签', 'error');
      return;
    }
    bumpNonce(activeKey);
    showToast('正在重新连接当前终端会话');
  };

  return (
    <Card title="终端命令" actions={<>
      <Button size="sm" variant="primary" onClick={handleNewTab}>新建终端</Button>
      <Button size="sm" onClick={handleReconnect}>重连当前会话</Button>
    </>}>
      <p className="text-xs text-slate-500 mb-3">容器内交互式 Bash 终端会话，支持多标签管理；离开页面后会话保留 5 分钟，返回页面时自动恢复并重放最近输出。</p>
      <div className="flex flex-wrap items-center gap-1.5 mb-3 border-b border-line pb-2">
        {tabs.map((tab) => (
          <div key={tab.key} className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${activeKey === tab.key ? 'bg-blue-50 border-blue-300 text-blue-700' : 'bg-white border-line text-slate-600'}`} onClick={() => setActiveKey(tab.key)}>
            <span>{tab.title}</span>
            <span className="text-[10px] text-slate-400">{tab.cwd}</span>
            <button type="button" aria-label={`关闭终端 ${tab.title}`} disabled={closingKey === tab.key} className="ml-1 text-slate-400 hover:text-red-600 disabled:opacity-40 cursor-pointer" onClick={(e) => { e.stopPropagation(); void handleCloseTab(tab); }}>×</button>
          </div>
        ))}
      </div>
      <div className="h-[62vh] min-h-96">
        {tabs.map((tab) => (
          <TerminalView
            key={`${tab.key}-${tab.nonce}`}
            tabKey={tab.key}
            sessionId={tab.sessionId}
            cwd={tab.cwd}
            visible={activeKey === tab.key}
            onReady={(tk, sid, cwd) => updateTab(tk, { sessionId: sid, cwd })}
            onExit={(tk) => {
              updateTab(tk, { sessionId: null });
              if (closingKey !== tk) {
                showToast('终端会话已退出，可点击「重连当前会话」重新启动');
              }
            }}
          />
        ))}
      </div>
    </Card>
  );
}
