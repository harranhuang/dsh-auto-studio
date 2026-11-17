/**
 * 小说确定性检查（P1）：官方小说技能 tokence-webnovel 中 check.py 与 stats.py 的 Node 实现。
 *
 * 判据只来自技能的 templates/10-params.json；本文件不维护第二套数字。
 * 检查只报告结构、字数与一致性问题，不评价作品质量，也不打分。
 */
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

import { projectsRoot } from './projects.js'
import { DRAFT_DIR, ENTRY_GATES, STAGE_ORDER, cjkCount, loadParams, readState } from './novel.js'

const BRIEF_FIELDS = ['标题', '类型', '体量', '风格', '视角', '目标读者', '一句话种子', '情绪类型', '成功标准', '禁区', '参考范文']
const CONCEPT_FIELDS = ['一句话故事', '主角困境', '核心冲突', '叙事框架', '核心梗', '开篇钩子', '情绪曲线', '卖点', '风险']
const SUBMISSION_SECTIONS = ['标题候选', '导语', '一句话梗概', '人物小传', '起承转合', '分章大纲', '标签关键词']
const PLACEHOLDER_FILES = ['01-立项单.md', '02-概念方案.md', '03-人物卡.md', '04-大纲.md', '07-投稿包.md']
const STAGE_FILES = {
  S0: ['01-立项单.md'],
  S1: ['01-立项单.md', '02-概念方案.md'],
  S2: ['01-立项单.md', '02-概念方案.md', '03-人物卡.md'],
  S3: ['01-立项单.md', '02-概念方案.md', '03-人物卡.md', '04-大纲.md'],
  S4: ['01-立项单.md', '02-概念方案.md', '03-人物卡.md', '04-大纲.md'],
  S5: ['01-立项单.md', '02-概念方案.md', '03-人物卡.md', '04-大纲.md'],
  S6: ['01-立项单.md', '02-概念方案.md', '03-人物卡.md', '04-大纲.md', '07-投稿包.md'],
}
const META_LINE_RE = /^\s*(?:[-*]\s*)?(场次ID|字数目标|字数|目标|冲突|信息增量|情绪值|结尾钩子|出场人物|连续性提醒)\s*[:：]/
/** 由用户在门禁批准时填写的行，以及负责写入它们的门禁（与 lib/novel.js 的 USER_DECISION_LINES 对应）。 */
const USER_DECISION_RE = /^\s*-\s+(?:\*\*)?(用户选择|选择理由|确认日期|批准结论|用户意见|日期)(?:\*\*)?\s*[:：]/
const USER_DECISION_GATE = { '02-概念方案.md': 'G1', '04-大纲.md': 'G2' }
const SCENE_HEADING_RE = /^#{1,6}\s*(?:第)?0*(\d{1,3})\s*(?:场|章)?(?:\s*[：:、.\-—]?\s*(.*))?$/
const PLACEHOLDER_PATTERNS = [
  ['{{...}}', /\{\{[^}\n]{1,60}\}\}/],
  ['TODO', /TODO/i],
  ['待填写', /待填写/],
  ['待补充', /待补充/],
  ['示例占位', /示例占位/],
  ['XXX', /X{3,}/],
]
const AI_WORDS = ['仿佛', '似乎', '不禁', '不由自主', '五味杂陈', '百感交集', '嘴角勾起', '勾起嘴角', '眼神深邃', '目光深邃', '深吸一口气', '心头一暖', '心如刀绞', '如遭雷击', '恍然大悟', '意味深长', '空气仿佛凝固', '时间仿佛静止', '不易察觉', '微不可察', '几不可闻', '难以言喻', '无以言表', '复杂的神色', '闪过一丝', '眼眸深处', '缓缓地', '微微地', '轻轻地', '默默地', '静静地', '暗暗地', '悄悄地', '不由得', '只觉', '这一刻', '那一刻', '与此同时', '总而言之', '无论如何', '熠熠生辉', '汹涌', '氤氲', '喉头一紧', '指尖泛白']
const AI_PATTERNS = [
  ['不是…而是', /不是[^。！？\n]{0,16}而是/g],
  ['仿佛…一般', /仿佛[^。！？\n]{0,24}一般/g],
  ['似乎…似的', /似乎[^。！？\n]{0,24}似的/g],
  ['像…一样', /像[^。！？\n]{0,20}一样/g],
  ['先是…然后…最后', /先是[^。！？\n]{0,30}然后[^。！？\n]{0,30}最后/g],
]
const QUOTE_PATTERNS = [/“([^”]*)”/g, /「([^」]*)」/g, /『([^』]*)』/g, /"([^"]*)"/g]

/* ------------------------------------------------------------------ 文本工具 */

async function readText(file) {
  try { return (await readFile(file, 'utf8')).replace(/^﻿/, '') } catch (error) { if (error?.code === 'ENOENT') return null; throw error }
}

function extractSection(text, keyword) {
  const lines = String(text).split('\n')
  for (let index = 0; index < lines.length; index++) {
    const stripped = lines[index].trimStart()
    if (!stripped.startsWith('#') || !stripped.includes(keyword)) continue
    const level = stripped.length - stripped.replace(/^#+/, '').length
    const buffer = []
    for (const later of lines.slice(index + 1)) {
      const laterStripped = later.trimStart()
      if (laterStripped.startsWith('#')) {
        const laterLevel = laterStripped.length - laterStripped.replace(/^#+/, '').length
        if (laterLevel <= level) break
      }
      buffer.push(later)
    }
    return buffer.join('\n')
  }
  return ''
}

function tableRows(section) {
  const rows = []
  for (const line of String(section).split('\n')) {
    const stripped = line.trim()
    if (!stripped.startsWith('|')) continue
    const cells = stripped.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
    if (!cells.some(Boolean)) continue
    if (cells.filter(Boolean).every(cell => /^:?-{2,}:?$/.test(cell))) continue
    rows.push(cells)
  }
  return rows
}

function hasField(text, field, allowHeading = true) {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (new RegExp(`\\*\\*[^*\\n]*${escaped}[^*\\n]*\\*\\*\\s*[:：]`).test(text)) return true
  if (allowHeading) return String(text).split('\n').some(line => line.trim().startsWith('#') && line.includes(field))
  return false
}

function fieldValue(text, field) {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`\\*\\*${escaped}\\*\\*\\s*[:：]\\s*(.+)`).exec(text)
  return match ? match[1].trim() : ''
}

function parseSceneId(cell) {
  const text = String(cell).trim()
  const match = /[Ss](\d{1,3})/.exec(text) ?? /第?\s*0*(\d{1,3})\s*场?/.exec(text)
  return match ? Number(match[1]) : null
}

function parseIntCell(value) {
  const text = String(value ?? '').trim()
  const numbers = (text.match(/\d+/g) ?? []).map(Number)
  if (numbers.length === 0) return null
  if (numbers.length >= 2 && /[-–~至]/.test(text)) return Math.floor((numbers[0] + numbers[1]) / 2)
  return numbers[0]
}

function scanPlaceholders(text) {
  const hits = []
  String(text).split('\n').forEach((line, index) => {
    for (const [marker, pattern] of PLACEHOLDER_PATTERNS) {
      if (pattern.test(line)) { hits.push({ marker, line: index + 1, text: line.trim().slice(0, 120) }); break }
    }
  })
  return hits
}

function stripSceneHeading(text) {
  const lines = String(text).split('\n')
  while (lines.length && !lines[0].trim()) lines.shift()
  if (lines.length && SCENE_HEADING_RE.test(lines[0].trim())) lines.shift()
  return lines.join('\n').trim()
}

function firstPersonStats(text) {
  const wo = (text.match(/我/g) ?? []).length
  const third = (text.match(/他|她|TA|ta|祂/g) ?? []).length
  let lineStartThird = 0
  for (const line of text.split('\n')) {
    const stripped = line.trim().replace(/^[　 ]+/, '')
    if (!stripped || /^[#“「『"]/.test(stripped)) continue
    if (/^(他|她|TA|ta|祂)/.test(stripped)) lineStartThird += 1
  }
  const denominator = wo + third
  return { wo, third, ratio: denominator ? Number((wo / denominator).toFixed(4)) : 0, lineStartThird }
}

/** 文本画像：等价于技能 stats.py 的 analyze_text 主要字段，只描述，不判好坏。 */
export function analyzeText(text) {
  const total = cjkCount(text)
  const paragraphs = String(text).split(/\n\s*\n/).map(item => item.trim()).filter(Boolean)
  const sentences = String(text).split(/[。！？!?…]+/).map(item => item.trim()).filter(Boolean)
  let dialogue = 0
  for (const pattern of QUOTE_PATTERNS) for (const match of String(text).matchAll(pattern)) dialogue += cjkCount(match[1])
  const person = firstPersonStats(String(text))
  const counter = new Map()
  for (const run of String(text).match(/[一-鿿]+/g) ?? []) {
    for (let index = 0; index + 4 <= run.length; index++) {
      const gram = run.slice(index, index + 4)
      counter.set(gram, (counter.get(gram) ?? 0) + 1)
    }
  }
  const repeats = [...counter].filter(([gram, count]) => count >= 2 && new Set(gram).size > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([gram, count]) => ({ gram, count }))
  const aiHits = []
  for (const word of AI_WORDS) {
    const count = String(text).split(word).length - 1
    if (count) aiHits.push({ item: word, count })
  }
  for (const [label, pattern] of AI_PATTERNS) {
    const count = (String(text).match(pattern) ?? []).length
    if (count) aiHits.push({ item: label, count })
  }
  const paragraphLengths = paragraphs.map(cjkCount)
  const sentenceLengths = sentences.map(cjkCount)
  const avg = list => list.length ? Number((list.reduce((sum, value) => sum + value, 0) / list.length).toFixed(1)) : 0
  const aiTotal = aiHits.reduce((sum, item) => sum + item.count, 0)
  return {
    chars: total,
    paragraphs: paragraphs.length,
    avgParagraphChars: avg(paragraphLengths),
    sentences: sentences.length,
    avgSentenceChars: avg(sentenceLengths),
    dialogueRatio: total ? Number((dialogue / total).toFixed(4)) : 0,
    firstPersonRatio: person.ratio,
    woPer1000: total ? Number((person.wo / total * 1000).toFixed(1)) : 0,
    lineStartThird: person.lineStartThird,
    repeatNgrams: repeats,
    aiHits,
    aiHitTotal: aiTotal,
    aiHitsPer1000: total ? Number((aiTotal / total * 1000).toFixed(2)) : 0,
  }
}

/* ------------------------------------------------------------------ 检查 */

class Report {
  constructor() { this.findings = [] }
  add(severity, code, message, location = '') { this.findings.push({ severity, code, message, location }) }
  error(code, message, location) { this.add('ERROR', code, message, location) }
  warn(code, message, location) { this.add('WARN', code, message, location) }
  info(code, message, location) { this.add('INFO', code, message, location) }
  summary() {
    return {
      errors: this.findings.filter(item => item.severity === 'ERROR').length,
      warnings: this.findings.filter(item => item.severity === 'WARN').length,
      infos: this.findings.filter(item => item.severity === 'INFO').length,
    }
  }
}

async function collectScenes(dir) {
  let entries = []
  try { entries = await readdir(path.join(dir, DRAFT_DIR), { withFileTypes: true }) } catch (error) { if (error?.code !== 'ENOENT') throw error }
  const scenes = []
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const match = /^第0*(\d{1,3})场\.md$/.exec(entry.name)
    if (!match) continue
    const text = await readText(path.join(dir, DRAFT_DIR, entry.name)) ?? ''
    scenes.push({ scene: Number(match[1]), file: `${DRAFT_DIR}/${entry.name}`, text, body: stripSceneHeading(text) })
  }
  return scenes.sort((a, b) => a.scene - b.scene)
}

/**
 * 对一个小说项目运行确定性检查（等价于 check.py <项目> --stage <stage>）。
 * @returns {summary, findings, stats}
 */
export async function checkNovel({ projectId, stage: requestedStage }) {
  const params = await loadParams()
  const dir = path.join(projectsRoot(), projectId)
  const state = await readState(projectId)
  const stage = STAGE_ORDER.includes(requestedStage) ? requestedStage : state.stage
  const report = new Report()
  const typeKey = state.type === 'medium' ? 'medium' : 'short'
  const config = params[typeKey]
  const label = params.type_labels[typeKey]
  const files = {}
  for (const name of new Set(Object.values(STAGE_FILES).flat())) files[name] = await readText(path.join(dir, name))

  for (const name of STAGE_FILES[stage]) {
    const text = files[name]
    if (text === null) { report.error('FILE_MISSING', `阶段 ${stage} 需要 ${name}，未找到`, name); continue }
    if (cjkCount(text) + text.replace(/\s+/g, '').length < 20) report.error('FILE_EMPTY', `${name} 内容过短（可能是空模板）`, name)
  }
  const scenes = await collectScenes(dir)
  if (['S4', 'S5', 'S6'].includes(stage) && scenes.length === 0) report.error('DRAFT_MISSING', `阶段 ${stage} 需要正文：${DRAFT_DIR}/ 下没有已采纳的场次`, DRAFT_DIR)

  for (const name of STAGE_FILES[stage].filter(item => PLACEHOLDER_FILES.includes(item))) {
    const text = files[name]
    if (text === null) continue
    // 用户确认行（概念选择、大纲批准记录）在门禁批准时由工作台写入；门禁未到时不算 Agent 的残留。
    const decisionGate = USER_DECISION_GATE[name]
    const pendingDecision = decisionGate && !state.gates?.[decisionGate]?.approved
    const lines = text.split('\n').filter(line => !/^\s*>/.test(line) && !(pendingDecision && USER_DECISION_RE.test(line)))
    const hits = scanPlaceholders(lines.join('\n'))
    if (hits.length) report.error('PLACEHOLDER', `占位符残留 ${hits.length} 处：${hits.slice(0, 3).map(hit => `「${hit.text}」`).join('；')}`, name)
  }
  for (const scene of scenes) {
    const hits = scanPlaceholders(scene.text)
    if (hits.length) report.error('PLACEHOLDER', `正文占位符残留 ${hits.length} 处`, scene.file)
  }

  const brief = files['01-立项单.md']
  if (brief !== null) {
    for (const field of BRIEF_FIELDS) if (!hasField(brief, field)) report.error('BRIEF_FIELD', `立项单缺少字段「${field}」`, '01-立项单.md')
    for (const field of ['目标读者', '一句话种子', '情绪类型']) {
      const value = fieldValue(brief, field)
      if (!value || cjkCount(value) < 2 || scanPlaceholders(value).length) report.error('BRIEF_EMPTY', `立项单字段「${field}」需要填写有效内容`, '01-立项单.md')
    }
  }

  const stageIndex = STAGE_ORDER.indexOf(stage)
  const concepts = files['02-概念方案.md']
  if (concepts !== null && stageIndex >= 1) {
    const blocks = concepts.split(/^##\s*候选\s*([ABC])\s*[：:]?/m)
    const letters = []
    for (let index = 1; index < blocks.length; index += 2) {
      letters.push(blocks[index])
      const missing = CONCEPT_FIELDS.filter(field => !new RegExp(`\\*\\*${field}\\*\\*\\s*[:：]`).test(blocks[index + 1] ?? ''))
      if (missing.length) report.error('CONCEPT_FIELD', `候选 ${blocks[index]} 缺少字段：${missing.join('、')}`, '02-概念方案.md')
    }
    if ([...letters].sort().join('') !== 'ABC') report.error('CONCEPT_CANDIDATES', `需要 3 个候选（## 候选 A / B / C），当前：${letters.join('、') || '无'}`, '02-概念方案.md')
    if (stageIndex >= 2 && !['A', 'B', 'C'].includes(String(state.selected_option_id ?? '').toUpperCase())) {
      report.error('CONCEPT_NOT_SELECTED', `进入 ${stage} 前必须由用户在工作台选定概念（G1）`, 'project-state.json')
    }
  }

  const characters = files['03-人物卡.md']
  if (characters !== null && stageIndex >= 2) {
    const parts = characters.split(/^##\s*人物[:：]\s*(.+?)\s*$/m)
    const cards = []
    for (let index = 1; index < parts.length; index += 2) cards.push({ heading: parts[index].trim(), body: parts[index + 1] ?? '', name: parts[index].trim().split(/[（(]/)[0].trim() })
    if (cards.length < 3) report.error('CHARACTER_CARDS', `至少需要 3 张人物卡（主角 / 反派 / 重要配角），当前 ${cards.length} 张`, '03-人物卡.md')
    for (const role of ['主角', '反派', '配角']) if (!cards.some(card => card.heading.includes(role))) report.error('CHARACTER_ROLE', `缺少${role}人物卡（标题需标注（${role}））`, '03-人物卡.md')
    for (const card of cards) {
      const missing = (params.thresholds.character_card_fields ?? []).filter(field => !hasField(card.body, field, false))
      if (missing.length) report.warn('CHARACTER_FIELD', `人物「${card.name}」缺少字段：${missing.join('、')}`, '03-人物卡.md')
    }
  }

  let outlineIds = []
  const outline = files['04-大纲.md']
  if (outline !== null && stageIndex >= 3) {
    const rows = tableRows(extractSection(outline, '场景总表'))
    if (rows.length <= 1) report.error('OUTLINE_TABLE', '04-大纲.md 的「场景总表」为空：至少需要表头与逐场数据行', '04-大纲.md')
    else {
      const header = rows[0]
      const columns = params.thresholds.outline_columns ?? []
      const missingColumns = columns.filter(name => !header.some(cell => cell.includes(name)))
      if (missingColumns.length) report.error('OUTLINE_COLUMNS', `场景总表缺列：${missingColumns.join('、')}`, '04-大纲.md')
      let targetSum = 0
      for (const row of rows.slice(1)) {
        if (!row.some(Boolean)) continue
        const id = parseSceneId(row[0])
        if (id === null) { report.error('OUTLINE_SCENE_ID', `无法解析场次号：${row[0]}`, '04-大纲.md'); continue }
        outlineIds.push(id)
        targetSum += parseIntCell(row[1]) ?? 0
      }
      if (outlineIds.some((id, index) => id !== index + 1)) report.error('OUTLINE_SCENE_SEQUENCE', `场景号必须从 S01 连续递增，当前：${outlineIds.join(',')}`, '04-大纲.md')
      if (outlineIds.length < config.scene_min) report.error('OUTLINE_SCENE_COUNT', `场景数 ${outlineIds.length} 少于${label}下限 ${config.scene_min}`, '04-大纲.md')
      else if (outlineIds.length > config.scene_max) report.warn('OUTLINE_SCENE_COUNT', `场景数 ${outlineIds.length} 多于上限 ${config.scene_max}`, '04-大纲.md')
      if (targetSum && (targetSum < config.chars_min || targetSum > config.chars_max)) report.warn('OUTLINE_TARGET_SUM', `场景字数目标合计 ${targetSum}，不在合格区间 ${config.chars_min}–${config.chars_max}`, '04-大纲.md')
    }
  }

  const stats = { chars: 0, scenes: scenes.length, sceneChars: {} }
  if (scenes.length) {
    const writing = stage === 'S4'
    const numbers = scenes.map(scene => scene.scene)
    if (outlineIds.length) {
      const missing = outlineIds.filter(id => !numbers.includes(id))
      const extra = numbers.filter(id => !outlineIds.includes(id))
      if (missing.length) (writing ? report.warn : report.error).call(report, 'DRAFT_OUTLINE_MISSING', `大纲有 ${missing.length} 场没有正文`, DRAFT_DIR)
      if (extra.length) report.error('DRAFT_OUTLINE_EXTRA', `正文有 ${extra.length} 场不在大纲里：${extra.join(',')}`, DRAFT_DIR)
    }
    let all = ''
    for (const scene of scenes) {
      const chars = cjkCount(scene.body)
      stats.sceneChars[`S${String(scene.scene).padStart(2, '0')}`] = chars
      stats.chars += chars
      all += `${scene.body}\n`
      const [low, high] = config.chars_per_scene
      if (chars < low || chars > high) report.warn('SCENE_CHARS', `第${String(scene.scene).padStart(2, '0')}场 ${chars} 汉字，超出建议区间 ${low}–${high}`, scene.file)
      const meta = scene.body.split('\n').filter(line => META_LINE_RE.test(line))
      if (meta.length) report.error('META_INFO', `第${String(scene.scene).padStart(2, '0')}场正文含 ${meta.length} 行元信息（如「${meta[0].trim().slice(0, 40)}」）`, scene.file)
    }
    if (stats.chars < config.chars_min) (writing ? report.warn : report.error).call(report, 'CHARS_BELOW_MIN', `正文 ${stats.chars} 汉字，低于${label}下限 ${config.chars_min}`, DRAFT_DIR)
    else if (stats.chars > config.chars_max) report.warn('CHARS_ABOVE_MAX', `正文 ${stats.chars} 汉字，超过上限 ${config.chars_max}`, DRAFT_DIR)
    if (scenes.length < config.scene_min) (writing ? report.warn : report.error).call(report, 'SCENE_COUNT_BELOW_MIN', `正文 ${scenes.length} 场，少于下限 ${config.scene_min} 场`, DRAFT_DIR)
    if (state.perspective === 'first_person') {
      const person = firstPersonStats(all)
      stats.firstPersonRatio = person.ratio
      if (person.ratio < (params.thresholds.first_person_ratio_warn ?? 0.25)) report.warn('PERSPECTIVE_RATIO', `第一人称占比偏低（${person.ratio}）：检查是否写成了第三人称`, DRAFT_DIR)
      if (person.lineStartThird > 0) report.warn('PERSPECTIVE_THIRD', `有 ${person.lineStartThird} 行以「他/她/TA」开头，疑似第三人称叙述`, DRAFT_DIR)
    }
  }

  const submission = files['07-投稿包.md']
  if (submission !== null && stage === 'S6') {
    for (const keyword of SUBMISSION_SECTIONS) if (!submission.includes(keyword)) report.error('SUBMISSION_SECTION', `投稿包缺少「${keyword}」部分`, '07-投稿包.md')
    const titles = extractSection(submission, '标题候选').split('\n').filter(line => /^\s*\d+[.、)]\s*\S+/.test(line))
    if (titles.length < (params.thresholds.title_candidates_min ?? 5)) report.warn('SUBMISSION_TITLES', `标题候选 ${titles.length} 个，建议 ${params.thresholds.title_candidates_min ?? 5} 个`, '07-投稿包.md')
  }

  // 门禁位置以 SKILL.md 的阶段表（ENTRY_GATES）为准，与阶段放行规则一致。
  for (const [gateStage, gate] of Object.entries(ENTRY_GATES)) {
    if (stageIndex < STAGE_ORDER.indexOf(gateStage)) continue
    if (!state.gates?.[gate]?.approved) report.error('GATE_NOT_APPROVED', `阶段 ${stage} 需要 ${gate}（${params.gates[gate]}）已由用户在工作台批准`, 'project-state.json')
  }

  return { stage, summary: report.summary(), findings: report.findings, stats }
}
