/**
 * 视频任务推进、结算与下载（P5）。
 *
 * - 推进器定时查询上游，也在客户端轮询时顺带推进；进程重启后从库里接着查；
 * - 上游状态值没有文档：成功、失败两组词按常见写法宽松匹配，不认识的一律当作进行中，原样记入 upstream_status，
 *   第一次真实提交时据此核对；
 * - 成功按 预扣单价 x 成片秒数 结算，失败、过期或超过 30 分钟全额退回；
 * - 成片由云端用同一把 Key 取回并流式交给客户端，客户端看不到上游地址和 Key。
 */
import type { Database } from './db.ts'
import { HttpError } from './errors.ts'
import { slotFor } from './proxy.ts'
import type { VideoDeps, VideoTaskRow } from './video-runner.ts'

const MAX_RUN_MS = 30 * 60_000
const MIN_GAP_MS = 3_000
const QUERY_TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000
const DONE = new Set(['succeeded', 'success', 'completed', 'complete', 'done', 'finished'])
const FAILED = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'expired', 'rejected'])
const lastCheck = new Map<string, number>()
const inflight = new Set<string>()

const lower = (value: unknown): string => (typeof value === 'string' ? value.trim().toLowerCase() : '')

/** 从查询响应里取状态词；字段名没有文档，几种常见位置都看。 */
export function readUpstreamStatus(json: unknown): string {
  const body = (json ?? {}) as Record<string, any>
  // 真实上游（2026-12-02 实测）：{"task":{"id":…,"status":"queued|running|succeeded","content":{…},"usage":{…}}}。
  for (const value of [body.task?.status, body.status, body.data?.status, body.data?.task?.status, body.task_status, body.data?.task_status, body.state, body.data?.state]) {
    const status = lower(value)
    if (status) return status
  }
  return ''
}

async function advance(deps: VideoDeps, row: VideoTaskRow): Promise<void> {
  const latencyMs = Date.now() - new Date(row.created_at).getTime()
  const fail = async (code: string, message: string): Promise<void> => {
    await deps.billing.release(row.usage_id, { errorCode: code, latencyMs })
    await deps.db.query(`UPDATE video_tasks SET status = 'failed', error_code = $2, error_message = $3, updated_at = now(), finished_at = now() WHERE id = $1 AND status = 'running'`, [row.id, code.slice(0, 60), message])
    lastCheck.delete(row.id)
  }
  if (latencyMs > MAX_RUN_MS) return fail('timeout', '视频生成超时，已退回预扣，请重试')
  const model = await deps.billing.model(row.model_id)
  if (!model) return fail('model_missing', '这个视频模型已不可用，已退回预扣')
  const settings = await deps.upstream.settings(slotFor(model))
  if (!settings.apiKey) return

  let response: Response
  try {
    response = await deps.fetch(`${settings.baseUrl}/h3/v2/query/video_generation/${encodeURIComponent(row.upstream_task_id!)}`, {
      headers: { authorization: `Bearer ${settings.apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
    })
  } catch (error) {
    // 查询请求本身失败（超时、连不上）：此前这里静默返回，任务只会拖到超时。记一条日志，不含 Key。
    if (latencyMs % 60_000 < 12_000) deps.warn?.(`video task ${row.id} upstream query failed: ${String((error as Error)?.message ?? error).slice(0, 200)}`)
    return
  }
  if (response.status === 404) return fail('upstream_lost', '上游找不到这个视频任务，已退回预扣，请重试')
  if (!response.ok) { deps.warn?.(`video query upstream error ${response.status} (${row.id})`); return }
  const json = await response.json().catch(() => undefined)
  const status = readUpstreamStatus(json)
  if (status !== row.upstream_status) {
    await deps.db.query(`UPDATE video_tasks SET upstream_status = $2, updated_at = now() WHERE id = $1 AND status = 'running'`, [row.id, status.slice(0, 40)])
  }
  if (FAILED.has(status)) {
    deps.warn?.(`video task ${row.id} failed upstream: ${JSON.stringify(json).slice(0, 300)}`)
    return fail('upstream_failed', '视频生成失败，已退回预扣，请调整提示词后重试')
  }
  if (!DONE.has(status)) return

  await deps.billing.settleFixed(row.usage_id, { model, units: row.duration_s, latencyMs, unitPrice: Number(row.hold_amount) / row.duration_s })
  // settleFixed 对已结算的记录什么都不做，所以重复推进时以 usage_events 里实际扣的金额为准。
  const charged = Number((await deps.db.query<{ charged_amount: number }>('SELECT charged_amount FROM usage_events WHERE id = $1', [row.usage_id])).rows[0]?.charged_amount ?? 0)
  await deps.db.query(`UPDATE video_tasks SET status = 'succeeded', upstream_status = $2, charged_amount = $3, updated_at = now(), finished_at = now() WHERE id = $1 AND status = 'running'`, [row.id, status.slice(0, 40), charged])
  lastCheck.delete(row.id)
}

/** 推进一个任务；同一任务同时只推进一次，客户端轮询触发时最多每 3 秒查一次上游。 */
export async function advanceVideoTask(deps: VideoDeps, row: VideoTaskRow, options: { force?: boolean } = {}): Promise<void> {
  if (row.status !== 'running' || !row.upstream_task_id || inflight.has(row.id)) return
  if (!options.force && Date.now() - (lastCheck.get(row.id) ?? 0) < MIN_GAP_MS) return
  inflight.add(row.id)
  lastCheck.set(row.id, Date.now())
  try { await advance(deps, row) } finally { inflight.delete(row.id) }
}

/** 定时推进所有进行中的任务（重启后从库里接着查）。返回处理的任务数。 */
export async function advanceAllVideoTasks(deps: VideoDeps): Promise<number> {
  const rows = (await deps.db.query<VideoTaskRow>(`SELECT * FROM video_tasks WHERE status = 'running' ORDER BY created_at LIMIT 100`)).rows
  for (const row of rows) await advanceVideoTask(deps, row, { force: true }).catch(error => deps.warn?.(`video advance failed (${row.id}): ${String((error as Error)?.message ?? error)}`))
  return rows.length
}

/** 提交到一半进程就退出的任务：上游任务号没有拿到，预扣由 releaseStale 退回，这里把任务标记为失败。 */
export async function failInterruptedVideoTasks(db: Database, olderThanMinutes = 30): Promise<number> {
  const result = await db.query(
    `UPDATE video_tasks SET status = 'failed', error_code = 'interrupted', error_message = '提交被中断，已退回预扣，请重试', updated_at = now(), finished_at = now()
     WHERE status = 'submitting' AND created_at < now() - make_interval(mins => $1::int)`, [olderThanMinutes],
  )
  return result.rowCount
}

/** 打开成片：只有已成功的任务可以取；上游文件过期时返回 410。 */
export async function openVideoContent(deps: VideoDeps, row: VideoTaskRow): Promise<Response> {
  if (row.status !== 'succeeded' || !row.upstream_task_id) throw new HttpError(409, 'not_ready', '视频还没有生成完成')
  const model = await deps.billing.model(row.model_id)
  if (!model) throw new HttpError(404, 'model_unavailable', '这个视频模型已不可用')
  const settings = await deps.upstream.settings(slotFor(model))
  if (!settings.apiKey) throw new HttpError(503, 'upstream_unconfigured', '服务暂未就绪，请稍后再试')
  let response: Response
  try {
    response = await deps.fetch(`${settings.baseUrl}/videos/${encodeURIComponent(row.upstream_task_id)}/content`, {
      headers: { authorization: `Bearer ${settings.apiKey}` }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    })
  } catch { throw new HttpError(502, 'upstream_unreachable', '取回视频失败，请稍后重试') }
  if (response.status === 404) throw new HttpError(410, 'expired', '成片已过期，请重新生成')
  if (!response.ok || !response.body) {
    deps.warn?.(`video download upstream error ${response.status} (${row.id})`)
    throw new HttpError(502, 'upstream_error', '取回视频失败，请稍后重试')
  }
  return response
}
