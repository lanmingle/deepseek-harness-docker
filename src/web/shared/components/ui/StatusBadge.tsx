// DSH 运行状态与插件兼容状态徽章映射组件
import { useI18n } from '@/shared/i18n';

import { Badge } from './Badge';

export interface DshStateBadgeProps {
  /** DSH 进程运行状态值 */
  state: string;
  /** HTTP 端口是否已就绪 */
  httpReady?: boolean;
}

export function DshStateBadge(props: DshStateBadgeProps) {
  const { t } = useI18n();
  if (props.state === 'running' && props.httpReady) {
    return <Badge tone="green">{t('running')}</Badge>;
  }
  if (props.state === 'starting' || (props.state === 'running' && !props.httpReady)) {
    return <Badge tone="yellow">{t('starting')}</Badge>;
  }
  if (props.state === 'error') {
    return <Badge tone="red">{t('error')}</Badge>;
  }
  return <Badge tone="gray">{t('stopped')}</Badge>;
}

export interface CompatBadgeProps {
  /** 插件兼容性状态值 */
  status: string;
}

export function CompatBadge(props: CompatBadgeProps) {
  const { t } = useI18n();
  // 匹配分支判断条件：props.status) {
  switch (props.status) {
    case 'compatible':
      return <Badge tone="green">{t('compatible')}</Badge>;
    case 'incompatible':
      return <Badge tone="red">{t('incompatible')}</Badge>;
    case 'exempted':
      return <Badge tone="yellow">{t('exempted')}</Badge>;
    case 'disabled':
      return <Badge tone="gray">已禁用</Badge>;
    default:
      return <Badge tone="gray">未声明</Badge>;
  }
}
