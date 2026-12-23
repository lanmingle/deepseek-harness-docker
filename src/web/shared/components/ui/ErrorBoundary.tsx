// 全局渲染错误边界类组件：React 要求错误边界以类组件实现
import { Component, type ReactNode } from 'react';

import { Button } from './Button';

interface BoundaryProps {
  children: ReactNode;
}

interface BoundaryState {
  error: Error | null;
}

/** 捕获子树渲染异常并展示降级卡片与刷新入口。 */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="m-10 p-6 bg-white rounded-xl border border-red-200 max-w-2xl">
          <h2 className="text-lg font-semibold text-red-600 mb-3">页面渲染发生异常</h2>
          <pre className="text-xs bg-slate-50 p-3 rounded-lg overflow-auto mb-4">{this.state.error.message}</pre>
          <Button variant="primary" onClick={() => window.location.reload()}>刷新页面</Button>
        </div>
      );
    }
    return this.props.children;
  }
}
