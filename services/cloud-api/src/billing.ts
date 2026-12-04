/**
 * 算力计费：余额属于账户；单位为微元（1 元 = 1,000,000）。
 *
 * 一次文本调用的生命周期：
 *   hold   预扣「输入估算 + 最大输出」对应的金额（余额不足直接拒绝）
 *   settle 按实际 Token 结算：退回多扣部分（或补扣不足部分，最多扣到余额为 0）
 *   release 调用失败：全额退回
 * 每一步都写一条流水，余额 = 流水之和。
 */
import type { Database, Queryable } from './db.ts'
import { HttpError } from './errors.ts'
import { cardHint, hashCardCode, newCardCode, newId, normalizeCardCode } from './security.ts'

export const MICRO = 1_000_000

export interface ModelRow {
  id: string
  display_name: string
  kind: 'text' | 'image' | 'video'
  upstream_model: string
  enabled: boolean
  context_window: number
  max_output_tokens: number
  price_input_per_m: number
  price_output_per_m: number
  price_per_image: number
  price_per_second: number
  cost_input_per_m: number | null
  cost_output_per_m: number | null
  cost_per_image: number | null
  cost_per_second: number | null
  sort_order: number
  /** 使用哪个上游 Key 槽位；空表示按模型类型。 */
  key_slot: string | null
  /** 给管家看的用法说明（参数怎么传、适合做什么）；接口变化只改这里。 */
  usage_guide: string
  /** 价格由上游公开价目表自动同步（后台不应手改）。 */
  price_synced: boolean
  /** 视频按分辨率分档的单价（微元每秒），键如 480P、720P；没有对应档位时视频无法提交。 */
  price_tiers: Record<string, number>
}

export interface TextUsage { inputTokens: number; outputTokens: number; cachedTokens: number }

/** 文本费用：缓存命中按普通输入计（用户确认）。向上取整到 1 微元。 */
export function textCharge(model: Pick<ModelRow, 'price_input_per_m' | 'price_output_per_m'>, usage: Pick<TextUsage, 'inputTokens' | 'outputTokens'>): number {
  const micro = (usage.inputTokens * model.price_input_per_m + usage.outputTokens * model.price_output_per_m) / 1_000_000
  return Math.ceil(micro)
}

export function textCost(model: Pick<ModelRow, 'cost_input_per_m' | 'cost_output_per_m'>, usage: Pick<TextUsage, 'inputTokens' | 'outputTokens'>): number | null {
  if (model.cost_input_per_m === null && model.cost_output_per_m === null) return null
  return Math.ceil((usage.inputTokens * (model.cost_input_per_m ?? 0) + usage.outputTokens * (model.cost_output_per_m ?? 0)) / 1_000_000)
}

/** 视频某个分辨率的单价（微元每秒）。没有录入该档位、或不是正整数时返回 undefined，调用方必须拒绝提交，不能退回默认价。 */
export function videoUnitPrice(model: Pick<ModelRow, 'price_tiers'>, resolution: string): number | undefined {
  const value = model.price_tiers?.[resolution]
  return Number.isSafeInteger(value) && (value as number) > 0 ? value : undefined
}

/** 元（字符串或数字，最多 6 位小数）→ 微元。 */
export function yuanToMicro(value: unknown): number {
  const text = String(value ?? '').trim()
  if (!/^-?\d+(\.\d{1,6})?$/.test(text)) throw new HttpError(400, 'invalid_amount', '金额格式不正确（最多 6 位小数）')
  const [whole, fraction = ''] = text.replace('-', '').split('.')
  const micro = Number(whole) * MICRO + Number(fraction.padEnd(6, '0'))
  if (!Number.isSafeInteger(micro)) throw new HttpError(400, 'invalid_amount', '金额过大')
  return text.startsWith('-') ? -micro : micro
}

export function microToYuan(micro: number): string {
  const sign = micro < 0 ? '-' : ''
  const abs = Math.abs(micro)
  const fraction = String(abs % MICRO).padStart(6, '0').replace(/0+$/, '')
  return `${sign}${Math.floor(abs / MICRO)}${fraction ? `.${fraction}` : ''}`
}

async function applyLedger(q: Queryable, entry: { accountId: string; kind: string; amount: number; usageId?: string; reason?: string }): Promise<number> {
  // 余额约束（>= 0）由数据库 CHECK 保证；这里用条件更新避免并发透支。
  const updated = (await q.query<{ balance: number }>(
    'UPDATE accounts SET balance = balance + $2 WHERE id = $1 AND balance + $2 >= 0 RETURNING balance',
    [entry.accountId, entry.amount],
  )).rows[0]
  if (!updated) throw new HttpError(402, 'insufficient_balance', '余额不足，请联系客服充值')
  await q.query(
    'INSERT INTO ledger (id, account_id, kind, amount, balance_after, usage_id, reason) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [newId('led'), entry.accountId, entry.kind, entry.amount, updated.balance, entry.usageId ?? null, entry.reason ?? ''],
  )
  return updated.balance
}

export class Billing {
  private readonly db: Database
  constructor(db: Database) { this.db = db }

  async listModels(options: { enabledOnly?: boolean; kind?: ModelRow['kind'] } = {}): Promise<ModelRow[]> {
    const where: string[] = []
    const params: unknown[] = []
    if (options.enabledOnly) where.push('enabled = true')
    if (options.kind) { params.push(options.kind); where.push(`kind = $${params.length}`) }
    return (await this.db.query<ModelRow>(`SELECT * FROM models ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sort_order, id`, params)).rows
  }

  async model(id: string): Promise<ModelRow | undefined> {
    return (await this.db.query<ModelRow>('SELECT * FROM models WHERE id = $1', [id])).rows[0]
  }

  /** 管理员手动调账（线下收款）。amount 为正加、为负减；必须填写原因。 */
  async adjust(accountId: string, amount: number, reason: string): Promise<number> {
    if (!Number.isSafeInteger(amount) || amount === 0) throw new HttpError(400, 'invalid_amount', '调整金额不能为 0')
    const text = String(reason ?? '').trim()
    if (!text) throw new HttpError(400, 'reason_required', '请填写调账原因')
    return this.db.tx(async (tx) => {
      const exists = (await tx.query('SELECT 1 FROM accounts WHERE id = $1', [accountId])).rowCount
      if (!exists) throw new HttpError(404, 'not_found', '账户不存在')
      try {
        return await applyLedger(tx, { accountId, kind: amount > 0 ? 'admin_credit' : 'admin_debit', amount, reason: text.slice(0, 200) })
      } catch (error) {
        if (error instanceof HttpError && error.code === 'insufficient_balance') throw new HttpError(409, 'insufficient_balance', '扣减金额超过当前余额')
        throw error
      }
    })
  }

  /** 预扣。返回 usage 记录 id；余额不足抛 402。 */
  async hold(input: { accountId: string; deviceId?: string; model: ModelRow; amount: number; appVersion?: string; purpose?: string }): Promise<string> {
    const usageId = newId('use')
    await this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO usage_events (id, account_id, device_id, model_id, kind, status, hold_amount, app_version, purpose)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7, $8)`,
        [usageId, input.accountId, input.deviceId ?? null, input.model.id, input.model.kind, input.amount, String(input.appVersion ?? '').slice(0, 40), String(input.purpose ?? '').slice(0, 40)],
      )
      if (input.amount > 0) await applyLedger(tx, { accountId: input.accountId, kind: 'hold', amount: -input.amount, usageId, reason: input.model.id })
    })
    return usageId
  }

  /**
   * 成功结算：按实际用量计费。实际费用高于预扣时补扣，但最多扣到余额为 0（不让一次调用把账户扣成负数）。
   */
  async settle(usageId: string, input: { model: ModelRow; usage: TextUsage; latencyMs: number }): Promise<{ charged: number }> {
    return this.db.tx(async (tx) => {
      const row = (await tx.query<{ account_id: string; hold_amount: number; status: string }>('SELECT * FROM usage_events WHERE id = $1 FOR UPDATE', [usageId])).rows[0]
      if (!row || row.status !== 'pending') return { charged: 0 }
      let charged = textCharge(input.model, input.usage)
      const delta = row.hold_amount - charged
      if (delta > 0) {
        await applyLedger(tx, { accountId: row.account_id, kind: 'settle', amount: delta, usageId, reason: '结算退回预扣差额' })
      } else if (delta < 0) {
        const balance = (await tx.query<{ balance: number }>('SELECT balance FROM accounts WHERE id = $1 FOR UPDATE', [row.account_id])).rows[0]!.balance
        const extra = Math.min(-delta, balance)
        if (extra > 0) await applyLedger(tx, { accountId: row.account_id, kind: 'settle', amount: -extra, usageId, reason: '结算补扣' })
        charged = row.hold_amount + extra
      }
      await tx.query(
        `UPDATE usage_events SET status = 'succeeded', charged_amount = $2, cost_amount = $3, input_tokens = $4, output_tokens = $5,
                cached_tokens = $6, latency_ms = $7, finished_at = now() WHERE id = $1`,
        [usageId, charged, textCost(input.model, input.usage), input.usage.inputTokens, input.usage.outputTokens, input.usage.cachedTokens, Math.round(input.latencyMs)],
      )
      return { charged }
    })
  }

  /**
   * 固定价结算（图像按张、视频按秒）：实际费用 = 单价 × 数量。多扣的预扣退回，不足时最多补扣到余额为 0。
   * units 写入 usage_events.units，成本价未填时 cost_amount 为空。
   */
  async settleFixed(usageId: string, input: { model: ModelRow; units: number; latencyMs: number; unitPrice?: number }): Promise<{ charged: number }> {
    const { model, units } = input
    // 视频按分辨率分档时由调用方传入本次的单价；不传则沿用模型的单一单价（图像按张）。
    const price = input.unitPrice ?? (model.kind === 'video' ? model.price_per_second : model.price_per_image)
    const unitCost = model.kind === 'video' ? model.cost_per_second : model.cost_per_image
    return this.db.tx(async (tx) => {
      const row = (await tx.query<{ account_id: string; hold_amount: number; status: string }>('SELECT * FROM usage_events WHERE id = $1 FOR UPDATE', [usageId])).rows[0]
      if (!row || row.status !== 'pending') return { charged: 0 }
      let charged = Math.ceil(price * units)
      const delta = row.hold_amount - charged
      if (delta > 0) {
        await applyLedger(tx, { accountId: row.account_id, kind: 'settle', amount: delta, usageId, reason: '结算退回预扣差额' })
      } else if (delta < 0) {
        const balance = (await tx.query<{ balance: number }>('SELECT balance FROM accounts WHERE id = $1 FOR UPDATE', [row.account_id])).rows[0]!.balance
        const extra = Math.min(-delta, balance)
        if (extra > 0) await applyLedger(tx, { accountId: row.account_id, kind: 'settle', amount: -extra, usageId, reason: '结算补扣' })
        charged = row.hold_amount + extra
      }
      await tx.query(
        `UPDATE usage_events SET status = 'succeeded', charged_amount = $2, cost_amount = $3, units = $4, latency_ms = $5, finished_at = now() WHERE id = $1`,
        [usageId, charged, unitCost === null ? null : Math.ceil(unitCost * units), units, Math.round(input.latencyMs)],
      )
      return { charged }
    })
  }

  /** 失败：全额退回预扣，不扣费。 */
  async release(usageId: string, input: { errorCode: string; latencyMs: number }): Promise<void> {
    await this.db.tx(async (tx) => {
      const row = (await tx.query<{ account_id: string; hold_amount: number; status: string }>('SELECT * FROM usage_events WHERE id = $1 FOR UPDATE', [usageId])).rows[0]
      if (!row || row.status !== 'pending') return
      if (row.hold_amount > 0) await applyLedger(tx, { accountId: row.account_id, kind: 'release', amount: row.hold_amount, usageId, reason: '调用失败，退回预扣' })
      await tx.query(
        `UPDATE usage_events SET status = 'failed', error_code = $2, latency_ms = $3, finished_at = now() WHERE id = $1`,
        [usageId, input.errorCode.slice(0, 60), Math.round(input.latencyMs)],
      )
    })
  }

  /** 进程重启时遗留的 pending 记录（例如连接中断后进程退出）：全部退回。 */
  async releaseStale(olderThanMinutes = 30): Promise<number> {
    const stale = (await this.db.query<{ id: string }>(
      `SELECT id FROM usage_events WHERE status = 'pending' AND created_at < now() - make_interval(mins => $1::int)
         AND id NOT IN (SELECT usage_id FROM video_tasks WHERE status = 'running')`, [olderThanMinutes],
    )).rows
    for (const row of stale) await this.release(row.id, { errorCode: 'stale_hold', latencyMs: 0 })
    return stale.length
  }
}

/* ------------------------------------------------------------ 算力充值码 */

/** 固定面额档（微元）。 */
export const RECHARGE_TIERS = [20, 50, 100, 200, 500] as const
export type RechargeTier = typeof RECHARGE_TIERS[number]

function tierToMicro(tier: number): number {
  if (!RECHARGE_TIERS.includes(tier as RechargeTier)) throw new HttpError(400, 'invalid_tier', '面额必须是 20/50/100/200/500 元')
  return tier * MICRO
}

/** 算力充值码：生成、导出、兑换、禁用。与时长卡密（Licensing）完全分离。 */
export class Recharge {
  private readonly db: Database
  private readonly secretKey: string
  constructor(db: Database, secretKey: string) {
    this.db = db
    this.secretKey = secretKey
  }

  /** 批量生成。明文码只返回一次，不入库明文。 */
  async generate(input: { tier: number; quantity: number; note?: string }): Promise<{ batchId: string; codes: string[]; tier: number }> {
    const amountMicro = tierToMicro(input.tier)
    const quantity = Math.floor(Number(input.quantity))
    if (!(quantity >= 1 && quantity <= 1000)) throw new HttpError(400, 'invalid_quantity', '每批 1–1000 张')
    const batchId = newId('rbat')
    const codes: string[] = []
    await this.db.tx(async (tx) => {
      for (let index = 0; index < quantity; index++) {
        const code = newCardCode()
        codes.push(code)
        await tx.query(
          `INSERT INTO recharge_codes (id, code_hash, code_hint, amount_micro, batch_id, note)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [newId('rcg'), hashCardCode(this.secretKey, code), cardHint(code), amountMicro, batchId, clipNote(input.note)],
        )
      }
    })
    return { batchId, codes, tier: input.tier }
  }

  /** 登录用户兑换：一次性，并发只成功一次。返回新余额。 */
  async redeem(accountId: string, rawCode: string): Promise<{ amountYuan: string; balanceYuan: string }> {
    const code = normalizeCardCode(rawCode)
    if (!code) throw new HttpError(400, 'invalid_code', '兑换码格式不正确')
    return this.db.tx(async (tx) => {
      const row = (await tx.query<{ id: string; amount_micro: string; status: string }>(
        'SELECT id, amount_micro, status FROM recharge_codes WHERE code_hash = $1 FOR UPDATE',
        [hashCardCode(this.secretKey, code)],
      )).rows[0]
      if (!row) throw new HttpError(404, 'code_not_found', '兑换码不存在，请检查后重新输入')
      if (row.status === 'disabled') throw new HttpError(403, 'code_disabled', '该兑换码已被停用，请联系客服')
      if (row.status === 'redeemed') throw new HttpError(409, 'code_redeemed', '该兑换码已被使用')
      const amountMicro = Number(row.amount_micro)
      const claimed = (await tx.query(
        `UPDATE recharge_codes SET status = 'redeemed', redeemed_by = $2, redeemed_at = now() WHERE id = $1 AND status = 'unused' RETURNING id`,
        [row.id, accountId],
      )).rowCount
      if (!claimed) throw new HttpError(409, 'code_redeemed', '该兑换码已被使用')
      let balance = 0
      try {
        balance = await applyLedger(tx, { accountId, kind: 'redeem', amount: amountMicro, reason: `兑换码充值 ${cardHint(code)}` })
      } catch (error) {
        // 理论不可达（充值总是正数）；保持码状态一致。
        if (error instanceof HttpError && error.code === 'insufficient_balance') {
          await tx.query(`UPDATE recharge_codes SET status = 'unused', redeemed_by = NULL, redeemed_at = NULL WHERE id = $1`, [row.id])
        }
        throw error
      }
      return { amountYuan: microToYuan(amountMicro), balanceYuan: microToYuan(balance) }
    })
  }

  /** 列表（管理后台）。 */
  async list(q: { status?: string; batch?: string; q?: string }): Promise<{ total: number; data: unknown[] }> {
    const where: string[] = []
    const params: unknown[] = []
    if (q.status && q.status !== 'unused' && q.status !== 'redeemed' && q.status !== 'disabled' && q.status !== 'all') {
      // no-op
    } else if (q.status && q.status !== 'all') { params.push(q.status); where.push(`status = $${params.length}`) }
    if (q.batch) { params.push(q.batch); where.push(`batch_id = $${params.length}`) }
    if (q.q) { params.push(`%${q.q}%`); where.push(`code_hint LIKE $${params.length}`) }
    const filter = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const total = Number((await this.db.query(`SELECT count(*)::int FROM recharge_codes ${filter}`, params)).rows[0]!.count)
    const rows = (await this.db.query(
      `SELECT r.id, r.code_hint, r.amount_micro, r.status, r.batch_id, r.note, r.redeemed_at, r.created_at,
              a.username AS redeemed_username
         FROM recharge_codes r LEFT JOIN accounts a ON a.id = r.redeemed_by
         ${filter} ORDER BY r.created_at DESC LIMIT 500`, params,
    )).rows
    return { total, data: rows.map(row => ({ ...row, amount_yuan: microToYuan(Number(row.amount_micro)) })) }
  }

  /** 禁用（未使用的码）。 */
  async disable(id: string): Promise<void> {
    const result = await this.db.query(`UPDATE recharge_codes SET status = 'disabled' WHERE id = $1 AND status = 'unused'`, [id])
    if (!result.rowCount) throw new HttpError(409, 'cannot_disable', '只能禁用未使用的兑换码')
  }
}

function clipNote(note: unknown): string {
  return String(note ?? '').trim().slice(0, 200)
}
