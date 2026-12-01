/**
 * 漫剧图像资产查询（桌面端）。
 *
 * P4.5 起，图像不再由本地代码拼提示词、逐类调用云端：管家用 ent_gateway_models 选模型，
 * 再用 ent_gateway_run 生成，结果由 gateway.js 直接落进资产库并关联到人物、场次或镜头。
 * 这里只保留只读的「某个镜头用了哪些资产」查询。
 * /images/edits（图生图）尚未实现：人物图和场景图目前只作为资产被关联和展示，不会作为参考图传给模型。
 */
import { assetPath, listAssets } from './assets.js'
import * as drama from './drama.js'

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
