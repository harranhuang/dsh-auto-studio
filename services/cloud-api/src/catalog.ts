/**
 * 模型目录同步（P4.5）：让上游网关里的模型和价格自动进入我们的 models 表，不用在后台逐个录入。
 *
 * - 用各个 Key 槽位的 Key 请求上游 /models：每把 Key 只能看到自己分组里的模型，看到的就是能卖的；
 * - 价格来自上游公开价目表 /api/pricing，币种按 /api/status 的汇率换算成人民币；
 * - 目前只自动对齐「固定价」的图像模型（tier("base", fixed(x))）；文本与视频的计价口径不在这里猜，
 *   价格留 0 并列入报告，由后台手填（文本）或 P5 实现（视频）；
 * - 已有模型按上游模型名匹配，保持原来的编号和上下架状态；新模型一律默认下架，由管理员在后台上架。
 */
import { createHash } from 'node:crypto'

import type { ModelRow } from './billing.ts'
import type { Database } from './db.ts'
import { HttpError } from './errors.ts'
import { KEY_SLOTS, type KeySlot, type Upstream } from './proxy.ts'

interface PricingEntry { model_name?: string; supported_endpoint_types?: string[]; billing_expr?: string }

export interface CatalogReport {
  /** 本次发现的上游模型数。 */
  seen: number
  /** 新加入的模型（默认下架）。 */
  added: string[]
  /** 价格发生变化并已自动对齐的模型。 */
  repriced: string[]
  /** 价格仍为 0、需要手填或后续阶段处理的模型。 */
  needsPrice: string[]
  /** 请求 /models 失败的槽位。 */
  unreachable: string[]
  /** 汇率没读到时为 false：此时不改任何价格。 */
  rateKnown: boolean
}

/** 只认 tier("base", fixed(x))：x 是按人民币计价前的上游单位价（乘汇率得到元）。其他表达式一律不解析。 */
export function parseFixedPrice(expr: unknown): number | undefined {
  if (typeof expr !== 'string') return undefined
  const match = /^tier\("base",\s*fixed\(([0-9]+(?:\.[0-9]+)?)\)\)$/.exec(expr.trim())
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

export function kindOf(name: string, endpoints: readonly string[] = []): ModelRow['kind'] {
  if (endpoints.includes('image-generation')) return 'image'
  if (/video|seedance/i.test(name)) return 'video'
  return 'text'
}

/** 上游模型名 → 我们的模型编号（小写字母、数字、点、下划线、短横线）。 */
export function idFor(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').replace(/[-._]+$/, '').slice(0, 58)
  return slug.length >= 2 ? slug : `m-${createHash('sha256').update(name).digest('hex').slice(0, 8)}`
}

export class Catalog {
  private readonly db: Database
  private readonly upstream: Upstream
  private readonly fetcher: typeof fetch

  constructor(db: Database, upstream: Upstream, fetcher: typeof fetch) {
    this.db = db
    this.upstream = upstream
    this.fetcher = fetcher
  }

  private async getJson<T>(url: string, key?: string): Promise<T | undefined> {
    try {
      const response = await this.fetcher(url, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(20_000) })
      return response.ok ? await response.json() as T : undefined
    } catch { return undefined }
  }

  private async freeId(name: string): Promise<string> {
    const base = idFor(name)
    for (let n = 1; n < 50; n++) {
      const id = n === 1 ? base : `${base}-${n}`
      if (!(await this.db.query('SELECT 1 FROM models WHERE id = $1', [id])).rowCount) return id
    }
    throw new HttpError(500, 'id_exhausted', `无法为 ${name} 生成模型编号`)
  }

  async sync(): Promise<CatalogReport> {
    const described = await this.upstream.describe()
    const origin = new URL(described.baseUrl).origin
    const pricing = await this.getJson<{ data?: PricingEntry[] }>(`${origin}/api/pricing`)
    if (!Array.isArray(pricing?.data) || pricing.data.length === 0) throw new HttpError(502, 'pricing_unavailable', '读不到上游的公开价目表，请稍后重试')
    const status = await this.getJson<{ data?: { usd_exchange_rate?: unknown } }>(`${origin}/api/status`)
    const rate = Number(status?.data?.usd_exchange_rate)
    const rateKnown = Number.isFinite(rate) && rate > 0
    const entries = new Map<string, PricingEntry>()
    for (const entry of pricing.data) if (entry.model_name) entries.set(entry.model_name, entry)

    // 只用「专门设置了 Key 的槽位」发现模型；一个槽位都没设时才用旧的单 Key，且不指定槽位。
    const slots: Array<KeySlot | undefined> = KEY_SLOTS.filter(slot => described.slots[slot].configured)
    if (slots.length === 0) slots.push(undefined)
    const discovered = new Map<string, KeySlot | undefined>()
    const unreachable: string[] = []
    for (const slot of slots) {
      const settings = await this.upstream.settings(slot)
      if (!settings.apiKey) { unreachable.push(slot ?? 'default'); continue }
      const listing = await this.getJson<{ data?: Array<{ id?: string }> }>(`${settings.baseUrl}/models`, settings.apiKey)
      if (!Array.isArray(listing?.data)) { unreachable.push(slot ?? 'default'); continue }
      for (const item of listing.data) if (item.id && !discovered.has(item.id)) discovered.set(item.id, slot)
    }
    if (discovered.size === 0 && unreachable.length === slots.length) throw new HttpError(400, 'upstream_unconfigured', '没有可用的上游 Key，或上游不可达')

    const report: CatalogReport = { seen: discovered.size, added: [], repriced: [], needsPrice: [], unreachable, rateKnown }
    for (const [name, slot] of discovered) {
      const entry = entries.get(name)
      const existing = (await this.db.query<{ id: string; kind: ModelRow['kind']; price_input_per_m: number; price_output_per_m: number; price_per_image: number; price_synced: boolean }>(
        'SELECT id, kind, price_input_per_m, price_output_per_m, price_per_image, price_synced FROM models WHERE upstream_model = $1 ORDER BY created_at LIMIT 1', [name],
      )).rows[0]
      const kind = existing?.kind ?? kindOf(name, entry?.supported_endpoint_types)
      const fixed = kind === 'image' ? parseFixedPrice(entry?.billing_expr) : undefined
      const micro = rateKnown && fixed !== undefined ? Math.round(fixed * rate * 1_000_000) : undefined

      if (existing) {
        if (micro !== undefined) {
          const changed = Number(existing.price_per_image) !== micro
          if (changed) report.repriced.push(existing.id)
          if (changed || !existing.price_synced) {
            await this.db.query('UPDATE models SET price_per_image = $2, price_synced = true, updated_at = now() WHERE id = $1', [existing.id, micro])
          }
        } else if (kind === 'text' && Number(existing.price_input_per_m) === 0 && Number(existing.price_output_per_m) === 0) {
          report.needsPrice.push(existing.id)
        }
        continue
      }

      const id = await this.freeId(name)
      const keySlot = slot && slot !== kind ? slot : null
      await this.db.query(
        `INSERT INTO models (id, display_name, kind, upstream_model, enabled, key_slot, price_per_image, price_synced)
         VALUES ($1, $2, $3, $4, false, $5, $6, $7)`,
        [id, name.slice(0, 80), kind, name, keySlot, micro ?? 0, micro !== undefined],
      )
      report.added.push(id)
      if (micro === undefined) report.needsPrice.push(id)
    }
    return report
  }
}
