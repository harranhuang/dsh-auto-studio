/**
 * ent-bundle：橙果AI Host 半（P1）。
 *
 * 职责：工作台 HTTP 路由 /api/ent-studio/*。
 *   - 读写都调用 lib/ 中与 Agent 工具相同的业务函数；
 *   - 门禁批准、候选稿采纳/拒绝、正式正文编辑只在这里提供（即只有用户能做）；
 *   - 业务工具与官方技能在 preset 作用域的 ./preset.js 里注册。
 */
import {
  bindProjectContext,
  getActiveProject,
  getProject,
  listProjects,
  projectsRoot,
  setActiveProject,
  setProjectSkillTier,
} from './lib/projects.js'
import {
  ARTIFACTS,
  acceptSceneCandidate,
  approveGate,
  initNovelProduction,
  listSceneCandidates,
  novelStatus,
  readArtifact,
  readHistoryFile,
  readScene,
  readSceneCandidate,
  rejectSceneCandidate,
  revokeGate,
  saveArtifact,
  saveSceneByUser,
  setStage,
} from './lib/novel.js'
import { analyzeText, checkNovel } from './lib/novel-checks.js'
import { exportNovelDelivery } from './lib/novel-export.js'
import { createNovelProject } from './lib/novel-project.js'
import { GATEWAY_CONTRACT, PRODUCT, SKILL_CATEGORIES, SKILL_FAMILIES, SKILL_TIERS, UPSTREAM_BASELINE } from './product.js'

export const name = 'ent-bundle'

export const inject = ['webServer', 'connection']

const API_PREFIX = '/api/ent-studio'
const MAX_BODY = 2_000_000

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw Object.assign(new Error('request body too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('invalid JSON body'), { status: 400 })
  }
}

/**
 * 网关状态。P1 开发期直连 Tokence：密钥由 Host 环境提供，这里只报告“是否已配置”，不回传任何密钥内容。
 * P2 起改为探测橙果AI云端。
 *
 * modelRoute 读取真实生效的默认模型：用户层补丁（例如旧版 DSH 首次登录写入的 deepseek-account）
 * 会覆盖 bundle 层，此时 Agent 不会走橙果托管路由，状态必须如实显示为未连接。
 */
function gatewayStatus(ctx) {
  const cloud = Boolean(process.env.CHENGGUO_CLOUD_BASE_URL)
  const devDirect = Boolean(process.env.TOKENCE_API_KEY)
  const selection = ctx?.get?.('agentDefaultModel')?.currentSelection?.()
  const routed = !selection || selection.provider === GATEWAY_CONTRACT.managed.route
  const configured = (cloud || devDirect) && routed
  return {
    mode: GATEWAY_CONTRACT.defaultMode,
    configured,
    channel: cloud ? 'cloud' : devDirect ? 'dev-direct' : 'none',
    connectionState: configured ? 'configured' : 'unconfigured',
    label: !routed ? '模型路由被覆盖' : cloud ? '托管服务已配置' : devDirect ? '开发直连已配置' : '服务未连接',
    model: selection?.model ?? GATEWAY_CONTRACT.managed.textModel,
    routeOverridden: !routed,
    customerGatewayAllowed: false,
  }
}

function skillCatalog() {
  return { tiers: SKILL_TIERS, categories: SKILL_CATEGORIES, families: SKILL_FAMILIES }
}

/** 工作台由当前用户操作；P1 无账户体系时以“作者”记录批准人，P2 起换成授权账户名。 */
function approverName(body) {
  const name = String(body?.approvedBy ?? '').trim()
  return name || '作者'
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const parts = url.pathname.slice(API_PREFIX.length).split('/').filter(Boolean).map(decodeURIComponent)
        const method = req.method ?? 'GET'

        // 插件路由不会自动鉴权：必须检查 Host/Origin + 会话凭证。
        const connection = ctx.get('connection')
        const rejection = connection?.requestRejection?.({ headers: req.headers })
        if (rejection) { sendJson(res, rejection, { ok: false, error: 'unauthorized' }); return }

        // 路由键：项目 id 与子资源 id 归一成 ":"，例如 POST /projects/:/candidates/:/accept。
        const ID_SEGMENTS = ['candidates', 'gates', 'scenes', 'history']
        const route = `${method} /${parts.map((part, index) => (parts[0] === 'projects' && index === 1) || (index === 3 && ID_SEGMENTS.includes(parts[2])) ? ':' : part).join('/')}`
        const projectId = parts[0] === 'projects' ? parts[1] : undefined

        switch (route) {
          case 'GET /ping':
            sendJson(res, 200, { ok: true, service: PRODUCT.id, stage: PRODUCT.stage, root: projectsRoot(), time: new Date().toISOString() })
            return
          case 'GET /bootstrap':
            sendJson(res, 200, {
              ok: true,
              product: PRODUCT,
              upstream: { ref: UPSTREAM_BASELINE.ref, commit: UPSTREAM_BASELINE.commit },
              gateway: gatewayStatus(ctx),
              activeProject: await getActiveProject(),
              skills: skillCatalog(),
            })
            return
          case 'GET /active-project':
            sendJson(res, 200, { ok: true, ...(await getActiveProject()) })
            return
          case 'PUT /active-project': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, ...(await setActiveProject(body.projectId)) })
            return
          }
          case 'GET /projects':
            sendJson(res, 200, { ok: true, projects: (await listProjects()).filter(project => project.type === 'novel') })
            return
          case 'POST /projects': {
            const body = await readJsonBody(req)
            sendJson(res, 201, { ok: true, ...(await createNovelProject({ title: body.title, length: body.length, style: body.style, perspective: body.perspective, activate: true })) })
            return
          }
          case 'PUT /projects/:/binding': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, project: await bindProjectContext({ projectId, workspaceId: body.workspaceId, workspacePath: body.workspacePath, sessionId: body.sessionId }) })
            return
          }
          case 'PUT /projects/:/skills': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, project: await setProjectSkillTier({ projectId, familyId: body.familyId, tier: body.tier }) })
            return
          }
          case 'GET /projects/:/status': {
            const project = await getProject(projectId)
            const status = await novelStatus(projectId).catch(error => {
              if (/not initialised/.test(String(error?.message))) return null
              throw error
            })
            sendJson(res, 200, { ok: true, initialised: status !== null, ...(status ?? {}), project })
            return
          }
          case 'POST /projects/:/init': {
            const body = await readJsonBody(req)
            const project = await getProject(projectId)
            sendJson(res, 200, { ok: true, state: await initNovelProduction({ projectId, title: project.title, length: body.length, style: body.style, perspective: body.perspective }) })
            return
          }
          case 'GET /projects/:/artifacts': {
            const artifact = url.searchParams.get('artifact')
            if (!artifact || !ARTIFACTS[artifact]) throw Object.assign(new Error('artifact is required'), { status: 400 })
            sendJson(res, 200, { ok: true, ...(await readArtifact({ projectId, artifact })) })
            return
          }
          case 'PUT /projects/:/artifacts': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, ...(await saveArtifact({ projectId, artifact: body.artifact, content: body.content })) })
            return
          }
          case 'POST /projects/:/gates/:/approve': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, state: await approveGate({ projectId, gate: parts[3], approvedBy: approverName(body), selectedOptionId: body.selectedOptionId }) })
            return
          }
          case 'POST /projects/:/gates/:/revoke':
            sendJson(res, 200, { ok: true, state: await revokeGate({ projectId, gate: parts[3] }) })
            return
          case 'PUT /projects/:/stage': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, state: await setStage({ projectId, stage: body.stage }) })
            return
          }
          case 'GET /projects/:/candidates':
            sendJson(res, 200, { ok: true, candidates: await listSceneCandidates({ projectId, status: url.searchParams.get('status') ?? undefined }) })
            return
          case 'GET /projects/:/candidates/:':
            sendJson(res, 200, { ok: true, candidate: await readSceneCandidate({ projectId, candidateId: parts[3] }) })
            return
          case 'POST /projects/:/candidates/:/accept':
            sendJson(res, 200, { ok: true, ...(await acceptSceneCandidate({ projectId, candidateId: parts[3] })) })
            return
          case 'POST /projects/:/candidates/:/reject': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, ...(await rejectSceneCandidate({ projectId, candidateId: parts[3], reason: body.reason })) })
            return
          }
          case 'GET /projects/:/scenes/:': {
            const scene = await readScene({ projectId, scene: Number(parts[3]) }).catch(error => {
              if (/no formal text/.test(String(error?.message))) return null
              throw error
            })
            sendJson(res, 200, { ok: true, scene })
            return
          }
          case 'PUT /projects/:/scenes/:': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, ...(await saveSceneByUser({ projectId, scene: Number(parts[3]), content: body.content })) })
            return
          }
          case 'GET /projects/:/history/:':
            sendJson(res, 200, { ok: true, ...(await readHistoryFile({ projectId, file: parts[3] })) })
            return
          case 'POST /projects/:/check': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, report: await checkNovel({ projectId, stage: body.stage }) })
            return
          }
          case 'POST /projects/:/stats': {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, stats: analyzeText(String(body.text ?? '')) })
            return
          }
          case 'POST /projects/:/export':
            sendJson(res, 200, { ok: true, ...(await exportNovelDelivery(projectId)) })
            return
          default:
            break
        }
        sendJson(res, 404, { ok: false, error: 'not-found', path: url.pathname })
      } catch (error) {
        sendJson(res, error?.status ?? 400, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'ent-studio: /api/ent-studio routes')

  ctx.logger?.info?.(`[ent-bundle] ${PRODUCT.name} ${PRODUCT.stage} ready (gateway: ${gatewayStatus(ctx).label})`)
}
