/**
 * 项目数据层（P1）：文件系统上的项目目录 + 原子写。
 *
 * 布局：
 *   <root>/<projectId>/
 *     project.json
 *     characters/cards.json
 *     world/bible.json
 *     outline/outline.json
 *     chapters/*.md
 *     episodes/*.md
 *     storyboard/*.json
 *     exports/
 *
 * root = $ENT_STUDIO_ROOT 或 <Host 进程 cwd>/ent-projects。
 * P1 先用进程 cwd（dev 实例从 ~/dsh-dev/workspace 启动）；
 * 后续接入 DSH 的 workingDirectory/session 作用域。
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const PROJECT_TYPES = ['novel', 'drama', 'comic']
export const DOC_KINDS = ['world', 'characters', 'outline', 'chapter', 'episode', 'storyboard']

const ID_RE = /^p-[a-z0-9]{8}$/
const FILE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/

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

export async function createProject({ title, type }) {
  const safeTitle = assertTitle(title)
  const safeType = assertType(type)
  const id = `p-${randomBytes(4).toString('hex')}`
  const dir = projectDir(id)
  for (const sub of ['characters', 'world', 'outline', 'chapters', 'episodes', 'storyboard', 'exports']) {
    await mkdir(path.join(dir, sub), { recursive: true })
  }
  const now = new Date().toISOString()
  const project = { schemaVersion: 1, id, title: safeTitle, type: safeType, createdAt: now, updatedAt: now }
  await atomicWriteJson(path.join(dir, 'project.json'), project)
  return project
}

export async function listProjects() {
  let entries = []
  try {
    entries = await readdir(projectsRoot(), { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const projects = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue
    const project = await readJson(path.join(projectsRoot(), entry.name, 'project.json'))
    if (project && typeof project.id === 'string') projects.push(project)
  }
  projects.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return projects
}

export async function getProject(projectId) {
  const project = await readJson(path.join(projectDir(projectId), 'project.json'))
  if (!project) throw new Error('project not found')
  return project
}

function docPath(projectId, kind, name) {
  const dir = projectDir(projectId)
  switch (kind) {
    case 'world':
      return path.join(dir, 'world', 'bible.json')
    case 'characters':
      return path.join(dir, 'characters', 'cards.json')
    case 'outline':
      return path.join(dir, 'outline', 'outline.json')
    case 'chapter':
      if (!FILE_NAME_RE.test(String(name ?? ''))) throw new Error('chapter name must match [a-z0-9][a-z0-9._-]{0,63}')
      return path.join(dir, 'chapters', `${name}.md`)
    case 'episode':
      if (!FILE_NAME_RE.test(String(name ?? ''))) throw new Error('episode name must match [a-z0-9][a-z0-9._-]{0,63}')
      return path.join(dir, 'episodes', `${name}.md`)
    case 'storyboard':
      if (!FILE_NAME_RE.test(String(name ?? ''))) throw new Error('storyboard name must match [a-z0-9][a-z0-9._-]{0,63}')
      return path.join(dir, 'storyboard', `${name}.json`)
    default:
      throw new Error(`kind must be one of ${DOC_KINDS.join(', ')}`)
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
  const project = await getProject(projectId)
  project.updatedAt = new Date().toISOString()
  await atomicWriteJson(path.join(projectDir(projectId), 'project.json'), project)
  return { projectId, kind, name: name ?? null, savedAt: project.updatedAt }
}
