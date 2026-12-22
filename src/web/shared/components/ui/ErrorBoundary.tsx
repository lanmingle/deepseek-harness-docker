// 全局 React 渲染错误边界类组件（React 规范要求错误边界使用类组件）
import { Component, type ErrorInfo, type ReactNode } from 'react';

// 配置对象字段项
interface BoundaryProps {
  // 配置对象字段项
  /** children 字段说明 */
  children: ReactNode;
}

// 配置对象字段项
interface BoundaryState {
  // 配置对象字段项
  /** error 字段说明 */
  error: Error | null;
}

/** handle 函数的业务处理逻辑。
 */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  /** constructor 处理逻辑。
   * @param props 组件 Props 属性对象
   */
  constructor(props: BoundaryProps) {
    /** super 字段配置 */
    super(props);
    this.state = { error: null };
  }

  /** 执行对应的处理逻辑。
   * @param error 错误信息文本
   * @returns 处理结果
   */
  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  /** render 处理逻辑。
   */
  render() {
    // 捕获到渲染异常时展示降级卡片与刷新按钮
    // 控制分支处理说明
    /** if  字段配置 */
    if (this.state.error) {
      /** return  字段配置 */
      return (
        <div className="m-10 p-6 bg-white rounded-xl border border-red-200 max-w-2xl">
          <h2 className="text-lg font-semibold text-red-600 mb-3">页面渲染发生异常</h2>
          <pre className="text-xs bg-slate-50 p-3 rounded-lg overflow-auto mb-4">{this.state.error.message}</pre>
          <button type="button" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm cursor-pointer" onClick={() => window.location.reload()}>刷新页面</button>
        </div>
      );
    }
    return this.props.children;
  }
}
