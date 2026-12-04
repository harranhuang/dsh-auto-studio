/**
 * 小说生产线数据层（P1）。
 *
 * 一个小说项目 = <root>/<projectId>/，结构与官方小说技能 tokence-webnovel 的项目约定一致：
 *
 *   project.json            橙果项目元数据（类型、网关模式、Workspace/Session 绑定、技能绑定）
 *   project-state.json      生产状态：体量/文风/视角/阶段 S0–S6/门禁 G0–G5/选中概念
 *   01-立项单.md … 07-投稿包.md  阶段产物（由技能模板生成，Agent 通过 ent_novel_artifact_save 修改）
 *   正文/第NN场.md          正式正文：只能由用户在工作台采纳候选稿后写入
 *   candidates/<id>/        场景候选稿（meta.json + content.md）
 *   history/                正式产物被覆盖前的快照
 *   reviews/                确定性检查与审稿记录
 *   交付/                   导出交付包
 *
 * 门禁规则：
 *   - 只有工作台（用户）可以批准门禁；Agent 没有批准工具。
 *   - Agent 修改某门禁所批准的产物后，该门禁及其后所有门禁自动失效，必须重新批准。
 *   - 阶段推进必须满足 SKILL.md 阶段表（ENTRY_GATES）中的前置门禁已批准。
 */
import { createHash, randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { getProject, projectsRoot, touchProject } from './projects.js'

const SKILL_ROOT = fileURLToPath(new URL('../skills/tokence-webnovel/', import.meta.url))
const TEMPLATES_DIR = path.join(SKILL_ROOT, 'templates')

export const STATE_FILE = 'project-state.json'
export const DRAFT_DIR = '正文'
export const DELIVER_DIR = '交付'
export const STAGE_ORDER = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6']
export const GATE_ORDER = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5']

const CANDIDATE_RE = /^c-[a-z0-9]{8}$/
const CJK_RE = /[㐀-䶿一-鿿豈-﫿]/g

/** 模板文件 → 项目文件，与技能 init_project.py 的 TEMPLATE_MAP 一致。 */
const TEMPLATE_MAP = [
  ['00-project-guide.md', '00-项目说明.md'],
  ['01-brief.template.md', '01-立项单.md'],
  ['02-concepts.template.md', '02-概念方案.md'],
  ['03-characters.template.md', '03-人物卡.md'],
  ['04-outline.template.md', '04-大纲.md'],
  ['05-scene-card.template.md', '05-场景卡.md'],
  ['06-prose-format.template.md', '06-正文格式.md'],
  ['07-submission.template.md', '07-投稿包.md'],
  ['08-selfcheck-checklist.md', '08-阶段自检清单.md'],
  ['09-cold-read.md', '09-冷读单.md'],
  ['11-common-mistakes.md', '11-常见错误与修正.md'],
]

/** Agent 可修改的阶段产物（键是工具参数，值是项目内文件名）。 */
export const ARTIFACTS = Object.freeze({
  brief: '01-立项单.md',
  concepts: '02-概念方案.md',
  characters: '03-人物卡.md',
  outline: '04-大纲.md',
  selfcheck: '08-阶段自检清单.md',
  coldread: '09-冷读单.md',
  submission: '07-投稿包.md',
})

/** 修改某产物会让哪个门禁及其后续门禁失效。 */
const ARTIFACT_GATE = Object.freeze({
  brief: 'G0',
  concepts: 'G1',
  characters: 'G2',
  outline: 'G2',
  selfcheck: 'G4',
  coldread: 'G4',
  submission: 'G5',
})

/**
 * 进入某阶段前必须已批准的门禁，以技能 SKILL.md 的 S0–S6 阶段表为唯一依据：
 * S0 立项→G0→S1 概念→G1→S2 人物→S3 大纲→G2→S4 正文→G3→S5 修润→G4→S6 包装→G5→导出。
 * 技能 10-params.json 的 gate_by_stage 与此表不一致，不参与放行，也不参与检查。
 */
export const ENTRY_GATES = Object.freeze({ S1: 'G0', S2: 'G1', S4: 'G2', S5: 'G3', S6: 'G4' })

/** 每个门禁审阅的产物；产物仍有未填项时工作台不允许批准。 */
export const GATE_ARTIFACTS = Object.freeze({
  G0: ['brief'],
  G1: ['concepts'],
  G2: ['characters', 'outline'],
  G3: [],
  G4: [],
  G5: ['submission'],
})

/** 阶段需要的累积产物，与技能 _common.py STAGE_ARTIFACTS 一致。 */
const STAGE_ARTIFACTS = {
  S0: ['brief'],
  S1: ['brief', 'concepts'],
  S2: ['brief', 'concepts', 'characters'],
  S3: ['brief', 'concepts', 'characters', 'outline'],
  S4: ['brief', 'concepts', 'characters', 'outline'],
  S5: ['brief', 'concepts', 'characters', 'outline'],
  S6: ['brief', 'concepts', 'characters', 'outline', 'submission'],
}

let paramsCache = null
export async function loadParams() {
  if (!paramsCache) paramsCache = JSON.parse(await readFile(path.join(TEMPLATES_DIR, '10-params.json'), 'utf8'))
  return paramsCache
}

/* ------------------------------------------------------------------ IO */

function projectDir(projectId) {
  if (typeof projectId !== 'string' || !/^p-[a-z0-9]{8}$/.test(projectId)) throw new Error('invalid projectId')
  return path.join(projectsRoot(), projectId)
}

async function atomicWrite(file, text) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, file)
}

async function readText(file, fallback = null) {
  try {
    return (await readFile(file, 'utf8')).replace(/^﻿/, '')
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback
    throw error
  }
}

async function readJson(file, fallback = null) {
  const text = await readText(file)
  return text === null ? fallback : JSON.parse(text)
}

async function snapshot(projectId, relative) {
  const dir = projectDir(projectId)
  const source = path.join(dir, relative)
  const exists = await stat(source).then(() => true).catch(() => false)
  if (!exists) return null
  const base = relative.replace(/[\\/]/g, '__').replace(/\.md$/, '')
  const target = path.join(dir, 'history', `${base}-${Date.now()}-${randomBytes(2).toString('hex')}.md`)
  await mkdir(path.dirname(target), { recursive: true })
  await copyFile(source, target)
  return path.relative(dir, target).split(path.sep).join('/')
}

/* ------------------------------------------------------------------ 统计 */

export function cjkCount(text) {
  return (String(text ?? '').match(CJK_RE) ?? []).length
}

export function sceneFileName(scene) {
  const number = Number(scene)
  if (!Number.isInteger(number) || number < 1 || number > 99) throw new Error('scene must be an integer 1..99')
  return `第${String(number).padStart(2, '0')}场.md`
}

function sceneNumberFromFile(name) {
  const match = /^第0*(\d{1,3})场\.md$/.exec(name)
  return match ? Number(match[1]) : null
}

/* ------------------------------------------------------------------ 创建 */

function renderTemplate(text, context, source) {
  return text.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_match, key) => {
    if (!(key in context)) throw new Error(`${source}: unknown placeholder {{${key}}}`)
    return context[key]
  })
}

function localTimestamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/**
 * 在已创建的橙果项目目录中初始化小说生产结构（等价于技能 init_project.py）。
 * 已存在的产物不会被覆盖。
 */
export async function initNovelProduction({ projectId, title, length, style, perspective }) {
  const params = await loadParams()
  const typeKey = length === 'medium' ? 'medium' : 'short'
  const styleKey = params.styles.includes(style) ? style : 'zhihu'
  const perspectiveKey = params.perspectives.includes(perspective) ? perspective : params.perspective_default
  const config = params[typeKey]
  const target = config.chars_target
  const context = {
    TITLE: title,
    TYPE: typeKey,
    TYPE_LABEL: params.type_labels[typeKey],
    STYLE: styleKey,
    STYLE_LABEL: params.style_labels[styleKey],
    PERSPECTIVE: perspectiveKey,
    PERSPECTIVE_LABEL: params.perspective_labels[perspectiveKey],
    TARGET_CHARS: String(Math.floor((target[0] + target[1]) / 2)),
    TARGET_MIN: String(target[0]),
    TARGET_MAX: String(target[1]),
    CHARS_MIN: String(config.chars_min),
    CHARS_MAX: String(config.chars_max),
    SCENE_MIN: String(config.scene_min),
    SCENE_MAX: String(config.scene_max),
    CHARS_PER_SCENE_MIN: String(config.chars_per_scene[0]),
    CHARS_PER_SCENE_MAX: String(config.chars_per_scene[1]),
    CREATED_AT: localTimestamp(),
  }
  const dir = projectDir(projectId)
  await mkdir(path.join(dir, DRAFT_DIR), { recursive: true })
  for (const [template, target] of TEMPLATE_MAP) {
    const file = path.join(dir, target)
    if (await readText(file) !== null) continue
    const text = await readText(path.join(TEMPLATES_DIR, template))
    if (text === null) throw new Error(`skill template missing: ${template}`)
    await atomicWrite(file, renderTemplate(text, context, template))
  }
  const stateFile = path.join(dir, STATE_FILE)
  if (await readText(stateFile) === null) {
    const state = {
      schema_version: '1.0',
      title,
      type: typeKey,
      style: styleKey,
      target_chars: Number(context.TARGET_CHARS),
      perspective: perspectiveKey,
      stage: 'S0',
      gates: Object.fromEntries(GATE_ORDER.map(gate => [gate, { approved: false, approved_by: '', approved_at: '' }])),
      selected_option_id: '',
      created_at: context.CREATED_AT,
      updated_at: context.CREATED_AT,
      notes: '',
    }
    await atomicWrite(stateFile, `${JSON.stringify(state, null, 2)}\n`)
  }
  return readState(projectId)
}

/* ------------------------------------------------------------------ 状态 */

export async function readState(projectId) {
  const state = await readJson(path.join(projectDir(projectId), STATE_FILE))
  if (!state) throw new Error('novel production is not initialised for this project')
  return state
}

async function writeState(projectId, state) {
  const next = { ...state, updated_at: localTimestamp() }
  await atomicWrite(path.join(projectDir(projectId), STATE_FILE), `${JSON.stringify(next, null, 2)}\n`)
  await touchProject(projectId)
  return next
}

function invalidateFrom(state, gate) {
  const index = GATE_ORDER.indexOf(gate)
  const revoked = []
  const gates = { ...state.gates }
  for (const key of GATE_ORDER.slice(index)) {
    if (gates[key]?.approved) revoked.push(key)
    gates[key] = { approved: false, approved_by: '', approved_at: '' }
  }
  return { state: { ...state, gates }, revoked }
}

/**
 * 模板里由用户确认时才填写的行（技能 00-项目说明：「Agent 起草，用户选定」）。
 * 它们不算 Agent 的未填项；用户在工作台批准门禁时由工作台写入。
 */
const USER_DECISION_LINES = Object.freeze({
  concepts: ['用户选择', '选择理由', '确认日期'],
  outline: ['批准结论', '用户意见', '日期'],
})

function isUserDecisionLine(artifact, line) {
  return (USER_DECISION_LINES[artifact] ?? []).some(label => new RegExp(`^\\s*-\\s+(?:\\*\\*)?${label}(?:\\*\\*)?\\s*[:：]`).test(line))
}

/** 把门禁批准结果写回产物里的用户确认行，保留其余内容不变。 */
function recordUserDecision(artifact, text, values) {
  return String(text).split('\n').map(line => {
    for (const [label, value] of Object.entries(values)) {
      const match = new RegExp(`^(\\s*-\\s+(?:\\*\\*)?${label}(?:\\*\\*)?\\s*[:：]).*$`).exec(line)
      if (match && isUserDecisionLine(artifact, line)) return `${match[1]}${value}`
    }
    return line
  }).join('\n')
}

/** 用户在工作台批准门禁。approvedBy 由工作台填写真实用户标识，Agent 没有这个入口。 */
export async function approveGate({ projectId, gate, approvedBy, selectedOptionId }) {
  if (!GATE_ORDER.includes(gate)) throw new Error('unknown gate')
  const name = String(approvedBy ?? '').trim()
  if (!name) throw new Error('approvedBy is required')
  const state = await readState(projectId)
  const previous = GATE_ORDER[GATE_ORDER.indexOf(gate) - 1]
  if (previous && !state.gates?.[previous]?.approved) throw new Error(`${previous} must be approved before ${gate}`)
  const params = await loadParams()
  for (const artifact of GATE_ARTIFACTS[gate]) {
    const text = await readText(path.join(projectDir(projectId), ARTIFACTS[artifact]))
    if (text === null) throw new Error(`${ARTIFACTS[artifact]} does not exist yet`)
    const open = countPlaceholders(text, params, artifact)
    if (open > 0) throw new Error(`${ARTIFACTS[artifact]} still has ${open} unfilled line(s)`)
  }
  if ((gate === 'G3' || gate === 'G4') && (await listScenes(projectId)).length === 0) throw new Error('no accepted scenes yet')
  let selected = state.selected_option_id
  if (gate === 'G1') {
    const option = String(selectedOptionId ?? '').trim().toUpperCase()
    if (!['A', 'B', 'C'].includes(option)) throw new Error('G1 requires selecting concept A, B or C')
    selected = option
  }
  const today = new Date().toISOString().slice(0, 10)
  const decisions = {
    G1: ['concepts', { 用户选择: selected, 选择理由: `${name}在工作台选定候选 ${selected}`, 确认日期: today }],
    G2: ['outline', { 批准结论: '通过', 用户意见: `${name}在工作台批准`, 日期: today }],
  }
  if (decisions[gate]) {
    const [artifact, values] = decisions[gate]
    const file = path.join(projectDir(projectId), ARTIFACTS[artifact])
    // 只改用户确认行，不快照、不触发失效：这是批准动作本身的记录。
    await atomicWrite(file, recordUserDecision(artifact, await readText(file), values))
  }
  const gates = { ...state.gates, [gate]: { approved: true, approved_by: name.slice(0, 40), approved_at: today } }
  return writeState(projectId, { ...state, gates, selected_option_id: selected })
}

/** 用户撤回门禁：该门禁及后续门禁全部失效。 */
export async function revokeGate({ projectId, gate }) {
  if (!GATE_ORDER.includes(gate)) throw new Error('unknown gate')
  const { state } = invalidateFrom(await readState(projectId), gate)
  return writeState(projectId, state)
}

/** 推进阶段：只能逐级前进，且该阶段之前的全部进入门禁都必须已批准；后退不受限。 */
export async function setStage({ projectId, stage }) {
  if (!STAGE_ORDER.includes(stage)) throw new Error('unknown stage')
  const params = await loadParams()
  const state = await readState(projectId)
  const current = STAGE_ORDER.indexOf(state.stage)
  const target = STAGE_ORDER.indexOf(stage)
  if (target > current + 1) throw new Error(`stage can only advance one step at a time (current ${state.stage})`)
  if (target > current) {
    for (const required of STAGE_ORDER.slice(1, target + 1).map(item => ENTRY_GATES[item]).filter(Boolean)) {
      if (!state.gates?.[required]?.approved) {
        throw new Error(`entering ${stage} requires ${required}（${params.gates[required]}）approved by the user in the workbench`)
      }
    }
  }
  return writeState(projectId, { ...state, stage })
}

/* ------------------------------------------------------------------ 产物 */

/**
 * 阶段与产物的对应：Agent 只能写当前阶段及之前阶段的产物，避免在 G0 前就写概念、在 G2 前就写投稿包。
 * 自检与冷读属于修润阶段，投稿包属于包装阶段。
 */
const ARTIFACT_STAGE = Object.freeze({ brief: 'S0', concepts: 'S1', characters: 'S2', outline: 'S3', selfcheck: 'S5', coldread: 'S5', submission: 'S6' })

/**
 * 模板结构：从技能模板中取出 `## ` 二级标题与 `- **字段**：` 字段名，作为该产物必须保留的骨架。
 * 技能的 check.py 按这些标题与字段解析产物；Agent 改写时丢掉它们会让检查、门禁和下游阶段失效。
 */
const TEMPLATE_FOR_ARTIFACT = Object.fromEntries(TEMPLATE_MAP.map(([template, target]) => [target, template]))
const skeletonCache = new Map()
async function templateSkeleton(artifact) {
  if (skeletonCache.has(artifact)) return skeletonCache.get(artifact)
  const template = TEMPLATE_FOR_ARTIFACT[ARTIFACTS[artifact]]
  const text = template ? await readText(path.join(TEMPLATES_DIR, template)) : null
  const headings = []
  const fields = []
  for (const line of String(text ?? '').split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      const key = heading[1].replace(/[（(].*$/, '').replace(/[：:].*$/, '').replace(/\{\{[^}]+\}\}/g, '').trim()
      if (key && !headings.includes(key)) headings.push(key)
      continue
    }
    const field = /^\s*-\s+\*\*([^*]+)\*\*\s*[:：]/.exec(line)
    if (field && !fields.includes(field[1])) fields.push(field[1])
  }
  const skeleton = { headings, fields }
  skeletonCache.set(artifact, skeleton)
  return skeleton
}

/** 返回产物相对模板缺失的标题与字段；人物卡与概念方案的重复区块只要求出现一次。 */
export async function missingSkeleton(artifact, content) {
  const { headings, fields } = await templateSkeleton(artifact)
  const text = String(content)
  const missingHeadings = headings.filter(heading => !new RegExp(`^##\\s+[^\\n]*${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm').test(text))
  const missingFields = fields.filter(field => !new RegExp(`\\*\\*[^*\\n]*${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').split('/')[0]}[^*\\n]*\\*\\*\\s*[:：]`).test(text))
  return { missingHeadings, missingFields }
}

export async function readArtifact({ projectId, artifact }) {
  const file = ARTIFACTS[artifact]
  if (!file) throw new Error(`artifact must be one of ${Object.keys(ARTIFACTS).join(', ')}`)
  const content = await readText(path.join(projectDir(projectId), file))
  if (content === null) throw new Error(`${file} does not exist`)
  return { artifact, file, content, chars: cjkCount(content) }
}

/**
 * 写阶段产物：结构必须保留模板的标题与字段（只替换「待填写」内容）；
 * 写入前快照旧版，写入后让对应门禁及其后续门禁失效。
 */
export async function saveArtifact({ projectId, artifact, content }) {
  const file = ARTIFACTS[artifact]
  if (!file) throw new Error(`artifact must be one of ${Object.keys(ARTIFACTS).join(', ')}`)
  if (typeof content !== 'string' || !content.trim()) throw new Error('content must be non-empty markdown')
  const current = await readState(projectId)
  if (STAGE_ORDER.indexOf(current.stage) < STAGE_ORDER.indexOf(ARTIFACT_STAGE[artifact])) {
    throw new Error(`${file} belongs to stage ${ARTIFACT_STAGE[artifact]}; the project is at ${current.stage}. Advance with ent_novel_stage_set after the user approves the required gate.`)
  }
  const { missingHeadings, missingFields } = await missingSkeleton(artifact, content)
  if (missingHeadings.length || missingFields.length) {
    const missing = []
    if (missingHeadings.length) missing.push(`缺少小标题「${missingHeadings.join('、')}」`)
    if (missingFields.length) missing.push(`缺少字段「${missingFields.join('、')}」`)
    throw new Error(`${file} ${missing.join('，')}。请先用 ent_novel_artifact_read 读取现有模板，保留小标题和字段名，只替换待填写的内容。`)
  }
  const previous = await readText(path.join(projectDir(projectId), file))
  if (previous === content) return { artifact, file, unchanged: true, revokedGates: [] }
  const historyFile = await snapshot(projectId, file)
  await atomicWrite(path.join(projectDir(projectId), file), content)
  const { state, revoked } = invalidateFrom(await readState(projectId), ARTIFACT_GATE[artifact])
  await writeState(projectId, state)
  const params = await loadParams()
  return { artifact, file, historyFile, revokedGates: revoked, chars: cjkCount(content), unfilledLines: countPlaceholders(content, params, artifact) }
}

/* ------------------------------------------------------------------ 正文 / 候选 */

export async function listScenes(projectId) {
  const dir = path.join(projectDir(projectId), DRAFT_DIR)
  let entries = []
  try { entries = await readdir(dir, { withFileTypes: true }) } catch (error) { if (error?.code !== 'ENOENT') throw error }
  const scenes = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const number = sceneNumberFromFile(entry.name)
    if (number === null) continue
    const text = await readText(path.join(dir, entry.name), '')
    const info = await stat(path.join(dir, entry.name))
    scenes.push({ scene: number, file: `${DRAFT_DIR}/${entry.name}`, chars: cjkCount(text), updatedAt: info.mtime.toISOString() })
  }
  return scenes.sort((a, b) => a.scene - b.scene)
}

export async function readScene({ projectId, scene }) {
  const file = path.join(projectDir(projectId), DRAFT_DIR, sceneFileName(scene))
  const content = await readText(file)
  if (content === null) throw new Error(`scene ${scene} has no formal text yet`)
  return { scene: Number(scene), content, chars: cjkCount(content) }
}

function candidateDir(projectId, candidateId) {
  if (typeof candidateId !== 'string' || !CANDIDATE_RE.test(candidateId)) throw new Error('invalid candidateId')
  return path.join(projectDir(projectId), 'candidates', candidateId)
}

export async function saveSceneCandidate({ projectId, scene, content, note }) {
  const state = await readState(projectId)
  if (STAGE_ORDER.indexOf(state.stage) < STAGE_ORDER.indexOf('S4')) {
    throw new Error(`scene prose starts at S4; the project is at ${state.stage}`)
  }
  if (typeof content !== 'string' || !content.trim()) throw new Error('content must be non-empty markdown')
  const number = Number(scene)
  sceneFileName(number)
  const id = `c-${randomBytes(4).toString('hex')}`
  const dir = candidateDir(projectId, id)
  const meta = {
    schemaVersion: 2,
    id,
    kind: 'scene',
    scene: number,
    status: 'pending',
    note: typeof note === 'string' ? note.slice(0, 500) : '',
    chars: cjkCount(content),
    sha256: createHash('sha256').update(content).digest('hex'),
    createdAt: new Date().toISOString(),
    decidedAt: null,
  }
  await mkdir(dir, { recursive: true })
  await atomicWrite(path.join(dir, 'content.md'), content)
  await atomicWrite(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`)
  await touchProject(projectId)
  return meta
}

export async function listSceneCandidates({ projectId, status } = {}) {
  const base = path.join(projectDir(projectId), 'candidates')
  let entries = []
  try { entries = await readdir(base, { withFileTypes: true }) } catch (error) { if (error?.code !== 'ENOENT') throw error }
  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !CANDIDATE_RE.test(entry.name)) continue
    const meta = await readJson(path.join(base, entry.name, 'meta.json'))
    if (!meta || meta.kind !== 'scene') continue
    if (status && meta.status !== status) continue
    candidates.push(meta)
  }
  return candidates.sort((a, b) => a.scene - b.scene || String(b.createdAt).localeCompare(String(a.createdAt)))
}

export async function readSceneCandidate({ projectId, candidateId }) {
  const dir = candidateDir(projectId, candidateId)
  const meta = await readJson(path.join(dir, 'meta.json'))
  if (!meta || meta.kind !== 'scene') throw new Error('scene candidate not found')
  return { ...meta, content: await readText(path.join(dir, 'content.md'), '') }
}

/** 用户采纳：候选写入 正文/第NN场.md，旧正文先进 history/。只由工作台调用。 */
export async function acceptSceneCandidate({ projectId, candidateId }) {
  const candidate = await readSceneCandidate({ projectId, candidateId })
  if (candidate.status !== 'pending') throw new Error(`candidate is ${candidate.status}, not pending`)
  const relative = `${DRAFT_DIR}/${sceneFileName(candidate.scene)}`
  const historyFile = await snapshot(projectId, relative)
  await atomicWrite(path.join(projectDir(projectId), relative), candidate.content)
  const { content: _content, ...meta } = candidate
  const decided = { ...meta, status: 'accepted', decidedAt: new Date().toISOString() }
  await atomicWrite(path.join(candidateDir(projectId, candidateId), 'meta.json'), `${JSON.stringify(decided, null, 2)}\n`)
  for (const other of await listSceneCandidates({ projectId, status: 'pending' })) {
    if (other.scene !== candidate.scene) continue
    const superseded = { ...other, status: 'superseded', decidedAt: decided.decidedAt }
    await atomicWrite(path.join(candidateDir(projectId, other.id), 'meta.json'), `${JSON.stringify(superseded, null, 2)}\n`)
  }
  // 正文变化后，正文抽检、终稿与投稿包确认失效。
  const { state } = invalidateFrom(await readState(projectId), 'G3')
  await writeState(projectId, state)
  return { candidate: decided, file: relative, historyFile }
}

export async function rejectSceneCandidate({ projectId, candidateId, reason }) {
  const candidate = await readSceneCandidate({ projectId, candidateId })
  if (candidate.status !== 'pending') throw new Error(`candidate is ${candidate.status}, not pending`)
  const { content: _content, ...meta } = candidate
  const decided = { ...meta, status: 'rejected', reason: String(reason ?? '').slice(0, 500), decidedAt: new Date().toISOString() }
  await atomicWrite(path.join(candidateDir(projectId, candidateId), 'meta.json'), `${JSON.stringify(decided, null, 2)}\n`)
  await touchProject(projectId)
  return { candidate: decided }
}

/** 用户在工作台直接改正式正文：旧版快照后写入，正文抽检及之后的确认失效。 */
export async function saveSceneByUser({ projectId, scene, content }) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('content must be non-empty markdown')
  const relative = `${DRAFT_DIR}/${sceneFileName(scene)}`
  const historyFile = await snapshot(projectId, relative)
  await atomicWrite(path.join(projectDir(projectId), relative), content)
  const { state } = invalidateFrom(await readState(projectId), 'G3')
  await writeState(projectId, state)
  return { file: relative, historyFile, chars: cjkCount(content) }
}

/* ------------------------------------------------------------------ 概览 */

export async function novelStatus(projectId) {
  const params = await loadParams()
  const project = await getProject(projectId)
  const state = await readState(projectId)
  const scenes = await listScenes(projectId)
  const pending = await listSceneCandidates({ projectId, status: 'pending' })
  const config = params[state.type] ?? params.short
  const totalChars = scenes.reduce((sum, scene) => sum + scene.chars, 0)
  const stageIndex = STAGE_ORDER.indexOf(state.stage)
  const nextStage = STAGE_ORDER[stageIndex + 1] ?? null
  const nextGate = nextStage ? ENTRY_GATES[nextStage] ?? null : (state.stage === 'S6' ? 'G5' : null)
  const dir = projectDir(projectId)
  const artifacts = {}
  for (const [key, file] of Object.entries(ARTIFACTS)) {
    const text = await readText(path.join(dir, file))
    artifacts[key] = { file, exists: text !== null, placeholders: text === null ? 0 : countPlaceholders(text, params, key), chars: text === null ? 0 : cjkCount(text) }
  }
  const missing = (STAGE_ARTIFACTS[state.stage] ?? []).filter(key => !artifacts[key].exists || artifacts[key].placeholders > 0)
  // 给 Agent 的明确指引：当前该做什么，以及哪些事必须等用户在工作台完成。
  const awaitingGate = nextGate && !state.gates?.[nextGate]?.approved
  const instruction = pending.length > 0
    ? `${pending.length} scene candidate(s) await the user's review in the workbench. Do not rewrite them unless the user asks.`
    : awaitingGate && missing.length === 0
      ? `Stage ${state.stage} work is complete. ${nextGate} (${params.gates[nextGate]}) must now be approved by the user in the workbench. Stop and tell the user what to review.`
      : awaitingGate
        ? `Finish ${missing.map(key => ARTIFACTS[key]).join(', ')} for stage ${state.stage}, then stop for the user to approve ${nextGate} in the workbench.`
        : nextStage
          ? `${nextGate ?? 'The entry gate'} is approved. Call ent_novel_stage_set with stage ${nextStage} before working on ${params.stages[nextStage]}.`
          : 'Stage S6: finish the submission package, then the user approves G5 and exports.'
  return {
    instruction,
    project: { id: project.id, title: project.title, skills: project.skills },
    state,
    labels: {
      stage: params.stages[state.stage],
      type: params.type_labels[state.type],
      style: params.style_labels[state.style],
      perspective: params.perspective_labels[state.perspective],
    },
    targets: {
      charsMin: config.chars_min,
      charsMax: config.chars_max,
      charsTarget: config.chars_target,
      sceneMin: config.scene_min,
      sceneMax: config.scene_max,
      charsPerScene: config.chars_per_scene,
    },
    progress: { scenes: scenes.length, totalChars, pendingCandidates: pending.length },
    scenes,
    pendingCandidates: pending,
    artifacts,
    incompleteArtifacts: missing,
    gateArtifacts: GATE_ARTIFACTS,
    entryGates: ENTRY_GATES,
    gateLabels: params.gates,
    stageLabels: params.stages,
    next: {
      stage: nextStage,
      stageLabel: nextStage ? params.stages[nextStage] : null,
      gate: nextGate,
      gateLabel: nextGate ? params.gates[nextGate] : null,
      gateApproved: nextGate ? Boolean(state.gates?.[nextGate]?.approved) : null,
    },
  }
}

/** 未填项计数：跳过引用说明行和用户确认行（后者在批准门禁时由工作台写入）。 */
function countPlaceholders(text, params, artifact) {
  let count = 0
  const markers = params.placeholder_markers ?? []
  for (const line of String(text).split('\n')) {
    if (/^\s*>/.test(line)) continue
    if (artifact && isUserDecisionLine(artifact, line)) continue
    if (markers.some(marker => line.includes(marker))) count += 1
  }
  return count
}

export async function readHistoryFile({ projectId, file }) {
  const safe = path.basename(String(file ?? ''))
  if (!/^[^/\\]+-\d+-[a-f0-9]{4}\.md$/.test(safe)) throw new Error('invalid history file')
  const content = await readText(path.join(projectDir(projectId), 'history', safe))
  if (content === null) throw new Error('history file not found')
  return { file: safe, content }
}
