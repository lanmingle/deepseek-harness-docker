// React 应用浏览器唯一入口：挂载路由树与全局样式
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@xterm/xterm/css/xterm.css';

import '@/assets/index.css';
import { ErrorBoundary } from '@/shared/components/ui/ErrorBoundary';

import { AppRouter } from './router';

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        <AppRouter />
      </ErrorBoundary>
    </StrictMode>,
  );
}
