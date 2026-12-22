// 独立「终端命令」菜单页：管理多个 PTY 终端会话标签，离开页面后保留标签与会话并在返回时自动恢复
import { useEffect } from 'react';

import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { confirmAction, showToast, useFeedbackStore } from '@/stores/feedbackStore';
import { type TerminalTab, useTerminalStore } from '@/stores/terminalStore';

import { TerminalView } from './TerminalView';

/** 生成新的终端标签唯一键。
 * @returns 标签唯一键
 */
const createTabKey = (): string => `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/** 渲染终端命令页面对应的 React 界面组件。
 */
export function TerminalPage() {
  const tabs = useTerminalStore((s) => s.tabs);
  const activeKey = useTerminalStore((s) => s.activeKey);
  const setTabs = useTerminalStore((s) => s.setTabs);
  const setActiveKey = useTerminalStore((s) => s.setActiveKey);
  const updateTab = useTerminalStore((s) => s.updateTab);
  const bumpNonce = useTerminalStore((s) => s.bumpNonce);
  const pendingCwd = useFeedbackStore((s) => s.pendingTerminalCwd);
  const setPendingCwd = useFeedbackStore((s) => s.setPendingTerminalCwd);

  useEffect(() => {
    if (tabs.length === 0) {
      const key = createTabKey();
      setTabs([{ key, sessionId: null, cwd: '/work', title: '终端 1', nonce: 0 }]);
      setActiveKey(key);
      return;
    }
    // 激活标签失效时回退到第一个标签
    if (!tabs.some((t) => t.key === activeKey)) {
      setActiveKey(tabs[0].key);
    }
  }, [tabs, activeKey, setTabs, setActiveKey]);

  useEffect(() => {
    // 消费从文件管理器传来的目录联动请求并新建对应目录的终端标签
    if (!pendingCwd) {
      return;
    }
    setPendingCwd(null);
    const key = createTabKey();
    const title = pendingCwd.split('/').filter(Boolean).pop() || '终端';
    // 追加新标签并激活
    setTabs((prev) => [...prev, { key, sessionId: null, cwd: pendingCwd, title, nonce: 0 }]);
    setActiveKey(key);
  }, [pendingCwd, setPendingCwd, setTabs, setActiveKey]);

  /** 新建终端标签。
   */
  const handleNewTab = (): void => {
    const key = createTabKey();
    const title = `终端 ${tabs.length + 1}`;
    setTabs((prev) => [...prev, { key, sessionId: null, cwd: '/work', title, nonce: 0 }]);
    setActiveKey(key);
  };

  /** 关闭终端标签并在确认后终止对应后端会话。
   * @param tab 终端标签对象
   * @returns 确认并关闭完成后的异步结果
   */
  const handleCloseTab = async (tab: TerminalTab): Promise<void> => {
    const ok = await confirmAction({ title: '关闭终端会话', message: `关闭后该会话中的交互进程将被终止，确认关闭「${tab.title}」？`, danger: true });
    if (!ok) {
      return;
    }
    // 会话已建立时通知服务端立即终止对应 PTY
    if (tab.sessionId) {
      try {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/__admin/api/terminal/ws`);
        ws.onopen = () => { ws.send(JSON.stringify({ type: 'kill', id: tab.sessionId })); setTimeout(() => ws.close(), 300); };
      } catch { }
    }
    const next = tabs.filter((t) => t.key !== tab.key);
    if (!next.length) {
      // 最后一个标签关闭后自动保留一个空白终端
      const freshKey = createTabKey();
      setTabs([{ key: freshKey, sessionId: null, cwd: '/work', title: '终端 1', nonce: 0 }]);
      setActiveKey(freshKey);
      return;
    }
    setTabs(next);
    if (activeKey === tab.key) {
      setActiveKey(next[0].key);
    }
  };

  /** 重新连接当前激活的终端标签。
   */
  const handleReconnect = (): void => {
    if (!activeKey) {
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
            <button type="button" aria-label={`close-${tab.key}`} className="ml-1 text-slate-400 hover:text-red-600" onClick={(e) => { e.stopPropagation(); void handleCloseTab(tab); }}>×</button>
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
            onExit={() => { showToast('终端会话已退出'); }}
          />
        ))}
      </div>
    </Card>
  );
}
