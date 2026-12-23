// SSE 事件中心：维护客户端连接与心跳保活，并向所有在线客户端广播状态、日志、任务与工具链事件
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
    // 连接已结束或销毁时停止心跳并从客户端集合移除
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    // 写入失败视为连接已失效，立即清理心跳与客户端记录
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
    if (res.writableEnded || res.destroyed) {
      clients.delete(res);
      continue;
    }
    // 写入积压超过 1MB 时断开慢客户端，防止内存无界增长
    if (res.writableLength > 1024 * 1024) {
      try { res.end(); } catch { }
      clients.delete(res);
      continue;
    }
    try { res.write(payload); } catch { clients.delete(res); }
  }
};
