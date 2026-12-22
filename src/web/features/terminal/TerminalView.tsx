// 单个 PTY 终端视图组件：封装 xterm 实例、尺寸自适应、WebSocket 连接与重连恢复
import { useEffect, useRef } from 'react';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import { useI18n } from '@/shared/i18n';

interface TerminalViewProps {
  // 终端标签唯一键
  tabKey: string;
  // 已绑定的后端 PTY 会话 ID（新建时为空，收到 ready 后回填）
  sessionId: string | null;
  // 新建会话时的初始工作目录
  cwd: string;
  // 是否当前可见标签
  visible: boolean;
  // 后端返回 ready 会话 ID 回调
  onReady: (tabKey: string, sessionId: string, cwd: string) => void;
  // 终端进程退出回调
  onExit: (tabKey: string) => void;
}

export function TerminalView(props: TerminalViewProps) {
  const { tabKey, sessionId, cwd, visible, onReady, onExit } = props;
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const connectRef = useRef<(() => void) | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const sessionRef = useRef<string | null>(sessionId);
  const cwdRef = useRef(cwd);
  const callbacksRef = useRef({ onReady, onExit });
  callbacksRef.current = { onReady, onExit };
  sessionRef.current = sessionId;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 13,
      theme: { background: '#0f172a', foreground: '#e2e8f0' },
      convertEol: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try { fit.fit(); } catch { }
    termRef.current = term;
    fitRef.current = fit;

    let disposed = false;
    let ws: WebSocket | null = null;

    const connect = (): void => {
      if (disposed) {
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/__admin/api/terminal/ws`;
      ws = new WebSocket(url);
      wsRef.current = ws;
      ws.onopen = () => {
        const dims = fitRef.current ? fitRef.current.proposeDimensions() : { cols: 80, rows: 24 };
        ws?.send(JSON.stringify({ type: 'attach', id: sessionRef.current || undefined, cwd: cwdRef.current, cols: dims?.cols || 80, rows: dims?.rows || 24 }));
      };
      ws.onmessage = (ev: MessageEvent) => {
        try {
          const msg = JSON.parse(String(ev.data)) as { type: string; id?: string; data?: string; cwd?: string; message?: string };
          if (msg.type === 'ready' && msg.id) {
            const isNewSession = !sessionRef.current;
            sessionRef.current = msg.id;
            if (isNewSession) {
              term.clear();
            } else {
              // 重连已有会话时先清空本地终端，再等待服务端缓冲重放，避免画面重复
              term.reset();
            }
            callbacksRef.current.onReady(tabKey, msg.id, msg.cwd || cwdRef.current);
            if (ws && ws.readyState === WebSocket.OPEN && fitRef.current) {
              const d = fitRef.current.proposeDimensions();
              if (d) {
                ws.send(JSON.stringify({ type: 'resize', id: msg.id, cols: d.cols, rows: d.rows }));
              }
            }
          } else if (msg.type === 'output' && msg.data && (msg.id === sessionRef.current || !msg.id)) {
            term.write(msg.data);
          } else if (msg.type === 'exit') {
            term.write('\r\n\x1b[33m[会话已退出，可关闭标签或新建终端]\x1b[0m\r\n');
            callbacksRef.current.onExit(tabKey);
          } else if (msg.type === 'error') {
            term.write(`\r\n\x1b[31m[错误] ${msg.message || ''}\x1b[0m\r\n`);
          }
        } catch { }
      };
      ws.onclose = () => {
        if (!disposed) {
          term.write('\r\n\x1b[90m[连接已断开，切换到该标签时将自动重连]\x1b[0m\r\n');
        }
      };
    };

    connect();
    connectRef.current = connect;
    const disposable = term.onData((data: string) => {
      const sid = sessionRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && sid) {
        ws.send(JSON.stringify({ type: 'input', id: sid, data }));
      }
    });

    /** 处理 Resize 相关的事件或操作请求。
     */
    const handleResize = (): void => {
      try { fit.fit(); } catch { }
      const sid = sessionRef.current;
      if (fitRef.current && ws && ws.readyState === WebSocket.OPEN && sid) {
        const d = fitRef.current.proposeDimensions();
        if (d) {
          ws.send(JSON.stringify({ type: 'resize', id: sid, cols: d.cols, rows: d.rows }));
        }
      }
    };
    window.addEventListener('resize', handleResize);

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
  useEffect(() => {
    if (visible && fitRef.current && termRef.current) {
      setTimeout(() => {
        try { fitRef.current?.fit(); } catch { }
      }, 50);
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        connectRef.current?.();
      }
    }
  }, [visible, sessionId]);

  return (
    <div className={`w-full h-full ${visible ? 'block' : 'hidden'}`}>
      <div ref={hostRef} className="xterm-wrap w-full h-full bg-slate-900 rounded-lg p-2" data-testid={`terminal-${tabKey}`} aria-label={t('terminal')} />
    </div>
  );
}
