/** 共用的显示格式：时间、状态标签、金额。 */
import { Tag } from 'antd'
import dayjs from 'dayjs'

export const CARD_TYPE_LABEL: Record<string, string> = { day: '日卡', day3: '3日卡', month: '月卡', year: '年卡' }

const CARD_STATUS: Record<string, [string, string]> = {
  unused: ['未激活', 'default'],
  active: ['使用中', 'green'],
  unbound: ['已解绑待换机', 'gold'],
  expired: ['已到期', 'orange'],
  disabled: ['已禁用', 'red'],
  revoked: ['已撤销', 'magenta'],
  superseded: ['已被续费覆盖', 'purple'],
}

export function CardStatus({ status }: { status: string }) {
  const [label, color] = CARD_STATUS[status] ?? [status, 'default']
  return <Tag color={color}>{label}</Tag>
}

export function time(value: unknown): string {
  if (!value) return '—'
  return dayjs(String(value)).format('YYYY-MM-DD HH:mm')
}

export function relative(value: unknown): string {
  if (!value) return '从未'
  const minutes = dayjs().diff(dayjs(String(value)), 'minute')
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`
  return `${Math.floor(minutes / 1440)} 天前`
}

export function yuan(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  return `¥${value}`
}

export function GatewayTag({ mode }: { mode: string }) {
  return mode === 'customer' ? <Tag color="blue">企业自有网关</Tag> : <Tag>托管</Tag>
}
