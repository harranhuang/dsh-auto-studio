/**
 * ent-bundle：Host 半（P1）。
 *
 * 职责：
 *   1. 工作台 HTTP 路由（项目列表/创建 + 健康检查）；
 *   2. 注册 4 个模型工具（项目创建/列表、文档读写）；
 *   3. 把随包技能同步到 $DSH_HOME/skills（P1；后续改为 preset 作用域托管）。
 *
 * 注意：
 *   - 生产环境需加鉴权（参考 dsh-media-desk 的 connection.requestRejection）；
 *   - 工具目前注册在全局，P1 先保证可用；P2 用 preset 隔离服务做白名单。
 */
import { cp, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  DOC_KINDS,
  PROJECT_TYPES,
  createProject,
  listProjects,
  readDoc,
  saveDoc,
} from './lib/projects.js'

export const name = 'ent-bundle'

/** Web 路由 + 工具注册表。 */
export const inject = ['webServer', 'tools']

const API_PREFIX = '/api/ent-studio'
const SKILLS_DIR = fileURLToPath(new URL('./skills/', import.meta.url))
const MAX_BODY = 1_000_000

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

/** 把随包技能同步到用户技能根（P1 简化；后续改为 preset 作用域）。 */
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
    async execute(args) {
      return createProject({ title: args.title, type: args.type })
    },
  },
  {
    name: 'ent_project_list',
    description: 'List existing entertainment projects in the workspace.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: PROJECT_TYPES, description: 'Optional type filter.' },
      },
    },
    async execute(args) {
      const projects = await listProjects()
      return { projects: args.type ? projects.filter(project => project.type === args.type) : projects }
    },
  },
  {
    name: 'ent_doc_read',
    description: 'Read one structured document of a project (world bible, characters, outline, chapter, episode, storyboard).',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project id returned by ent_project_create/list.' },
        kind: { type: 'string', enum: DOC_KINDS, description: 'Document kind.' },
        name: { type: 'string', description: 'Document name for chapter/episode/storyboard, e.g. ch-001 or ep-001.' },
      },
      required: ['projectId', 'kind'],
    },
    async execute(args) {
      return readDoc({ projectId: args.projectId, kind: args.kind, name: args.name })
    },
  },
  {
    name: 'ent_doc_save',
    description: 'Create or replace one structured document in a project. Chapters/episodes are markdown; world/characters/outline/storyboard are JSON.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Project id returned by ent_project_create/list.' },
        kind: { type: 'string', enum: DOC_KINDS, description: 'Document kind.' },
        name: { type: 'string', description: 'Document name for chapter/episode/storyboard, e.g. ch-001 or ep-001.' },
        content: { description: 'Markdown string for chapter/episode; JSON value for world/characters/outline/storyboard.' },
      },
      required: ['projectId', 'kind', 'content'],
    },
    async execute(args) {
      return saveDoc({ projectId: args.projectId, kind: args.kind, name: args.name, content: args.content })
    },
  },
]

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const rel = url.pathname.slice(API_PREFIX.length) || '/'

        if (rel === '/ping' && (req.method === 'GET' || req.method === 'HEAD')) {
          sendJson(res, 200, { ok: true, service: 'ent-studio', version: '0.2.0', scope: 'P1', time: new Date().toISOString() })
          return
        }

        if (rel === '/projects' && req.method === 'GET') {
          sendJson(res, 200, { ok: true, projects: await listProjects() })
          return
        }

        if (rel === '/projects' && req.method === 'POST') {
          const body = await readJsonBody(req)
          sendJson(res, 201, { ok: true, project: await createProject({ title: body.title, type: body.type }) })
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

  ctx.logger?.info?.('[ent-bundle] ready: routes + 4 tools')
  void syncBundledSkills(ctx)
}
