// React 应用浏览器唯一入口：挂载路由树与全局样式
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@xterm/xterm/css/xterm.css';

import '@/assets/index.css';
import { ErrorBoundary } from '@/shared/components/ui/ErrorBoundary';

import { AppRouter } from './router';

// 局部变量 container 用于当前步骤处理
const container = document.getElementById('root');
// 条件满足时执行对应分支处理
if (container) {
  /** createRoot 字段配置 */
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <AppRouter />
      </ErrorBoundary>
    </StrictMode>,
  );
}
