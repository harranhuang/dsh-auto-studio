/**
 * 分镜 CSV 往返（P3）：storyboard.json 仍是唯一事实源，CSV 只是导出视图和批量编辑入口。
 * 导入分三步：preview（解析并列出改动，不写盘）→ validate（对改后的整份分镜做确定性检查）→ apply（drama.js 按预览哈希写入）。
 * 只含纯函数。导入只更新已有镜头：不改镜号与场次，不新增也不删除镜头。
 */
import { createHash } from 'node:crypto'

import { checkStoryboard, normaliseShot } from './drama-model.js'

/** [JSON 字段, CSV 表头]。人物与参考位用 | 分隔；参考位写成 类型:引用[@资产id]。 */
export const CSV_COLUMNS = Object.freeze([
  ['id', '镜号'], ['scene_id', '场次'], ['duration_seconds', '时长'], ['characters', '人物'],
  ['framing', '景别'], ['camera', '运镜'], ['action', '动作'], ['dialogue', '对白'], ['notes', '备注'],
  ['image_prompt', '图像提示词'], ['negative_prompt', '负向提示词'], ['video_prompt', '视频提示词'], ['reference_slots', '参考位'],
])

const slotText = slot => `${slot.kind}:${slot.ref}${slot.asset_id ? `@${slot.asset_id}` : ''}`

function cell(shot, key) {
  if (key === 'characters') return shot.characters.join('|')
  if (key === 'reference_slots') return shot.reference_slots.map(slotText).join('|')
  return String(shot[key] ?? '')
}

function parseSlots(value) {
  return value.split('|').map(part => part.trim()).filter(Boolean).map(part => {
    const match = /^([a-z]+):([^@]+?)(?:@(.+))?$/.exec(part)
    return match ? { kind: match[1], ref: match[2].trim(), asset_id: match[3] ?? null } : { kind: '', ref: part, asset_id: null }
  })
}

function parseCell(key, value) {
  if (key === 'duration_seconds') return Number(value) || 0
  if (key === 'characters') return value.split('|').map(part => part.trim()).filter(Boolean)
  if (key === 'reference_slots') return parseSlots(value)
  return value.trim()
}

const quote = value => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)

/** UTF-8 BOM + CRLF，便于表格软件直接打开；逗号、引号和换行按 RFC 4180 转义。 */
export function storyboardToCsv(doc) {
  const rows = [CSV_COLUMNS.map(([, label]) => label), ...doc.shots.map(shot => CSV_COLUMNS.map(([key]) => cell(shot, key)))]
  return `﻿${rows.map(row => row.map(quote).join(',')).join('\r\n')}\r\n`
}

/** RFC 4180 解析：支持 BOM、引号内的逗号/换行/双引号，CRLF 与 LF 都认。 */
export function parseCsv(input) {
  const text = String(input).replace(/^﻿/, '')
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1 } else quoted = false
      } else field += char
    } else if (char === '"' && field === '') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1
      row.push(field)
      field = ''
      rows.push(row)
      row = []
    } else field += char
  }
  if (quoted) throw new Error('CSV 引号未闭合')
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows.filter(item => item.some(value => value.trim() !== ''))
}

const clip = value => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 60 ? `${text.slice(0, 60)}…` : text
}

/**
 * 解析 CSV 并算出导入后的整份分镜（next），但不写盘。hash 是 CSV 文本的 SHA-256，
 * apply 时必须带回同一个 hash，保证写入的就是用户预览过的那一份。
 */
export function previewCsvImport(doc, csvText) {
  const hash = createHash('sha256').update(String(csvText)).digest('hex')
  const fail = errors => ({ ok: false, hash, rows: 0, changedShots: 0, untouched: doc.shots.length, changes: [], errors, check: null, next: null })
  let rows
  try { rows = parseCsv(csvText) } catch (error) { return fail([String(error?.message ?? error)]) }
  const header = (rows.shift() ?? []).map(label => label.trim())
  const keyOf = new Map(CSV_COLUMNS.map(([key, label]) => [label, key]))
  const keys = header.map(label => keyOf.get(label))
  const errors = header.filter((_, position) => !keys[position]).map(label => `未知列：${label || '(空表头)'}`)
  if (!keys.includes('id')) errors.push('缺少「镜号」列')
  if (errors.length) return fail(errors)
  const next = structuredClone(doc)
  const index = new Map(next.shots.map((shot, position) => [shot.id, position]))
  const seen = new Set()
  const changes = []
  rows.forEach((cells, rowIndex) => {
    const line = rowIndex + 2
    const record = Object.fromEntries(keys.map((key, position) => [key, cells[position] ?? '']))
    const id = record.id.trim()
    if (!index.has(id)) { errors.push(`第 ${line} 行：镜号 ${id || '(空)'} 不存在；导入只更新已有镜头，新增镜头请用 ent_drama_shot_add`); return }
    if (seen.has(id)) { errors.push(`第 ${line} 行：镜号 ${id} 重复`); return }
    seen.add(id)
    const position = index.get(id)
    const before = doc.shots[position]
    const updated = { ...before }
    for (const [key] of CSV_COLUMNS) {
      if (key === 'id' || !keys.includes(key)) continue
      const value = parseCell(key, record[key])
      if (JSON.stringify(value) === JSON.stringify(before[key])) continue
      if (key === 'scene_id') { errors.push(`第 ${line} 行（${id}）：不能通过 CSV 修改场次`); continue }
      updated[key] = value
      changes.push({ shot: id, field: key, before: clip(before[key]), after: clip(value) })
    }
    next.shots[position] = normaliseShot(updated)
  })
  const check = checkStoryboard(next)
  return {
    ok: errors.length === 0 && check.ok,
    hash,
    rows: rows.length,
    changedShots: new Set(changes.map(item => item.shot)).size,
    untouched: doc.shots.length - seen.size,
    changes,
    errors,
    check: { errors: check.errors, warnings: check.warnings, issues: check.issues.slice(0, 30) },
    next,
  }
}
