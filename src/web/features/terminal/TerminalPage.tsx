// 独立「终端 CLI」菜单页：管理多个 PTY 终端会话标签、新建、切换、重连与显式关闭
import { useEffect, useState } from 'react';

import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { confirmAction, showToast } from '@/stores/feedbackStore';
import { useFeedbackStore } from '@/stores/feedbackStore';

import { TerminalView } from './TerminalView';

// 配置对象字段项
interface TermTab {
  // 配置对象字段项
  /** key 字段说明 */
  key: string;
  // 配置对象字段项
  /** sessionId 字段说明 */
  sessionId: string | null;
  // 配置对象字段项
  /** cwd 字段说明 */
  cwd: string;
  // 配置对象字段项
  /** title 字段说明 */
  title: string;
  // 配置对象字段项
  /** nonce 字段说明 */
  nonce: number;
}

/** 渲染 TerminalPage 对应的 React 界面组件。
 */
export function TerminalPage() {
  // 待处理的值，供后续处理使用
  const [tabs, setTabs] = useState<TermTab[]>([{ key: 't-1', sessionId: null, cwd: '/work', title: '终端 1', nonce: 0 }]);
  // 待处理的值，供后续处理使用
  const [activeKey, setActiveKey] = useState('t-1');
  // 局部变量 pendingCwd 用于当前步骤处理
  const pendingCwd = useFeedbackStore((s) => s.pendingTerminalCwd);
  // 局部变量 setPendingCwd 用于当前步骤处理
  const setPendingCwd = useFeedbackStore((s) => s.setPendingTerminalCwd);

  /** useEffect 字段配置 */
  useEffect(() => {
    // 消费从文件管理器传来的目录联动请求并新建对应目录的终端标签
    // 控制分支处理说明
    /** if  字段配置 */
    if (!pendingCwd) {
      return;
    }
    /** setPendingCwd 字段配置 */
    setPendingCwd(null);
    // 键名或索引标识，供后续处理使用
    const key = `t-${Date.now()}`;
    /** setTabs 字段配置 */
    setTabs((prev) => [...prev, { key, sessionId: null, cwd: pendingCwd, title: pendingCwd.split('/').pop() || '终端', nonce: 0 }]);
    /** setActiveKey 字段配置 */
    setActiveKey(key);
  }, [pendingCwd, setPendingCwd]);

  /** handleNewTab 处理逻辑。
   */
  const handleNewTab = (): void => {
    // 键名或索引标识，供后续处理使用
    const key = `t-${Date.now()}`;
    /** setTabs 字段配置 */
    setTabs((prev) => [...prev, { key, sessionId: null, cwd: '/work', title: `终端 ${prev.length + 1}`, nonce: 0 }]);
    /** setActiveKey 字段配置 */
    setActiveKey(key);
  };

  /** handleCloseTab 处理逻辑。
   * @param tab tab 入参
   * @returns 处理结果
   */
  const handleCloseTab = async (tab: TermTab): Promise<void> => {
    // 局部变量 ok 用于当前步骤处理
    const ok = await confirmAction({ title: '关闭终端会话', message: `关闭后该会话中的交互进程将被终止。确认关闭「${tab.title}」？`, danger: true });
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!ok) {
      return;
    }
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (tab.sessionId) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try {
        // 局部变量 proto 用于当前步骤处理
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        // 局部变量 ws 用于当前步骤处理
        const ws = new WebSocket(`${proto}//${window.location.host}/__admin/api/terminal/ws`);
        ws.onopen = () => { ws.send(JSON.stringify({ type: 'kill', id: tab.sessionId })); setTimeout(() => ws.close(), 300); };
      // 捕获上方操作抛出的异常并执行恢复或错误处理
      } catch { }
    }
    // 局部变量 next 用于当前步骤处理
    const next = tabs.filter((t) => t.key !== tab.key);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!next.length) {
      // 局部变量 freshKey 用于当前步骤处理
      const freshKey = `t-${Date.now()}`;
      /** setTabs 字段配置 */
      setTabs([{ key: freshKey, sessionId: null, cwd: '/work', title: '终端 1', nonce: 0 }]);
      /** setActiveKey 字段配置 */
      setActiveKey(freshKey);
      return;
    }
    /** setTabs 字段配置 */
    setTabs(next);
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (activeKey === tab.key) {
      /** setActiveKey 字段配置 */
      setActiveKey(next[0].key);
    }
  };

  /** handleReconnect 处理逻辑。
   */
  const handleReconnect = (): void => {
    // 仅递增当前激活标签的重挂载计数，避免影响其它终端标签
    /** setTabs 字段配置 */
    setTabs((prev) => prev.map((t) => (t.key === activeKey ? { ...t, nonce: t.nonce + 1 } : t)));
    /** showToast 字段配置 */
    showToast('正在重新连接当前终端会话...');
  };

  /** return  字段配置 */
  return (
    <Card title="终端命令（容器内交互式 Bash 终端）" actions={<>
      <Button size="sm" variant="primary" onClick={handleNewTab}>+ 新建终端</Button>
      <Button size="sm" onClick={handleReconnect}>重连当前会话</Button>
    </>}>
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
            onReady={(tk, sid) => setTabs((prev) => prev.map((t) => (t.key === tk ? { ...t, sessionId: sid } : t)))}
            onExit={() => { showToast('终端会话已退出'); }}
          />
        ))}
      </div>
    </Card>
  );
}
