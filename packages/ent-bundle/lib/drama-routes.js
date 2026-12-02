/**
 * 漫剧项目的工作台路由（P3）。index.js 在项目类型为 drama 时先交给这里，返回 undefined 表示不处理。
 * 用户在工作台的写操作走与 Agent 工具相同的 drama.js 函数；门禁批准与撤回只在这里提供。
 */
import { assetPath, listAssets, readAssetFile, setAssetStatus } from './assets.js'
import { storyboardToCsv } from './drama-csv.js'
import { shotAssets } from './drama-images.js'
import { deliverBuild, deliverCheck, readDeliverManifest, readDeliverPreview } from './deliver.js'
import * as drama from './drama.js'
import { runDramaSkill } from './drama-skills.js'
import { getProject } from './projects.js'
import { listVideos, readVideoFile } from './video-store.js'
import { refreshVideos } from './videos.js'

const ok = body => ({ status: 200, body: { ok: true, ...body } })

export async function dramaRoute({ route, parts, url, projectId, readBody, approver }) {
  switch (route) {
    case 'GET /projects/:/status':
      return ok({ initialised: true, ...(await drama.dramaStatus(projectId)), project: await getProject(projectId) })
    case 'GET /projects/:/artifacts': {
      const artifact = url.searchParams.get('artifact')
      if (!artifact || !drama.ARTIFACTS[artifact]) throw Object.assign(new Error('artifact is required'), { status: 400 })
      return ok(await drama.readArtifact({ projectId, artifact }))
    }
    case 'PUT /projects/:/artifacts': {
      const body = await readBody()
      return ok(await drama.saveArtifact({ projectId, artifact: body.artifact, content: body.content }))
    }
    case 'POST /projects/:/gates/:/approve':
      return ok({ state: await drama.approveGate({ projectId, gate: parts[3], approvedBy: approver() }) })
    case 'POST /projects/:/gates/:/revoke':
      return ok({ state: await drama.revokeGate({ projectId, gate: parts[3] }) })
    case 'PUT /projects/:/stage': {
      const body = await readBody()
      return ok({ state: await drama.setStage({ projectId, stage: body.stage }) })
    }
    case 'GET /projects/:/storyboard':
      return ok({ storyboard: await drama.readStoryboard(projectId) })
    case 'PUT /projects/:/cast': {
      const body = await readBody()
      return ok(await drama.saveCast({ projectId, characters: body.characters, scenes: body.scenes }))
    }
    case 'GET /projects/:/shots/:':
      return ok(await drama.readShot({ projectId, shot: parts[3] }))
    case 'PUT /projects/:/shots/:': {
      const body = await readBody()
      return ok(await drama.updateShot({ projectId, shot: parts[3], fields: body.fields }))
    }
    case 'POST /projects/:/shots': {
      const body = await readBody()
      return ok(await drama.addShot({ projectId, scene: body.scene, after: body.after, fields: body.fields }))
    }
    case 'DELETE /projects/:/shots/:':
      return ok(await drama.deleteShot({ projectId, shot: parts[3] }))
    case 'POST /projects/:/check': {
      const body = await readBody()
      return ok({ report: await drama.checkDrama({ projectId, requirePrompts: body.requirePrompts === true }) })
    }
    case 'GET /projects/:/csv':
      return ok({ csv: storyboardToCsv(await drama.readStoryboard(projectId)) })
    case 'POST /projects/:/csv/export':
      return ok(await drama.exportStoryboardCsv(projectId))
    case 'POST /projects/:/csv/preview': {
      const body = await readBody()
      return ok({ preview: await drama.previewStoryboardCsv({ projectId, csv: body.csv }) })
    }
    case 'POST /projects/:/csv/apply': {
      const body = await readBody()
      return ok(await drama.applyStoryboardCsv({ projectId, csv: body.csv, hash: body.hash }))
    }
    case 'GET /projects/:/source':
      return ok(await drama.readSource(projectId))
    case 'PUT /projects/:/source': {
      const body = await readBody()
      return ok(await drama.saveSource({ projectId, content: body.content }))
    }
    case 'POST /projects/:/skill-run': {
      const body = await readBody()
      return ok({ run: await runDramaSkill({ projectId, stage: body.stage, instruction: body.instruction, shots: body.shots, includeSource: body.includeSource === true, confirmReplace: body.confirmReplace === true }) })
    }
    case 'GET /projects/:/assets': {
      const q = name => url.searchParams.get(name) ?? undefined
      const assets = await listAssets({ projectId, kind: q('kind'), character: q('character'), scene: q('scene'), shot: q('shot'), status: q('status') })
      return ok({ assets: assets.map(item => ({ ...item, path: assetPath(projectId, item) })) })
    }
    case 'GET /projects/:/assets/:/file': {
      const { asset, buffer } = await readAssetFile({ projectId, id: parts[3] })
      return { status: 200, binary: { mime: asset.mime || 'image/png', buffer } }
    }
    case 'PUT /projects/:/assets/:': {
      // 采纳、拒绝只在工作台提供（Agent 没有这个入口）。
      const body = await readBody()
      return ok({ asset: await setAssetStatus({ projectId, id: parts[3], status: body.status }) })
    }
    case 'GET /projects/:/videos': {
      // 先向云端推进一次（完成的成片在这里收回项目）；云端不可用时照常返回本机已有的记录。
      await refreshVideos({ projectId }).catch(() => {})
      const q = name => url.searchParams.get(name) ?? undefined
      return ok({ videos: await listVideos({ projectId, shot: q('shot'), scene: q('scene'), status: q('status') }) })
    }
    case 'GET /projects/:/videos/:/file': {
      const { record, buffer } = await readVideoFile({ projectId, id: parts[3] })
      return { status: 200, binary: { mime: record.mime || 'video/mp4', buffer } }
    }
    case 'GET /projects/:/deliver/check':
      return ok({ report: await deliverCheck({ projectId }) })
    case 'POST /projects/:/deliver/build':
      return ok({ build: await deliverBuild({ projectId }) })
    case 'GET /projects/:/deliver/manifest':
      return ok({ manifest: await readDeliverManifest(projectId) })
    case 'GET /projects/:/deliver/preview': {
      const { buffer } = await readDeliverPreview(projectId)
      return { status: 200, binary: { mime: 'video/mp4', buffer } }
    }
    case 'GET /projects/:/shots/:/assets':
      return ok(await shotAssets({ projectId, shot: parts[3] }))
    default:
      return undefined
  }
}
