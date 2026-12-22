// 管理后端 API 端点的类型化接口封装函数集合
import type { TaskInfo } from '@/shared/types';

import { request } from './client';

/** handle 函数的业务处理逻辑。
 */
export interface TaskDetailResponse {
  /** handle 函数的业务处理逻辑。
   */
  ok: boolean;
  /** handle 函数的业务处理逻辑。
   */
  task: TaskInfo;
  /** handle 函数的业务处理逻辑。
   */
  logs: string[];
}

/** apiTaskDetail 处理逻辑。
 * @param id id 入参
 * @returns 处理结果
 */
export const apiTaskDetail = (id: string): Promise<TaskDetailResponse> => request(`/tasks/${encodeURIComponent(id)}`);

/** apiCancelTask 处理逻辑。
 * @param id id 入参
 * @returns 处理结果
 */
export const apiCancelTask = (id: string): Promise<{ ok: boolean }> => request(`/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST' });

// 配置对象字段项
interface InstallInput {
  // 配置对象字段项
  /** envId 字段说明 */
  envId: string;
  // 配置对象字段项
  /** spec 字段说明 */
  spec: string;
  // 配置对象字段项
  /** saveExact 字段说明 */
  saveExact: boolean;
  // 配置对象字段项
  /** exempt 字段说明 */
  exempt?: boolean;
}

/** apiPluginInstall 处理逻辑。
 * @param input input 入参
 * @returns 处理结果
 */
export const apiPluginInstall = (input: InstallInput): Promise<{ taskId: string }> => {
  return request('/plugins/install', {
    // 配置对象字段项
    /** method 字段配置 */
    method: 'POST',
    // 配置对象字段项
    /** body 字段配置 */
    body: { envId: input.envId, spec: input.spec, saveExact: input.saveExact, exempt: input.exempt },
  });
};
