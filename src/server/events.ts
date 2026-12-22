// events.ts 模块：封装该文件相关的类型、常量与函数实现
import type { ServerResponse } from 'node:http';

// 局部变量 clients 用于当前步骤处理
const clients = new Set<ServerResponse>();

/** addSseClient 函数的业务处理逻辑。
 * @param res HTTP 响应对象
 */
export const addSseClient = (res: ServerResponse): void => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    // 配置对象字段项
    /** Connection 字段配置 */
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  clients.add(res);
  // 局部变量 ping 用于当前步骤处理
  let ping: NodeJS.Timeout | null = null;
  /** cleanup 处理逻辑。
   */
  const cleanup = () => {
    // 条件满足时执行对应分支处理
    // 控制分支处理说明
    /** if  字段配置 */
    if (ping) {
      /** clearInterval 字段配置 */
      clearInterval(ping);
    }
    clients.delete(res);
  };
  ping = setInterval(() => {
    // 连接已结束或销毁时停止心跳并移除客户端
    // 控制分支处理说明
    /** if  字段配置 */
    if (res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    // 尝试发送注释心跳，失败时清理连接
    // 控制分支处理说明
    /** try  字段配置 */
    try {
      res.write(': ping\n\n');
    // 捕获上方操作抛出的异常并执行恢复或错误处理
    } catch {
      cleanup();
    }
  }, 25000);
  ping.unref();
  res.on('close', cleanup);
  res.on('error', cleanup);
};

/** broadcast 函数的业务处理逻辑。
 * @param event event 入参
 * @param data 数据内容
 */
export const broadcast = (event: string, data: unknown): void => {
  // 局部变量 payload 用于当前步骤处理
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  // 遍历集合逐项处理
  // 控制分支处理说明
  /** for  字段配置 */
  for (const res of clients) {
    // 清理已结束或销毁的连接
    // 控制分支处理说明
    /** if  字段配置 */
    if (res.writableEnded || res.destroyed) {
      clients.delete(res);
      continue;
    }
    // 写入积压超过 1MB 时主动断开慢客户端，避免内存无界增长
    // 控制分支处理说明
    /** if  字段配置 */
    if (res.writableLength > 1024 * 1024) {
      // 尝试执行下方操作，异常时交由捕获块处理
      try { res.end(); } catch { }
      clients.delete(res);
      continue;
    }
    // 尝试执行下方操作，异常时交由捕获块处理
    try { res.write(payload); } catch { clients.delete(res); }
  }
};
