/**
 * 配音/TTS（P5）：OpenAI 兼容的 /audio/speech 适配器。
 *
 * 配置（环境变量；TTS 未单独配置时回退到图像供应商的 base/key）：
 *   ENT_TTS_BASE_URL   默认 ENT_IMAGE_BASE_URL
 *   ENT_TTS_API_KEY    默认 ENT_IMAGE_API_KEY
 *   ENT_TTS_MODEL      默认 tts-1
 *   ENT_TTS_VOICE      默认 alloy（也接受角色音色 id）
 *   ENT_TTS_FORMAT     默认 mp3
 *   ENT_TTS_COST_USD   单次估算成本，默认 0.015
 *   ENT_TTS_BUDGET_USD 项目预算上限，默认 ENT_IMAGE_BUDGET_USD 或 5
 *
 * 产物：assets/audio/<name>.<ext>，登记 assets/registry.json；
 * 每次调用追加 runs/tasks.json（成功/失败、成本）。
 */
import { appendRun, budgetSpent, saveAsset } from './projects.js'

const MIME_BY_FORMAT = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
}

function config() {
  return {
    baseUrl: String(process.env.ENT_TTS_BASE_URL ?? process.env.ENT_IMAGE_BASE_URL ?? '').replace(/\/+$/, ''),
    apiKey: String(process.env.ENT_TTS_API_KEY ?? process.env.ENT_IMAGE_API_KEY ?? ''),
    model: String(process.env.ENT_TTS_MODEL ?? 'tts-1'),
    voice: String(process.env.ENT_TTS_VOICE ?? 'alloy'),
    format: String(process.env.ENT_TTS_FORMAT ?? 'mp3').toLowerCase(),
    costUsd: Number(process.env.ENT_TTS_COST_USD ?? 0.015),
    budgetUsd: Number(process.env.ENT_TTS_BUDGET_USD ?? process.env.ENT_IMAGE_BUDGET_USD ?? 5),
  }
}

export function ttsProviderStatus() {
  const { baseUrl, model, voice, costUsd, budgetUsd } = config()
  return {
    configured: Boolean(baseUrl && process.env.ENT_TTS_API_KEY) || Boolean(baseUrl && process.env.ENT_IMAGE_API_KEY),
    baseUrl: baseUrl || null,
    model,
    voice,
    costUsd,
    budgetUsd,
  }
}

export async function generateSpeech({ projectId, text, name, voice, signal }) {
  if (typeof text !== 'string' || text.trim().length === 0) throw new Error('text must be a non-empty string')
  if (text.length > 5000) throw new Error('text is too long for one TTS call (max 5000 characters)')
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
    throw new Error('name must match [a-z0-9][a-z0-9._-]{0,63} (used as asset id/file stem)')
  }
  const cfg = config()
  if (!cfg.baseUrl || !cfg.apiKey) {
    throw new Error('TTS provider not configured: set ENT_TTS_BASE_URL/ENT_TTS_API_KEY (or the image provider env vars)')
  }
  const spent = await budgetSpent(projectId)
  if (spent + cfg.costUsd > cfg.budgetUsd) {
    throw new Error(`TTS budget exceeded: spent ${spent.toFixed(2)} + cost ${cfg.costUsd.toFixed(2)} > budget ${cfg.budgetUsd.toFixed(2)}`)
  }

  const started = Date.now()
  let bytes
  let mime
  try {
    const response = await fetch(`${cfg.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        voice: voice || cfg.voice,
        input: text,
        response_format: cfg.format,
      }),
      signal: signal ? AbortSignal.any([AbortSignal.timeout(120_000), signal]) : AbortSignal.timeout(120_000),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(`TTS provider HTTP ${response.status}: ${detail.slice(0, 300)}`)
    }
    const contentType = String(response.headers.get('content-type') ?? '').split(';')[0].trim()
    mime = MIME_BY_FORMAT[cfg.format] || (contentType.startsWith('audio/') ? contentType : 'audio/mpeg')
    bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length === 0) throw new Error('TTS provider returned empty bytes')
  } catch (error) {
    await appendRun(projectId, {
      kind: 'tts',
      status: 'failed',
      model: cfg.model,
      voice: voice || cfg.voice,
      text: text.slice(0, 200),
      costUsd: 0,
      error: String(error?.message ?? error).slice(0, 500),
      durationMs: Date.now() - started,
    }).catch(() => {})
    throw error
  }

  const asset = await saveAsset({
    projectId,
    name,
    bytes,
    mime,
    meta: {
      kind: 'audio',
      text,
      model: cfg.model,
      voice: voice || cfg.voice,
      format: cfg.format,
      costUsd: cfg.costUsd,
      durationMs: Date.now() - started,
    },
  })
  await appendRun(projectId, {
    kind: 'tts',
    status: 'succeeded',
    assetId: asset.id,
    model: cfg.model,
    voice: voice || cfg.voice,
    costUsd: cfg.costUsd,
    bytes: bytes.length,
    durationMs: Date.now() - started,
  })
  return { ...asset, costUsd: cfg.costUsd }
}
