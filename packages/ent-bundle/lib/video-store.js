/**
 * 视频任务与成片索引（P5）：<项目>/assets/videos/index.json，成片落在同一目录。
 *
 * - 一条记录对应一次视频提交：提交前先落记录（含幂等键和提示词），进程中断后能用同一个幂等键安全补提交，不会重复扣费；
 * - 关联只存在索引里，不改 storyboard.json，生成视频不动门禁；
 * - 完整记录（含提示词和幂等键）只留在本机项目目录，对外的视图只给摘要；
 * - 不调用云端：提交、查询和取回由 videos.js 负责，这里只管落盘和查询。
 */
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { atomicWrite } from './fs-atomic.js'
import { projectsRoot } from './projects.js'

export const INDEX_FILE = 'assets/videos/index.json'
/** 仍算「这个镜头已经有视频」的状态；失败的不算，可以直接重新提交。 */
export const LIVE = Object.freeze(['submitting', 'running', 'ready', 'succeeded'])
/** 还没有结束、需要继续推进的状态：submitting 提交结果未确认，running 云端生成中，ready 云端已完成、成片还没取回。 */
export const ACTIVE = Object.freeze(['submitting', 'running', 'ready'])

function projectDir(projectId) {
  if (typeof projectId !== 'string' || !/^p-[a-z0-9]{8}$/.test(projectId)) throw new Error('invalid projectId')
  return path.join(projectsRoot(), projectId)
}

const locks = new Map()
function withLock(projectId, fn) {
  const run = (locks.get(projectId) ?? Promise.resolve()).then(fn)
  locks.set(projectId, run.catch(() => {}))
  return run
}

async function readIndex(projectId) {
  try {
    const index = JSON.parse(await readFile(path.join(projectDir(projectId), INDEX_FILE), 'utf8'))
    return Array.isArray(index?.tasks) ? index : { schema_version: '1.0', tasks: [] }
  } catch (error) {
    if (error?.code === 'ENOENT') return { schema_version: '1.0', tasks: [] }
    throw error
  }
}

/** 读、改、写索引；同一项目串行。change 抛错则不写盘。 */
function mutate(projectId, change) {
  return withLock(projectId, async () => {
    const index = await readIndex(projectId)
    const value = await change(index)
    await atomicWrite(path.join(projectDir(projectId), INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`)
    return value
  })
}

const safe = text => String(text ?? '').trim().replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 40)

/** 登记一次提交并分配名字（stem 加三位序号）和幂等键。返回完整记录，此时还没有请求云端。 */
export function beginVideo({ projectId, stem, model, shot, scene, prompt, duration, resolution, ratio }) {
  return mutate(projectId, index => {
    const base = safe(stem) || 'video'
    const seq = index.tasks.filter(item => item.stem === base).length + 1
    const now = new Date().toISOString()
    const record = {
      id: `v-${randomBytes(4).toString('hex')}`,
      stem: base,
      name: `${base}-${String(seq).padStart(3, '0')}`,
      model,
      shot,
      scene: scene ?? null,
      status: 'submitting',
      task_id: null,
      idempotency_key: `ent-${randomBytes(12).toString('hex')}`,
      prompt: String(prompt),
      duration_s: duration,
      resolution,
      ratio,
      hold_yuan: null,
      charged_yuan: null,
      file: null,
      mime: null,
      error: null,
      created_at: now,
      updated_at: now,
    }
    index.tasks.push(record)
    return { ...record }
  })
}

export function patchVideo({ projectId, id, patch }) {
  return mutate(projectId, index => {
    const record = index.tasks.find(item => item.id === id)
    if (!record) throw new Error(`video task ${id} not found`)
    Object.assign(record, patch, { updated_at: new Date().toISOString() })
    return { ...record }
  })
}

/** 完整记录（含提示词和幂等键），只给本机的提交与推进逻辑用。 */
export async function readRecords(projectId) {
  return (await readIndex(projectId)).tasks
}

export const videoRelative = record => `assets/videos/${record.name}.mp4`
/** 成片落盘的目标路径（取回之前文件还不存在）。 */
export const videoDestination = (projectId, record) => path.join(projectDir(projectId), videoRelative(record))
/** 成片在本机的绝对路径；还没有成片时为 null。 */
export const videoPath = (projectId, record) => (record?.file ? path.join(projectDir(projectId), record.file) : null)

/** 对外的视图：去掉提示词和幂等键，只留摘要。 */
export function publicVideo(projectId, record) {
  const { prompt, idempotency_key: _key, ...rest } = record
  return { ...rest, prompt_excerpt: String(prompt ?? '').replace(/\s+/g, ' ').slice(0, 120), path: videoPath(projectId, record) }
}

/** 按镜头、场次、状态筛选；最新的在前。 */
export async function listVideos({ projectId, shot, scene, status } = {}) {
  return (await readRecords(projectId))
    .filter(item => (!shot || item.shot === shot) && (!scene || item.scene === scene) && (!status || item.status === status))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .map(item => publicVideo(projectId, item))
}

/** 读取成片字节。路径必须落在 assets/videos/ 之内。 */
export async function readVideoFile({ projectId, id }) {
  const record = (await readRecords(projectId)).find(item => item.id === id)
  if (!record) throw Object.assign(new Error(`video ${id} not found`), { status: 404 })
  const dir = projectDir(projectId)
  const full = record.file ? path.resolve(dir, record.file) : null
  if (!full || !full.startsWith(path.join(dir, 'assets', 'videos') + path.sep)) throw Object.assign(new Error('this video has no file yet'), { status: 404 })
  return { record, buffer: await readFile(full) }
}
