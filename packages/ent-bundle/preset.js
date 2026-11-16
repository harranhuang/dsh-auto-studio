/**
 * ent-bundle：橙果AI preset 的伴生插件（P0）。
 *
 * 只把业务工具注册在「文娱工作台」preset 作用域内：其他模式的会话看不到
 * ent_* 工具，减少上下文占用与误用。
 *
 * 数据/路由仍由 Host 半（index.js）提供；本文件只做工具注册。
 */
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
  getActiveProject,
  readCandidate,
  readChapter,
  readDoc,
  rollbackChapter,
  rejectCandidate,
  saveCandidate,
  saveChapter,
  saveDoc,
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

export const name = 'ent-tools'

/** 工具注册表由宿主提供；preset 作用域决定可见性。 */
export const inject = ['tools']

const TEXT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
}

const P0_READ_DOC_KINDS = ['world', 'characters', 'outline', 'chapter', 'review']
const P0_WRITE_DOC_KINDS = ['world', 'characters', 'outline', 'review']

const TOOL_DEFS = [
  {
    name: 'ent_project_create',
    description: 'Create a novel project workspace. P0/P1 expose novels only.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Project title (1..80 characters).' },
        type: { type: 'string', enum: ['novel'], description: 'Project type; must be novel in P0/P1.' },
      },
      required: ['title', 'type'],
    },
    async execute(args) { return createProject({ title: args.title, type: 'novel' }) },
  },
  {
    name: 'ent_project_list',
    description: 'List existing entertainment projects in the workspace.',
    parameters: {
      type: 'object',
      properties: { type: { type: 'string', enum: ['novel'], description: 'Optional type filter.' } },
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
    name: 'ent_project_active_get',
    description: 'Read the active Chengguo AI project shared by the desktop workbench and Agent.',
    parameters: { type: 'object', properties: {} },
    async execute() { return getActiveProject() },
  },
  {
    name: 'ent_project_activate',
    description: 'Set the active project shared by the desktop workbench and Agent.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' } },
      required: ['projectId'],
    },
    async execute(args) { return setActiveProject(args.projectId) },
  },
  {
    name: 'ent_project_bind_context',
    description: 'Bind a project to real DSH workspace/session identifiers. Omit unknown fields instead of inventing values.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        workspaceId: { type: 'string' },
        workspacePath: { type: 'string' },
        sessionId: { type: 'string' },
      },
      required: ['projectId'],
    },
    async execute(args) { return bindProjectContext(args) },
  },
  {
    name: 'ent_doc_read',
    description: 'Read one structured document of a project (world bible, characters, outline, chapter, episode, storyboard, review).',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        kind: { type: 'string', enum: P0_READ_DOC_KINDS },
        name: { type: 'string', description: 'Document name for chapter/review.' },
      },
      required: ['projectId', 'kind'],
    },
    async execute(args) {
      if (!P0_READ_DOC_KINDS.includes(args.kind)) throw new Error('document kind is not available in the current product stage')
      return readDoc({ projectId: args.projectId, kind: args.kind, name: args.name })
    },
  },
  {
    name: 'ent_doc_save',
    description: 'Create or replace novel planning/review data. Formal chapters are excluded: save a candidate and wait for explicit acceptance.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        kind: { type: 'string', enum: P0_WRITE_DOC_KINDS },
        name: { type: 'string', description: 'Required for review documents.' },
        content: { description: 'Structured JSON value.' },
      },
      required: ['projectId', 'kind', 'content'],
    },
    async execute(args) {
      if (!P0_WRITE_DOC_KINDS.includes(args.kind)) throw new Error('formal chapters must use the candidate acceptance flow')
      return saveDoc({ projectId: args.projectId, kind: args.kind, name: args.name, content: args.content })
    },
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
  {
    name: 'ent_tts_generate',
    description: 'Generate a voice-over (TTS) clip through the configured OpenAI-compatible provider, save it as an audio asset, and record cost in the run ledger.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        text: { type: 'string', description: 'Voice-over text (max 5000 characters).' },
        name: { type: 'string', description: 'Asset id / file stem, e.g. vo-ep001-001 or linxia-line01.' },
        voice: { type: 'string', description: 'Optional voice id (provider specific); defaults to ENT_TTS_VOICE.' },
      },
      required: ['projectId', 'text', 'name'],
    },
    async execute(args) { return generateSpeech({ projectId: args.projectId, text: args.text, name: args.name, voice: args.voice }) },
  },
  {
    name: 'ent_tts_status',
    description: 'Report whether the TTS provider is configured, plus model/voice/cost/budget defaults.',
    parameters: {
      type: 'object',
      properties: {},
    },
    async execute() { return ttsProviderStatus() },
  },
  {
    name: 'ent_task_start',
    description: 'Queue a background image or TTS generation task (survives as a task record; poll with ent_task_get/list).',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        kind: { type: 'string', enum: ['image', 'tts'] },
        name: { type: 'string', description: 'Asset id / file stem.' },
        prompt: { type: 'string', description: 'Image prompt (kind=image).' },
        text: { type: 'string', description: 'Voice-over text (kind=tts).' },
        voice: { type: 'string', description: 'Optional TTS voice id.' },
        size: { type: 'string', description: 'Optional image size.' },
      },
      required: ['projectId', 'kind', 'name'],
    },
    async execute(args) {
      const params = { name: args.name, prompt: args.prompt, text: args.text, voice: args.voice, size: args.size }
      return startGenerationTask({ projectId: args.projectId, kind: args.kind, params })
    },
  },
  {
    name: 'ent_task_list',
    description: 'List generation tasks of a project, optionally filtered by status.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        status: { type: 'string', enum: ['queued', 'running', 'succeeded', 'failed', 'cancelled'] },
      },
      required: ['projectId'],
    },
    async execute(args) { return { tasks: await listGenerationTasks(args.projectId, { status: args.status }) } },
  },
  {
    name: 'ent_task_get',
    description: 'Read one generation task by id.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, taskId: { type: 'string' } },
      required: ['projectId', 'taskId'],
    },
    async execute(args) { return getGenerationTask(args.projectId, args.taskId) },
  },
  {
    name: 'ent_task_cancel',
    description: 'Cancel a queued or running generation task.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, taskId: { type: 'string' } },
      required: ['projectId', 'taskId'],
    },
    async execute(args) { return cancelGenerationTask(args.projectId, args.taskId) },
  },
  {
    name: 'ent_task_retry',
    description: 'Retry a failed or cancelled generation task with the same parameters (creates a new task).',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, taskId: { type: 'string' } },
      required: ['projectId', 'taskId'],
    },
    async execute(args) { return retryGenerationTask(args.projectId, args.taskId) },
  },
  {
    name: 'ent_check_consistency',
    description: 'Run deterministic consistency checks (no model call) and save the report under reviews/consistency-<scope>.json.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        scope: { type: 'string', enum: ['all', 'novel', 'drama'], description: 'Check scope, default all.' },
      },
      required: ['projectId'],
    },
    async execute(args) { return runConsistencyChecks({ projectId: args.projectId, scope: args.scope ?? 'all' }) },
  },
  {
    name: 'ent_chapter_history_list',
    description: 'List history snapshots of one chapter.',
    parameters: {
      type: 'object',
      properties: { projectId: { type: 'string' }, name: { type: 'string' } },
      required: ['projectId', 'name'],
    },
    async execute(args) { return { history: await listChapterHistory({ projectId: args.projectId, name: args.name }) } },
  },
  {
    name: 'ent_chapter_rollback',
    description: 'Restore one chapter from a history snapshot (current version is snapshotted first).',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        name: { type: 'string' },
        file: { type: 'string', description: 'History file name from ent_chapter_history_list.' },
      },
      required: ['projectId', 'name', 'file'],
    },
    async execute(args) { return rollbackChapter({ projectId: args.projectId, name: args.name, file: args.file }) },
  },
]

const P0_TOOL_NAMES = new Set([
  'ent_project_create',
  'ent_project_list',
  'ent_project_overview',
  'ent_project_active_get',
  'ent_project_activate',
  'ent_project_bind_context',
  'ent_doc_read',
  'ent_doc_save',
  'ent_chapter_candidate_save',
  'ent_chapter_candidates_list',
  'ent_chapter_candidate_read',
  'ent_chapter_candidate_accept',
  'ent_chapter_candidate_reject',
  'ent_novel_export',
  'ent_reviews_list',
  'ent_check_consistency',
  'ent_chapter_history_list',
  'ent_chapter_rollback',
])

export function apply(ctx) {
  const definitions = TOOL_DEFS.filter(definition => P0_TOOL_NAMES.has(definition.name))
  for (const definition of definitions) {
    ctx.effect(() => ctx.tools.register({ ...definition, output: TEXT_OUTPUT }), `ent-studio: tool ${definition.name}`)
  }
  ctx.logger?.info?.(`[ent-bundle] P0 preset tools registered: ${definitions.length}`)
}
