/**
 * 模型代理（OpenAI 兼容的 /v1/chat/completions 与 /v1/models）。
 *
 * - 只对 managed 账户开放；customer 账户走自己的网关，不经过这里；
 * - 上游地址与 Tokence Key 由管理员在后台设置（Key 加密存库，只在这里解密使用）；
 * - 流式透传 SSE，同时解析最后的 usage 结算；不记录提示词或生成内容。
 */
import type { Database } from './db.ts'
import { Billing, type ModelRow, type TextUsage, textCharge } from './billing.ts'
import { HttpError } from './errors.ts'
import { SecretBox, maskSecret } from './security.ts'

/** 上游 Key 槽位（P4.5）：Key 绑定上游分组，所以按用途分开保存。 */
export const KEY_SLOTS = ['steward', 'text', 'image', 'video'] as const
export type KeySlot = (typeof KEY_SLOTS)[number]
export const isKeySlot = (value: unknown): value is KeySlot => (KEY_SLOTS as readonly unknown[]).includes(value)

/** 模型用哪个槽位：模型自己指定的优先，否则按模型类型。 */
export function slotFor(model: Pick<ModelRow, 'kind' | 'key_slot'>): KeySlot {
  return isKeySlot(model.key_slot) ? model.key_slot : model.kind
}

export interface UpstreamSettings { baseUrl: string; apiKey: string | undefined }

const DEFAULT_UPSTREAM = 'https://api.tokence.co/v1'
/** 输入 Token 的保守估算：按字符数 / 2（中文约 1 字 1–2 Token），再加消息与工具开销。 */
const CHARS_PER_TOKEN_ESTIMATE = 2

export class Upstream {
  private readonly box: SecretBox
  private readonly db: Database
  constructor(db: Database, secretKey: string) { this.db = db; this.box = new SecretBox(secretKey, 'upstream-key') }

  private async load(): Promise<Map<string, string>> {
    const rows = (await this.db.query<{ key: string; value: string }>(`SELECT key, value FROM settings WHERE key LIKE 'upstream.%'`)).rows
    return new Map(rows.map(row => [row.key, row.value]))
  }

  /** 取某个槽位的上游地址与 Key；槽位没设置时退回旧的单 Key（P4 及以前的部署）。不传槽位只取旧 Key。 */
  async settings(slot?: KeySlot): Promise<UpstreamSettings> {
    const map = await this.load()
    const sealed = (slot ? map.get(`upstream.api_key.${slot}`) : undefined) ?? map.get('upstream.api_key')
    return { baseUrl: map.get('upstream.base_url') ?? DEFAULT_UPSTREAM, apiKey: sealed ? this.box.open(sealed) : undefined }
  }

  /** 后台展示：只给地址与掩码，永不返回明文 Key。 */
  async describe(): Promise<{
    baseUrl: string
    apiKeyConfigured: boolean
    apiKeyMasked: string | null
    slots: Record<KeySlot, { configured: boolean; masked: string | null }>
  }> {
    const map = await this.load()
    const legacy = map.get('upstream.api_key') ? this.box.open(map.get('upstream.api_key')!) : undefined
    const slots = {} as Record<KeySlot, { configured: boolean; masked: string | null }>
    for (const slot of KEY_SLOTS) {
      const sealed = map.get(`upstream.api_key.${slot}`)
      const key = sealed ? this.box.open(sealed) : undefined
      slots[slot] = { configured: Boolean(key), masked: key ? maskSecret(key) : null }
    }
    const anyConfigured = Boolean(legacy) || KEY_SLOTS.some(slot => slots[slot].configured)
    return { baseUrl: map.get('upstream.base_url') ?? DEFAULT_UPSTREAM, apiKeyConfigured: anyConfigured, apiKeyMasked: legacy ? maskSecret(legacy) : null, slots }
  }

  async update(input: { baseUrl?: string; apiKey?: string; slotKeys?: Partial<Record<string, string>> }): Promise<void> {
    if (input.baseUrl !== undefined) {
      let url: URL
      try { url = new URL(String(input.baseUrl).trim()) } catch { throw new HttpError(400, 'invalid_url', '上游地址格式不正确') }
      if (url.protocol !== 'https:') throw new HttpError(400, 'invalid_url', '上游地址必须使用 https')
      await this.put('upstream.base_url', url.toString().replace(/\/+$/, ''))
    }
    if (input.apiKey !== undefined) {
      const key = String(input.apiKey).trim()
      if (key.length < 8) throw new HttpError(400, 'invalid_key', 'Key 太短')
      await this.put('upstream.api_key', this.box.seal(key))
    }
    for (const [slot, raw] of Object.entries(input.slotKeys ?? {})) {
      if (!isKeySlot(slot)) throw new HttpError(400, 'invalid_slot', `未知的 Key 槽位：${slot}`)
      if (raw === undefined || raw === '') continue
      const key = String(raw).trim()
      if (key.length < 8) throw new HttpError(400, 'invalid_key', 'Key 太短')
      await this.put(`upstream.api_key.${slot}`, this.box.seal(key))
    }
  }

  private async put(key: string, value: string): Promise<void> {
    await this.db.query(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()',
      [key, value],
    )
  }
}

/**
 * 预扣金额：输入估算 + 模型最大输出。
 *
 * 不按请求里的 max_tokens 预扣：实测 gemini-3.8-flash 的思考 Token 不受 max_tokens 约束
 * （请求 200，实际计费输出 829）。按模型上限预扣，结算时多退，避免低余额账户被少扣。
 * 转发给上游的 max_tokens 仍取请求值（不超过模型上限）。
 */
export function estimateHold(model: ModelRow, body: ChatBody): { amount: number; maxOutput: number } {
  const requested = Number(body.max_completion_tokens ?? body.max_tokens ?? 0)
  const maxOutput = Math.min(requested > 0 ? requested : model.max_output_tokens, model.max_output_tokens)
  const chars = JSON.stringify(body.messages ?? []).length + JSON.stringify(body.tools ?? []).length
  const inputTokens = Math.ceil(chars / CHARS_PER_TOKEN_ESTIMATE) + 64
  return { amount: textCharge(model, { inputTokens, outputTokens: model.max_output_tokens }), maxOutput }
}

export interface ChatBody {
  model?: string
  messages?: unknown[]
  tools?: unknown[]
  stream?: boolean
  stream_options?: Record<string, unknown>
  max_tokens?: number
  max_completion_tokens?: number
  [key: string]: unknown
}

/** 从 OpenAI 兼容的 usage 对象读出三项计数。 */
export function readUsage(raw: unknown): TextUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const usage = raw as Record<string, unknown>
  const input = Number(usage.prompt_tokens ?? usage.input_tokens)
  const output = Number(usage.completion_tokens ?? usage.output_tokens)
  if (!Number.isFinite(input) || !Number.isFinite(output)) return undefined
  const details = (usage.prompt_tokens_details ?? usage.input_tokens_details) as Record<string, unknown> | undefined
  const cached = Number(details?.cached_tokens ?? 0)
  return { inputTokens: Math.max(0, Math.round(input)), outputTokens: Math.max(0, Math.round(output)), cachedTokens: Number.isFinite(cached) ? Math.max(0, Math.round(cached)) : 0 }
}

/**
 * SSE 增量解析：逐行找 `data: {...}`，记住最后一个带 usage 的事件。
 * 只看 usage 字段，不保留任何内容。
 */
export class SseUsageTap {
  private buffer = ''
  usage: TextUsage | undefined
  sawDone = false

  push(chunk: Uint8Array | string): void {
    this.buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
    let index: number
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim()
      this.buffer = this.buffer.slice(index + 1)
      this.line(line)
    }
    // 防止异常上游让缓冲无限增长：单行超过 4 MB 直接丢弃。
    if (this.buffer.length > 4 * 1024 * 1024) this.buffer = ''
  }

  end(): void { if (this.buffer.trim()) this.line(this.buffer.trim()); this.buffer = '' }

  private line(line: string): void {
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (data === '[DONE]') { this.sawDone = true; return }
    if (!data.includes('"usage"')) return
    try {
      const usage = readUsage(JSON.parse(data).usage)
      if (usage) this.usage = usage
    } catch { /* 不完整或非 JSON：忽略 */ }
  }
}

export { Billing }
