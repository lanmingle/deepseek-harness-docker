// DSH 运行状态与插件兼容状态徽章映射组件
import { useI18n } from '@/shared/i18n';

import { Badge } from './Badge';

/** 执行对应的处理逻辑。
 */
export interface DshStateBadgeProps {
  /** DSH 进程运行状态值 */
  state: string;
  /** HTTP 端口是否已就绪 */
  httpReady?: boolean;
}

/** DshStateBadge 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function DshStateBadge(props: DshStateBadgeProps) {
  // 待处理的值，供后续处理使用
  const { t } = useI18n();
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (props.state === 'running' && props.httpReady) {
    return <Badge tone="green">{t('running')}</Badge>;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (props.state === 'starting' || (props.state === 'running' && !props.httpReady)) {
    return <Badge tone="yellow">{t('starting')}</Badge>;
  }
  // 条件满足时执行对应分支处理
  // 控制分支处理说明
  /** if  字段配置 */
  if (props.state === 'error') {
    return <Badge tone="red">{t('error')}</Badge>;
  }
  return <Badge tone="gray">{t('stopped')}</Badge>;
}

/** 执行对应的处理逻辑。
 */
export interface CompatBadgeProps {
  /** 插件兼容性状态值 */
  status: string;
}

/** CompatBadge 处理逻辑。
 * @param props 组件 Props 属性对象
 */
export function CompatBadge(props: CompatBadgeProps) {
  // 待处理的值，供后续处理使用
  const { t } = useI18n();
  // 匹配分支判断条件：props.status) {
  /** switch  字段配置 */
  switch (props.status) {
    // switch 分支匹配此取值时执行对应处理逻辑
    case 'compatible':
      return <Badge tone="green">{t('compatible')}</Badge>;
    // switch 分支匹配此取值时执行对应处理逻辑
    case 'incompatible':
      return <Badge tone="red">{t('incompatible')}</Badge>;
    // switch 分支匹配此取值时执行对应处理逻辑
    case 'exempted':
      return <Badge tone="yellow">{t('exempted')}</Badge>;
    // switch 分支匹配此取值时执行对应处理逻辑
    case 'disabled':
      return <Badge tone="gray">已禁用</Badge>;
    // switch 分支匹配此取值时执行对应处理逻辑
    /** default 字段配置 */
    default:
      return <Badge tone="gray">未声明</Badge>;
  }
}
