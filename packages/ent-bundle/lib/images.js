/**
 * 图像生成（P3）：OpenAI 兼容的 /images/generations 适配器。
 *
 * 配置（环境变量，避免把密钥写进仓库）：
 *   ENT_IMAGE_BASE_URL   例如 https://api.openai.com/v1（必填）
 *   ENT_IMAGE_API_KEY    供应商 Key（必填）
 *   ENT_IMAGE_MODEL      默认 dall-e-3
 *   ENT_IMAGE_SIZE       默认 1024x1024
 *   ENT_IMAGE_COST_USD   单张估算成本，默认 0.04
 *   ENT_IMAGE_BUDGET_USD 项目预算上限，默认 5
 *
 * 产物：assets/images/<name>.<ext>，登记到 assets/registry.json；
 * 每次调用追加 runs/tasks.json（成功/失败、成本），用于预算与审计。
 */
import { appendRun, budgetSpent, saveAsset } from './projects.js'

const DEFAULT_MODEL = 'dall-e-3'
const DEFAULT_SIZE = '1024x1024'

function config() {
  return {
    baseUrl: String(process.env.ENT_IMAGE_BASE_URL ?? '').replace(/\/+$/, ''),
    apiKey: String(process.env.ENT_IMAGE_API_KEY ?? ''),
    model: String(process.env.ENT_IMAGE_MODEL ?? DEFAULT_MODEL),
    size: String(process.env.ENT_IMAGE_SIZE ?? DEFAULT_SIZE),
    costUsd: Number(process.env.ENT_IMAGE_COST_USD ?? 0.04),
    budgetUsd: Number(process.env.ENT_IMAGE_BUDGET_USD ?? 5),
  }
}

export function imageProviderStatus() {
  const { baseUrl, model, costUsd, budgetUsd } = config()
  return {
    configured: Boolean(baseUrl && process.env.ENT_IMAGE_API_KEY),
    baseUrl: baseUrl || null,
    model,
    costUsd,
    budgetUsd,
  }
}

function detectMime(bytes) {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return 'image/png'
}

async function bytesFromResponse(payload, signal) {
  const first = payload?.data?.[0]
  if (!first) throw new Error('image provider returned no data')
  if (typeof first.b64_json === 'string') return Buffer.from(first.b64_json, 'base64')
  if (typeof first.url === 'string') {
    const response = await fetch(first.url, { signal: signal ?? AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`failed to download generated image: HTTP ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  }
  throw new Error('image provider returned neither b64_json nor url')
}

export async function generateImage({ projectId, prompt, name, size, signal }) {
  if (typeof prompt !== 'string' || prompt.trim().length === 0) throw new Error('prompt must be a non-empty string')
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
    throw new Error('name must match [a-z0-9][a-z0-9._-]{0,63} (used as asset id/file stem)')
  }
  const cfg = config()
  if (!cfg.baseUrl || !cfg.apiKey) {
    throw new Error('image provider not configured: set ENT_IMAGE_BASE_URL and ENT_IMAGE_API_KEY')
  }
  const spent = await budgetSpent(projectId)
  if (spent + cfg.costUsd > cfg.budgetUsd) {
    throw new Error(`image budget exceeded: spent ${spent.toFixed(2)} + cost ${cfg.costUsd.toFixed(2)} > budget ${cfg.budgetUsd.toFixed(2)}`)
  }

  const started = Date.now()
  let bytes
  try {
    const response = await fetch(`${cfg.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        prompt,
        size: size || cfg.size,
        n: 1,
        response_format: 'b64_json',
      }),
      signal: signal ? AbortSignal.any([AbortSignal.timeout(120_000), signal]) : AbortSignal.timeout(120_000),
    })
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      throw new Error(`image provider HTTP ${response.status}: ${text.slice(0, 300)}`)
    }
    const payload = await response.json()
    bytes = await bytesFromResponse(payload, signal)
    if (!bytes || bytes.length === 0) throw new Error('image provider returned empty bytes')
  } catch (error) {
    await appendRun(projectId, {
      kind: 'image',
      status: 'failed',
      model: cfg.model,
      prompt,
      costUsd: 0,
      error: String(error?.message ?? error).slice(0, 500),
      durationMs: Date.now() - started,
    }).catch(() => {})
    throw error
  }

  const mime = detectMime(bytes)
  const asset = await saveAsset({
    projectId,
    name,
    bytes,
    mime,
    meta: {
      kind: 'image',
      prompt,
      model: cfg.model,
      size: size || cfg.size,
      costUsd: cfg.costUsd,
      durationMs: Date.now() - started,
    },
  })
  await appendRun(projectId, {
    kind: 'image',
    status: 'succeeded',
    assetId: asset.id,
    model: cfg.model,
    prompt,
    costUsd: cfg.costUsd,
    bytes: bytes.length,
    durationMs: Date.now() - started,
  })
  return { ...asset, costUsd: cfg.costUsd }
}
