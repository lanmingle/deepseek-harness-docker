// 环境弹窗共享的插件策略常量、预检数据结构与预检结果表子组件

import { CompatBadge } from '@/shared/components/ui/StatusBadge';

export interface StrategyOption {
  value: 'disable' | 'replace' | 'keep' | 'exempt';
  label: string;
  desc: string;
}

export const STRATEGY_OPTIONS: StrategyOption[] = [
  { value: 'disable', label: '自动停用不兼容插件（推荐）', desc: '从启用列表移除并保留插件包与配置，确保新版本正常启动' },
  { value: 'replace', label: '更换为兼容版本', desc: '为不兼容插件安装适配目标 DSH 的最新兼容版本，无法匹配时自动停用' },
  { value: 'exempt', label: '豁免并保留', desc: '将不兼容版本写入豁免列表并继续加载，可能导致运行异常' },
  { value: 'keep', label: '保持不变', desc: '保留原插件配置，由 DSH 启动时自行检查' },
];

export interface PreflightItem {
  name: string;
  version: string;
  compat: string;
  requirement: string;
}

export interface PreflightSummary {
  total: number;
  compatible: number;
  incompatible: number;
  unknown: number;
  disabled?: number;
}

export interface PreflightData {
  targetDshVersion: string;
  summary: PreflightSummary;
  items: PreflightItem[];
}

export interface PreflightTableProps {
  /** 预检结果数据 */
  data: PreflightData;
}

export function PreflightTable(props: PreflightTableProps) {
  const { data } = props;
  const summary = data.summary;
  const items = data.items || [];
  // 后端已补 disabled 计数时以 summary 为准，兼容旧响应按条目状态兜底统计
  const disabledCount = summary.disabled ?? items.filter((it) => it.compat === 'disabled').length;
  return (
    <div className="mt-3">
      <div className="p-2.5 rounded-lg bg-blue-50 text-blue-800 text-xs mb-2">
        目标 DSH <strong>{data.targetDshVersion}</strong>：共 {summary.total} · 兼容 {summary.compatible} · 不兼容 <strong className="text-red-600">{summary.incompatible}</strong> · 未声明 {summary.unknown} · 已禁用 {disabledCount}
      </div>
      <div className="overflow-x-auto max-h-56">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-slate-500 border-b border-line"><th className="py-1.5">插件</th><th>版本</th><th>状态</th><th>声明要求</th></tr></thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.name} className="border-b border-slate-100">
                <td className="py-1 font-mono">{it.name}</td>
                <td>{it.version}</td>
                <td><CompatBadge status={it.compat} /></td>
                <td className="text-slate-500">{it.requirement}</td>
              </tr>
            ))}
            {!items.length && (
              <tr><td colSpan={4} className="py-2 text-center text-slate-400">没有需要检查的插件</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
