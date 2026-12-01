/**
 * ent-bundle：橙果AI preset 的伴生插件（P2）。
 *
 * 只在「橙果AI」preset 作用域内注册：
 *   - 官方技能提供方（技能只在橙果AI会话里可见）；
 *   - 小说生产线业务工具。
 *
 * 工具边界：
 *   - Agent 可以读状态、读写阶段产物、推进阶段、保存场景候选稿、运行检查、导出、保存审稿报告；
 *   - Agent 不能批准门禁、不能采纳候选稿、不能直接写正式正文——这些只在工作台由用户操作；
 *   - 未登录、无有效卡或连不上云端时，所有工具直接返回原因，不做任何读写。
 */
import { requireUnlocked } from './lib/cloud-state.js'
import { getActiveProject, getProject, listProjects } from './lib/projects.js'
import {
  ARTIFACTS,
  listSceneCandidates,
  novelStatus,
  readArtifact,
  readScene,
  readSceneCandidate,
  saveArtifact,
  saveSceneCandidate,
  setStage,
} from './lib/novel.js'
import { analyzeText, checkNovel } from './lib/novel-checks.js'
import { exportNovelDelivery } from './lib/novel-export.js'
import { createNovelProject, saveNovelReview } from './lib/novel-project.js'
import { DRAMA_TOOL_DEFS } from './lib/drama-tools.js'
import { GATEWAY_TOOL_DEFS } from './lib/gateway.js'
import { registerOfficialSkills } from './lib/skills.js'

export const name = 'ent-tools'

export const inject = ['tools', 'skills']

const TEXT_OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
}

const ARTIFACT_KEYS = Object.keys(ARTIFACTS)

/** 未显式给 projectId 时使用工作台当前项目；两者都没有则报错，绝不猜测。 */
async function resolveProjectId(projectId) {
  if (typeof projectId === 'string' && projectId) {
    assertNovel(await getProject(projectId))
    return projectId
  }
  const active = await getActiveProject()
  if (!active.projectId) throw new Error('no active project: ask the user to select or create a novel project in the 橙果AI workbench, or call ent_novel_create')
  assertNovel(await getProject(active.projectId))
  return active.projectId
}

/** 小说工具只处理小说项目；当前项目是漫剧时直接指向对应的 ent_drama_* 工具，而不是报“未初始化”。 */
function assertNovel(project) {
  if (project.type !== 'novel') throw new Error(`project "${project.title}" is a ${project.type} project; use the ent_${project.type}_* tools instead`)
}

const PROJECT_ID = { type: 'string', description: 'Project id (p-xxxxxxxx). Omit to use the workbench active project.' }

export const TOOL_DEFS = [
  {
    name: 'ent_novel_status',
    description: 'Read the active novel project: stage S0–S6, gates G0–G5 (user-approved only), bound official skill, artifacts with unfilled placeholders, accepted scenes, pending scene candidates, targets and the next stage/gate. Call this first in every turn.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID } },
    async execute(args) { return novelStatus(await resolveProjectId(args.projectId)) },
  },
  {
    name: 'ent_novel_list',
    description: 'List novel projects in the workbench.',
    parameters: { type: 'object', properties: {} },
    async execute() {
      const active = await getActiveProject()
      const projects = (await listProjects()).filter(project => project.type === 'novel')
      return { activeProjectId: active.projectId, projects: projects.map(project => ({ id: project.id, title: project.title, updatedAt: project.updatedAt })) }
    },
  },
  {
    name: 'ent_novel_create',
    description: 'Create a NEW novel project and make it active. Only call this when ent_novel_status reports no active project, or when the user explicitly asks for another, separate work. Never call it to start writing in the project the user already opened.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Work title, 1..80 characters.' },
        length: { type: 'string', enum: ['short', 'medium'], description: 'short 8000–15000 / medium 30000–50000 Chinese characters.' },
        style: { type: 'string', enum: ['zhihu', 'miniprogram', 'dushi'], description: 'Writing style.' },
        perspective: { type: 'string', enum: ['first_person', 'third_person_limited'] },
        confirmNewWork: { type: 'boolean', description: 'Must be true when a project is already active: the user explicitly asked for a separate new work.' },
      },
      required: ['title', 'length', 'style'],
    },
    async execute(args) {
      const active = await getActiveProject()
      if (active.projectId && args.confirmNewWork !== true) {
        const current = await getProject(active.projectId)
        throw new Error(`project "${current.title}" (${current.id}) is already active; work in it via ent_novel_status. Only pass confirmNewWork=true if the user explicitly asked for a separate new work.`)
      }
      return createNovelProject({ title: args.title, length: args.length, style: args.style, perspective: args.perspective, activate: true })
    },
  },
  {
    name: 'ent_novel_artifact_read',
    description: 'Read one stage artifact in full (brief 01, concepts 02, characters 03, outline 04, submission 07, selfcheck 08, coldread 09).',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, artifact: { type: 'string', enum: ARTIFACT_KEYS } },
      required: ['artifact'],
    },
    async execute(args) { return readArtifact({ projectId: await resolveProjectId(args.projectId), artifact: args.artifact }) },
  },
  {
    name: 'ent_novel_artifact_save',
    description: 'Replace one stage artifact. First call ent_novel_artifact_read and edit THAT text: keep every "## " heading and every "- **字段**：" line exactly, replace only the 待填写 values. Saves that drop template headings or fields are rejected. The previous version is kept in history; changing an artifact revokes the gate that approved it and all later gates. The result reports unfilledLines still left.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        artifact: { type: 'string', enum: ARTIFACT_KEYS },
        content: { type: 'string', description: 'Complete markdown file content.' },
      },
      required: ['artifact', 'content'],
    },
    async execute(args) { return saveArtifact({ projectId: await resolveProjectId(args.projectId), artifact: args.artifact, content: args.content }) },
  },
  {
    name: 'ent_novel_stage_set',
    description: 'Move the project to a stage. Advancing is one step at a time and requires the stage gate to be approved by the user in the workbench; moving back is always allowed.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, stage: { type: 'string', enum: ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6'] } },
      required: ['stage'],
    },
    async execute(args) { return setStage({ projectId: await resolveProjectId(args.projectId), stage: args.stage }) },
  },
  {
    name: 'ent_scene_candidate_save',
    description: 'Save the prose of one scene (正文/第NN场) as a pending candidate for the user to review. Never writes formal text. Available from stage S4. One scene per call.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        scene: { type: 'integer', description: 'Scene number matching the outline (1-based).' },
        content: { type: 'string', description: 'Scene markdown, starting with "# 第NN场 标题".' },
        note: { type: 'string', description: 'One line: what this draft does or changes.' },
      },
      required: ['scene', 'content'],
    },
    async execute(args) { return saveSceneCandidate({ projectId: await resolveProjectId(args.projectId), scene: args.scene, content: args.content, note: args.note }) },
  },
  {
    name: 'ent_scene_candidates_list',
    description: 'List scene candidates (pending / accepted / rejected / superseded) without their full text.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, status: { type: 'string', enum: ['pending', 'accepted', 'rejected', 'superseded'] } },
    },
    async execute(args) { return { candidates: await listSceneCandidates({ projectId: await resolveProjectId(args.projectId), status: args.status }) } },
  },
  {
    name: 'ent_scene_candidate_read',
    description: 'Read one scene candidate with full text, including the reason if the user rejected it.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, candidateId: { type: 'string' } },
      required: ['candidateId'],
    },
    async execute(args) { return readSceneCandidate({ projectId: await resolveProjectId(args.projectId), candidateId: args.candidateId }) },
  },
  {
    name: 'ent_scene_read',
    description: 'Read the accepted formal text of one scene.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, scene: { type: 'integer' } },
      required: ['scene'],
    },
    async execute(args) { return readScene({ projectId: await resolveProjectId(args.projectId), scene: args.scene }) },
  },
  {
    name: 'ent_novel_check',
    description: 'Run the skill\'s deterministic checks (structure, word counts, scene sequence, placeholders, perspective, gates). Passing does not mean the writing is good.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, stage: { type: 'string', enum: ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6'], description: 'Defaults to the current stage.' } },
    },
    async execute(args) { return checkNovel({ projectId: await resolveProjectId(args.projectId), stage: args.stage }) },
  },
  {
    name: 'ent_novel_stats',
    description: 'Describe a text: character count, paragraph/sentence length, dialogue ratio, first-person ratio, repeated 4-grams, AI-cliché hits. Descriptive only. Pass scene for one accepted scene, or candidateId for one candidate.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, scene: { type: 'integer' }, candidateId: { type: 'string' } },
    },
    async execute(args) {
      const projectId = await resolveProjectId(args.projectId)
      if (args.candidateId) return analyzeText((await readSceneCandidate({ projectId, candidateId: args.candidateId })).content)
      if (args.scene) return analyzeText((await readScene({ projectId, scene: args.scene })).content)
      const status = await novelStatus(projectId)
      const texts = []
      for (const scene of status.scenes) texts.push((await readScene({ projectId, scene: scene.scene })).content)
      return analyzeText(texts.join('\n\n'))
    },
  },
  {
    name: 'ent_novel_review_save',
    description: 'Save a mode-B review report (markdown, following the skill review template) under reviews/.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        name: { type: 'string', description: 'Short file stem, e.g. review-r1.' },
        content: { type: 'string' },
        conclusion: { type: 'string', enum: ['通过', '有条件通过', '返修后复验', '不通过'] },
      },
      required: ['name', 'content', 'conclusion'],
    },
    async execute(args) { return saveNovelReview({ projectId: await resolveProjectId(args.projectId), name: args.name, content: args.content, conclusion: args.conclusion }) },
  },
  {
    name: 'ent_novel_export',
    description: 'Build the delivery package in 交付/ (全文.md, 投稿包, 项目说明, manifest.json with SHA-256) from accepted scenes. Available from S4; before S6 with G5 approved the package is marked draft.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID } },
    async execute(args) { return exportNovelDelivery(await resolveProjectId(args.projectId)) },
  },
]

/** 每个工具执行前先检查授权；锁定时不读不写，直接告诉 Agent 原因。 */
function guarded(definition) {
  return {
    ...definition,
    async execute(args, ...rest) {
      requireUnlocked()
      return definition.execute(args, ...rest)
    },
  }
}

export function apply(ctx) {
  registerOfficialSkills(ctx)
  for (const definition of [...TOOL_DEFS, ...DRAMA_TOOL_DEFS, ...GATEWAY_TOOL_DEFS]) {
    ctx.effect(() => ctx.tools.register({ ...guarded(definition), output: TEXT_OUTPUT }), `ent-studio: tool ${definition.name}`)
  }
  ctx.logger?.info?.(`[ent-bundle] P4.5 preset ready: ${TOOL_DEFS.length} novel tools + ${DRAMA_TOOL_DEFS.length} drama tools + ${GATEWAY_TOOL_DEFS.length} gateway tools + official skills`)
}
