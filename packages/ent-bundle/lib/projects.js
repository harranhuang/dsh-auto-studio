/**
 * 项目数据层（P2）：项目目录 + 原子写 + 候选稿 + 导出。
 *
 * 布局：
 *   <root>/<projectId>/
 *     project.json
 *     characters/cards.json
 *     world/bible.json
 *     outline/outline.json
 *     chapters/*.md              # 正式正文（只能被 acceptCandidate 覆盖）
 *     episodes/*.md
 *     storyboard/*.json
 *     candidates/<candidateId>/{meta.json,content.md}
 *     history/*.md               # 正文被覆盖前的历史快照
 *     reviews/*.json             # 审校结果
 *     exports/                   # 导出产物
 *
 * root = $ENT_STUDIO_ROOT 或 <Host 进程 cwd>/ent-projects。
 */
import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const PROJECT_TYPES = ['novel', 'drama', 'comic']
export const DOC_KINDS = ['world', 'characters', 'outline', 'chapter', 'episode', 'storyboard', 'review']
export const CANDIDATE_STATUS = ['pending', 'accepted', 'rejected']
export const GATEWAY_MODES = ['managed', 'customer']

const ID_RE = /^p-[a-z0-9]{8}$/
const CANDIDATE_RE = /^c-[a-z0-9]{8}$/
const FILE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
const CONTEXT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/

export function projectsRoot() {
  return process.env.ENT_STUDIO_ROOT || path.join(process.cwd(), 'ent-projects')
}

function projectDir(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('invalid projectId')
  return path.join(projectsRoot(), id)
}

function assertTitle(title) {
  if (typeof title !== 'string') throw new Error('title must be a string')
  const trimmed = title.trim()
  if (trimmed.length < 1 || trimmed.length > 80) throw new Error('title must be 1..80 characters')
  return trimmed
}

function assertType(type) {
  if (!PROJECT_TYPES.includes(type)) throw new Error(`type must be one of ${PROJECT_TYPES.join(', ')}`)
  return type
}

function optionalContextValue(value, label) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw new Error(`${label} is invalid`)
  if (label === 'workspacePath') {
    if (value.length > 1024 || value.includes('\0')) throw new Error(`${label} is invalid`)
    return value
  }
  if (!CONTEXT_ID_RE.test(value)) throw new Error(`${label} is invalid`)
  return value
}

function normalizeProject(project) {
  return {
    ...project,
    gatewayMode: GATEWAY_MODES.includes(project?.gatewayMode) ? project.gatewayMode : 'managed',
    binding: {
      workspaceId: project?.binding?.workspaceId ?? null,
      workspacePath: project?.binding?.workspacePath ?? null,
      sessionId: project?.binding?.sessionId ?? null,
      boundAt: project?.binding?.boundAt ?? null,
    },
  }
}

function assertName(name, label = 'name') {
  if (typeof name !== 'string' || !FILE_NAME_RE.test(name)) {
    throw new Error(`${label} must match [a-z0-9][a-z0-9._-]{0,63}`)
  }
  return name
}

async function atomicWriteJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

async function atomicWriteText(file, text) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, file)
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    throw error
  }
}

async function readdirSafe(dir) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

async function fileExists(file) {
  try {
    await stat(file)
    return true
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

const PROJECT_DIRS = ['characters', 'world', 'outline', 'chapters', 'episodes', 'storyboard', 'candidates', 'history', 'reviews', 'assets', 'runs', 'exports']

export async function createProject({ title, type }) {
  const safeTitle = assertTitle(title)
  const safeType = assertType(type)
  const id = `p-${randomBytes(4).toString('hex')}`
  const dir = projectDir(id)
  for (const sub of [...PROJECT_DIRS, 'assets/images', 'assets/audio', 'assets/videos']) await mkdir(path.join(dir, sub), { recursive: true })
  const now = new Date().toISOString()
  const project = normalizeProject({
    schemaVersion: 2,
    id,
    title: safeTitle,
    type: safeType,
    gatewayMode: 'managed',
    binding: null,
    createdAt: now,
    updatedAt: now,
  })
  await atomicWriteJson(path.join(dir, 'project.json'), project)
  return project
}

export async function listProjects() {
  const entries = await readdirSafe(projectsRoot())
  const projects = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue
    const project = await readJson(path.join(projectsRoot(), entry.name, 'project.json'))
    if (project && typeof project.id === 'string') projects.push(normalizeProject(project))
  }
  projects.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return projects
}

export async function getProject(projectId) {
  const project = await readJson(path.join(projectDir(projectId), 'project.json'))
  if (!project) throw new Error('project not found')
  return normalizeProject(project)
}

const activeProjectPath = () => path.join(projectsRoot(), 'active-project.json')

/** 当前桌面作用域的项目选择。Host、Agent 工具和 Client 共用，不依赖浏览器 localStorage。 */
export async function getActiveProject() {
  const state = await readJson(activeProjectPath(), { projectId: null, updatedAt: null })
  if (!state?.projectId) return { projectId: null, updatedAt: state?.updatedAt ?? null }
  try {
    await getProject(state.projectId)
    return { projectId: state.projectId, updatedAt: state.updatedAt ?? null }
  } catch {
    return { projectId: null, updatedAt: state?.updatedAt ?? null }
  }
}

export async function setActiveProject(projectId) {
  await getProject(projectId)
  const state = { schemaVersion: 1, projectId, updatedAt: new Date().toISOString() }
  await atomicWriteJson(activeProjectPath(), state)
  return state
}

/**
 * 把项目与 DSH workspace/session 身份绑定。字段必须来自真实宿主上下文；未知时保持 null，
 * UI 会明确显示“未绑定”，不得用占位值冒充。
 */
export async function bindProjectContext({ projectId, workspaceId, workspacePath, sessionId }) {
  const project = await getProject(projectId)
  const next = {
    ...project,
    schemaVersion: Math.max(Number(project.schemaVersion) || 1, 2),
    binding: {
      workspaceId: optionalContextValue(workspaceId, 'workspaceId'),
      workspacePath: optionalContextValue(workspacePath, 'workspacePath'),
      sessionId: optionalContextValue(sessionId, 'sessionId'),
      boundAt: new Date().toISOString(),
    },
    updatedAt: new Date().toISOString(),
  }
  await atomicWriteJson(path.join(projectDir(projectId), 'project.json'), next)
  return normalizeProject(next)
}

async function touchProject(projectId) {
  const project = await getProject(projectId)
  project.updatedAt = new Date().toISOString()
  await atomicWriteJson(path.join(projectDir(projectId), 'project.json'), project)
  return project
}

function docPath(projectId, kind, name) {
  const dir = projectDir(projectId)
  switch (kind) {
    case 'world': return path.join(dir, 'world', 'bible.json')
    case 'characters': return path.join(dir, 'characters', 'cards.json')
    case 'outline': return path.join(dir, 'outline', 'outline.json')
    case 'chapter': return path.join(dir, 'chapters', `${assertName(name, 'chapter')}.md`)
    case 'episode': return path.join(dir, 'episodes', `${assertName(name, 'episode')}.md`)
    case 'storyboard': return path.join(dir, 'storyboard', `${assertName(name, 'storyboard')}.json`)
    case 'review': return path.join(dir, 'reviews', `${assertName(name, 'review')}.json`)
    default: throw new Error(`kind must be one of ${DOC_KINDS.join(', ')}`)
  }
}

export async function readDoc({ projectId, kind, name }) {
  const file = docPath(projectId, kind, name)
  const text = await readFile(file, 'utf8')
  if (file.endsWith('.json')) {
    return { projectId, kind, name: name ?? null, format: 'json', content: JSON.parse(text) }
  }
  return { projectId, kind, name: name ?? null, format: 'markdown', content: text }
}

export async function saveDoc({ projectId, kind, name, content }) {
  const file = docPath(projectId, kind, name)
  if (file.endsWith('.json')) {
    await atomicWriteJson(file, content)
  } else {
    if (typeof content !== 'string') throw new Error('content must be a string for markdown documents')
    await atomicWriteText(file, content)
  }
  const project = await touchProject(projectId)
  return { projectId, kind, name: name ?? null, savedAt: project.updatedAt }
}

/* ------------------------------------------------------------------ 章节 */

export async function listChapters(projectId) {
  const dir = path.join(projectDir(projectId), 'chapters')
  const entries = await readdirSafe(dir)
  const chapters = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const file = path.join(dir, entry.name)
    const info = await stat(file)
    chapters.push({ name: entry.name.slice(0, -3), bytes: info.size, updatedAt: info.mtime.toISOString() })
  }
  chapters.sort((a, b) => a.name.localeCompare(b.name))
  return chapters
}

export async function listChapterHistory({ projectId, name }) {
  const safeName = assertName(name, 'chapter')
  const dir = path.join(projectDir(projectId), 'history')
  const entries = await readdirSafe(dir)
  const pattern = new RegExp(`^${safeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+\\.md$`)
  const history = []
  for (const entry of entries) {
    if (!entry.isFile() || !pattern.test(entry.name)) continue
    const info = await stat(path.join(dir, entry.name))
    history.push({ file: entry.name, bytes: info.size, updatedAt: info.mtime.toISOString() })
  }
  history.sort((a, b) => b.file.localeCompare(a.file))
  return history
}

/** 从 history/*.md 恢复某一章；当前版本会先被保存进 history。 */
export async function rollbackChapter({ projectId, name, file }) {
  const safeName = assertName(name, 'chapter')
  const safeFile = path.basename(String(file ?? ''))
  const pattern = new RegExp(`^${safeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+\\.md$`)
  if (!pattern.test(safeFile)) throw new Error('invalid history file')
  const content = await readFile(path.join(projectDir(projectId), 'history', safeFile), 'utf8')
  const result = await saveChapter({ projectId, name: safeName, content })
  return { restoredFrom: safeFile, ...result }
}

/* ------------------------------------------------------------------ 候选稿 */

function candidateDir(projectId, candidateId) {
  if (typeof candidateId !== 'string' || !CANDIDATE_RE.test(candidateId)) throw new Error('invalid candidateId')
  return path.join(projectDir(projectId), 'candidates', candidateId)
}

export async function saveCandidate({ projectId, chapter, content, note }) {
  const safeChapter = assertName(chapter, 'chapter')
  if (typeof content !== 'string' || content.trim().length === 0) throw new Error('content must be a non-empty markdown string')
  const id = `c-${randomBytes(4).toString('hex')}`
  const dir = candidateDir(projectId, id)
  const now = new Date().toISOString()
  const meta = {
    schemaVersion: 1,
    id,
    chapter: safeChapter,
    status: 'pending',
    note: typeof note === 'string' ? note.slice(0, 500) : '',
    createdAt: now,
    acceptedAt: null,
    rejectedAt: null,
  }
  await mkdir(dir, { recursive: true })
  await atomicWriteText(path.join(dir, 'content.md'), content)
  await atomicWriteJson(path.join(dir, 'meta.json'), meta)
  await touchProject(projectId)
  return meta
}

export async function listCandidates({ projectId, chapter, status } = {}) {
  const base = path.join(projectDir(projectId), 'candidates')
  const entries = await readdirSafe(base)
  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !CANDIDATE_RE.test(entry.name)) continue
    const meta = await readJson(path.join(base, entry.name, 'meta.json'))
    if (!meta) continue
    if (chapter && meta.chapter !== chapter) continue
    if (status && meta.status !== status) continue
    let preview = ''
    try {
      preview = (await readFile(path.join(base, entry.name, 'content.md'), 'utf8')).slice(0, 240)
    } catch { /* content missing: keep empty preview */ }
    candidates.push({ ...meta, preview })
  }
  candidates.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return candidates
}

export async function readCandidate({ projectId, candidateId }) {
  const dir = candidateDir(projectId, candidateId)
  const meta = await readJson(path.join(dir, 'meta.json'))
  if (!meta) throw new Error('candidate not found')
  const content = await readFile(path.join(dir, 'content.md'), 'utf8')
  return { ...meta, content }
}

export async function acceptCandidate({ projectId, candidateId }) {
  const candidate = await readCandidate({ projectId, candidateId })
  if (candidate.status !== 'pending') throw new Error(`candidate is ${candidate.status}, not pending`)
  const chapterFile = path.join(projectDir(projectId), 'chapters', `${candidate.chapter}.md`)
  const exists = await stat(chapterFile).then(() => true).catch(() => false)
  let historyFile = null
  if (exists) {
    historyFile = path.join(projectDir(projectId), 'history', `${candidate.chapter}-${Date.now()}.md`)
    await mkdir(path.dirname(historyFile), { recursive: true })
    await copyFile(chapterFile, historyFile)
  }
  await atomicWriteText(chapterFile, candidate.content)
  const now = new Date().toISOString()
  const meta = { ...candidate, status: 'accepted', acceptedAt: now }
  delete meta.content
  delete meta.preview
  await atomicWriteJson(path.join(candidateDir(projectId, candidateId), 'meta.json'), meta)
  await touchProject(projectId)
  return { candidate: meta, chapter: candidate.chapter, historyFile: historyFile ? path.relative(projectDir(projectId), historyFile) : null }
}

export async function rejectCandidate({ projectId, candidateId, reason }) {
  const candidate = await readCandidate({ projectId, candidateId })
  if (candidate.status !== 'pending') throw new Error(`candidate is ${candidate.status}, not pending`)
  const now = new Date().toISOString()
  const meta = {
    ...candidate,
    status: 'rejected',
    rejectedAt: now,
    rejectReason: typeof reason === 'string' ? reason.slice(0, 500) : '',
  }
  delete meta.content
  delete meta.preview
  await atomicWriteJson(path.join(candidateDir(projectId, candidateId), 'meta.json'), meta)
  await touchProject(projectId)
  return { candidate: meta }
}

/* ------------------------------------------------------------------ 分镜/导出 */

export async function listStoryboards(projectId) {
  const dir = path.join(projectDir(projectId), 'storyboard')
  const entries = await readdirSafe(dir)
  const storyboards = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const file = path.join(dir, entry.name)
    const info = await stat(file)
    let shots = 0
    try {
      const data = JSON.parse(await readFile(file, 'utf8'))
      const list = Array.isArray(data) ? data : Array.isArray(data?.shots) ? data.shots : []
      shots = list.length
    } catch { /* malformed JSON: report 0 shots */ }
    storyboards.push({ name: entry.name.slice(0, -5), bytes: info.size, shots, updatedAt: info.mtime.toISOString() })
  }
  storyboards.sort((a, b) => a.name.localeCompare(b.name))
  return storyboards
}

const SHOT_COLUMNS = ['shot', 'durationSec', 'shotSize', 'camera', 'location', 'characters', 'action', 'dialogue', 'light', 'ambient', 'prompt', 'continuity']

function csvCell(value) {
  const text = Array.isArray(value) ? value.join(' / ') : value == null ? '' : String(value)
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`
  return text
}

export async function exportStoryboardCsv({ projectId, name }) {
  const safeName = assertName(name, 'storyboard')
  const file = path.join(projectDir(projectId), 'storyboard', `${safeName}.json`)
  const data = JSON.parse(await readFile(file, 'utf8'))
  const shots = Array.isArray(data) ? data : Array.isArray(data?.shots) ? data.shots : []
  if (shots.length === 0) throw new Error('storyboard has no shots')
  const lines = [SHOT_COLUMNS.join(','), ...shots.map(shot => SHOT_COLUMNS.map(column => csvCell(shot[column])).join(','))]
  const out = path.join(projectDir(projectId), 'exports', `${safeName}.shots.csv`)
  await atomicWriteText(out, `${lines.join('\n')}\n`)
  await touchProject(projectId)
  return { path: path.relative(projectDir(projectId), out), shots: shots.length, columns: SHOT_COLUMNS }
}

export async function exportNovel(projectId) {
  const project = await getProject(projectId)
  const chapters = await listChapters(projectId)
  if (chapters.length === 0) throw new Error('no chapters to export')
  const blocks = [`# ${project.title}`]
  for (const chapter of chapters) {
    const content = await readFile(path.join(projectDir(projectId), 'chapters', `${chapter.name}.md`), 'utf8')
    blocks.push(`## ${chapter.name}\n\n${content.trim()}`)
  }
  const out = path.join(projectDir(projectId), 'exports', 'novel.md')
  await atomicWriteText(out, `${blocks.join('\n\n')}\n`)
  await touchProject(projectId)
  return { path: path.relative(projectDir(projectId), out), chapters: chapters.length }
}

/* ------------------------------------------------------------------ 章节编辑 / 审校 */

export async function readChapter({ projectId, name }) {
  const safeName = assertName(name, 'chapter')
  const file = path.join(projectDir(projectId), 'chapters', `${safeName}.md`)
  const content = await readFile(file, 'utf8')
  return { projectId, name: safeName, format: 'markdown', content }
}

/** 用户在工作台直接编辑正文：覆盖前把旧版快照到 history/。 */
export async function saveChapter({ projectId, name, content }) {
  const safeName = assertName(name, 'chapter')
  if (typeof content !== 'string' || content.trim().length === 0) throw new Error('content must be a non-empty markdown string')
  const file = path.join(projectDir(projectId), 'chapters', `${safeName}.md`)
  const exists = await stat(file).then(() => true).catch(() => false)
  let historyFile = null
  if (exists) {
    historyFile = path.join(projectDir(projectId), 'history', `${safeName}-${Date.now()}.md`)
    await mkdir(path.dirname(historyFile), { recursive: true })
    await copyFile(file, historyFile)
  }
  await atomicWriteText(file, content)
  const project = await touchProject(projectId)
  return {
    projectId,
    name: safeName,
    savedAt: project.updatedAt,
    historyFile: historyFile ? path.relative(projectDir(projectId), historyFile) : null,
  }
}

export async function listReviews(projectId) {
  const dir = path.join(projectDir(projectId), 'reviews')
  const entries = await readdirSafe(dir)
  const reviews = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const name = entry.name.slice(0, -5)
    let content = null
    try { content = JSON.parse(await readFile(path.join(dir, entry.name), 'utf8')) } catch { /* malformed review */ }
    const info = await stat(path.join(dir, entry.name))
    reviews.push({ name, content, updatedAt: info.mtime.toISOString() })
  }
  reviews.sort((a, b) => a.name.localeCompare(b.name))
  return reviews
}

/* ------------------------------------------------------------------ 资产 / 运行账本 */

function registryPath(projectId) {
  return path.join(projectDir(projectId), 'assets', 'registry.json')
}

export async function listAssets(projectId) {
  const registry = await readJson(registryPath(projectId), { assets: [] })
  return Array.isArray(registry?.assets) ? registry.assets : []
}

const EXT_BY_MIME = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/ogg': 'ogg',
  'video/mp4': 'mp4', 'video/webm': 'webm',
}
const MIME_BY_EXT = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm',
}

function assetFolderForMime(mime) {
  if (String(mime).startsWith('image/')) return 'images'
  if (String(mime).startsWith('audio/')) return 'audio'
  if (String(mime).startsWith('video/')) return 'videos'
  return 'misc'
}

export async function saveAsset({ projectId, name, bytes, mime, meta }) {
  const safeName = assertName(name, 'asset')
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('bytes must be a non-empty Buffer')
  const ext = EXT_BY_MIME[mime] || 'bin'
  const folder = assetFolderForMime(mime)
  const dir = path.join(projectDir(projectId), 'assets', folder)
  await mkdir(dir, { recursive: true })
  const file = `${safeName}.${ext}`
  await writeFile(path.join(dir, file), bytes)
  const registry = await readJson(registryPath(projectId), { assets: [] })
  const assets = Array.isArray(registry?.assets) ? registry.assets : []
  const entry = {
    id: safeName,
    file,
    mime,
    bytes: bytes.length,
    createdAt: new Date().toISOString(),
    ...meta,
  }
  const index = assets.findIndex(asset => asset.id === safeName)
  if (index >= 0) assets[index] = entry
  else assets.push(entry)
  await atomicWriteJson(registryPath(projectId), { schemaVersion: 1, assets })
  await touchProject(projectId)
  return entry
}

export async function readAssetFile({ projectId, file }) {
  const safeFile = path.basename(String(file ?? ''))
  const match = /\.([a-z0-9]+)$/i.exec(safeFile)
  const ext = match?.[1]?.toLowerCase()
  if (!ext || !MIME_BY_EXT[ext] || !FILE_NAME_RE.test(safeFile.slice(0, -ext.length - 1))) {
    throw new Error('invalid asset file')
  }
  const folder = ext === 'png' || ext === 'jpg' || ext === 'webp' ? 'images' : ext === 'mp4' || ext === 'webm' ? 'videos' : 'audio'
  const full = path.join(projectDir(projectId), 'assets', folder, safeFile)
  const bytes = await readFile(full)
  return { file: safeFile, mime: MIME_BY_EXT[ext], bytes }
}

function runsPath(projectId) {
  return path.join(projectDir(projectId), 'runs', 'tasks.json')
}

export async function appendRun(projectId, entry) {
  const data = await readJson(runsPath(projectId), { runs: [] })
  const runs = Array.isArray(data?.runs) ? data.runs : []
  const record = { id: `run-${randomBytes(4).toString('hex')}`, createdAt: new Date().toISOString(), ...entry }
  runs.push(record)
  await atomicWriteJson(runsPath(projectId), { schemaVersion: 1, runs })
  return record
}

export async function budgetSpent(projectId) {
  const data = await readJson(runsPath(projectId), { runs: [] })
  const runs = Array.isArray(data?.runs) ? data.runs : []
  return runs.reduce((sum, run) => sum + (Number(run.costUsd) > 0 ? Number(run.costUsd) : 0), 0)
}

export async function projectOverview(projectId) {
  const project = await getProject(projectId)
  const [chapters, candidates, storyboards, reviews, assets, world, characters, outline] = await Promise.all([
    listChapters(projectId),
    listCandidates({ projectId }),
    listStoryboards(projectId),
    listReviews(projectId),
    listAssets(projectId),
    fileExists(docPath(projectId, 'world')),
    fileExists(docPath(projectId, 'characters')),
    fileExists(docPath(projectId, 'outline')),
  ])
  return {
    project,
    planning: { world, characters, outline },
    chapters,
    candidates,
    pendingCandidates: candidates.filter(candidate => candidate.status === 'pending').length,
    storyboards,
    reviews,
    assets,
  }
}
