// 运行状态与插件兼容状态徽章映射组件
import { useI18n } from '@/shared/i18n';

import { Badge } from './Badge';

/** 运行状态徽章属性；running 但 HTTP 尚未就绪时按启动中展示。 */
export interface DshStateBadgeProps {
  state: string;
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

/** 插件兼容状态徽章属性；未知状态展示为未声明。 */
export interface CompatBadgeProps {
  status: string;
}

export function CompatBadge(props: CompatBadgeProps) {
  const { t } = useI18n();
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
