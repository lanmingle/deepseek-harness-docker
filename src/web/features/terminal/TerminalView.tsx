// 单个 PTY 终端视图组件：封装 xterm 实例、尺寸自适应、WebSocket 连接与重连恢复
import { useEffect, useRef } from 'react';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import { useI18n } from '@/shared/i18n';

// 配置对象字段项
interface TerminalViewProps {
  // 终端标签唯一键
  /** tabKey 字段说明 */
  tabKey: string;
  // 已绑定的后端 PTY 会话 ID（新建时为空，收到 ready 后回填）
  /** sessionId 字段说明 */
  sessionId: string | null;
  // 新建会话时的初始工作目录
  /** cwd 字段说明 */
  cwd: string;
  // 是否当前可见标签
  /** visible 字段说明 */
  visible: boolean;
  // 后端返回 ready 会话 ID 回调
  /** handle 函数的业务处理逻辑。
   * @param tabKey tabKey 入参
   * @param sessionId sessionId 入参
   * @param cwd 工作目录路径
   */
  onReady: (tabKey: string, sessionId: string, cwd: string) => void;
  // 终端进程退出回调
  /** handle 函数的业务处理逻辑。
   * @param tabKey tabKey 入参
   */
  onExit: (tabKey: string) => void;
}

/** 渲染 TerminalView 对应的 React 界面组件。
 * @param props 组件 Props 属性对象
 */
export function TerminalView(props: TerminalViewProps) {
  // 待处理的值，供后续处理使用
  const { tabKey, sessionId, cwd, visible, onReady, onExit } = props;
  // 待处理的值，供后续处理使用
  const { t } = useI18n();
  // 局部变量 hostRef 用于当前步骤处理
  const hostRef = useRef<HTMLDivElement>(null);
  // 局部变量 wsRef 用于当前步骤处理
  const wsRef = useRef<WebSocket | null>(null);
  // 局部变量 connectRef 用于当前步骤处理
  const connectRef = useRef<(() => void) | null>(null);
  // 局部变量 fitRef 用于当前步骤处理
  const fitRef = useRef<FitAddon | null>(null);
  // 局部变量 termRef 用于当前步骤处理
  const termRef = useRef<Terminal | null>(null);
  // 局部变量 sessionRef 用于当前步骤处理
  const sessionRef = useRef<string | null>(sessionId);
  // 局部变量 cwdRef 用于当前步骤处理
  const cwdRef = useRef(cwd);
  // 局部变量 callbacksRef 用于当前步骤处理
  const callbacksRef = useRef({ onReady, onExit });
  callbacksRef.current = { onReady, onExit };
  sessionRef.current = sessionId;

  /** useEffect 字段配置 */
  useEffect(() => {
    // 局部变量 host 用于当前步骤处理
    const host = hostRef.current;
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (!host) {
      return;
    }
    // 局部变量 term 用于当前步骤处理
    const term = new Terminal({
      // 配置对象字段项
      /** cursorBlink 字段配置 */
      cursorBlink: true,
      // 配置对象字段项
      /** fontFamily 字段配置 */
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      // 配置对象字段项
      /** fontSize 字段配置 */
      fontSize: 13,
      // 配置对象字段项
      /** theme 字段配置 */
      theme: { background: '#0f172a', foreground: '#e2e8f0' },
      // 配置对象字段项
      /** convertEol 字段配置 */
      convertEol: true,
    });
    // 局部变量 fit 用于当前步骤处理
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    // 尝试执行下方操作，异常时交由捕获块处理
    try { fit.fit(); } catch { }
    termRef.current = term;
    fitRef.current = fit;

    // 局部变量 disposed 用于当前步骤处理
    let disposed = false;
    // 局部变量 ws 用于当前步骤处理
    let ws: WebSocket | null = null;

    /** connect 处理逻辑。
     */
    const connect = (): void => {
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (disposed) {
        return;
      }
      // 局部变量 proto 用于当前步骤处理
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      // 局部变量 url 用于当前步骤处理
      const url = `${proto}//${window.location.host}/__admin/api/terminal/ws`;
      ws = new WebSocket(url);
      wsRef.current = ws;
      ws.onopen = () => {
        // 局部变量 dims 用于当前步骤处理
        const dims = fitRef.current ? fitRef.current.proposeDimensions() : { cols: 80, rows: 24 };
        ws?.send(JSON.stringify({ type: 'attach', id: sessionRef.current || undefined, cwd: cwdRef.current, cols: dims?.cols || 80, rows: dims?.rows || 24 }));
      };
      ws.onmessage = (ev: MessageEvent) => {
        // 尝试执行下方操作，异常时交由捕获块处理
        try {
          // 消息解析对象，供后续处理使用
          const msg = JSON.parse(String(ev.data)) as { type: string; id?: string; data?: string; cwd?: string; message?: string };
          // 条件满足时执行对应分支处理
          // 控制分支处理说明
          /** if  字段配置 */
          if (msg.type === 'ready' && msg.id) {
            // 局部变量 isNewSession 用于当前步骤处理
            const isNewSession = !sessionRef.current;
            sessionRef.current = msg.id;
            // 条件满足时执行对应分支处理
            // 控制分支处理说明
            /** if  字段配置 */
            if (isNewSession) {
              term.clear();
            // 上方条件不满足时执行备选分支处理
            } else {
              // 重连已有会话时先清空本地终端，再等待服务端缓冲重放，避免画面重复
              term.reset();
            }
            callbacksRef.current.onReady(tabKey, msg.id, msg.cwd || cwdRef.current);
            // 条件满足时执行对应分支处理
            // 控制分支处理说明
            /** if  字段配置 */
            if (ws && ws.readyState === WebSocket.OPEN && fitRef.current) {
              // 数据对象，供后续处理使用
              const d = fitRef.current.proposeDimensions();
              // 条件满足时执行对应分支处理
              // 控制分支处理说明
              /** if  字段配置 */
              if (d) {
                ws.send(JSON.stringify({ type: 'resize', id: msg.id, cols: d.cols, rows: d.rows }));
              }
            }
          // 上方条件不满足时执行备选分支处理
          } else if (msg.type === 'output' && msg.data && (msg.id === sessionRef.current || !msg.id)) {
            term.write(msg.data);
          // 上方条件不满足时执行备选分支处理
          } else if (msg.type === 'exit') {
            term.write('\r\n\x1b[33m[会话已退出，可关闭标签或新建终端]\x1b[0m\r\n');
            callbacksRef.current.onExit(tabKey);
          // 上方条件不满足时执行备选分支处理
          } else if (msg.type === 'error') {
            term.write(`\r\n\x1b[31m[错误] ${msg.message || ''}\x1b[0m\r\n`);
          }
        // 捕获上方操作抛出的异常并执行恢复或错误处理
        } catch { }
      };
      ws.onclose = () => {
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (!disposed) {
          term.write('\r\n\x1b[90m[连接已断开，切换到该标签时将自动重连]\x1b[0m\r\n');
        }
      };
    };

    /** connect 字段配置 */
    connect();
    connectRef.current = connect;
    // 局部变量 disposable 用于当前步骤处理
    const disposable = term.onData((data: string) => {
      // 局部变量 sid 用于当前步骤处理
      const sid = sessionRef.current;
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (ws && ws.readyState === WebSocket.OPEN && sid) {
        ws.send(JSON.stringify({ type: 'input', id: sid, data }));
      }
    });

    /** 处理 Resize 相关的事件或操作请求。
     */
    const handleResize = (): void => {
      // 尝试执行下方操作，异常时交由捕获块处理
      try { fit.fit(); } catch { }
      // 局部变量 sid 用于当前步骤处理
      const sid = sessionRef.current;
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (fitRef.current && ws && ws.readyState === WebSocket.OPEN && sid) {
        // 数据对象，供后续处理使用
        const d = fitRef.current.proposeDimensions();
        // 条件满足时执行对应分支处理
        // 控制分支处理说明
        /** if  字段配置 */
        if (d) {
          ws.send(JSON.stringify({ type: 'resize', id: sid, cols: d.cols, rows: d.rows }));
        }
      }
    };
    window.addEventListener('resize', handleResize);

    /** return  字段配置 */
    return () => {
      disposed = true;
      connectRef.current = null;
      window.removeEventListener('resize', handleResize);
      disposable.dispose();
      ws?.close();
      term.dispose();
      termRef.current = null;
    };
  }, [tabKey]);

  // 切换标签可见性或会话回填后刷新 fit 尺寸，连接断开时自动重连
  /** useEffect 字段配置 */
  useEffect(() => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (visible && fitRef.current && termRef.current) {
      /** setTimeout 字段配置 */
      setTimeout(() => {
        // 尝试执行下方操作，异常时交由捕获块处理
        try { fitRef.current?.fit(); } catch { }
      }, 50);
      // 局部变量 ws 用于当前步骤处理
      const ws = wsRef.current;
      // 条件满足时执行对应分支处理
      // 控制分支处理说明
      /** if  字段配置 */
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        connectRef.current?.();
      }
    }
  }, [visible, sessionId]);

  /** return  字段配置 */
  return (
    <div className={`w-full h-full ${visible ? 'block' : 'hidden'}`}>
      <div ref={hostRef} className="xterm-wrap w-full h-full bg-slate-900 rounded-lg p-2" data-testid={`terminal-${tabKey}`} aria-label={t('terminal')} />
    </div>
  );
}
