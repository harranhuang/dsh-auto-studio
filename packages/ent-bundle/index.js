/**
 * ent-bundle：橙果AI Host 半（P2）。
 *
 * 职责：工作台 HTTP 路由 /api/ent-studio/*。
 *   - 读写都调用 lib/ 中与 Agent 工具相同的业务函数；
 *   - 门禁批准、候选稿采纳/拒绝、正式正文编辑只在这里提供（即只有用户能做）；
 *   - 账户、卡密激活与授权状态经 lib/cloud.js 与橙果AI云端交互；未授权或离线时工作台写操作被拒绝；
 *   - 业务工具与官方技能在 preset 作用域的 ./preset.js 里注册。
 */
import { readFileSync } from 'node:fs'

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
import { createDramaProject } from './lib/drama-project.js'
import { dramaRoute } from './lib/drama-routes.js'
import { CloudClient, CloudError, cloudBaseUrl, guardModelRequest } from './lib/cloud.js'
import { setCloudClient } from './lib/cloud-state.js'
import { CLOUD_CONTRACT, PRODUCT, SKILL_CATEGORIES, SKILL_FAMILIES, SKILL_TIERS, UPSTREAM_BASELINE } from './product.js'

export const name = 'ent-bundle'

export const inject = {
  webServer: { required: true },
  connection: { required: true },
  credentials: { required: false },
  pluginManager: { required: false },
  agentDefaultModel: { required: false },
}

const APP_VERSION = process.env.CHENGGUO_DESKTOP_VERSION || JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version

const API_PREFIX = '/api/ent-studio'
const MAX_BODY = 2_000_000

function sendJson(res, statusCode, body) {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** 图片等二进制响应：类型只取资产库记录的图片类型，禁止浏览器猜测内容类型。 */
function sendBinary(res, { mime, buffer }) {
  res.statusCode = 200
  res.setHeader('content-type', ['image/png', 'image/jpeg', 'image/webp', 'video/mp4'].includes(mime) ? mime : 'application/octet-stream')
  res.setHeader('content-length', buffer.length)
  res.setHeader('cache-control', 'private, max-age=300')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(buffer)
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
 * 网关状态（工作台右栏与锁屏用）。只报告状态，不回传任何令牌。
 * 读取真实生效的默认模型：托管账户若被用户层配置改走其他路由，如实显示“模型路由被覆盖”。
 */
function gatewayStatus(ctx, cloud) {
  const snapshot = cloud.snapshot()
  const selection = ctx?.get?.('agentDefaultModel')?.currentSelection?.()
  const customer = snapshot.gatewayMode === 'customer'
  const routed = customer || !selection || selection.provider === CLOUD_CONTRACT.route
  const configured = !snapshot.locked && routed
  const label = snapshot.lockReason === 'offline' ? '云端未连接'
    : snapshot.lockReason === 'signed-out' ? '未登录'
    : snapshot.lockReason === 'starting' ? '正在连接'
    : snapshot.locked ? '授权无效'
    : !routed ? '模型路由被覆盖'
    : customer ? '企业自有网关' : '橙果AI托管'
  return {
    mode: snapshot.gatewayMode,
    configured,
    channel: customer ? 'customer' : 'cloud',
    label,
    model: customer ? (selection?.model ?? '自选模型') : (selection?.model ?? CLOUD_CONTRACT.textModel),
    routeOverridden: !routed,
    customerGatewayAllowed: customer,
  }
}

function skillCatalog() {
  return { tiers: SKILL_TIERS, categories: SKILL_CATEGORIES, families: SKILL_FAMILIES }
}

/** 批准人 = 当前登录账户的用户名（不信任客户端传来的名字）。 */
function approverName(cloud) {
  return cloud.snapshot().account?.username || '作者'
}

/** 锁定时仍可访问的路由：状态与登录激活。其余写操作在锁定时一律拒绝。 */
const OPEN_ROUTES = new Set([
  'GET /ping', 'GET /bootstrap', 'GET /cloud/status',
  'POST /cloud/login', 'POST /cloud/register', 'POST /cloud/logout', 'POST /cloud/activate', 'POST /cloud/redeem', 'POST /cloud/retry',
])

export function apply(ctx) {
  const cloud = new CloudClient(ctx, { appVersion: APP_VERSION })
  setCloudClient(cloud)
  ctx.effect(() => {
    void cloud.start().catch(error => ctx.logger?.warn?.('[ent-bundle] cloud start: ' + (error?.message ?? error)))
    return () => { cloud.stop(); setCloudClient(undefined) }
  }, 'ent-studio: cloud client')

  // 每次模型调用发出前：未授权或离线拒绝；托管账户只能走 chengguo 路由。
  // waterfall 监听器就地修改 headers 后调用 next()（next 不接收参数）。
  ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
    guardModelRequest(cloud, request, headers)
    return next()
  })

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
        const ID_SEGMENTS = ['candidates', 'gates', 'scenes', 'history', 'shots', 'assets', 'videos']
        const route = `${method} /${parts.map((part, index) => (parts[0] === 'projects' && index === 1) || (index === 3 && ID_SEGMENTS.includes(parts[2]) && part !== 'generate') ? ':' : part).join('/')}`
        const projectId = parts[0] === 'projects' ? parts[1] : undefined

        // 未登录、无有效卡或连不上云端时，工作台只读不写（与 Agent 无法调用模型一致）。
        if (!OPEN_ROUTES.has(route) && method !== 'GET' && cloud.snapshot().locked) {
          sendJson(res, 402, { ok: false, error: '橙果AI未授权或云端未连接，暂不能操作', cloud: cloud.snapshot() })
          return
        }

        // 漫剧项目的工作台路由由 lib/drama-routes.js 处理；绑定、技能档位等共用路由返回 undefined，继续走下面的 switch。
        if (projectId && (await getProject(projectId)).type === 'drama') {
          const handled = await dramaRoute({ route, parts, url, projectId, readBody: () => readJsonBody(req), approver: () => approverName(cloud) })
          if (handled?.binary) { sendBinary(res, handled.binary); return }
          if (handled) { sendJson(res, handled.status, handled.body); return }
        }

        switch (route) {
          case 'GET /cloud/status':
            sendJson(res, 200, { ok: true, cloud: cloud.snapshot(), gateway: gatewayStatus(ctx, cloud) })
            return
          case 'POST /cloud/register':
          case 'POST /cloud/login': {
            const body = await readJsonBody(req)
            await cloudCall(res, cloud, () => (route === 'POST /cloud/login' ? cloud.login(body) : cloud.register(body)))
            return
          }
          case 'POST /cloud/logout':
            await cloudCall(res, cloud, () => cloud.logout())
            return
          case 'POST /cloud/activate': {
            const body = await readJsonBody(req)
            await cloudCall(res, cloud, async () => ({ entitlement: await cloud.activate(String(body.code ?? '')) }))
            return
          }
          case 'POST /cloud/redeem': {
            const body = await readJsonBody(req)
            await cloudCall(res, cloud, async () => ({ redeem: await cloud.redeem(String(body.code ?? '')) }))
            return
          }
          case 'POST /cloud/retry':
            await cloudCall(res, cloud, () => cloud.refresh())
            return
          case 'POST /cloud/password': {
            const body = await readJsonBody(req)
            await cloudCall(res, cloud, () => cloud.changePassword(body))
            return
          }
          case 'GET /cloud/ledger':
            await cloudCall(res, cloud, async () => ({ ledger: await cloud.ledger() }))
            return
          case 'GET /ping':
            sendJson(res, 200, { ok: true, service: PRODUCT.id, stage: PRODUCT.stage, root: projectsRoot(), time: new Date().toISOString() })
            return
          case 'GET /bootstrap':
            sendJson(res, 200, {
              ok: true,
              product: PRODUCT,
              upstream: { ref: UPSTREAM_BASELINE.ref, commit: UPSTREAM_BASELINE.commit },
              gateway: gatewayStatus(ctx, cloud),
              cloud: cloud.snapshot(),
              activeProject: await getActiveProject(),
              skills: await liveSkillCatalog(cloud),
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
            sendJson(res, 200, { ok: true, projects: await listProjects() })
            return
          case 'POST /projects': {
            const body = await readJsonBody(req)
            if (body.type === 'drama') {
              sendJson(res, 201, { ok: true, ...(await createDramaProject({ title: body.title, episodeTitle: body.episodeTitle, targetSeconds: Number(body.targetSeconds) || undefined, activate: true })) })
              return
            }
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
            sendJson(res, 200, { ok: true, state: await approveGate({ projectId, gate: parts[3], approvedBy: approverName(cloud), selectedOptionId: body.selectedOptionId }) })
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
        sendJson(res, Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 400, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'ent-studio: /api/ent-studio routes')

  ctx.logger?.info?.('[ent-bundle] ' + PRODUCT.name + ' ' + PRODUCT.stage + ' ready (cloud: ' + cloudBaseUrl() + ')')
}

/** 调用云端并把结果连同最新状态返回；云端错误转成中文提示，不暴露令牌。 */
async function cloudCall(res, cloud, fn) {
  try {
    const result = await fn()
    sendJson(res, 200, { ok: true, ...(result && typeof result === 'object' ? result : {}), cloud: cloud.snapshot() })
  } catch (error) {
    const status = error instanceof CloudError ? (error.status || 503) : 400
    sendJson(res, status, { ok: false, error: String(error?.message ?? error), code: error?.code, cloud: cloud.snapshot() })
  }
}

/**
 * 技能目录以云端为准（上下架由管理员后台决定）；连不上云端时用本地目录作结构参照，
 * 此时工作台整体锁定，不会据此启用技能。
 */
async function liveSkillCatalog(cloud) {
  if (!cloud.snapshot().locked) {
    try { return await cloud.skills() } catch { /* 退回本地目录 */ }
  }
  return skillCatalog()
}
