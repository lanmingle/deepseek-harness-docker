// 环境弹窗共享的类型、常量与预检表子组件

import { Badge } from '@/shared/components/ui/Badge';
import type { EnvInfo, ProgramInfo } from '@/shared/types';

/** handle 函数的业务处理逻辑。
 */
export interface EnvListProps {
  /** handle 函数的业务处理逻辑。
   */
  programs: ProgramInfo[];
  /** handle 函数的业务处理逻辑。
   */
  envs: EnvInfo[];
}

/** handle 函数的业务处理逻辑。
 */
export interface StrategyOption {
  /** handle 函数的业务处理逻辑。
   */
  value: 'disable' | 'replace' | 'keep' | 'exempt';
  /** handle 函数的业务处理逻辑。
   */
  label: string;
  /** handle 函数的业务处理逻辑。
   */
  desc: string;
}

/** STRATEGY_OPTIONS 函数的业务处理逻辑。
 */
export const STRATEGY_OPTIONS: StrategyOption[] = [
  { value: 'disable', label: '自动停用不兼容插件（默认推荐）', desc: '只移出启用列表，保留插件包与配置，保证新版本先跑起来' },
  { value: 'replace', label: '自动换装兼容版本', desc: '尝试为不兼容插件安装适配目标 DSH 的最新兼容版本，找不到再自动停用' },
  { value: 'exempt', label: '授权豁免并保留', desc: '把不兼容的精确版本写入豁免列表强行加载（可能导致报错或异常）' },
  { value: 'keep', label: '保持原样不处理', desc: '完全保留原插件选择交给 DSH 官方启动检查' },
];

// 配置对象字段项
interface PreflightData {
  // 配置对象字段项
  /** targetDshVersion 字段说明 */
  targetDshVersion: string;
  // 配置对象字段项
  /** summary 字段说明 */
  summary: { total: number; compatible: number; incompatible: number; unknown: number };
  // 配置对象字段项
  /** items 字段说明 */
  items: { name: string; version: string; compat: string; requirement: string }[];
}

/** 执行对应的处理逻辑。
 */
export interface PreflightTableProps {
  /** 预检结果数据 */
  data: PreflightData;
}

/** PreflightTable 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function PreflightTable(props: PreflightTableProps) {
  // 局部变量 s 用于当前步骤处理
  const s = props.data.summary;
  /** return  字段配置 */
  return (
    <div className="mt-3">
      <div className="p-2.5 rounded-lg bg-blue-50 text-blue-800 text-xs mb-2">
        目标 DSH <strong>{props.data.targetDshVersion}</strong>：共 {s.total} · 兼容 {s.compatible} · 不兼容 <strong className="text-red-600">{s.incompatible}</strong> · 未声明 {s.unknown}
      </div>
      <div className="overflow-x-auto max-h-56">
        <table className="w-full text-xs">
          <thead><tr className="text-left text-slate-500 border-b border-line"><th className="py-1.5">插件</th><th>版本</th><th>状态</th><th>声明要求</th></tr></thead>
          <tbody>
            {props.data.items.map((it) => (
              <tr key={it.name} className="border-b border-slate-100">
                <td className="py-1 font-mono">{it.name}</td>
                <td>{it.version}</td>
                <td><Badge tone={it.compat === 'compatible' ? 'green' : it.compat === 'incompatible' ? 'red' : 'gray'}>{it.compat === 'compatible' ? '兼容' : it.compat === 'incompatible' ? '不兼容' : it.compat}</Badge></td>
                <td className="text-slate-500">{it.requirement}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
