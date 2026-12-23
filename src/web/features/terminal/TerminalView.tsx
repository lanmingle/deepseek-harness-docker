// 单个 PTY 终端视图组件：封装 xterm 实例、可见时连接、尺寸同步与重连恢复
import { useEffect, useRef } from 'react';

import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import { useI18n } from '@/shared/i18n';

interface TerminalViewProps {
  /** 终端标签唯一键 */
  tabKey: string;
  /** 已绑定的后端 PTY 会话 ID（新建时为空，收到 ready 后回填） */
  sessionId: string | null;
  /** 新建会话时的初始工作目录 */
  cwd: string;
  /** 是否当前可见标签 */
  visible: boolean;
  /** 后端返回 ready 会话 ID 回调 */
  onReady: (tabKey: string, sessionId: string, cwd: string) => void;
  /** 终端进程退出回调 */
  onExit: (tabKey: string) => void;
}

interface TerminalActions {
  fitAndSendResize: () => void;
}

interface TerminalMessage {
  type?: string;
  id?: string;
  data?: string;
  cwd?: string;
  message?: string;
}

/** 渲染单个终端视图 TerminalView 组件。
 * @param props 组件 Props 属性对象
 */
export function TerminalView(props: TerminalViewProps) {
  const { tabKey, sessionId, cwd, visible, onReady, onExit } = props;
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef<string | null>(sessionId);
  const cwdRef = useRef(cwd);
  const visibleRef = useRef(visible);
  const callbacksRef = useRef({ onReady, onExit });
  const actionsRef = useRef<TerminalActions | null>(null);

  // 外部会话 ID、目录与回调变更同步到 ref，避免渲染期写入被旧 prop 回退
  useEffect(() => {
    sessionRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    cwdRef.current = cwd;
  }, [cwd]);

  useEffect(() => {
    callbacksRef.current = { onReady, onExit };
  }, [onReady, onExit]);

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

    let disposed = false;
    let connecting = false;
    let exited = false;

    const proposeDims = (): { cols: number; rows: number } | null => {
      try {
        const dims = fit.proposeDimensions();
        if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows) || dims.cols <= 0 || dims.rows <= 0) {
          return null;
        }
        return { cols: Math.floor(dims.cols), rows: Math.floor(dims.rows) };
      } catch {
        return null;
      }
    };

    const connect = (): void => {
      // 未可见、连接中或已有活动连接时不重复建立 WebSocket
      if (disposed || !visibleRef.current || connecting) {
        return;
      }
      const existing = wsRef.current;
      if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
        return;
      }
      // 容器尺寸为 0 时不连接，等待可见且布局完成后再初始化会话
      const dims = proposeDims();
      if (!dims) {
        return;
      }
      connecting = true;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/__admin/api/terminal/ws`;
      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch (e: unknown) {
        connecting = false;
        term.write(`\r\n\x1b[31m[无法建立终端连接：${e instanceof Error ? e.message : String(e)}]\x1b[0m\r\n`);
        return;
      }
      wsRef.current = socket;
      socket.onopen = () => {
        if (disposed || wsRef.current !== socket) {
          socket.close();
          return;
        }
        connecting = false;
        const currentDims = proposeDims() || dims;
        socket.send(JSON.stringify({ type: 'attach', id: sessionRef.current || undefined, cwd: cwdRef.current, cols: currentDims.cols, rows: currentDims.rows }));
      };
      socket.onmessage = (ev: MessageEvent) => {
        if (disposed) {
          return;
        }
        let msg: TerminalMessage;
        try {
          msg = JSON.parse(String(ev.data)) as TerminalMessage;
        } catch {
          return;
        }
        if (msg.type === 'ready' && msg.id) {
          const isNewSession = !sessionRef.current;
          sessionRef.current = msg.id;
          exited = false;
          if (isNewSession) {
            term.clear();
          } else {
            // 重连已有会话时先重置本地终端，再等待服务端缓冲重放，避免画面重复
            term.reset();
          }
          callbacksRef.current.onReady(tabKey, msg.id, msg.cwd || cwdRef.current);
          fitAndSendResize();
        } else if (msg.type === 'output' && msg.data && (msg.id === sessionRef.current || !msg.id)) {
          term.write(msg.data);
        } else if (msg.type === 'exit') {
          exited = true;
          sessionRef.current = null;
          term.write('\r\n\x1b[33m[会话已退出，可点击页面上方「重连当前会话」重新启动终端]\x1b[0m\r\n');
          callbacksRef.current.onExit(tabKey);
        } else if (msg.type === 'error') {
          term.write(`\r\n\x1b[31m[错误] ${msg.message || '终端服务返回未知错误'}\x1b[0m\r\n`);
        }
      };
      socket.onerror = () => {
        if (!disposed && !exited) {
          term.write('\r\n\x1b[31m[连接发生错误，请点击页面上方「重连当前会话」重试]\x1b[0m\r\n');
        }
      };
      socket.onclose = () => {
        if (wsRef.current === socket) {
          wsRef.current = null;
        }
        connecting = false;
        if (!disposed && !exited) {
          term.write('\r\n\x1b[90m[连接已断开，请点击页面上方「重连当前会话」重新连接]\x1b[0m\r\n');
        }
      };
    };

    const fitAndSendResize = (): void => {
      // 隐藏标签不发 resize，也不触发首次连接
      if (disposed || !visibleRef.current) {
        return;
      }
      try {
        fit.fit();
      } catch {
        // 容器暂不可见或尺寸异常时 fit 可能失败，等待下次可见性变化重试
      }
      const dims = proposeDims();
      if (!dims) {
        return;
      }
      const current = wsRef.current;
      const sid = sessionRef.current;
      if (current && current.readyState === WebSocket.OPEN && sid) {
        current.send(JSON.stringify({ type: 'resize', id: sid, cols: dims.cols, rows: dims.rows }));
        return;
      }
      connect();
    };

    actionsRef.current = { fitAndSendResize };

    const disposable = term.onData((data: string) => {
      const sid = sessionRef.current;
      const current = wsRef.current;
      if (current && current.readyState === WebSocket.OPEN && sid) {
        current.send(JSON.stringify({ type: 'input', id: sid, data }));
      }
    });

    const handleWindowResize = (): void => {
      fitAndSendResize();
    };
    window.addEventListener('resize', handleWindowResize);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        fitAndSendResize();
      });
      observer.observe(host);
    }

    return () => {
      disposed = true;
      actionsRef.current = null;
      window.removeEventListener('resize', handleWindowResize);
      if (observer) {
        observer.disconnect();
      }
      disposable.dispose();
      const socket = wsRef.current;
      wsRef.current = null;
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close();
      }
      term.dispose();
    };
  }, [tabKey]);

  // 可见性切换：首次可见才连接，切回可见时立即适配尺寸并把 cols/rows 同步给 PTY
  useEffect(() => {
    visibleRef.current = visible;
    if (!visible) {
      return;
    }
    actionsRef.current?.fitAndSendResize();
  }, [visible, tabKey]);

  return (
    <div className={`w-full h-full ${visible ? 'block' : 'hidden'}`}>
      <div ref={hostRef} className="xterm-wrap w-full h-full bg-slate-900 rounded-lg p-2" data-testid={`terminal-${tabKey}`} aria-label={t('terminal')} />
    </div>
  );
}
