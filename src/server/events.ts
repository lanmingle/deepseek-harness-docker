// SSE 事件中心：客户端心跳保活与日志、状态、任务事件广播
import type { ServerResponse } from 'node:http';

const clients = new Set<ServerResponse>();

export const addSseClient = (res: ServerResponse): void => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  clients.add(res);
  let ping: NodeJS.Timeout | null = null;
  const cleanup = () => {
    if (ping) {
      clearInterval(ping);
    }
    clients.delete(res);
  };
  ping = setInterval(() => {
    // 连接已结束或销毁时停止心跳并移除客户端
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    // 尝试发送注释心跳，失败时清理连接
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, 25000);
  ping.unref();
  res.on('close', cleanup);
  res.on('error', cleanup);
};

export const broadcast = (event: string, data: unknown): void => {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    // 清理已结束或销毁的连接
    if (res.writableEnded || res.destroyed) {
      clients.delete(res);
      continue;
    }
    // 写入积压超过 1MB 时主动断开慢客户端，避免内存无界增长
    if (res.writableLength > 1024 * 1024) {
      try { res.end(); } catch { }
      clients.delete(res);
      continue;
    }
    try { res.write(payload); } catch { clients.delete(res); }
  }
};
