/**
 * ent-bundle：Host 半（P2）。
 *
 * 职责：
 *   1. 工作台 HTTP 路由（项目/候选稿/导出）；
 *   2. 注册模型工具（项目、文档、候选稿、导出）；
 *   3. 把随包技能同步到 $DSH_HOME/skills（P2 仍为全局；P3 改 preset 作用域）。
 */
import { cp, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DOC_KINDS,
  PROJECT_TYPES,
  acceptCandidate,
  createProject,
  exportNovel,
  exportStoryboardCsv,
  listAssets,
  listCandidates,
  listProjects,
  listReviews,
  projectOverview,
  readAssetFile,
  readCandidate,
  readChapter,
  readDoc,
  rejectCandidate,
  saveCandidate,
  saveChapter,
  saveDoc,
} from './lib/projects.js'
import { generateImage, imageProviderStatus } from './lib/images.js'

export const name = 'ent-bundle'

export const inject = ['webServer', 'tools', 'connection']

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
    for (const name of ['novel-chapter', 'drama-storyboard', 'consistency-check']) {
      await cp(path.join(SKILLS_DIR, name), path.join(targetRoot, name), { recursive: true, force: true })
    }
    ctx.logger?.info?.('[ent-bundle] skills synced to ' + targetRoot)
  } catch (error) {
    ctx.logger?.warn?.(`[ent-bundle] skill sync failed: ${error?.message ?? error}`)
  }
}

const TEXT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
}

const TOOL_DEFS = [
  {
    name: 'ent_project_create',
    description: 'Create a novel / short-drama / motion-comic project workspace with its standard directories.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Project title (1..80 characters).' },
        type: { type: 'string', enum: PROJECT_TYPES, description: 'Project type.' },
      },
      required: ['title', 'type'],
    },
    async execute(args) { return createProject({ title: args.title, type: args.type }) },
  },
  {
    name: 'ent_project_list',
    description: 'List existing entertainment projects in the workspace.',
    parameters: {
      type: 'object',
      properties: { type: { type: 'string', enum: PROJECT_TYPES, description: 'Optional type filter.' } },
    },
    async execute(args) {
      const projects = await listProjects()
      return { projects: args.type ? projects.filter(project => project.type === args.type) : projects }
    },
  },
  {
    name: 'ent_project_overview',
    description: 'Read one project overview: chapters, candidates (pending counts) and storyboards.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    async execute(args) { return projectOverview(args.projectId) },
  },
  {
    name: 'ent_doc_read',
    description: 'Read one structured document of a project (world bible, characters, outline, chapter, episode, storyboard, review).',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        kind: { type: 'string', enum: DOC_KINDS },
        name: { type: 'string', description: 'Document name for chapter/episode/storyboard/review.' },
      },
      required: ['projectId', 'kind'],
    },
    async execute(args) { return readDoc({ projectId: args.projectId, kind: args.kind, name: args.name }) },
  },
  {
    name: 'ent_doc_save',
    description: 'Create or replace one structured document in a project. Chapters/episodes are markdown; world/characters/outline/storyboard/review are JSON.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        kind: { type: 'string', enum: DOC_KINDS },
        name: { type: 'string' },
        content: { description: 'Markdown string for chapter/episode; JSON value for others.' },
      },
      required: ['projectId', 'kind', 'content'],
    },
    async execute(args) { return saveDoc({ projectId: args.projectId, kind: args.kind, name: args.name, content: args.content }) },
  },
  {
    name: 'ent_chapter_candidate_save',
    description: 'Save a candidate draft for a chapter. Never overwrites the official chapter; the author must accept it.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        chapter: { type: 'string', description: 'Chapter name, e.g. ch-001.' },
        content: { type: 'string', description: 'Markdown draft content.' },
        note: { type: 'string', description: 'Short note about this draft (what changed and why).' },
      },
      required: ['projectId', 'chapter', 'content'],
    },
    async execute(args) { return saveCandidate({ projectId: args.projectId, chapter: args.chapter, content: args.content, note: args.note }) },
  },
  {
    name: 'ent_chapter_candidates_list',
    description: 'List candidate drafts of a project, optionally filtered by chapter or status.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        chapter: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'accepted', 'rejected'] },
      },
      required: ['projectId'],
    },
    async execute(args) { return { candidates: await listCandidates({ projectId: args.projectId, chapter: args.chapter, status: args.status }) } },
  },
  {
    name: 'ent_chapter_candidate_read',
    description: 'Read one candidate draft with its full markdown content.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, candidateId: { type: 'string' } },
      required: ['projectId', 'candidateId'],
    },
    async execute(args) { return readCandidate({ projectId: args.projectId, candidateId: args.candidateId }) },
  },
  {
    name: 'ent_chapter_candidate_accept',
    description: 'Accept a pending candidate: write it to the official chapter, keep the previous version in history.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, candidateId: { type: 'string' } },
      required: ['projectId', 'candidateId'],
    },
    async execute(args) { return acceptCandidate({ projectId: args.projectId, candidateId: args.candidateId }) },
  },
  {
    name: 'ent_chapter_candidate_reject',
    description: 'Reject a pending candidate with an optional reason.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, candidateId: { type: 'string' }, reason: { type: 'string' } },
      required: ['projectId', 'candidateId'],
    },
    async execute(args) { return rejectCandidate({ projectId: args.projectId, candidateId: args.candidateId, reason: args.reason }) },
  },
  {
    name: 'ent_novel_export',
    description: 'Export all official chapters of a project into exports/novel.md.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    async execute(args) { return exportNovel(args.projectId) },
  },
  {
    name: 'ent_storyboard_export_csv',
    description: 'Export one storyboard JSON into a shot-table CSV under exports/.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, name: { type: 'string', description: 'Storyboard name, e.g. ep-001.' } },
      required: ['projectId', 'name'],
    },
    async execute(args) { return exportStoryboardCsv({ projectId: args.projectId, name: args.name }) },
  },
  {
    name: 'ent_image_generate',
    description: 'Generate one image through the configured OpenAI-compatible image provider, save it as a project asset, and record cost in the run ledger.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        prompt: { type: 'string', description: 'Image prompt.' },
        name: { type: 'string', description: 'Asset id / file stem, e.g. cover-001 or chr-linxia.' },
        size: { type: 'string', description: 'Optional size, e.g. 1024x1024.' },
      },
      required: ['projectId', 'prompt', 'name'],
    },
    async execute(args) { return generateImage({ projectId: args.projectId, prompt: args.prompt, name: args.name, size: args.size }) },
  },
  {
    name: 'ent_assets_list',
    description: 'List generated/imported image assets of a project, including prompt, model and cost metadata.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    async execute(args) { return { assets: await listAssets(args.projectId), provider: imageProviderStatus() } },
  },
  {
    name: 'ent_reviews_list',
    description: 'List review results stored under reviews/ for a project.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    async execute(args) { return { reviews: await listReviews(args.projectId) } },
  },
]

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
          sendJson(res, 200, { ok: true, service: 'ent-studio', version: '0.4.0', scope: 'P3', time: new Date().toISOString() })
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
          sendJson(res, 200, { ok: true, assets: await listAssets(parts[1]), provider: imageProviderStatus() })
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

  for (const definition of TOOL_DEFS) {
    ctx.effect(() => ctx.tools.register({ ...definition, output: TEXT_OUTPUT }), `ent-studio: tool ${definition.name}`)
  }

  ctx.logger?.info?.(`[ent-bundle] ready: routes + ${TOOL_DEFS.length} tools`)
  void syncBundledSkills(ctx)
}
