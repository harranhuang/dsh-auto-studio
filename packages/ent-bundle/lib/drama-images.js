/**
 * 漫剧图像生成（桌面端，P4）：人物、场景、关键帧、封面四类，全部走云端文生图。
 * /images/edits（图生图）尚未实现：已有的人物图和场景图目前只作为资产被关联和展示，不会作为参考图传给模型。
 *
 * - 提示词由确定性规则从分镜与故事方案取，Agent 只说「为哪个目标生成」，不自己拼提示词；
 * - 每次只生成 1 张；同一目标已有图片（或正在生成）时，必须带 confirmRegenerate 才会再生成，避免重复付费；
 * - 图片落到项目资产库并与人物、场次、镜头关联，只写资产索引，不动 storyboard.json 和门禁；
 * - 云端失败时留下一条失败记录（不扣费），方便工作台显示原因。
 */
import { cloudClient } from './cloud-state.js'
import { assetPath, beginAsset, failAsset, finishAsset, listAssets } from './assets.js'
import * as drama from './drama.js'

const MAX_PROMPT = 3800
/** 上游实测支持 1024x1536（2:3 竖图），默认用它。 */
const IMAGE_SIZE = '1024x1536'
const FORMAT = '竖屏 2:3 构图，漫剧画风，画面干净，无文字无水印。'
/** 有这些状态的资产算「已经有图」。失败和被拒绝的不算，可以直接重新生成。 */
const LIVE = new Set(['generating', 'succeeded', 'adopted'])
const STAGE_RANK = stage => drama.STAGE_ORDER.indexOf(stage)

const clip = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

function need(state, minimum, what) {
  if (STAGE_RANK(state.stage) < STAGE_RANK(minimum)) {
    throw new Error(`${what} can be generated from stage ${minimum}; the project is at ${state.stage}. Advance with ent_drama_stage_set after the user approves the required gate.`)
  }
}

/** 故事方案里的字段行，做封面提示词的素材。 */
function storyDigest(content) {
  return String(content ?? '').split('\n')
    .filter(line => /^\s*-\s+\*\*[^*]+\*\*[：:]/.test(line) && !line.includes('待填写'))
    .map(line => line.replace(/\*\*/g, '').replace(/^\s*-\s+/, ''))
    .join('；')
}

/** 把目标解析成：资产命名前缀、关联、提示词。解析不了就抛出明确的错误，此时还没有调用云端。 */
async function resolveTarget({ projectId, kind, target, doc, state }) {
  if (kind === 'character') {
    need(state, 'D2', 'Character images')
    const item = doc.characters.find(entry => entry.id === target)
    if (!item) throw new Error(`character ${target || '(none)'} not found; use an id such as C01 from ent_drama_status`)
    if (!item.description) throw new Error(`character ${item.id} has no description yet; fill it with ent_drama_cast_save first`)
    return { stem: `${item.id}-${item.name}`, links: { character: item.id }, prompt: `角色设定图：${item.name}。${clip(item.description, 1200)}。全身或半身正面站姿，纯色背景，五官与服装清晰。${FORMAT}` }
  }
  if (kind === 'scene') {
    need(state, 'D2', 'Scene images')
    const item = doc.scenes.find(entry => entry.id === target)
    if (!item) throw new Error(`scene ${target || '(none)'} not found; use an id such as E001-S01 from ent_drama_status`)
    if (!item.location && !item.summary) throw new Error(`scene ${item.id} has no location or summary yet`)
    return { stem: `${item.id}-${item.title}`, links: { scene: item.id }, prompt: `场景参考图：${item.title}。地点：${clip(item.location, 200)}。${clip(item.summary, 1000)}。空镜，无人物，突出环境与光线氛围。${FORMAT}` }
  }
  if (kind === 'keyframe') {
    need(state, 'D3', 'Keyframes')
    const shot = doc.shots.find(entry => entry.id === target)
    if (!shot) throw new Error(`shot ${target || '(none)'} not found; use an id such as E001-S02-SH005 from ent_drama_status`)
    if (!shot.image_prompt) throw new Error(`shot ${shot.id} has no image prompt yet; write it with the prompts stage or ent_drama_shot_update first`)
    const avoid = shot.negative_prompt ? `\n避免出现：${clip(shot.negative_prompt, 600)}` : ''
    return { stem: `${shot.id}-关键帧`, links: { shot: shot.id, scene: shot.scene_id || null }, prompt: `${clip(shot.image_prompt, 3000)}${avoid}` }
  }
  if (kind === 'cover') {
    need(state, 'D3', 'The cover')
    const story = await drama.readArtifact({ projectId, artifact: 'story' })
    const digest = clip(storyDigest(story.content), 700)
    const title = doc.episode.title || state.title
    return { stem: '封面', links: {}, prompt: `漫剧封面海报：《${title}》。${digest}。主角居中，情绪张力强，留出标题位置但不要画任何文字。${FORMAT}` }
  }
  throw new Error('kind must be one of character, scene, keyframe, cover')
}

/** 同一目标是否已有图：封面看类型，其余看关联。 */
function duplicates(assets, kind, links) {
  return assets.filter(item => LIVE.has(item.status) && item.kind === kind
    && (kind === 'cover' || (kind === 'character' && item.links.character === links.character)
      || (kind === 'scene' && item.links.scene === links.scene) || (kind === 'keyframe' && item.links.shot === links.shot)))
}

/**
 * 生成一张图。返回摘要（资产编号、名字、文件路径、扣费），不返回图片内容。
 * 云端调用失败时先把失败记进资产库，再抛出错误；此时云端已全额退回预扣。
 */
export async function generateImage({ projectId, kind, target, confirmRegenerate = false, size }) {
  const state = await drama.readState(projectId)
  const doc = await drama.readStoryboard(projectId)
  const plan = await resolveTarget({ projectId, kind, target, doc, state })
  if (plan.prompt.length > MAX_PROMPT) plan.prompt = plan.prompt.slice(0, MAX_PROMPT)
  const existing = duplicates(await listAssets({ projectId }), kind, plan.links)
  if (existing.length > 0 && confirmRegenerate !== true) {
    const first = existing[0]
    throw new Error(`${plan.stem} already has an image (${first.name}, ${first.status}). Another generation is billed again; pass confirmRegenerate=true only if the user asked for a new version.`)
  }
  const client = cloudClient()
  if (typeof client?.runImage !== 'function') throw new Error('cloud client is not available')
  const asset = await beginAsset({ projectId, kind, stem: plan.stem, links: plan.links, prompt: plan.prompt })
  let result
  try {
    result = await client.runImage({ prompt: plan.prompt, size: size || IMAGE_SIZE })
    if (typeof result?.image !== 'string' || !result.image) throw new Error('the cloud returned no image')
  } catch (error) {
    await failAsset({ projectId, id: asset.id, error: error?.message ?? error }).catch(() => {})
    throw error
  }
  const saved = await finishAsset({ projectId, id: asset.id, image: result.image, mime: result.mime, chargedYuan: result.chargedYuan })
  return { asset: saved.id, name: saved.name, kind: saved.kind, file: assetPath(projectId, saved), links: saved.links, chargedYuan: result.chargedYuan, replaced: existing.map(item => item.name) }
}

/** 某个镜头用了哪些资产：它自己的关键帧，加上它涉及的人物图和所在场次的场景图（参考资产）。 */
export async function shotAssets({ projectId, shot: id }) {
  const doc = await drama.readStoryboard(projectId)
  const shot = doc.shots.find(entry => entry.id === id)
  if (!shot) throw new Error(`shot ${id} not found`)
  const all = await listAssets({ projectId })
  const row = item => ({ asset: item.id, name: item.name, kind: item.kind, status: item.status, file: assetPath(projectId, item), links: item.links })
  const usable = item => item.file && item.status !== 'rejected' && item.status !== 'failed'
  return {
    shot: id,
    scene: shot.scene_id,
    characters: shot.characters,
    keyframes: all.filter(item => item.kind === 'keyframe' && item.links.shot === id).map(row),
    characterRefs: shot.characters.map(characterId => ({ character: characterId, assets: all.filter(item => item.kind === 'character' && item.links.character === characterId && usable(item)).map(row) })),
    sceneRefs: all.filter(item => item.kind === 'scene' && item.links.scene === shot.scene_id && usable(item)).map(row),
    note: 'Reference images are linked and shown only; /images/edits (image-to-image) is not implemented, so they are not sent to the model.',
  }
}
