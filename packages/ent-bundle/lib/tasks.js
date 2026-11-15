/**
 * 生成任务队列（P6）：把图像/TTS 长任务从同步工具调用改为后台任务。
 *
 * - 每项目一个队列，默认并发 1（ENT_TASK_CONCURRENCY 可调）；
 * - 任务状态：queued → running → succeeded / failed / cancelled；
 * - 支持取消（AbortController）与重试（用原参数新建任务）；
 * - 任务记录持久化到 <project>/runs/generation-tasks.json；重启时把
 *   遗留的 queued/running 标记为 failed（interrupted），不假装完成。
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { generateSpeech } from './audio.js'
import { generateImage } from './images.js'
import { projectsRoot } from './projects.js'

const PROJECT_ID_RE = /^p-[a-z0-9]{8}$/
const TASK_ID_RE = /^task-[a-z0-9]{8}$/
const KINDS = ['image', 'tts']
const STATUS = ['queued', 'running', 'succeeded', 'failed', 'cancelled']

const runtime = new Map()

function projectTasksPath(projectId) {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) throw new Error('invalid projectId')
  return path.join(projectsRoot(), projectId, 'runs', 'generation-tasks.json')
}

function concurrency() {
  const value = Number(process.env.ENT_TASK_CONCURRENCY ?? 1)
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1
}

async function readTasksFile(projectId) {
  try {
    const data = JSON.parse(await readFile(projectTasksPath(projectId), 'utf8'))
    return Array.isArray(data?.tasks) ? data.tasks : []
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

async function persist(projectId) {
  const state = runtime.get(projectId)
  if (!state) return
  const file = projectTasksPath(projectId)
  await mkdir(path.dirname(file), { recursive: true })
  const tasks = [...state.entries.values()].map(entry => entry.record)
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, `${JSON.stringify({ schemaVersion: 1, tasks }, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

async function ensureState(projectId) {
  if (runtime.has(projectId)) return runtime.get(projectId)
  const state = { entries: new Map(), loaded: false }
  runtime.set(projectId, state)
  const tasks = await readTasksFile(projectId)
  let recovered = false
  for (const task of tasks) {
    if (!task || typeof task.id !== 'string') continue
    const record = { ...task }
    if (record.status === 'queued' || record.status === 'running') {
      record.status = 'failed'
      record.error = 'interrupted (process restarted)'
      record.finishedAt = new Date().toISOString()
      recovered = true
    }
    state.entries.set(record.id, { record, controller: null })
  }
  state.loaded = true
  if (recovered) await persist(projectId)
  return state
}

function publicTask(record) {
  return { ...record }
}

async function pump(projectId) {
  const state = await ensureState(projectId)
  const limit = concurrency()
  let running = [...state.entries.values()].filter(entry => entry.record.status === 'running').length
  for (const entry of [...state.entries.values()]) {
    if (running >= limit) break
    if (entry.record.status !== 'queued') continue
    entry.record.status = 'running'
    entry.record.startedAt = new Date().toISOString()
    entry.controller = new AbortController()
    running += 1
    void runTask(projectId, entry, entry.controller.signal)
  }
  await persist(projectId)
}

async function runTask(projectId, entry, signal) {
  const started = Date.now()
  try {
    const params = entry.record.params
    let asset
    if (entry.record.kind === 'image') {
      asset = await generateImage({ projectId, prompt: params.prompt, name: params.name, size: params.size, signal })
    } else {
      asset = await generateSpeech({ projectId, text: params.text, name: params.name, voice: params.voice, signal })
    }
    entry.record.status = 'succeeded'
    entry.record.assetId = asset.id
    entry.record.file = asset.file
    entry.record.costUsd = asset.costUsd
  } catch (error) {
    if (signal.aborted || error?.name === 'AbortError') {
      entry.record.status = 'cancelled'
      entry.record.error = 'cancelled by user'
    } else {
      entry.record.status = 'failed'
      entry.record.error = String(error?.message ?? error).slice(0, 500)
    }
  } finally {
    entry.record.finishedAt = new Date().toISOString()
    entry.record.durationMs = Date.now() - started
    entry.controller = null
    await persist(projectId).catch(() => {})
    await pump(projectId).catch(() => {})
  }
}

export async function startGenerationTask({ projectId, kind, params }) {
  if (!KINDS.includes(kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`)
  if (!params || typeof params !== 'object') throw new Error('params must be an object')
  if (typeof params.name !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(params.name)) {
    throw new Error('params.name must match [a-z0-9][a-z0-9._-]{0,63}')
  }
  if (kind === 'image' && (typeof params.prompt !== 'string' || params.prompt.trim() === '')) throw new Error('image task requires params.prompt')
  if (kind === 'tts' && (typeof params.text !== 'string' || params.text.trim() === '')) throw new Error('tts task requires params.text')
  const state = await ensureState(projectId)
  const id = `task-${randomBytes(4).toString('hex')}`
  const now = new Date().toISOString()
  const record = {
    id,
    kind,
    status: 'queued',
    params: { ...params },
    createdAt: now,
    startedAt: null,
    finishedAt: null,
    assetId: null,
    file: null,
    costUsd: null,
    error: null,
    durationMs: null,
  }
  state.entries.set(id, { record, controller: null })
  await persist(projectId)
  await pump(projectId)
  return publicTask(state.entries.get(id).record)
}

export async function listGenerationTasks(projectId, { status } = {}) {
  const state = await ensureState(projectId)
  const tasks = [...state.entries.values()].map(entry => publicTask(entry.record))
  const filtered = status ? tasks.filter(task => task.status === status) : tasks
  filtered.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return filtered
}

export async function getGenerationTask(projectId, taskId) {
  if (!TASK_ID_RE.test(String(taskId ?? ''))) throw new Error('invalid taskId')
  const state = await ensureState(projectId)
  const entry = state.entries.get(taskId)
  if (!entry) throw new Error('task not found')
  return publicTask(entry.record)
}

export async function cancelGenerationTask(projectId, taskId) {
  if (!TASK_ID_RE.test(String(taskId ?? ''))) throw new Error('invalid taskId')
  const state = await ensureState(projectId)
  const entry = state.entries.get(taskId)
  if (!entry) throw new Error('task not found')
  if (entry.record.status === 'queued') {
    entry.record.status = 'cancelled'
    entry.record.error = 'cancelled by user'
    entry.record.finishedAt = new Date().toISOString()
  } else if (entry.record.status === 'running') {
    entry.record.status = 'cancelled'
    entry.record.error = 'cancelled by user'
    entry.controller?.abort()
  } else {
    throw new Error(`task is ${entry.record.status}, cannot cancel`)
  }
  await persist(projectId)
  return publicTask(entry.record)
}

export async function retryGenerationTask(projectId, taskId) {
  const task = await getGenerationTask(projectId, taskId)
  if (task.status !== 'failed' && task.status !== 'cancelled') throw new Error(`task is ${task.status}, cannot retry`)
  return startGenerationTask({ projectId, kind: task.kind, params: task.params })
}

export function generationTaskStatuses() {
  return [...STATUS]
}
