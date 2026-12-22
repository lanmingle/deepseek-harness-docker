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
  res.on('close', () => clients.delete(res));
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
    // 尝试执行下方操作，异常时交由捕获块处理
    try { res.write(payload); } catch { clients.delete(res); }
  }
};
