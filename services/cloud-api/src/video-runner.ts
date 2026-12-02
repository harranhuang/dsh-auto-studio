/**
 * 云端视频任务（P5）：H3 文生视频，提交、查询、下载三条白名单路径。
 *
 * - 任务落库（video_tasks），进程重启后由推进器接着查，不丢任务；
 * - 按「分辨率分档单价 × 成片秒数」预扣，超过单次上限或没有对应档位直接拒绝；
 * - 幂等键：同一账户同一键重复提交返回原任务，不再预扣、不再请求上游；
 * - 预扣后上游提交失败立即全额退回；
 * - 提示词只出现在发给上游的请求体里，不入库、不进日志、不出现在响应里。
 * - 本文件只管提交与任务视图；推进、结算与下载在 video-tasks.ts。
 */
import { type ModelRow, microToYuan, videoUnitPrice } from './billing.ts'
import type { Database } from './db.ts'
import { HttpError } from './errors.ts'
import { GATEWAY_MAX_HOLD_MICRO } from './gateway-runner.ts'
import type { ImageDeps } from './image-runner.ts'
import { slotFor } from './proxy.ts'
import { newId } from './security.ts'

export const MAX_VIDEO_PROMPT_CHARS = 4000
export const MAX_VIDEO_SECONDS = 15
const SUBMIT_TIMEOUT_MS = 60_000
const RESOLUTION_RE = /^[0-9]{3,4}P$/
const RATIO_RE = /^[0-9]{1,2}:[0-9]{1,2}$/
const KEY_RE = /^[A-Za-z0-9_.:-]{8,80}$/

export type VideoDeps = ImageDeps & { db: Database }
export interface VideoInput { prompt: string; duration: number; resolution: string; ratio: string; idempotencyKey: string; appVersion?: string }

export interface VideoTaskRow {
  id: string; account_id: string; device_id: string | null; usage_id: string; model_id: string; upstream_task_id: string | null
  status: 'submitting' | 'running' | 'succeeded' | 'failed'; upstream_status: string; resolution: string; duration_s: number; ratio: string
  idempotency_key: string; hold_amount: number; charged_amount: number; error_code: string | null; error_message: string | null
  created_at: Date | string; updated_at: Date | string; finished_at: Date | string | null
}

const iso = (value: Date | string | null): string | null => (value ? new Date(value).toISOString() : null)

/** 给客户端的任务视图：没有上游任务号、上游地址和 Key。 */
export function videoTaskView(row: VideoTaskRow) {
  return {
    taskId: row.id, model: row.model_id, status: row.status, resolution: row.resolution, durationS: row.duration_s, ratio: row.ratio,
    holdYuan: microToYuan(row.hold_amount), chargedYuan: microToYuan(row.charged_amount),
    error: row.error_code ? { code: row.error_code, message: row.error_message ?? '' } : null,
    createdAt: iso(row.created_at), finishedAt: iso(row.finished_at),
  }
}

export async function findVideoTask(db: Database, accountId: string, id: string): Promise<VideoTaskRow | undefined> {
  return (await db.query<VideoTaskRow>('SELECT * FROM video_tasks WHERE id = $1 AND account_id = $2', [id, accountId])).rows[0]
}

export function checkVideoInput(model: ModelRow, input: VideoInput): { unitPrice: number; amount: number } {
  if (model.kind !== 'video' || !model.enabled) throw new HttpError(404, 'model_unavailable', '模型不可用，请先查看可用模型列表')
  if (!input.prompt.trim()) throw new HttpError(400, 'invalid_prompt', '提示词不能为空')
  if (input.prompt.length > MAX_VIDEO_PROMPT_CHARS) throw new HttpError(400, 'invalid_prompt', `视频提示词超过 ${MAX_VIDEO_PROMPT_CHARS} 字`)
  if (!Number.isInteger(input.duration) || input.duration < 1 || input.duration > MAX_VIDEO_SECONDS) throw new HttpError(400, 'invalid_duration', `时长应为 1 到 ${MAX_VIDEO_SECONDS} 秒的整数`)
  if (!RESOLUTION_RE.test(input.resolution)) throw new HttpError(400, 'invalid_resolution', '分辨率格式应为 480P、720P 这样的写法')
  if (!RATIO_RE.test(input.ratio)) throw new HttpError(400, 'invalid_ratio', '画幅格式应为 16:9、9:16 这样的写法')
  if (!KEY_RE.test(input.idempotencyKey)) throw new HttpError(400, 'invalid_idempotency_key', '幂等键应为 8 到 80 位的字母、数字或 _ . : -')
  const unitPrice = videoUnitPrice(model, input.resolution)
  if (unitPrice === undefined) throw new HttpError(400, 'resolution_unavailable', `该模型暂不支持 ${input.resolution}，请换一个分辨率`)
  const amount = unitPrice * input.duration
  if (amount > GATEWAY_MAX_HOLD_MICRO) throw new HttpError(400, 'too_expensive', `这次调用的预估费用超过单次上限 ${microToYuan(GATEWAY_MAX_HOLD_MICRO)} 元，请缩短时长或降低分辨率`)
  return { unitPrice, amount }
}

/** 提交视频任务。返回任务视图；同一幂等键重复提交返回原任务（replayed = true），不再扣费。 */
export async function submitVideo(deps: VideoDeps, who: { accountId: string; deviceId?: string }, model: ModelRow, input: VideoInput) {
  const { amount } = checkVideoInput(model, input)
  const earlier = (await deps.db.query<VideoTaskRow>('SELECT * FROM video_tasks WHERE account_id = $1 AND idempotency_key = $2', [who.accountId, input.idempotencyKey])).rows[0]
  if (earlier) return { ...videoTaskView(earlier), replayed: true }

  const settings = await deps.upstream.settings(slotFor(model))
  if (!settings.apiKey) throw new HttpError(503, 'upstream_unconfigured', '服务暂未就绪，请稍后再试')
  const usageId = await deps.billing.hold({
    accountId: who.accountId, ...(who.deviceId ? { deviceId: who.deviceId } : {}), model, amount,
    appVersion: input.appVersion ?? '', purpose: 'gateway:video',
  })
  const taskId = newId('vid')
  const inserted = await deps.db.query(
    `INSERT INTO video_tasks (id, account_id, device_id, usage_id, model_id, status, resolution, duration_s, ratio, idempotency_key, hold_amount)
     VALUES ($1, $2, $3, $4, $5, 'submitting', $6, $7, $8, $9, $10) ON CONFLICT (account_id, idempotency_key) DO NOTHING RETURNING id`,
    [taskId, who.accountId, who.deviceId ?? null, usageId, model.id, input.resolution, input.duration, input.ratio, input.idempotencyKey, amount],
  )
  if (inserted.rowCount === 0) {
    // 并发的同一幂等键：另一个请求已经建了任务，这次的预扣全额退回。
    await deps.billing.release(usageId, { errorCode: 'duplicate_submit', latencyMs: 0 })
    const winner = (await deps.db.query<VideoTaskRow>('SELECT * FROM video_tasks WHERE account_id = $1 AND idempotency_key = $2', [who.accountId, input.idempotencyKey])).rows[0]
    if (!winner) throw new HttpError(409, 'duplicate_submit', '同一个请求正在处理，请稍后查询')
    return { ...videoTaskView(winner), replayed: true }
  }

  const started = Date.now()
  const fail = async (code: string, message: string, status: number): Promise<never> => {
    await deps.billing.release(usageId, { errorCode: code, latencyMs: Date.now() - started })
    await deps.db.query(`UPDATE video_tasks SET status = 'failed', error_code = $2, error_message = $3, updated_at = now(), finished_at = now() WHERE id = $1`, [taskId, code.slice(0, 60), message])
    throw new HttpError(status, code, message)
  }
  let response: Response
  try {
    response = await deps.fetch(`${settings.baseUrl}/h3/v2/video_generation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.apiKey}`, accept: 'application/json' },
      body: JSON.stringify({ model: model.upstream_model, content: [{ type: 'text', text: input.prompt }], duration: input.duration, resolution: input.resolution, ratio: input.ratio }),
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    })
  } catch {
    return fail('upstream_unreachable', '视频服务暂时不可用，已退回预扣，请稍后重试', 502)
  }
  if (!response.ok) {
    deps.warn?.(`video submit upstream error ${response.status}: ${(await response.text().catch(() => '')).slice(0, 300)}`)
    return fail(`upstream_${response.status}`, response.status === 400 ? '视频服务拒绝了这次请求，已退回预扣，请修改后重试' : '视频服务暂时不可用，已退回预扣，请稍后重试', response.status === 429 ? 429 : response.status === 400 ? 400 : 502)
  }
  const json = await response.json().catch(() => undefined) as { task_id?: unknown; data?: { task_id?: unknown } } | undefined
  const upstreamId = [json?.task_id, json?.data?.task_id].find((value): value is string => typeof value === 'string' && value.length > 0)
  if (!upstreamId) return fail('empty_result', '视频服务没有返回任务号，已退回预扣，请重试', 502)
  await deps.db.query(`UPDATE video_tasks SET status = 'running', upstream_task_id = $2, updated_at = now() WHERE id = $1`, [taskId, upstreamId])
  const row = (await deps.db.query<VideoTaskRow>('SELECT * FROM video_tasks WHERE id = $1', [taskId])).rows[0]!
  return { ...videoTaskView(row), replayed: false }
}
