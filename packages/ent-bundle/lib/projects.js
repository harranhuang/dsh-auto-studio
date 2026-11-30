/**
 * 项目注册表（P1）：橙果项目元数据、当前项目、Workspace/Session 绑定与技能档位绑定。
 *
 *   <root>/<projectId>/project.json    元数据（类型、网关模式、技能绑定、宿主绑定）
 *   <root>/active-project.json         工作台与 Agent 共用的当前项目
 *
 * 各类型项目的生产内容由对应模块管理：小说见 ./novel.js。
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import { defaultSkillBinding, resolveSkillTier } from '../product.js'

/** P1 只开放小说；drama 在 P3 开放。 */
export const PROJECT_TYPES = ['novel', 'drama']
export const GATEWAY_MODES = ['managed', 'customer']

const ID_RE = /^p-[a-z0-9]{8}$/
const CONTEXT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,255}$/

/**
 * 项目根目录：$ENT_STUDIO_ROOT，否则 <DSH_HOME 或 ~/.dsh>/chengguo-projects。
 * 不依赖进程 cwd：桌面应用从不同目录启动时，项目必须仍在同一位置。
 */
export function projectsRoot() {
  if (process.env.ENT_STUDIO_ROOT) return process.env.ENT_STUDIO_ROOT
  return path.join(process.env.DSH_HOME || path.join(homedir(), '.dsh'), 'chengguo-projects')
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
    skills: project?.skills && typeof project.skills === 'object' ? project.skills : defaultSkillBinding(project?.type),
    binding: {
      workspaceId: project?.binding?.workspaceId ?? null,
      workspacePath: project?.binding?.workspacePath ?? null,
      sessionId: project?.binding?.sessionId ?? null,
      boundAt: project?.binding?.boundAt ?? null,
    },
  }
}


async function atomicWriteJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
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


export async function createProject({ title, type }) {
  const safeTitle = assertTitle(title)
  const safeType = assertType(type)
  const id = `p-${randomBytes(4).toString('hex')}`
  const dir = projectDir(id)
  await mkdir(dir, { recursive: true })
  const now = new Date().toISOString()
  const project = normalizeProject({
    schemaVersion: 2,
    id,
    title: safeTitle,
    type: safeType,
    gatewayMode: 'managed',
    skills: defaultSkillBinding(safeType),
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

/**
 * 技能可见性变化通知：当前项目或其技能档位变化时，官方技能提供方据此刷新 Agent 技能目录。
 * Host 路由与 preset 工具共享同一模块实例。
 */
const skillSelectionListeners = new Set()
export function onSkillSelectionChange(listener) {
  skillSelectionListeners.add(listener)
  return () => { skillSelectionListeners.delete(listener) }
}
function notifySkillSelection() {
  for (const listener of skillSelectionListeners) {
    try { listener() } catch { /* 单个监听失败不影响项目操作 */ }
  }
}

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
  notifySkillSelection()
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

export async function touchProject(projectId) {
  const project = await getProject(projectId)
  project.updatedAt = new Date().toISOString()
  await atomicWriteJson(path.join(projectDir(projectId), 'project.json'), project)
  return project
}

/** 用户在工作台为项目切换某技能家族的档位。 */
export async function setProjectSkillTier({ projectId, familyId, tier }) {
  const { entry } = resolveSkillTier(familyId, tier)
  const project = await getProject(projectId)
  const next = { ...project, skills: { ...project.skills, [familyId]: { tier: entry.tier, skillId: entry.skillId } }, updatedAt: new Date().toISOString() }
  await atomicWriteJson(path.join(projectDir(projectId), 'project.json'), next)
  notifySkillSelection()
  return normalizeProject(next)
}
