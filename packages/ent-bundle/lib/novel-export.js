/**
 * 小说交付导出（P1）：官方小说技能 export.py 的 Node 实现。
 * 合并 正文/第NN场.md 为 全文.md，复制投稿包与项目说明，生成带 SHA-256 的 manifest.json。
 *
 * 导出是确定性操作，S4 之后、有已采纳正文即可执行；未到 S6 或 G5 未批准时，
 * manifest 标记 draft=true，表示这是阶段性稿件而不是最终投稿包。
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { projectsRoot, touchProject } from './projects.js'
import { DELIVER_DIR, STAGE_ORDER, listScenes, readState } from './novel.js'
import { analyzeText } from './novel-checks.js'

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

function stripSceneHeading(text) {
  const lines = String(text).split('\n')
  while (lines.length && !lines[0].trim()) lines.shift()
  if (lines.length && /^#{1,6}\s*(?:第)?0*\d{1,3}\s*(?:场|章)?/.test(lines[0].trim())) lines.shift()
  return lines.join('\n').trim()
}

export async function exportNovelDelivery(projectId) {
  const dir = path.join(projectsRoot(), projectId)
  const state = await readState(projectId)
  if (STAGE_ORDER.indexOf(state.stage) < STAGE_ORDER.indexOf('S4')) throw new Error(`export is available from S4; the project is at ${state.stage}`)
  const scenes = await listScenes(projectId)
  if (scenes.length === 0) throw new Error('no accepted scenes to export')
  const draft = state.stage !== 'S6' || !state.gates?.G5?.approved
  const parts = [`# 《${state.title}》\n`]
  for (const scene of scenes) {
    const body = stripSceneHeading(await readFile(path.join(dir, scene.file), 'utf8'))
    parts.push(`## 第${String(scene.scene).padStart(2, '0')}场\n\n${body}\n`)
  }
  const full = `${parts.join('\n').trim()}\n`
  const out = path.join(dir, DELIVER_DIR)
  await mkdir(out, { recursive: true })
  const files = [['全文.md', full, 'full-text']]
  for (const [name, role] of [['07-投稿包.md', 'submission'], ['00-项目说明.md', 'project-guide']]) {
    try { files.push([name, await readFile(path.join(dir, name), 'utf8'), role]) } catch { /* 缺失的可选交付物不导出 */ }
  }
  for (const [name, text] of files) await writeFile(path.join(out, name), text, 'utf8')
  const analysis = analyzeText(full)
  const manifest = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    draft,
    project: { title: state.title, type: state.type, style: state.style, perspective: state.perspective, stage: state.stage, target_chars: state.target_chars },
    stats: {
      chars: analysis.chars,
      scenes: scenes.length,
      paragraphs: analysis.paragraphs,
      avg_paragraph_chars: analysis.avgParagraphChars,
      avg_sentence_chars: analysis.avgSentenceChars,
      dialogue_ratio: analysis.dialogueRatio,
      first_person_ratio: analysis.firstPersonRatio,
      ai_hit_total: analysis.aiHitTotal,
    },
    files: files.map(([name, text, role]) => ({ path: name, role, sha256: sha256(text), bytes: Buffer.byteLength(text) })),
  }
  await writeFile(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  await touchProject(projectId)
  return { dir: DELIVER_DIR, draft, files: manifest.files.map(file => file.path).concat('manifest.json'), chars: analysis.chars, scenes: scenes.length }
}
