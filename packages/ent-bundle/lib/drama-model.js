/**
 * AI 漫剧分镜数据模型（P3）。storyboard.json 是单一事实源：人物、场次、镜头、
 * 每镜图像/负向/视频提示词和参考资产位都在这一份 JSON 里，CSV、检查和工作台视图都从它派生。
 * 本文件只含纯函数：不读写磁盘，不调用任何模型。
 *
 * 编号沿用 Astra 分镜契约：场次 E001-S02；镜头 E001-S02-SH009，其中 009 是整集连续镜序，换场不归零。
 */
export const SCHEMA_VERSION = '1.0'
/** 画面与对白字段改动会让分镜门禁失效；提示词字段改动只影响提示词门禁。 */
export const STORY_FIELDS = Object.freeze(['framing', 'camera', 'action', 'dialogue', 'notes'])
export const PROMPT_FIELDS = Object.freeze(['image_prompt', 'negative_prompt', 'video_prompt'])
export const SLOT_KINDS = Object.freeze(['character', 'scene', 'prop', 'style'])
export const MAX_SHOT_SECONDS = 15
export const MAX_EPISODE_SECONDS = 120

const EPISODE_RE = /^E[0-9]{3}$/
const pad = (value, width) => String(value).padStart(width, '0')
const text = value => (typeof value === 'string' ? value.trim() : '')
const list = value => (Array.isArray(value) ? value : [])

export const episodeId = number => `E${pad(number, 3)}`
export const sceneId = (episode, number) => `${episode}-S${pad(number, 2)}`
export const shotId = (scene, order) => `${scene}-SH${pad(order, 3)}`

export function emptyStoryboard({ episode = 'E001', title = '' } = {}) {
  return { schema_version: SCHEMA_VERSION, episode: { id: episode, title: text(title), target_seconds: 90 }, characters: [], scenes: [], shots: [] }
}

export function normaliseShot(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const shot = {
    id: text(source.id),
    order: Number(source.order) || 0,
    scene_id: text(source.scene_id),
    duration_seconds: Number(source.duration_seconds) || 0,
    characters: list(source.characters).map(text).filter(Boolean),
    reference_slots: list(source.reference_slots)
      .map(slot => ({ kind: text(slot?.kind), ref: text(slot?.ref), asset_id: slot?.asset_id ? text(slot.asset_id) : null }))
      .filter(slot => slot.ref),
  }
  for (const field of [...STORY_FIELDS, ...PROMPT_FIELDS]) shot[field] = text(source[field])
  return shot
}

export function normaliseStoryboard(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const doc = emptyStoryboard({ episode: text(source.episode?.id) || 'E001', title: source.episode?.title })
  if (Number(source.episode?.target_seconds) > 0) doc.episode.target_seconds = Number(source.episode.target_seconds)
  doc.characters = list(source.characters).map(item => ({ id: text(item?.id), name: text(item?.name), description: text(item?.description), ref_assets: list(item?.ref_assets).map(text).filter(Boolean) }))
  doc.scenes = list(source.scenes).map((item, index) => ({ id: text(item?.id), order: Number(item?.order) || index + 1, title: text(item?.title), location: text(item?.location), summary: text(item?.summary) }))
  doc.shots = list(source.shots).map(normaliseShot)
  return doc
}

/**
 * 确定性检查：镜序连续、镜号与场次一致、时长、人物与场次引用、缺失提示词。
 * requirePrompts=true（提示词门禁前）时缺提示词算错误，否则只是提醒。通过不代表画面好看。
 */
export function checkStoryboard(doc, { requirePrompts = false } = {}) {
  const issues = []
  const add = (severity, code, message, shot) => issues.push(shot ? { severity, code, shot, message } : { severity, code, message })
  const missing = severity => (requirePrompts ? 'error' : severity)
  if (!EPISODE_RE.test(doc.episode.id)) add('error', 'episode_id', `集编号应形如 E001，当前为 ${doc.episode.id}`)
  const characterIds = new Set()
  for (const item of doc.characters) {
    if (!item.id) add('error', 'character_id', '人物缺少 id')
    else if (characterIds.has(item.id)) add('error', 'character_id', `人物 id 重复：${item.id}`)
    characterIds.add(item.id)
  }
  const sceneIds = new Set()
  for (const item of doc.scenes) {
    if (!item.id.startsWith(`${doc.episode.id}-S`)) add('error', 'scene_id', `场次 ${item.id || '(空)'} 应以 ${doc.episode.id}-S 开头`)
    if (sceneIds.has(item.id)) add('error', 'scene_id', `场次 id 重复：${item.id}`)
    sceneIds.add(item.id)
  }
  let total = 0
  doc.shots.forEach((shot, index) => {
    const label = shot.id || `第 ${index + 1} 镜`
    if (shot.order !== index + 1) add('error', 'shot_order', `镜序应为 ${index + 1}，当前为 ${shot.order}（整集连续，换场不归零）`, label)
    if (!sceneIds.has(shot.scene_id)) add('error', 'scene_ref', `引用了不存在的场次 ${shot.scene_id || '(空)'}`, label)
    else if (shot.id !== shotId(shot.scene_id, index + 1)) add('error', 'shot_id', `镜号应为 ${shotId(shot.scene_id, index + 1)}`, label)
    if (!(shot.duration_seconds > 0)) add('error', 'duration', '时长必须大于 0 秒', label)
    else if (shot.duration_seconds > MAX_SHOT_SECONDS) add('error', 'duration', `单镜时长不得超过 ${MAX_SHOT_SECONDS} 秒`, label)
    total += shot.duration_seconds
    for (const ref of shot.characters) if (!characterIds.has(ref)) add('error', 'character_ref', `引用了不存在的人物 ${ref}`, label)
    for (const slot of shot.reference_slots) {
      if (!SLOT_KINDS.includes(slot.kind)) add('error', 'slot_kind', `参考位类型应为 ${SLOT_KINDS.join('/')}，当前为 ${slot.kind || '(空)'}`, label)
      else if (slot.kind === 'character' && !characterIds.has(slot.ref)) add('error', 'slot_ref', `参考位引用了不存在的人物 ${slot.ref}`, label)
      else if (slot.kind === 'scene' && !sceneIds.has(slot.ref)) add('error', 'slot_ref', `参考位引用了不存在的场次 ${slot.ref}`, label)
    }
    if (!shot.action && !shot.dialogue) add('warning', 'empty_shot', '没有画面动作也没有对白', label)
    if (!shot.image_prompt) add(missing('warning'), 'missing_prompt', '缺少图像提示词', label)
    if (!shot.video_prompt) add(missing('warning'), 'missing_prompt', '缺少视频提示词', label)
    if (shot.image_prompt && !shot.negative_prompt) add('warning', 'missing_negative', '有图像提示词但没有负向提示词', label)
  })
  const target = doc.episode.target_seconds
  if (total > MAX_EPISODE_SECONDS) add('error', 'episode_duration', `全集总时长 ${total} 秒，超过 ${MAX_EPISODE_SECONDS} 秒上限`)
  else if (doc.shots.length && Math.abs(total - target) > target * 0.2) add('warning', 'episode_duration', `全集总时长 ${total} 秒，与目标 ${target} 秒相差超过 20%`)
  const count = severity => issues.filter(item => item.severity === severity).length
  return {
    ok: count('error') === 0,
    shots: doc.shots.length,
    totalSeconds: total,
    errors: count('error'),
    warnings: count('warning'),
    missingPrompts: issues.filter(item => item.code === 'missing_prompt').map(item => `${item.shot}: ${item.message}`),
    issues,
  }
}
