/**
 * 云端技能执行（桌面端，P3）。Agent 只说「对哪个阶段执行官方技能、任务是什么」；
 * 项目上下文由本模块从项目目录读取，云端用完整技能正文生成结果，再由这里按阶段写进项目。
 *
 * 省 Token：生成结果直接落盘，只把摘要（条数、字数、检查、费用）还给 Agent，
 * 整份成果不再经过 Agent 上下文；提示词阶段默认只处理还缺提示词的镜头，每次最多 16 镜。
 * 保护：技能正文只在云端，这里的任何返回值和错误信息都不含它。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { SKILL_FAMILIES } from '../product.js'
import { cloudClient } from './cloud-state.js'
import * as drama from './drama.js'
import { getProject, projectsRoot } from './projects.js'

export const SKILL_STAGES = Object.freeze({
  story: { family: 'drama-script', from: 'D0', label: '故事方案' },
  script: { family: 'drama-script', from: 'D1', label: '剧本' },
  storyboard: { family: 'drama-storyboard', from: 'D2', label: '分镜' },
  prompts: { family: 'drama-storyboard', from: 'D3', label: '提示词' },
})

const DEFAULT_TASK = Object.freeze({
  story: '根据素材写出本集的故事方案。',
  script: '根据已批准的故事方案写出本集剧本。',
  storyboard: '把剧本拆成结构化分镜：人物表、场次表和镜头表。',
  prompts: '为给出的镜头逐镜写图像提示词、负向提示词和视频提示词。',
})

/** 提示词阶段每次最多处理的镜头数：控制单次输出长度，失败时损失也可控。 */
export const MAX_BATCH = 16
const MAX_CHARS = 190000
const section = (title, body) => `## ${title}\n${body}\n\n`

function stripFence(text) {
  let body = String(text).trim()
  if (body.startsWith('```')) {
    body = body.slice(body.indexOf('\n') + 1).trimEnd()
    if (body.endsWith('```')) body = body.slice(0, -3)
  }
  return body.trim()
}

function parseJson(text) {
  const body = stripFence(text)
  for (const candidate of [body, body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)]) {
    try { return JSON.parse(candidate) } catch { /* 试下一种截取 */ }
  }
  throw new Error('云端返回的内容不是有效 JSON，没有写入项目')
}

/** 项目在该家族里启用的档位必须是云端交付的技能，否则请用户先在「官方技能」里启用。 */
async function boundSkillId(projectId, familyId) {
  const project = await getProject(projectId)
  const family = SKILL_FAMILIES.find(item => item.id === familyId)
  const bound = project.skills?.[familyId]
  const tier = family?.tiers.find(item => item.skillId === bound?.skillId && item.stage === 'available' && item.delivery === 'cloud')
  if (!tier) throw new Error(`no cloud skill is enabled for 「${family?.name ?? familyId}」; ask the user to enable one in 官方技能`)
  return tier.skillId
}

async function buildContext({ projectId, stage, doc, shots, includeSource }) {
  const read = artifact => drama.readArtifact({ projectId, artifact }).then(item => item.content)
  if (stage === 'story') {
    const source = await drama.readSource(projectId)
    return { context: section('素材', source.exists ? source.content : '（用户没有导入素材，请按任务说明原创。）') + section('当前故事方案（保留全部标题与字段，替换待填写）', await read('story')) }
  }
  if (stage === 'script') {
    const source = includeSource ? await drama.readSource(projectId) : null
    return { context: section('故事方案（用户已批准）', await read('story')) + (source?.exists ? section('素材（原文，对白尽量沿用）', source.content) : '') + section('当前剧本（保留全部标题与字段，替换待填写）', await read('script')) }
  }
  const head = section('本集信息', `集编号 ${doc.episode.id}，目标时长 ${doc.episode.target_seconds} 秒。`)
  if (stage === 'storyboard') return { context: head + section('故事方案', await read('story')) + section('剧本（用户已批准）', await read('script')) }
  const asked = Array.isArray(shots) ? shots.map(String) : []
  const known = new Set(doc.shots.map(shot => shot.id))
  const unknown = asked.filter(id => !known.has(id))
  if (unknown.length) throw new Error(`unknown shot id(s): ${unknown.join(', ')}`)
  const wanted = new Set(asked)
  const pool = doc.shots.filter(shot => (wanted.size ? wanted.has(shot.id) : !(shot.image_prompt && shot.negative_prompt && shot.video_prompt)))
  if (pool.length === 0) throw new Error('every shot already has all three prompts; pass shots to regenerate specific ones')
  const batch = pool.slice(0, MAX_BATCH)
  const rows = batch.map(({ id, scene_id, duration_seconds, framing, camera, action, dialogue, characters }) => ({ id, scene_id, duration_seconds, framing, camera, action, dialogue, characters }))
  return {
    ids: batch.map(shot => shot.id),
    remaining: pool.length - batch.length,
    context: head
      + section('人物', JSON.stringify(doc.characters.map(({ id, name, description }) => ({ id, name, description }))))
      + section('场次', JSON.stringify(doc.scenes.map(({ id, title, location, summary }) => ({ id, title, location, summary }))))
      + section('待写提示词的镜头', JSON.stringify(rows)),
  }
}

async function applyResult({ projectId, stage, text, built }) {
  if (stage === 'story' || stage === 'script') {
    const saved = await drama.saveArtifact({ projectId, artifact: stage, content: stripFence(text) })
    return { saved: saved.file, chars: saved.chars, unfilledLines: saved.unfilledLines, revokedGates: saved.revokedGates }
  }
  const data = parseJson(text)
  if (stage === 'storyboard') return drama.replaceStoryboard({ projectId, characters: data.characters, scenes: data.scenes, shots: data.shots })
  const wanted = new Set(built.ids)
  const items = (Array.isArray(data.shots) ? data.shots : []).filter(item => wanted.has(item?.id))
  const saved = await drama.applyPrompts({ projectId, items })
  const done = new Set(saved.applied)
  return { applied: saved.applied.length, notReturned: built.ids.filter(id => !done.has(id)), remaining: built.remaining, revokedGates: saved.revokedGates }
}

/** 结果无法写入时把原文留在项目 runs/ 下（这次调用已经计费），避免白花钱。 */
async function keepRaw(projectId, stage, text) {
  const file = `runs/${stage}-${Date.now()}.txt`
  const target = path.join(projectsRoot(), projectId, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, text, 'utf8')
  return file
}

export async function runDramaSkill({ projectId, stage, instruction, shots, includeSource, confirmReplace }) {
  const spec = SKILL_STAGES[stage]
  if (!spec) throw new Error(`stage must be one of ${Object.keys(SKILL_STAGES).join(', ')}`)
  const state = await drama.readState(projectId)
  if (drama.STAGE_ORDER.indexOf(state.stage) < drama.STAGE_ORDER.indexOf(spec.from)) {
    throw new Error(`the ${spec.label} skill runs from stage ${spec.from}; the project is at ${state.stage}. Advance with ent_drama_stage_set after the user approves the required gate.`)
  }
  const task = String(instruction ?? '').trim() || DEFAULT_TASK[stage]
  if (task.length > 4000) throw new Error('instruction is too long (max 4000 characters)')
  const doc = await drama.readStoryboard(projectId)
  if (stage === 'storyboard' && doc.shots.length > 0 && confirmReplace !== true) {
    throw new Error(`the storyboard already has ${doc.shots.length} shots. Change single shots with ent_drama_shot_update / ent_drama_shot_add; pass confirmReplace=true only if the user asked to regenerate the whole storyboard (all shot prompts are dropped).`)
  }
  const skillId = await boundSkillId(projectId, spec.family)
  const client = cloudClient()
  if (typeof client?.runSkill !== 'function') throw new Error('cloud client is not available')
  const built = await buildContext({ projectId, stage, doc, shots, includeSource })
  if (task.length + built.context.length > MAX_CHARS) throw new Error('the project content is too long for one run; shorten the source or script first')
  const result = await client.runSkill({ skillId, stage, instruction: task, context: built.context })
  const text = typeof result?.text === 'string' ? result.text : ''
  if (!text) throw new Error('the cloud returned no result')
  const summary = { stage, skill: skillId, model: result.model, chargedYuan: result.chargedYuan, tokens: { input: result.usage?.inputTokens, output: result.usage?.outputTokens } }
  try {
    return { ...summary, ...(await applyResult({ projectId, stage, text, built })) }
  } catch (error) {
    const kept = await keepRaw(projectId, stage, text).catch(() => null)
    throw new Error(`${error?.message ?? error}${kept ? ` (the generated result was kept at ${kept}; this run was already billed)` : ''}`)
  }
}
