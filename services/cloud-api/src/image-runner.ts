/**
 * 云端图像生成（P4）：文生图，上游走 OpenAI 兼容的 /images/generations。
 *
 * - 按张固定价：预扣一张的售价，成功后结算，失败或没有图片全额退回；
 * - 每次只生成 1 张（n=1），重试由客户端决定，不在云端自动重发；
 * - 上游可能返回 b64_json，也可能返回 url：两种都接受，url 由云端下载并转成 base64，客户端不直接访问上游；
 * - 提示词只出现在发给上游的请求体里，不入库、不进日志、不出现在响应里。
 * - /images/edits（图生图）本阶段没有实现。
 */
import { type Billing, type ModelRow, microToYuan } from './billing.ts'
import { HttpError } from './errors.ts'
import { type Upstream, slotFor } from './proxy.ts'

/** 提示词上限（字符）。 */
export const MAX_IMAGE_PROMPT_CHARS = 4000
const IMAGE_TIMEOUT_MS = 280_000
const DOWNLOAD_TIMEOUT_MS = 60_000
/** 单张图片上限：超过说明上游返回异常，宁可失败退款也不往客户端塞。 */
const MAX_IMAGE_BYTES = 16 * 1024 * 1024
const SIZE_RE = /^[0-9]{3,4}x[0-9]{3,4}$/

export interface ImageDeps {
  billing: Billing
  upstream: Upstream
  fetch: typeof fetch
  warn?: (message: string) => void
}

/** model 不传时用第一个上架的图像模型（P4 的行为）；通用网关调用会传入管家选定的模型。 */
export interface ImageInput { prompt: string; size?: string; appVersion?: string; purpose?: string; model?: ModelRow }
export interface ImageResult { image: string; mime: string; model: string; chargedYuan: string }

export const isImageSize = (value: string): boolean => SIZE_RE.test(value)

/** 从 base64 开头识别常见图片格式。 */
function sniffMime(base64: string): string {
  if (base64.startsWith('iVBOR')) return 'image/png'
  if (base64.startsWith('/9j/')) return 'image/jpeg'
  if (base64.startsWith('UklG')) return 'image/webp'
  return 'image/png'
}

/** 兼容 data URL 前缀与换行，返回纯 base64。 */
function cleanBase64(value: string): string {
  return value.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
}

async function download(fetcher: typeof fetch, url: string): Promise<{ image: string; mime: string } | undefined> {
  let parsed: URL
  try { parsed = new URL(url) } catch { return undefined }
  if (parsed.protocol !== 'https:') return undefined
  const response = await fetcher(parsed, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }).catch(() => undefined)
  if (!response?.ok) return undefined
  const bytes = Buffer.from(await response.arrayBuffer().catch(() => new ArrayBuffer(0)))
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return undefined
  const image = bytes.toString('base64')
  const type = response.headers.get('content-type') ?? ''
  return { image, mime: type.startsWith('image/') ? type.split(';')[0]! : sniffMime(image) }
}

interface ImagesJson { data?: Array<{ b64_json?: unknown; url?: unknown }> }

export async function runImage(deps: ImageDeps, who: { accountId: string; deviceId?: string }, input: ImageInput): Promise<ImageResult> {
  const model = input.model ?? (await deps.billing.listModels({ enabledOnly: true, kind: 'image' }))[0]
  if (!model) throw new HttpError(503, 'model_unavailable', '图像服务暂未开放，请稍后再试')
  const settings = await deps.upstream.settings(slotFor(model))
  if (!settings.apiKey) throw new HttpError(503, 'upstream_unconfigured', '服务暂未就绪，请稍后再试')

  const usageId = await deps.billing.hold({
    accountId: who.accountId, ...(who.deviceId ? { deviceId: who.deviceId } : {}), model, amount: model.price_per_image,
    appVersion: input.appVersion ?? '', purpose: input.purpose ?? 'image',
  })
  const started = Date.now()
  const fail = async (errorCode: string): Promise<void> => deps.billing.release(usageId, { errorCode, latencyMs: Date.now() - started })

  let response: Response
  try {
    response = await deps.fetch(`${settings.baseUrl}/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.apiKey}`, accept: 'application/json' },
      body: JSON.stringify({ model: model.upstream_model, prompt: input.prompt, n: 1, ...(input.size ? { size: input.size } : {}) }),
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    })
  } catch {
    await fail('upstream_unreachable')
    throw new HttpError(502, 'upstream_unreachable', '图像服务暂时不可用，请稍后重试')
  }
  if (!response.ok) {
    // 上游错误体只截取开头记入日志：它描述错误，不含我们发出的提示词。
    deps.warn?.(`image upstream error ${response.status}: ${(await response.text().catch(() => '')).slice(0, 300)}`)
    await fail(`upstream_${response.status}`)
    throw new HttpError(response.status === 429 ? 429 : response.status === 400 ? 400 : 502, `upstream_${response.status}`,
      response.status === 429 ? '请求过于频繁，请稍后重试' : response.status === 400 ? '图像服务拒绝了这条提示词，请修改后重试' : '图像服务暂时不可用，请稍后重试')
  }

  const json = await response.json().catch(() => undefined) as ImagesJson | undefined
  const item = json?.data?.[0]
  let picked: { image: string; mime: string } | undefined
  if (typeof item?.b64_json === 'string' && item.b64_json) {
    const image = cleanBase64(item.b64_json)
    if (image && image.length * 0.75 <= MAX_IMAGE_BYTES) picked = { image, mime: sniffMime(image) }
  } else if (typeof item?.url === 'string' && item.url) {
    picked = await download(deps.fetch, item.url)
  }
  if (!picked) {
    await fail('empty_result')
    throw new HttpError(502, 'empty_result', '这次没有生成出图片，未扣费，请重试')
  }
  const { charged } = await deps.billing.settleFixed(usageId, { model, units: 1, latencyMs: Date.now() - started })
  return { ...picked, model: model.id, chargedYuan: microToYuan(charged) }
}
