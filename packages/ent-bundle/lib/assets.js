/**
 * 项目资产库（P4）：生成的图片落到 <项目>/assets/images/，索引是 assets/index.json。
 *
 * - 资产与人物、场次、镜头的关联只存在这份索引里，不写进 storyboard.json：
 *   写分镜会让 G2、G3 门禁失效，而生成图片不应动门禁；
 * - 文件名自动生成（如 C01-奶奶-001.png），文件和索引都是原子写入，同一项目的索引读写串行；
 * - 不调用任何模型：云端生成由 drama-images.js 负责，这里只管落盘和查询。
 */
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { atomicWrite } from './fs-atomic.js'
import { projectsRoot } from './projects.js'

export const ASSET_KINDS = Object.freeze(['character', 'scene', 'keyframe', 'cover'])
export const KIND_LABELS = Object.freeze({ character: '人物', scene: '场景', keyframe: '关键帧', cover: '封面' })
/** 工作台上用户能设置的状态；generating 与 failed 只由系统写入。 */
export const USER_STATUSES = Object.freeze(['succeeded', 'adopted', 'rejected'])
export const INDEX_FILE = 'assets/index.json'
/** 生成中超过这个时间仍没有结果，视为被中断（例如应用被关闭）。 */
const STALE_MS = 15 * 60 * 1000
const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

function projectDir(projectId) {
  if (typeof projectId !== 'string' || !/^p-[a-z0-9]{8}$/.test(projectId)) throw new Error('invalid projectId')
  return path.join(projectsRoot(), projectId)
}

const locks = new Map()
function withLock(projectId, fn) {
  const run = (locks.get(projectId) ?? Promise.resolve()).then(fn)
  locks.set(projectId, run.catch(() => {}))
  return run
}

async function readIndex(projectId) {
  try {
    const index = JSON.parse(await readFile(path.join(projectDir(projectId), INDEX_FILE), 'utf8'))
    return Array.isArray(index?.assets) ? index : { schema_version: '1.0', assets: [] }
  } catch (error) {
    if (error?.code === 'ENOENT') return { schema_version: '1.0', assets: [] }
    throw error
  }
}

/** 读、改、写索引；同一项目串行，并发生成时不会互相覆盖。change 抛错则不写盘。 */
function mutate(projectId, change) {
  return withLock(projectId, async () => {
    const index = await readIndex(projectId)
    const value = await change(index)
    await atomicWrite(path.join(projectDir(projectId), INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`)
    return value
  })
}

const view = asset => (asset.status === 'generating' && Date.now() - Date.parse(asset.created_at) > STALE_MS ? { ...asset, status: 'failed', error: '生成被中断' } : asset)
const safe = text => String(text ?? '').trim().replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 40)

/** 登记一个生成中的资产并分配名字（stem 加三位序号）。返回记录，此时还没有图片文件。 */
export function beginAsset({ projectId, kind, stem, links = {}, prompt = '' }) {
  if (!ASSET_KINDS.includes(kind)) throw new Error(`kind must be one of ${ASSET_KINDS.join(', ')}`)
  return mutate(projectId, index => {
    const base = safe(stem) || kind
    const seq = index.assets.filter(item => item.stem === base).length + 1
    const now = new Date().toISOString()
    const asset = {
      id: `a-${randomBytes(4).toString('hex')}`,
      kind,
      stem: base,
      name: `${base}-${String(seq).padStart(3, '0')}`,
      file: null,
      mime: null,
      status: 'generating',
      links: { character: links.character ?? null, scene: links.scene ?? null, shot: links.shot ?? null },
      prompt_excerpt: String(prompt).replace(/\s+/g, ' ').slice(0, 120),
      charged_yuan: null,
      error: null,
      created_at: now,
      updated_at: now,
    }
    index.assets.push(asset)
    return { ...asset }
  })
}

/** 云端返回图片后落盘并标记成功。 */
export function finishAsset({ projectId, id, image, mime, chargedYuan }) {
  return mutate(projectId, async index => {
    const asset = index.assets.find(item => item.id === id)
    if (!asset) throw new Error(`asset ${id} not found`)
    const ext = MIME_EXT[mime] ?? 'png'
    const file = `assets/images/${asset.name}.${ext}`
    await atomicWrite(path.join(projectDir(projectId), file), Buffer.from(image, 'base64'))
    Object.assign(asset, { file, mime: MIME_EXT[mime] ? mime : 'image/png', status: 'succeeded', charged_yuan: chargedYuan ?? null, error: null, updated_at: new Date().toISOString() })
    return { ...asset }
  })
}

/** 生成失败：保留一条失败记录，方便工作台显示原因和重试。 */
export function failAsset({ projectId, id, error }) {
  return mutate(projectId, index => {
    const asset = index.assets.find(item => item.id === id)
    if (!asset) throw new Error(`asset ${id} not found`)
    Object.assign(asset, { status: 'failed', error: String(error ?? '生成失败').slice(0, 200), updated_at: new Date().toISOString() })
    return { ...asset }
  })
}

/** 用户在工作台采纳或拒绝一张已生成的图片，也可以把它恢复为普通成功状态。Agent 没有这个入口。 */
export function setAssetStatus({ projectId, id, status }) {
  if (!USER_STATUSES.includes(status)) throw new Error(`status must be one of ${USER_STATUSES.join(', ')}`)
  return mutate(projectId, index => {
    const asset = index.assets.find(item => item.id === id)
    if (!asset) throw new Error(`asset ${id} not found`)
    if (!asset.file) throw new Error('only a finished image can be adopted or rejected')
    asset.status = status
    asset.updated_at = new Date().toISOString()
    return { ...asset }
  })
}

/** 按类型、人物、场次、镜头、状态筛选；最新的在前。 */
export async function listAssets({ projectId, kind, character, scene, shot, status } = {}) {
  const { assets } = await readIndex(projectId)
  return assets.map(view)
    .filter(item => (!kind || item.kind === kind) && (!status || item.status === status)
      && (!character || item.links.character === character) && (!scene || item.links.scene === scene) && (!shot || item.links.shot === shot))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
}

/** 图片文件在本机的绝对路径（供 Agent 回答「文件在哪」，也供工作台读取）。 */
export function assetPath(projectId, asset) {
  return asset?.file ? path.join(projectDir(projectId), asset.file) : null
}

/** 读取图片字节。路径必须落在 assets/images/ 之内。 */
export async function readAssetFile({ projectId, id }) {
  const asset = (await listAssets({ projectId })).find(item => item.id === id)
  if (!asset) throw Object.assign(new Error(`asset ${id} not found`), { status: 404 })
  const dir = projectDir(projectId)
  const full = asset.file ? path.resolve(dir, asset.file) : null
  if (!full || !full.startsWith(path.join(dir, 'assets', 'images') + path.sep)) throw Object.assign(new Error('this asset has no image file'), { status: 404 })
  return { asset, buffer: await readFile(full) }
}
