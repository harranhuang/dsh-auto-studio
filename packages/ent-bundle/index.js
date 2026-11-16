/**
 * ent-bundle：橙果AI Host 半（P0）。
 *
 * 职责：
 *   1. 工作台 HTTP 路由（项目/文档/候选稿/资产/任务/质量/导出）；
 *   2. 把随包技能同步到 $DSH_HOME/skills；
 *   3. 业务工具不在这里注册——它们在 preset 作用域的 ./preset.js 里，
 *      只有选择「橙果AI」预设的会话才看得到当前阶段允许的 ent_* 工具。
 */
import { cp, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  acceptCandidate,
  bindProjectContext,
  createProject,
  exportNovel,
  exportStoryboardCsv,
  listAssets,
  listCandidates,
  listChapterHistory,
  listProjects,
  listReviews,
  projectOverview,
  readAssetFile,
  readCandidate,
  readChapter,
  rollbackChapter,
  projectsRoot,
  rejectCandidate,
  saveCandidate,
  saveChapter,
  getActiveProject,
  setActiveProject,
} from './lib/projects.js'
import { generateImage, imageProviderStatus } from './lib/images.js'
import { generateSpeech, ttsProviderStatus } from './lib/audio.js'
import { runConsistencyChecks } from './lib/checks.js'
import {
  cancelGenerationTask,
  getGenerationTask,
  listGenerationTasks,
  retryGenerationTask,
  startGenerationTask,
} from './lib/tasks.js'
import { GATEWAY_CONTRACT, OFFICIAL_SKILLS, PRODUCT, UPSTREAM_BASELINE } from './product.js'

export const name = 'ent-bundle'

export const inject = ['webServer', 'connection']

const API_PREFIX = '/api/ent-studio'
const SKILLS_DIR = fileURLToPath(new URL('./skills/', import.meta.url))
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

async function syncBundledSkills(ctx) {
  try {
    const dshHome = process.env.DSH_HOME ?? path.join(homedir(), '.dsh')
    const targetRoot = path.join(dshHome, 'skills')
    await mkdir(targetRoot, { recursive: true })
    for (const name of OFFICIAL_SKILLS.filter(skill => skill.stage === 'available').map(skill => skill.id)) {
      await cp(path.join(SKILLS_DIR, name), path.join(targetRoot, name), { recursive: true, force: true })
    }
    ctx.logger?.info?.('[ent-bundle] skills synced to ' + targetRoot)
  } catch (error) {
    ctx.logger?.warn?.(`[ent-bundle] skill sync failed: ${error?.message ?? error}`)
  }
}

function gatewayStatus() {
  const configured = Boolean(process.env.CHENGGUO_CLOUD_BASE_URL)
  return {
    mode: GATEWAY_CONTRACT.defaultMode,
    configured,
    connectionState: configured ? 'configured' : 'unconfigured',
    label: configured ? '托管服务已配置' : '服务未连接',
    customerGatewayAllowed: false,
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const parts = url.pathname.slice(API_PREFIX.length).split('/').filter(Boolean)
        const method = req.method ?? 'GET'

        // 与 dsh-media-desk 相同：插件路由不会自动鉴权，必须自行检查 Host/Origin + 会话凭证。
        const connection = ctx.get('connection')
        const rejection = connection?.requestRejection?.({ headers: req.headers })
        if (rejection) {
          sendJson(res, rejection, { ok: false, error: 'unauthorized' })
          return
        }

        if (parts.length === 1 && parts[0] === 'ping') {
          sendJson(res, 200, { ok: true, service: PRODUCT.id, version: '0.9.0', scope: PRODUCT.stage, root: projectsRoot(), time: new Date().toISOString() })
          return
        }

        if (parts.length === 1 && parts[0] === 'bootstrap' && method === 'GET') {
          sendJson(res, 200, {
            ok: true,
            product: PRODUCT,
            upstream: { ref: UPSTREAM_BASELINE.ref, commit: UPSTREAM_BASELINE.commit },
            gateway: gatewayStatus(),
            activeProject: await getActiveProject(),
            officialSkills: OFFICIAL_SKILLS,
          })
          return
        }

        if (parts.length === 1 && parts[0] === 'active-project') {
          if (method === 'GET') { sendJson(res, 200, { ok: true, ...(await getActiveProject()) }); return }
          if (method === 'PUT') {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, ...(await setActiveProject(body.projectId)) })
            return
          }
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'binding' && method === 'PUT') {
          const body = await readJsonBody(req)
          sendJson(res, 200, {
            ok: true,
            project: await bindProjectContext({
              projectId: parts[1],
              workspaceId: body.workspaceId,
              workspacePath: body.workspacePath,
              sessionId: body.sessionId,
            }),
          })
          return
        }

        if (parts.length === 1 && parts[0] === 'projects') {
          if (method === 'GET') { sendJson(res, 200, { ok: true, projects: await listProjects() }); return }
          if (method === 'POST') {
            const body = await readJsonBody(req)
            sendJson(res, 201, { ok: true, project: await createProject({ title: body.title, type: body.type }) })
            return
          }
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'overview' && method === 'GET') {
          sendJson(res, 200, { ok: true, ...(await projectOverview(parts[1])) })
          return
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'candidates') {
          if (method === 'GET') {
            sendJson(res, 200, { ok: true, candidates: await listCandidates({ projectId: parts[1], chapter: url.searchParams.get('chapter') ?? undefined, status: url.searchParams.get('status') ?? undefined }) })
            return
          }
          if (method === 'POST') {
            const body = await readJsonBody(req)
            sendJson(res, 201, { ok: true, candidate: await saveCandidate({ projectId: parts[1], chapter: body.chapter, content: body.content, note: body.note }) })
            return
          }
        }

        if (parts.length === 5 && parts[0] === 'projects' && parts[2] === 'candidates' && parts[4] === 'accept' && method === 'POST') {
          sendJson(res, 200, { ok: true, ...(await acceptCandidate({ projectId: parts[1], candidateId: parts[3] })) })
          return
        }

        if (parts.length === 5 && parts[0] === 'projects' && parts[2] === 'candidates' && parts[4] === 'reject' && method === 'POST') {
          const body = await readJsonBody(req)
          sendJson(res, 200, { ok: true, ...(await rejectCandidate({ projectId: parts[1], candidateId: parts[3], reason: body.reason })) })
          return
        }

        if (parts.length === 2 && parts[0] === 'projects' && parts[1] === 'export') {
          // 不会到达：export 是 /projects/:id/export（3 段），保留防御
          sendJson(res, 404, { ok: false, error: 'not-found' })
          return
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'export' && method === 'POST') {
          const body = await readJsonBody(req)
          const projectId = parts[1]
          if (body.kind === 'novel') { sendJson(res, 200, { ok: true, ...(await exportNovel(projectId)) }); return }
          if (body.kind === 'storyboard') { sendJson(res, 200, { ok: true, ...(await exportStoryboardCsv({ projectId, name: body.name })) }); return }
          throw Object.assign(new Error('kind must be novel or storyboard'), { status: 400 })
        }

        // ---- P3：章节编辑 / 候选稿详情 / 资产 / 图像生成 ----
        if (parts.length === 4 && parts[0] === 'projects' && parts[2] === 'chapters') {
          const projectId = parts[1]
          const name = decodeURIComponent(parts[3])
          if (method === 'GET') { sendJson(res, 200, { ok: true, ...(await readChapter({ projectId, name })) }); return }
          if (method === 'PUT') {
            const body = await readJsonBody(req)
            sendJson(res, 200, { ok: true, ...(await saveChapter({ projectId, name, content: body.content })) })
            return
          }
        }

        if (parts.length === 4 && parts[0] === 'projects' && parts[2] === 'candidates' && method === 'GET') {
          sendJson(res, 200, { ok: true, candidate: await readCandidate({ projectId: parts[1], candidateId: parts[3] }) })
          return
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'assets' && method === 'GET') {
          sendJson(res, 200, { ok: true, assets: await listAssets(parts[1]), provider: imageProviderStatus(), ttsProvider: ttsProviderStatus() })
          return
        }

        if (parts.length === 4 && parts[0] === 'projects' && parts[2] === 'assets' && method === 'GET') {
          const asset = await readAssetFile({ projectId: parts[1], file: decodeURIComponent(parts[3]) })
          res.statusCode = 200
          res.setHeader('content-type', asset.mime)
          res.setHeader('cache-control', 'private, max-age=60')
          res.end(asset.bytes)
          return
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'images' && method === 'POST') {
          const body = await readJsonBody(req)
          sendJson(res, 200, {
            ok: true,
            asset: await generateImage({ projectId: parts[1], prompt: body.prompt, name: body.name, size: body.size }),
            provider: imageProviderStatus(),
          })
          return
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'audio' && method === 'POST') {
          const body = await readJsonBody(req)
          sendJson(res, 200, {
            ok: true,
            asset: await generateSpeech({ projectId: parts[1], text: body.text, name: body.name, voice: body.voice }),
            ttsProvider: ttsProviderStatus(),
          })
          return
        }

        // ---- P7：确定性检查 / 章节历史回滚 ----
        if (parts.length === 5 && parts[0] === 'projects' && parts[2] === 'chapters' && parts[4] === 'history' && method === 'GET') {
          sendJson(res, 200, { ok: true, history: await listChapterHistory({ projectId: parts[1], name: decodeURIComponent(parts[3]) }) })
          return
        }

        if (parts.length === 5 && parts[0] === 'projects' && parts[2] === 'chapters' && parts[4] === 'rollback' && method === 'POST') {
          const body = await readJsonBody(req)
          sendJson(res, 200, { ok: true, ...(await rollbackChapter({ projectId: parts[1], name: decodeURIComponent(parts[3]), file: body.file })) })
          return
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'checks' && method === 'POST') {
          const body = await readJsonBody(req)
          sendJson(res, 200, { ok: true, ...(await runConsistencyChecks({ projectId: parts[1], scope: body.scope })) })
          return
        }

        // ---- P6：生成任务队列 ----
        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'tasks') {
          if (method === 'GET') {
            sendJson(res, 200, { ok: true, tasks: await listGenerationTasks(parts[1], { status: url.searchParams.get('status') ?? undefined }) })
            return
          }
          if (method === 'POST') {
            const body = await readJsonBody(req)
            const params = body.params ?? { name: body.name, prompt: body.prompt, text: body.text, voice: body.voice, size: body.size }
            sendJson(res, 202, { ok: true, task: await startGenerationTask({ projectId: parts[1], kind: body.kind, params }) })
            return
          }
        }

        if (parts.length === 4 && parts[0] === 'projects' && parts[2] === 'tasks' && method === 'GET') {
          sendJson(res, 200, { ok: true, task: await getGenerationTask(parts[1], parts[3]) })
          return
        }

        if (parts.length === 5 && parts[0] === 'projects' && parts[2] === 'tasks' && parts[4] === 'cancel' && method === 'POST') {
          sendJson(res, 200, { ok: true, task: await cancelGenerationTask(parts[1], parts[3]) })
          return
        }

        if (parts.length === 5 && parts[0] === 'projects' && parts[2] === 'tasks' && parts[4] === 'retry' && method === 'POST') {
          sendJson(res, 200, { ok: true, task: await retryGenerationTask(parts[1], parts[3]) })
          return
        }

        if (parts.length === 3 && parts[0] === 'projects' && parts[2] === 'reviews' && method === 'GET') {
          sendJson(res, 200, { ok: true, reviews: await listReviews(parts[1]) })
          return
        }

        sendJson(res, 404, { ok: false, error: 'not-found', path: url.pathname })
      } catch (error) {
        sendJson(res, error?.status ?? 400, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }), 'ent-studio: /api/ent-studio routes')

  ctx.logger?.info?.(`[ent-bundle] ${PRODUCT.name} ${PRODUCT.stage} ready: routes (tools live in preset scope)`)
  void syncBundledSkills(ctx)
}
