/**
 * AI 漫剧项目数据层（P3）。一个漫剧项目 = <root>/<projectId>/：
 *   project.json        橙果项目元数据（type=drama）
 *   drama-state.json    阶段 D0–D4、门禁 G0–G3（只有用户能在工作台批准）
 *   01-故事方案.md、02-剧本.md   阶段产物（Agent 通过业务工具修改）
 *   storyboard.json     单一事实源：人物、场次、镜头、提示词、参考位（见 drama-model.js）
 *   history/            被覆盖前的快照
 *
 * 门禁规则与小说线一致：只有工作台（用户）能批准；改动某门禁审过的内容，该门禁及其后的门禁自动失效。
 */
import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { projectsRoot, touchProject } from './projects.js'
import { PROMPT_FIELDS as PROMPT_TEXT_FIELDS, STORY_FIELDS, checkStoryboard, emptyStoryboard, normaliseShot, normaliseStoryboard, shotId } from './drama-model.js'
import { previewCsvImport, storyboardToCsv } from './drama-csv.js'

/** 提示词阶段（门禁 G3）负责的镜头字段：三条提示词文本加参考资产位。只改它们只让 G3 失效，不动分镜门禁 G2。 */
const PROMPT_FIELDS = Object.freeze([...PROMPT_TEXT_FIELDS, 'reference_slots'])

export const STATE_FILE = 'drama-state.json'
export const STORYBOARD_FILE = 'storyboard.json'
export const STAGE_ORDER = ['D0', 'D1', 'D2', 'D3', 'D4']
export const STAGE_LABELS = Object.freeze({ D0: '故事方案', D1: '剧本', D2: '分镜', D3: '提示词', D4: '交付' })
export const GATE_ORDER = ['G0', 'G1', 'G2', 'G3']
export const GATE_LABELS = Object.freeze({ G0: '故事方案', G1: '剧本', G2: '分镜', G3: '提示词' })
/** 进入某阶段前必须已批准的门禁：D0 故事→G0→D1 剧本→G1→D2 分镜→G2→D3 提示词→G3→D4 交付。 */
export const ENTRY_GATES = Object.freeze({ D1: 'G0', D2: 'G1', D3: 'G2', D4: 'G3' })
export const ARTIFACTS = Object.freeze({ story: '01-故事方案.md', script: '02-剧本.md' })

/* ------------------------------------------------------------------ IO */

function projectDir(projectId) {
  if (typeof projectId !== 'string' || !/^p-[a-z0-9]{8}$/.test(projectId)) throw new Error('invalid projectId')
  return path.join(projectsRoot(), projectId)
}

async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, content, 'utf8')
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
  const content = await readText(file)
  return content === null ? fallback : JSON.parse(content)
}

const writeJson = (file, value) => atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`)

/** 覆盖前把旧文件复制到 history/，返回快照的相对路径（文件不存在返回 null）。 */
async function snapshot(projectId, relative) {
  const dir = projectDir(projectId)
  const source = path.join(dir, relative)
  if (!(await stat(source).then(() => true, () => false))) return null
  const { name, ext } = path.parse(relative)
  const target = path.join(dir, 'history', `${name}-${Date.now()}-${randomBytes(2).toString('hex')}${ext}`)
  await mkdir(path.dirname(target), { recursive: true })
  await copyFile(source, target)
  return path.relative(dir, target).split(path.sep).join('/')
}

function localTimestamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/* [section: templates] */

const PLACEHOLDER = '待填写'
const countPlaceholders = content => String(content).split('\n').filter(line => line.includes(PLACEHOLDER)).length

function renderArtifact(artifact, title) {
  if (artifact === 'story') {
    return `# ${title}：故事方案

## 题材与受众

- **题材**：${PLACEHOLDER}
- **受众**：${PLACEHOLDER}

## 人物与关系

- **主角**：${PLACEHOLDER}
- **对手**：${PLACEHOLDER}

## 冲突与反击

- **核心伤害**：${PLACEHOLDER}
- **反击与兑现**：${PLACEHOLDER}

## 本集钩子

- **集尾悬念**：${PLACEHOLDER}
`
  }
  return `# ${title}：剧本

## 场次与正文

- **剧本正文**：${PLACEHOLDER}
`
}

/* ------------------------------------------------------------------ 创建与状态 */

/** 在已创建的橙果项目目录中初始化漫剧生产结构；已存在的文件不会被覆盖。 */
export async function initDramaProduction({ projectId, title, episodeTitle, targetSeconds }) {
  const dir = projectDir(projectId)
  await mkdir(dir, { recursive: true })
  for (const [artifact, file] of Object.entries(ARTIFACTS)) {
    if (await readText(path.join(dir, file)) === null) await atomicWrite(path.join(dir, file), renderArtifact(artifact, title))
  }
  if (await readText(path.join(dir, STORYBOARD_FILE)) === null) {
    const doc = emptyStoryboard({ title: episodeTitle || title })
    if (targetSeconds >= 30 && targetSeconds <= 120) doc.episode.target_seconds = Math.round(targetSeconds)
    await writeJson(path.join(dir, STORYBOARD_FILE), doc)
  }
  if (await readText(path.join(dir, STATE_FILE)) === null) {
    const now = localTimestamp()
    await writeJson(path.join(dir, STATE_FILE), {
      schema_version: '1.0',
      title,
      stage: 'D0',
      gates: Object.fromEntries(GATE_ORDER.map(gate => [gate, { approved: false, approved_by: '', approved_at: '' }])),
      created_at: now,
      updated_at: now,
      notes: '',
    })
  }
  return readState(projectId)
}

export async function readState(projectId) {
  const state = await readJson(path.join(projectDir(projectId), STATE_FILE))
  if (!state) throw new Error('drama production is not initialised for this project')
  return state
}

async function writeState(projectId, state) {
  const next = { ...state, updated_at: localTimestamp() }
  await writeJson(path.join(projectDir(projectId), STATE_FILE), next)
  await touchProject(projectId)
  return next
}

/** 该门禁及其后全部门禁失效；返回新状态与实际被撤销的门禁。 */
export function invalidateFrom(state, gate) {
  const revoked = []
  const gates = { ...state.gates }
  for (const key of GATE_ORDER.slice(GATE_ORDER.indexOf(gate))) {
    if (gates[key]?.approved) revoked.push(key)
    gates[key] = { approved: false, approved_by: '', approved_at: '' }
  }
  return { state: { ...state, gates }, revoked }
}

/* ------------------------------------------------------------------ 门禁与阶段 */

/** 批准前的确定性前置：产物没有未填项；分镜检查无错误；提示词门禁还要求每镜提示词齐全。 */
async function assertGateReady(projectId, gate) {
  const dir = projectDir(projectId)
  const artifact = { G0: 'story', G1: 'script' }[gate]
  if (artifact) {
    const content = await readText(path.join(dir, ARTIFACTS[artifact]))
    if (content === null) throw new Error(`${ARTIFACTS[artifact]} does not exist yet`)
    const open = countPlaceholders(content)
    if (open > 0) throw new Error(`${ARTIFACTS[artifact]} still has ${open} unfilled line(s)`)
    return
  }
  const doc = normaliseStoryboard(await readJson(path.join(dir, STORYBOARD_FILE), {}))
  if (doc.shots.length === 0) throw new Error('storyboard has no shots yet')
  const report = checkStoryboard(doc, { requirePrompts: gate === 'G3' })
  if (!report.ok) throw new Error(`storyboard check found ${report.errors} error(s); fix them before approving ${gate}`)
}

/** 用户在工作台批准门禁。approvedBy 由工作台填写真实账户名，Agent 没有这个入口。 */
export async function approveGate({ projectId, gate, approvedBy }) {
  if (!GATE_ORDER.includes(gate)) throw new Error('unknown gate')
  const name = String(approvedBy ?? '').trim()
  if (!name) throw new Error('approvedBy is required')
  const state = await readState(projectId)
  const previous = GATE_ORDER[GATE_ORDER.indexOf(gate) - 1]
  if (previous && !state.gates?.[previous]?.approved) throw new Error(`${previous} must be approved before ${gate}`)
  await assertGateReady(projectId, gate)
  const gates = { ...state.gates, [gate]: { approved: true, approved_by: name.slice(0, 40), approved_at: new Date().toISOString().slice(0, 10) } }
  return writeState(projectId, { ...state, gates })
}

/** 用户撤回门禁：该门禁及后续门禁全部失效。 */
export async function revokeGate({ projectId, gate }) {
  if (!GATE_ORDER.includes(gate)) throw new Error('unknown gate')
  return writeState(projectId, invalidateFrom(await readState(projectId), gate).state)
}

/** 推进阶段：只能逐级前进且进入门禁已批准；后退不受限。 */
export async function setStage({ projectId, stage }) {
  if (!STAGE_ORDER.includes(stage)) throw new Error('unknown stage')
  const state = await readState(projectId)
  const current = STAGE_ORDER.indexOf(state.stage)
  const target = STAGE_ORDER.indexOf(stage)
  if (target > current + 1) throw new Error(`stage can only advance one step at a time (current ${state.stage})`)
  if (target > current) {
    const required = ENTRY_GATES[stage]
    if (required && !state.gates?.[required]?.approved) throw new Error(`entering ${stage} requires ${required}（${GATE_LABELS[required]}）approved by the user in the workbench`)
  }
  return writeState(projectId, { ...state, stage })
}

/* ------------------------------------------------------------------ 产物 */

const CJK_RE = /[㐀-䶿一-鿿]/g
export const cjkCount = content => (String(content ?? '').match(CJK_RE) ?? []).length

/** 产物属于哪个阶段、改动它会让哪个门禁失效。 */
const ARTIFACT_STAGE = Object.freeze({ story: 'D0', script: 'D1' })
const ARTIFACT_GATE = Object.freeze({ story: 'G0', script: 'G1' })

/** 模板骨架：必须保留的「## 」标题与「- **字段**：」行，Agent 只能替换待填写的值。 */
function skeleton(artifact) {
  const headings = []
  const fields = []
  for (const line of renderArtifact(artifact, '模板').split('\n')) {
    if (line.startsWith('## ')) headings.push(line.slice(3).trim())
    const field = /^\s*-\s+\*\*([^*]+)\*\*/.exec(line)
    if (field) fields.push(field[1])
  }
  return { headings, fields }
}

/** 返回产物相对模板缺失的标题与字段。 */
export function missingSkeleton(artifact, content) {
  const { headings, fields } = skeleton(artifact)
  const body = String(content)
  const headingLines = body.split('\n').filter(line => line.startsWith('## '))
  return {
    missingHeadings: headings.filter(heading => !headingLines.some(line => line.includes(heading))),
    missingFields: fields.filter(field => !body.includes(`**${field}**`)),
  }
}

export async function readArtifact({ projectId, artifact }) {
  const file = ARTIFACTS[artifact]
  if (!file) throw new Error(`artifact must be one of ${Object.keys(ARTIFACTS).join(', ')}`)
  const content = await readText(path.join(projectDir(projectId), file))
  if (content === null) throw new Error(`${file} does not exist`)
  return { artifact, file, content, chars: cjkCount(content), unfilledLines: countPlaceholders(content) }
}

/**
 * 写阶段产物：只能写当前阶段及之前阶段的产物；必须保留模板标题与字段；
 * 写入前快照旧版，写入后让对应门禁及其后续门禁失效。
 */
export async function saveArtifact({ projectId, artifact, content }) {
  const file = ARTIFACTS[artifact]
  if (!file) throw new Error(`artifact must be one of ${Object.keys(ARTIFACTS).join(', ')}`)
  if (typeof content !== 'string' || !content.trim()) throw new Error('content must be non-empty markdown')
  const state = await readState(projectId)
  if (STAGE_ORDER.indexOf(state.stage) < STAGE_ORDER.indexOf(ARTIFACT_STAGE[artifact])) {
    throw new Error(`${file} belongs to stage ${ARTIFACT_STAGE[artifact]}; the project is at ${state.stage}. Advance with ent_drama_stage_set after the user approves the required gate.`)
  }
  const { missingHeadings, missingFields } = missingSkeleton(artifact, content)
  if (missingHeadings.length || missingFields.length) {
    throw new Error(`${file} must keep the template structure. Call ent_drama_artifact_read, keep every "## " heading and "- **字段**：" line, and only replace the 待填写 values. Missing headings: ${missingHeadings.join('、') || 'none'}; missing fields: ${missingFields.join('、') || 'none'}`)
  }
  const target = path.join(projectDir(projectId), file)
  if ((await readText(target)) === content) return { artifact, file, unchanged: true, revokedGates: [] }
  const historyFile = await snapshot(projectId, file)
  await atomicWrite(target, content)
  const { state: next, revoked } = invalidateFrom(await readState(projectId), ARTIFACT_GATE[artifact])
  await writeState(projectId, next)
  return { artifact, file, historyFile, revokedGates: revoked, chars: cjkCount(content), unfilledLines: countPlaceholders(content) }
}

/* ------------------------------------------------------------------ 分镜（storyboard.json） */

/** Agent 与工作台可改的镜头字段；镜号、镜序、场次不在其中（镜号由系统按镜序统一生成）。 */
const SHOT_EDITABLE = Object.freeze([...STORY_FIELDS, ...PROMPT_FIELDS, 'duration_seconds', 'characters', 'reference_slots'])

export async function readStoryboard(projectId) {
  return normaliseStoryboard(await readJson(path.join(projectDir(projectId), STORYBOARD_FILE), {}))
}

/** 重排镜序与镜号（整集连续，换场不归零）。 */
function renumber(doc) {
  doc.shots.forEach((shot, index) => { shot.order = index + 1; shot.id = shotId(shot.scene_id, index + 1) })
}

async function assertStage(projectId, minimum, what) {
  const { stage } = await readState(projectId)
  if (STAGE_ORDER.indexOf(stage) < STAGE_ORDER.indexOf(minimum)) {
    throw new Error(`${what} belongs to stage ${minimum}; the project is at ${stage}. Advance with ent_drama_stage_set after the user approves the required gate.`)
  }
}

function assertFields(fields) {
  const keys = fields && typeof fields === 'object' ? Object.keys(fields) : []
  const unknown = keys.filter(key => !SHOT_EDITABLE.includes(key))
  if (unknown.length) throw new Error(`unknown shot field(s): ${unknown.join(', ')}; editable: ${SHOT_EDITABLE.join(', ')}`)
  return keys
}

/** 写 storyboard.json：先快照旧版，再让门禁（及其后续门禁）失效。 */
export async function writeStoryboard(projectId, doc, gate) {
  const historyFile = await snapshot(projectId, STORYBOARD_FILE)
  await writeJson(path.join(projectDir(projectId), STORYBOARD_FILE), doc)
  const { state, revoked } = invalidateFrom(await readState(projectId), gate)
  await writeState(projectId, state)
  return { historyFile, revokedGates: revoked }
}

const shotIssues = (doc, id) => checkStoryboard(doc).issues.filter(item => item.shot === id).map(item => `${item.severity}: ${item.message}`)

/* ------------------------------------------------------------------ 素材与云端技能的写入口 */

export const SOURCE_FILE = 'source.md'

export async function readSource(projectId) {
  const content = await readText(path.join(projectDir(projectId), SOURCE_FILE))
  return { exists: content !== null, content: content ?? '', chars: cjkCount(content) }
}

/** 用户在工作台导入故事或小说素材；Agent 没有写入口，云端技能执行时由桌面端读取。 */
export async function saveSource({ projectId, content }) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('content must be non-empty text')
  if (content.length > 150000) throw new Error('素材超过 15 万字符，请分段导入')
  const historyFile = await snapshot(projectId, SOURCE_FILE)
  await atomicWrite(path.join(projectDir(projectId), SOURCE_FILE), content)
  await touchProject(projectId)
  return { file: SOURCE_FILE, chars: cjkCount(content), historyFile }
}

/**
 * 云端分镜技能的写入口（D2 初次生成）：整体替换人物表、场次表和全部镜头。
 * 人物 id、场次 id 与镜号都由系统统一生成；镜头里按旧 id 或名字引用的人物、场次会被映射过去。
 * 提示词与参考位不在这一步生成（D3 再写）。
 */
export async function replaceStoryboard({ projectId, characters, scenes, shots }) {
  await assertStage(projectId, 'D2', 'the storyboard')
  const current = await readStoryboard(projectId)
  const rows = value => (Array.isArray(value) ? value : [])
  const two = value => String(value).padStart(2, '0')
  const people = new Map()
  const cast = rows(characters).map((item, index) => {
    const id = `C${two(index + 1)}`
    for (const key of [item?.id, item?.name]) if (typeof key === 'string' && key.trim()) people.set(key.trim(), id)
    return { id, name: item?.name, description: item?.description, ref_assets: [] }
  })
  const places = new Map()
  const stages = rows(scenes).map((item, index) => {
    const id = `${current.episode.id}-S${two(index + 1)}`
    if (typeof item?.id === 'string' && item.id.trim()) places.set(item.id.trim(), id)
    return { id, order: index + 1, title: item?.title, location: item?.location, summary: item?.summary }
  })
  const rank = new Map(stages.map((item, index) => [item.id, index]))
  const built = rows(shots).map(raw => ({
    ...raw,
    scene_id: places.get(String(raw?.scene_id ?? '').trim()) ?? '',
    characters: rows(raw?.characters).map(ref => people.get(String(ref).trim()) ?? String(ref)),
    image_prompt: '', negative_prompt: '', video_prompt: '', reference_slots: [],
  }))
  built.sort((a, b) => (rank.get(a.scene_id) ?? 1e9) - (rank.get(b.scene_id) ?? 1e9))
  const next = normaliseStoryboard({ ...current, characters: cast, scenes: stages, shots: built })
  renumber(next)
  const written = await writeStoryboard(projectId, next, 'G2')
  const report = checkStoryboard(next)
  return {
    characters: next.characters.length, scenes: next.scenes.length, shots: next.shots.length, totalSeconds: report.totalSeconds, ...written,
    check: { ok: report.ok, errors: report.errors, warnings: report.warnings, issues: report.issues.filter(item => item.severity === 'error').slice(0, 10) },
  }
}

/** 云端提示词技能的写入口：一次写入多镜的三条提示词（只写已有镜头、只写提示词字段），整批只留一份历史快照。 */
export async function applyPrompts({ projectId, items }) {
  await assertStage(projectId, 'D3', 'shot prompts')
  const doc = await readStoryboard(projectId)
  const byId = new Map(doc.shots.map(shot => [shot.id, shot]))
  const applied = []
  const unknown = []
  for (const item of Array.isArray(items) ? items : []) {
    const shot = byId.get(String(item?.id ?? '').trim())
    if (!shot) { unknown.push(String(item?.id ?? '')); continue }
    let touched = false
    for (const field of PROMPT_TEXT_FIELDS) {
      const value = typeof item[field] === 'string' ? item[field].trim() : ''
      if (value && value !== shot[field]) { shot[field] = value; touched = true }
    }
    if (touched) applied.push(shot.id)
  }
  if (applied.length === 0) return { applied, unknown, revokedGates: [] }
  return { applied, unknown, ...(await writeStoryboard(projectId, doc, 'G3')) }
}

/** 整体替换人物表和/或场次表（不动镜头）；返回检查中的错误，便于立刻修引用。 */
export async function saveCast({ projectId, characters, scenes }) {
  await assertStage(projectId, 'D2', 'characters and scenes')
  if (characters === undefined && scenes === undefined) throw new Error('pass characters and/or scenes')
  const doc = await readStoryboard(projectId)
  const next = normaliseStoryboard({ ...doc, characters: characters ?? doc.characters, scenes: scenes ?? doc.scenes })
  const written = await writeStoryboard(projectId, next, 'G2')
  const report = checkStoryboard(next)
  return { characters: next.characters.length, scenes: next.scenes.length, ...written, check: { ok: report.ok, errors: report.errors, issues: report.issues.filter(item => item.severity === 'error').slice(0, 10) } }
}

/** 只改一个镜头的指定字段，其余镜头原样保留。只改提示词不会让分镜门禁失效。 */
export async function updateShot({ projectId, shot: id, fields }) {
  const keys = assertFields(fields)
  if (keys.length === 0) throw new Error('fields must not be empty')
  const doc = await readStoryboard(projectId)
  const index = doc.shots.findIndex(item => item.id === id)
  if (index < 0) throw new Error(`shot ${id} not found`)
  const before = doc.shots[index]
  const merged = normaliseShot({ ...before, ...fields })
  const changed = keys.filter(key => JSON.stringify(merged[key]) !== JSON.stringify(before[key]))
  if (changed.length === 0) return { shot: id, unchanged: true, revokedGates: [] }
  const promptOnly = changed.every(key => PROMPT_FIELDS.includes(key))
  await assertStage(projectId, promptOnly ? 'D3' : 'D2', promptOnly ? 'shot prompts' : 'shot content')
  doc.shots[index] = merged
  const written = await writeStoryboard(projectId, doc, promptOnly ? 'G3' : 'G2')
  return { shot: id, changed, ...written, issues: shotIssues(doc, id) }
}

/** 在某场次内新增一个镜头（默认放在该场最后，也可用 after 指定），随后统一重排镜号。 */
export async function addShot({ projectId, scene, after, fields = {} }) {
  assertFields(fields)
  await assertStage(projectId, 'D2', 'shot content')
  const doc = await readStoryboard(projectId)
  const target = doc.scenes.find(item => item.id === scene)
  if (!target) throw new Error(`scene ${scene} not found; add it with ent_drama_cast_save first`)
  let at
  if (after) {
    at = doc.shots.findIndex(item => item.id === after) + 1
    if (at === 0) throw new Error(`shot ${after} not found`)
    if (doc.shots[at - 1].scene_id !== scene) throw new Error('after must be a shot of the same scene')
  } else {
    const last = doc.shots.map(item => item.scene_id).lastIndexOf(scene)
    at = last >= 0 ? last + 1 : doc.shots.filter(item => (doc.scenes.find(s => s.id === item.scene_id)?.order ?? 0) < target.order).length
  }
  doc.shots.splice(at, 0, normaliseShot({ ...fields, scene_id: scene }))
  renumber(doc)
  const id = doc.shots[at].id
  const written = await writeStoryboard(projectId, doc, 'G2')
  return { shot: id, shots: doc.shots.length, note: 'later shots were renumbered', ...written, issues: shotIssues(doc, id) }
}

export async function deleteShot({ projectId, shot: id }) {
  await assertStage(projectId, 'D2', 'shot content')
  const doc = await readStoryboard(projectId)
  const index = doc.shots.findIndex(item => item.id === id)
  if (index < 0) throw new Error(`shot ${id} not found`)
  doc.shots.splice(index, 1)
  renumber(doc)
  const written = await writeStoryboard(projectId, doc, 'G2')
  return { deleted: id, shots: doc.shots.length, note: 'later shots were renumbered', ...written }
}

/* ------------------------------------------------------------------ CSV 导入导出 */

const withoutNext = ({ next: _next, ...rest }) => rest

/** 导出分镜表 CSV 到项目 exports/（UTF-8 BOM，表格软件可直接打开）。JSON 仍是唯一事实源。 */
export async function exportStoryboardCsv(projectId) {
  const doc = await readStoryboard(projectId)
  await atomicWrite(path.join(projectDir(projectId), 'exports', 'storyboard.csv'), storyboardToCsv(doc))
  return { file: 'exports/storyboard.csv', shots: doc.shots.length }
}

/** 第一步 preview：解析 CSV、列出改动并校验改后的整份分镜，不写盘。返回的 hash 在 apply 时带回。 */
export async function previewStoryboardCsv({ projectId, csv }) {
  if (typeof csv !== 'string' || !csv.trim()) throw new Error('csv must be non-empty text')
  return withoutNext(previewCsvImport(await readStoryboard(projectId), csv))
}

/** 第三步 apply：必须带回 preview 的 hash 且校验通过；写入的就是预览过的那一份。 */
export async function applyStoryboardCsv({ projectId, csv, hash }) {
  if (typeof csv !== 'string' || !csv.trim()) throw new Error('csv must be non-empty text')
  const preview = previewCsvImport(await readStoryboard(projectId), csv)
  if (preview.hash !== hash) throw new Error('hash does not match this CSV; call preview again and apply the same text')
  if (!preview.ok) {
    const reasons = [...preview.errors, ...(preview.check?.issues ?? []).filter(item => item.severity === 'error').map(item => item.message)]
    throw new Error(`import blocked: ${reasons.slice(0, 5).join('; ') || 'validation failed'}`)
  }
  if (preview.changes.length === 0) return { unchanged: true, revokedGates: [] }
  const promptOnly = preview.changes.every(item => PROMPT_FIELDS.includes(item.field))
  await assertStage(projectId, promptOnly ? 'D3' : 'D2', promptOnly ? 'shot prompts' : 'shot content')
  const written = await writeStoryboard(projectId, preview.next, promptOnly ? 'G3' : 'G2')
  return { applied: preview.changes.length, changedShots: preview.changedShots, ...written }
}

/* ------------------------------------------------------------------ 检查与状态 */

/** 确定性检查：镜序、镜号、时长、人物与场次引用、缺失提示词。通过不代表画面好看。 */
export async function checkDrama({ projectId, requirePrompts = false }) {
  const report = checkStoryboard(await readStoryboard(projectId), { requirePrompts })
  return { ...report, issues: report.issues.slice(0, 60), truncated: report.issues.length > 60 }
}

/** 一个镜头的完整内容与它自身的检查结果：Agent 按镜修改前先读，工作台镜头详情也用它。 */
export async function readShot({ projectId, shot: id }) {
  const doc = await readStoryboard(projectId)
  const shot = doc.shots.find(item => item.id === id)
  if (!shot) throw new Error(`shot ${id} not found`)
  return { shot, scene: doc.scenes.find(item => item.id === shot.scene_id) ?? null, issues: shotIssues(doc, id) }
}

export async function dramaStatus(projectId) {
  const state = await readState(projectId)
  const doc = await readStoryboard(projectId)
  const report = checkStoryboard(doc)
  const artifacts = {}
  for (const [key, file] of Object.entries(ARTIFACTS)) {
    const content = await readText(path.join(projectDir(projectId), file))
    artifacts[key] = { file, exists: content !== null, chars: cjkCount(content), unfilledLines: content === null ? null : countPlaceholders(content) }
  }
  const row = shot => ({
    id: shot.id, order: shot.order, duration_seconds: shot.duration_seconds, characters: shot.characters,
    has_image_prompt: Boolean(shot.image_prompt), has_negative_prompt: Boolean(shot.negative_prompt), has_video_prompt: Boolean(shot.video_prompt), slots: shot.reference_slots.length,
  })
  const sceneIds = new Set(doc.scenes.map(scene => scene.id))
  const scenes = doc.scenes.map(scene => ({ ...scene, shots: doc.shots.filter(shot => shot.scene_id === scene.id).map(row) }))
  const nextStage = STAGE_ORDER[STAGE_ORDER.indexOf(state.stage) + 1] ?? null
  const nextGate = nextStage ? ENTRY_GATES[nextStage] : null
  return {
    state,
    labels: { stage: STAGE_LABELS[state.stage], gates: GATE_LABELS },
    artifacts,
    source: await readSource(projectId).then(({ exists, chars }) => ({ exists, chars })),
    storyboard: {
      episode: doc.episode, characters: doc.characters.length, scenes: doc.scenes.length, shots: doc.shots.length,
      totalSeconds: report.totalSeconds, errors: report.errors, warnings: report.warnings,
      prompts: { image: doc.shots.filter(shot => shot.image_prompt).length, negative: doc.shots.filter(shot => shot.negative_prompt).length, video: doc.shots.filter(shot => shot.video_prompt).length },
    },
    scenes,
    unassignedShots: doc.shots.filter(shot => !sceneIds.has(shot.scene_id)).map(row),
    next: { stage: nextStage, gate: nextGate, gateApproved: nextGate ? Boolean(state.gates?.[nextGate]?.approved) : null },
  }
}
