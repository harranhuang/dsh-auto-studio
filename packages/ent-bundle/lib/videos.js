/**
 * 视频任务（P5）：管家选定视频模型后提交，云端按分档价预扣并在后台生成；这里负责落记录、推进，并把成片取回项目。
 *
 * - 提交前先落本机记录（带幂等键），再请求云端；云端明确报错则标记失败，网络中断（结果未知）则保留记录，
 *   之后用同一个幂等键补提交，云端对同一个键只会建一个任务、只扣一次费；
 * - 同一镜头已有视频时必须带确认才能重新提交（防重复付费）；
 * - 推进是幂等的：running 向云端查询，云端完成后记录扣费并流式取回成片，取回失败下次再试；
 * - 管家只拿到路径、时长、状态和扣费，不拿到提示词和成片内容。
 */
import { cloudClient } from './cloud-state.js'
import * as drama from './drama.js'
import { ACTIVE, LIVE, beginVideo, patchVideo, readRecords, videoDestination, videoPath, videoRelative } from './video-store.js'

const DEFAULTS = Object.freeze({ duration: 5, resolution: '720P', ratio: '9:16' })
const RESOLUTION_RE = /^[0-9]{3,4}P$/
const RATIO_RE = /^[0-9]{1,2}:[0-9]{1,2}$/
const inflight = new Set()

const message = error => String(error?.message ?? error)
/** 云端明确回了错误（有 HTTP 状态）说明没有成功提交；没有状态是网络不通，结果未知。 */
const definite = error => Number(error?.status) > 0

function client() {
  const current = cloudClient()
  if (typeof current?.submitVideo !== 'function' || typeof current?.videoTask !== 'function' || typeof current?.downloadVideo !== 'function') throw new Error('cloud client is not available')
  return current
}

const summary = (projectId, record) => ({
  id: record.id, name: record.name, status: record.status, shot: record.shot, durationS: record.duration_s, resolution: record.resolution, ratio: record.ratio,
  holdYuan: record.hold_yuan, chargedYuan: record.charged_yuan, file: videoPath(projectId, record), error: record.error,
})

/** 视频要落到哪个镜头。解析不了就抛出明确的错误，此时还没有记录、没有请求云端、没有扣费。 */
async function shotTarget(projectId, shotId) {
  const state = await drama.readState(projectId)
  if (drama.STAGE_ORDER.indexOf(state.stage) < drama.STAGE_ORDER.indexOf('D3')) {
    throw new Error(`Videos can be generated from stage D3; the project is at ${state.stage}. Advance with ent_drama_stage_set after the user approves the required gate.`)
  }
  const shot = (await drama.readStoryboard(projectId)).shots.find(entry => entry.id === shotId)
  if (!shot) throw new Error(`shot ${shotId || '(none)'} not found; use an id such as E001-S02-SH005 from ent_drama_status`)
  return shot
}

/** 按目录里的分档价估算费用（元）；模型没有这个分辨率的档位就直接拒绝，不请求云端。 */
function estimate(model, resolution, duration) {
  const rates = model.price?.perSecondYuanByResolution ?? {}
  const rate = Number(rates[resolution])
  if (!Number.isFinite(rate) || rate <= 0) throw new Error(`resolution ${resolution} is not offered by ${model.id}; offered: ${Object.keys(rates).join(', ') || '(none)'}`)
  return String(Number((rate * duration).toFixed(6)))
}

/** 提交一个镜头的文生视频任务。立即返回任务摘要，不等待生成完成（通常要几分钟）。 */
export async function submitVideoTask({ project, model, args, client: cloud }) {
  if (project.type !== 'drama') throw new Error('videos are saved into a drama project; the active project is not a drama project')
  const duration = args.duration === undefined ? DEFAULTS.duration : args.duration
  const resolution = String(args.resolution ?? DEFAULTS.resolution)
  const ratio = String(args.ratio ?? DEFAULTS.ratio)
  if (!Number.isInteger(duration) || duration < 1 || duration > 15) throw new Error('duration must be a whole number of seconds from 1 to 15')
  if (!RESOLUTION_RE.test(resolution)) throw new Error('resolution must look like 480P or 720P')
  if (!RATIO_RE.test(ratio)) throw new Error('ratio must look like 9:16 or 16:9')
  const estimatedYuan = estimate(model, resolution, duration)
  const shot = await shotTarget(project.id, args.target)
  const existing = (await readRecords(project.id)).filter(item => item.shot === shot.id && LIVE.includes(item.status))
  if (existing.length > 0 && args.confirmRegenerate !== true) {
    throw new Error(`${shot.id} already has a video (${existing[0].name}, ${existing[0].status}). Another generation is billed again; pass confirmRegenerate=true only if the user asked for a new version.`)
  }
  const record = await beginVideo({ projectId: project.id, stem: `${shot.id}-视频`, model: model.id, shot: shot.id, scene: shot.scene_id, prompt: args.prompt, duration, resolution, ratio })
  const patch = changes => patchVideo({ projectId: project.id, id: record.id, patch: changes })
  try {
    const view = await cloud.submitVideo({ model: model.id, prompt: args.prompt, duration, resolution, ratio, idempotencyKey: record.idempotency_key })
    const saved = await patch({ task_id: view.taskId, status: 'running', hold_yuan: view.holdYuan, error: null })
    return {
      kind: 'video', model: model.id, ...summary(project.id, saved), estimatedYuan,
      note: 'Submitted. Generation takes a few minutes and runs in the cloud; do not submit again. Check progress with ent_gateway_tasks. Failed tasks are refunded in full.',
    }
  } catch (error) {
    if (!definite(error)) {
      await patch({ error: '提交结果未确认（网络中断），稍后会用同一个幂等键安全补提交' }).catch(() => {})
      throw new Error(`the submit result is unconfirmed because the network dropped. Do NOT submit again: ${record.name} is kept and will be settled safely with the same idempotency key. Check it later with ent_gateway_tasks.`)
    }
    await patch({ status: 'failed', error: message(error).slice(0, 200), charged_yuan: '0' }).catch(() => {})
    throw error
  }
}

/** 把一条未结束的记录往前推进一步（可重复调用）。 */
async function advance(cloud, projectId, record) {
  const patch = changes => patchVideo({ projectId, id: record.id, patch: changes })
  let current = record
  if (current.status === 'submitting') {
    try {
      const view = await cloud.submitVideo({ model: current.model, prompt: current.prompt, duration: current.duration_s, resolution: current.resolution, ratio: current.ratio, idempotencyKey: current.idempotency_key })
      current = await patch({ task_id: view.taskId, status: 'running', hold_yuan: view.holdYuan, error: null })
    } catch (error) {
      if (definite(error)) await patch({ status: 'failed', error: message(error).slice(0, 200), charged_yuan: '0' })
      return
    }
  }
  if (current.status === 'running') {
    let view
    try {
      view = await cloud.videoTask(current.task_id)
    } catch (error) {
      if (Number(error?.status) === 404) await patch({ status: 'failed', error: '云端找不到这个视频任务', charged_yuan: '0' })
      return
    }
    if (view?.status === 'failed') { await patch({ status: 'failed', error: String(view.error?.message ?? '视频生成失败').slice(0, 200), charged_yuan: '0' }); return }
    if (view?.status !== 'succeeded') return
    current = await patch({ status: 'ready', charged_yuan: view.chargedYuan, error: null })
  }
  if (current.status === 'ready') {
    try {
      await cloud.downloadVideo(current.task_id, videoDestination(projectId, current))
    } catch (error) {
      if (Number(error?.status) === 410) await patch({ status: 'failed', error: '成片已过期，没有取回；这次生成已按成功计费' })
      else await patch({ error: `成片取回失败，稍后会自动重试：${message(error)}`.slice(0, 200) })
      return
    }
    await patch({ status: 'succeeded', file: videoRelative(current), mime: 'video/mp4', error: null })
  }
}

/** 推进项目里所有未结束的视频任务。同一条记录同时只推进一次；单条失败不影响其他。 */
export async function refreshVideos({ projectId }) {
  const cloud = client()
  const active = (await readRecords(projectId)).filter(record => ACTIVE.includes(record.status) && !inflight.has(record.id))
  await Promise.all(active.map(async record => {
    inflight.add(record.id)
    try { await advance(cloud, projectId, record) } catch { /* 下次再推进 */ } finally { inflight.delete(record.id) }
  }))
}

/** 任务摘要（最新的在前）。refresh 默认为真：先向云端推进一次再返回。 */
export async function listVideoTasks({ projectId, shot, refresh = true }) {
  if (refresh) await refreshVideos({ projectId })
  return (await readRecords(projectId))
    .filter(record => !shot || record.shot === shot)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .map(record => summary(projectId, record))
}
