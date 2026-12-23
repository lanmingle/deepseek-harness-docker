// 管理后端 API 端点的类型化接口封装函数集合
import type { TaskInfo } from '@/shared/types';

import { request } from './client';

export interface TaskDetailResponse {
  ok: boolean;
  task: TaskInfo;
  logs: string[];
}

export const apiTaskDetail = (id: string): Promise<TaskDetailResponse> => request(`/tasks/${encodeURIComponent(id)}`);

export const apiCancelTask = (id: string): Promise<{ ok: boolean }> => request(`/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST' });

interface InstallInput {
  envId: string;
  spec: string;
  saveExact: boolean;
  exempt?: boolean;
  approvedBuilds?: string[];
}

export const apiPluginInstall = (input: InstallInput): Promise<{ taskId: string }> => {
  return request('/plugins/install', {
    method: 'POST',
    body: { envId: input.envId, spec: input.spec, saveExact: input.saveExact, exempt: input.exempt, approvedBuilds: input.approvedBuilds },
  });
};
