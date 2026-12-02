/**
 * 网关通用工具（P4.5）：管家先列出云端可用的模型，再自己选模型、自己写提示词并调用。
 *
 * - 不再为每种能力手写一个执行器：云端按模型类型转发，扣费、退款与单次上限都在云端；
 * - 图像结果直接落进项目资产库并关联到人物、场次或镜头，文本结果直接存成文件或小说场次候选稿；
 *   管家只拿到文件路径、字数、扣费和一小段预览，图片与长文不进它的上下文；
 * - 项目文件作为参考内容由本工具按名字读取并交给云端，管家不必把整本稿子粘进提示词；
 * - 候选稿只是待审阅的草稿，写正式稿、采纳、批准门禁仍然只在工作台由用户操作。
 */
import path from 'node:path'

import { ASSET_KINDS, assetPath, beginAsset, failAsset, finishAsset, listAssets } from './assets.js'
import { cloudClient } from './cloud-state.js'
import * as drama from './drama.js'
import { atomicWrite } from './fs-atomic.js'
import { ARTIFACTS as NOVEL_ARTIFACTS, readArtifact as readNovelArtifact, saveSceneCandidate } from './novel.js'
import { getActiveProject, getProject, projectsRoot } from './projects.js'
import { listVideoTasks, submitVideoTask } from './videos.js'

/** 上游实测支持 1024x1536（2:3 竖图），图像默认用它。 */
const IMAGE_SIZE = '1024x1536'
const MAX_CONTEXT_CHARS = 120_000
/** 有这些状态的资产算「已经有图」。失败和被拒绝的不算，可以直接重新生成。 */
const LIVE = new Set(['generating', 'succeeded', 'adopted'])

const clip = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const safeName = text => [...String(text ?? '')].map(c => (c.charCodeAt(0) > 127 || /[A-Za-z0-9_-]/.test(c) ? c : '_')).join('').slice(0, 40) || 'text'

function client() {
  const current = cloudClient()
  if (typeof current?.runGateway !== 'function' || typeof current?.gatewayModels !== 'function') throw new Error('cloud client is not available')
  return current
}

/** 未显式给 projectId 时使用工作台当前项目；两者都没有则报错，绝不猜测。 */
async function resolveProject(projectId) {
  const id = (typeof projectId === 'string' && projectId) || (await getActiveProject()).projectId
  if (!id) throw new Error('no active project: ask the user to select or create a project in the 橙果AI workbench')
  return getProject(id)
}

/** 把项目里的阶段产物按名字读出来，作为参考内容交给云端。 */
async function readContext(project, names) {
  if (!Array.isArray(names) || names.length === 0) return undefined
  const keys = project.type === 'drama' ? drama.ARTIFACTS : NOVEL_ARTIFACTS
  const read = project.type === 'drama' ? drama.readArtifact : readNovelArtifact
  const parts = []
  for (const name of names) {
    if (!Object.hasOwn(keys, name)) throw new Error(`context "${name}" is not an artifact of this ${project.type} project; choose from ${Object.keys(keys).join(', ')}`)
    parts.push(`## ${name}\n\n${(await read({ projectId: project.id, artifact: name })).content}`)
  }
  const text = parts.join('\n\n')
  if (text.length > MAX_CONTEXT_CHARS) throw new Error(`the context is ${text.length} characters, over the ${MAX_CONTEXT_CHARS} limit; pass fewer artifacts`)
  return text
}

/** 图像要落到哪个资产：资产命名前缀与关联。解析不了就抛出明确的错误，此时还没有调用云端、没有扣费。 */
async function imageTarget({ projectId, kind, target }) {
  if (!ASSET_KINDS.includes(kind)) throw new Error(`assetKind must be one of ${ASSET_KINDS.join(', ')}`)
  const state = await drama.readState(projectId)
  const doc = await drama.readStoryboard(projectId)
  const need = (minimum, what) => {
    if (drama.STAGE_ORDER.indexOf(state.stage) < drama.STAGE_ORDER.indexOf(minimum)) {
      throw new Error(`${what} can be generated from stage ${minimum}; the project is at ${state.stage}. Advance with ent_drama_stage_set after the user approves the required gate.`)
    }
  }
  if (kind === 'character') {
    need('D2', 'Character images')
    const item = doc.characters.find(entry => entry.id === target)
    if (!item) throw new Error(`character ${target || '(none)'} not found; use an id such as C01 from ent_drama_status`)
    return { stem: `${item.id}-${item.name}`, links: { character: item.id } }
  }
  if (kind === 'scene') {
    need('D2', 'Scene images')
    const item = doc.scenes.find(entry => entry.id === target)
    if (!item) throw new Error(`scene ${target || '(none)'} not found; use an id such as E001-S01 from ent_drama_status`)
    return { stem: `${item.id}-${item.title}`, links: { scene: item.id } }
  }
  if (kind === 'keyframe') {
    need('D3', 'Keyframes')
    const shot = doc.shots.find(entry => entry.id === target)
    if (!shot) throw new Error(`shot ${target || '(none)'} not found; use an id such as E001-S02-SH005 from ent_drama_status`)
    return { stem: `${shot.id}-关键帧`, links: { shot: shot.id, scene: shot.scene_id || null } }
  }
  need('D3', 'The cover')
  return { stem: '封面', links: {} }
}

/** 同一目标是否已有图：封面看类型，其余看关联。 */
function duplicates(assets, kind, links) {
  return assets.filter(item => LIVE.has(item.status) && item.kind === kind
    && (kind === 'cover' || (kind === 'character' && item.links.character === links.character)
      || (kind === 'scene' && item.links.scene === links.scene) || (kind === 'keyframe' && item.links.shot === links.shot)))
}

async function runImageModel({ project, model, args, client: cloud }) {
  if (project.type !== 'drama') throw new Error('images are saved into a drama project asset library; the active project is not a drama project')
  const plan = await imageTarget({ projectId: project.id, kind: args.assetKind, target: args.target })
  const existing = duplicates(await listAssets({ projectId: project.id }), args.assetKind, plan.links)
  if (existing.length > 0 && args.confirmRegenerate !== true) {
    throw new Error(`${plan.stem} already has an image (${existing[0].name}, ${existing[0].status}). Another generation is billed again; pass confirmRegenerate=true only if the user asked for a new version.`)
  }
  const asset = await beginAsset({ projectId: project.id, kind: args.assetKind, stem: plan.stem, links: plan.links, prompt: args.prompt })
  let result
  try {
    result = await cloud.runGateway({ model: model.id, prompt: args.prompt, size: args.size || IMAGE_SIZE })
    if (result?.kind !== 'image' || typeof result.image !== 'string' || !result.image) throw new Error('the cloud returned no image')
  } catch (error) {
    await failAsset({ projectId: project.id, id: asset.id, error: error?.message ?? error }).catch(() => {})
    throw error
  }
  const saved = await finishAsset({ projectId: project.id, id: asset.id, image: result.image, mime: result.mime, chargedYuan: result.chargedYuan })
  return { kind: 'image', model: model.id, asset: saved.id, name: saved.name, assetKind: saved.kind, file: assetPath(project.id, saved), links: saved.links, chargedYuan: result.chargedYuan, replaced: existing.map(item => item.name) }
}

async function runTextModel({ project, model, args, client: cloud }) {
  const context = await readContext(project, args.context)
  const result = await cloud.runGateway({ model: model.id, prompt: args.prompt, system: args.system, context })
  if (result?.kind !== 'text' || typeof result.text !== 'string' || !result.text) throw new Error('the cloud returned no text')
  const preview = clip(result.text, 160)
  if (Number.isInteger(args.candidateScene)) {
    if (project.type !== 'novel') throw new Error('candidateScene saves a novel scene candidate; the active project is not a novel project')
    const meta = await saveSceneCandidate({ projectId: project.id, scene: args.candidateScene, content: result.text, note: clip(args.note || args.prompt, 120) })
    return { kind: 'text', model: model.id, savedAs: 'scene-candidate', candidateId: meta.id, scene: meta.scene, chars: meta.chars, chargedYuan: result.chargedYuan, preview, note: 'A pending candidate: the user reviews and accepts it in the workbench. Nothing formal was written.' }
  }
  const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)
  const relative = `gateway/${safeName(args.fileName || 'text')}-${stamp}.md`
  const file = path.join(projectsRoot(), project.id, relative)
  await atomicWrite(file, result.text)
  return { kind: 'text', model: model.id, savedAs: 'file', file, chars: result.text.length, chargedYuan: result.chargedYuan, preview, note: 'Saved as a plain file; it is not an approved artifact. Read it with a file tool only if you need the full text.' }
}

/** 管家的唯一调用入口：校验模型与目标，调用云端，把结果落盘，只返回摘要。 */
export async function gatewayRun(args) {
  const cloud = client()
  const prompt = String(args.prompt ?? '').trim()
  if (!prompt) throw new Error('prompt must not be empty')
  const models = (await cloud.gatewayModels())?.models ?? []
  const model = models.find(entry => entry.id === args.model)
  if (!model) throw new Error(`model ${args.model || '(none)'} is not available; call ent_gateway_models first and pick an id from it`)
  const project = await resolveProject(args.projectId)
  const input = { ...args, prompt }
  if (model.kind === 'video') return submitVideoTask({ project, model, args: input, client: cloud })
  return model.kind === 'image'
    ? runImageModel({ project, model, args: input, client: cloud })
    : runTextModel({ project, model, args: input, client: cloud })
}

const PROJECT_ID = { type: 'string', description: 'Project id (p-xxxxxxxx). Omit to use the workbench active project.' }

export const GATEWAY_TOOL_DEFS = [
  {
    name: 'ent_gateway_models',
    description: 'List the models you may call through the cloud gateway: id, kind (text, image or video), price and a usage guide saying what each is good for and how to pass parameters. Call this before ent_gateway_run and choose from the list; prices are real money taken from the account balance.',
    parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['text', 'image', 'video'], description: 'Only list this kind.' } } },
    async execute(args) {
      const { models = [] } = await client().gatewayModels()
      return { models: models.filter(model => !args.kind || model.kind === args.kind) }
    },
  },
  {
    name: 'ent_gateway_run',
    description: 'Call ONE model from ent_gateway_models and save the result in the project. Billed from the account balance, so call it only for what the user asked and never loop over many targets on your own. IMAGE model: write the full image prompt yourself from the storyboard, set assetKind (character, scene, keyframe or cover) and target (character id C01, scene id E001-S01 or shot id; omit for cover); the image goes straight into the asset library, linked to the target, and an existing image is refused unless the user asked for a new version (confirmRegenerate). TEXT model: write the instruction in prompt, optionally a system line, and name project artifacts in context so they are sent for you instead of pasted; the text is saved as a file, or as a pending novel scene candidate when candidateScene is given. Only the path, size, cost and a short preview come back, never the image or the full text. Failed calls are refunded. VIDEO model (text-to-video only; image-to-video is not implemented): write the full video prompt yourself from the storyboard and set target to the shot id; optionally duration (seconds), resolution (such as 480P or 720P) and ratio (such as 9:16). The call only submits the task and returns at once; generation takes a few minutes in the cloud. Never submit the same shot twice, and never resubmit after a failure or an unconfirmed submit on your own: tell the user and let them decide. Check progress with ent_gateway_tasks only when the user asks; finished videos are saved into the project and linked to the shot.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        model: { type: 'string', description: 'Model id from ent_gateway_models.' },
        prompt: { type: 'string', description: 'Image: the full image prompt (max 4000 characters). Text: the task instruction.' },
        system: { type: 'string', description: 'Text only: optional system line.' },
        context: { type: 'array', items: { type: 'string' }, description: 'Text only: names of project artifacts to send as reference, e.g. story, script for a drama project.' },
        assetKind: { type: 'string', enum: ASSET_KINDS, description: 'Image only: what the image is for.' },
        target: { type: 'string', description: 'Image only: character id, scene id or shot id, depending on assetKind. Omit for cover.' },
        size: { type: 'string', description: 'Image only: width x height such as 1024x1536 (the default, portrait 2:3).' },
        confirmRegenerate: { type: 'boolean', description: 'Image only: must be true to generate again for a target that already has an image; only when the user asked for a new version.' },
        candidateScene: { type: 'integer', description: 'Text only, novel project from stage S4: save the result as a pending candidate of this scene number.' },
        fileName: { type: 'string', description: 'Text only: short file stem for the saved file.' },
        note: { type: 'string', description: 'Text only: one line describing what the candidate does.' },
        duration: { type: 'integer', description: 'Video only: length in whole seconds, 1 to 15. Default 5.' },
        resolution: { type: 'string', description: 'Video only: such as 480P or 720P (must be one the model offers). Default 720P.' },
        ratio: { type: 'string', description: 'Video only: such as 9:16 (default, portrait) or 16:9.' },
      },
      required: ['model', 'prompt'],
    },
    async execute(args) { return gatewayRun(args) },
  },
  {
    name: 'ent_gateway_tasks',
    description: 'List the video tasks of the project with status (submitting, running, ready, succeeded, failed), shot, duration, cost, saved file path and failure reason. Each call asks the cloud once and saves finished videos into the project. It costs nothing, but generation takes minutes: call it only when the user asks about progress, never in a loop. A failed task is refunded; do not resubmit it unless the user asks.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, shot: { type: 'string', description: 'Only tasks of this shot id.' } } },
    async execute(args) {
      const project = await resolveProject(args.projectId)
      if (project.type !== 'drama') throw new Error('video tasks belong to a drama project; the active project is not a drama project')
      return { tasks: await listVideoTasks({ projectId: project.id, shot: args.shot }) }
    },
  },
]
