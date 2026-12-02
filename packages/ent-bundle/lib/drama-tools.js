/**
 * 漫剧业务工具（P3）：Agent 只能读状态、写阶段产物、按镜修改分镜、跑检查、导出与导入 CSV。
 * 没有批准门禁的工具，也没有整集重写分镜的入口；阶段与门禁的前置条件由 drama.js 强制。
 */
import { getActiveProject, getProject, listProjects } from './projects.js'
import {
  ARTIFACTS, STAGE_ORDER, addShot, applyStoryboardCsv, checkDrama, deleteShot, dramaStatus, exportStoryboardCsv,
  previewStoryboardCsv, readArtifact, readShot, saveArtifact, saveCast, setStage, updateShot,
} from './drama.js'
import { listAssets, assetPath, ASSET_KINDS } from './assets.js'
import { shotAssets } from './drama-images.js'
import { deliverBuild, deliverCheck } from './deliver.js'
import { createDramaProject } from './drama-project.js'
import { SKILL_STAGES, runDramaSkill } from './drama-skills.js'

const PROJECT_ID = { type: 'string', description: 'Project id (p-xxxxxxxx). Omit to use the workbench active project.' }
const SHOT_ID = { type: 'string', description: 'Shot id such as E001-S02-SH005, taken from ent_drama_status.' }
const ARTIFACT_KEYS = Object.keys(ARTIFACTS)

/** 未显式给 projectId 时使用工作台当前项目；它必须是漫剧项目，绝不猜测。 */
async function resolveProjectId(projectId) {
  if (typeof projectId === 'string' && projectId) {
    const project = await getProject(projectId)
    if (project.type !== 'drama') throw new Error(`project ${projectId} is a ${project.type} project, not a drama project`)
    return projectId
  }
  const active = await getActiveProject()
  if (!active.projectId) throw new Error('no active project: ask the user to select or create a drama project in the 橙果AI workbench, or call ent_drama_create')
  const project = await getProject(active.projectId)
  if (project.type !== 'drama') throw new Error(`the active project "${project.title}" is a ${project.type} project; use the ${project.type} tools, or ask the user to switch to a drama project`)
  return active.projectId
}

const SHOT_FIELDS = {
  type: 'object',
  description: 'Shot fields to set. Only these keys are accepted; shot id, order and scene are managed by the system.',
  properties: {
    framing: { type: 'string', description: 'Shot size, e.g. 近景.' },
    camera: { type: 'string', description: 'Camera movement.' },
    action: { type: 'string', description: 'Visible action.' },
    dialogue: { type: 'string', description: 'Exact dialogue from the approved script, never paraphrased.' },
    notes: { type: 'string' },
    duration_seconds: { type: 'number', description: 'Seconds, 1..15.' },
    characters: { type: 'array', items: { type: 'string' }, description: 'Character ids such as C01.' },
    image_prompt: { type: 'string' },
    negative_prompt: { type: 'string' },
    video_prompt: { type: 'string' },
    reference_slots: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string', enum: ['character', 'scene', 'prop', 'style'] }, ref: { type: 'string' }, asset_id: { type: 'string' } }, required: ['kind', 'ref'] } },
  },
  additionalProperties: false,
}

export const DRAMA_TOOL_DEFS = [
  {
    name: 'ent_drama_status',
    description: 'Read the active drama project: stage D0–D4, gates G0–G3 (user-approved only), artifacts with unfilled placeholders, storyboard totals, the scene → shot table with per-shot prompt flags, and the next stage/gate. Call this first in every turn.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID } },
    async execute(args) { return dramaStatus(await resolveProjectId(args.projectId)) },
  },
  {
    name: 'ent_drama_list',
    description: 'List drama projects in the workbench.',
    parameters: { type: 'object', properties: {} },
    async execute() {
      const active = await getActiveProject()
      const projects = (await listProjects()).filter(project => project.type === 'drama')
      return { activeProjectId: active.projectId, projects: projects.map(project => ({ id: project.id, title: project.title, updatedAt: project.updatedAt })) }
    },
  },
  {
    name: 'ent_drama_create',
    description: 'Create a NEW drama project and make it active. Only call this when ent_drama_status reports no active project, or when the user explicitly asks for another, separate work. Never call it to start working in the project the user already opened.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Work title, 1..80 characters.' },
        episodeTitle: { type: 'string' },
        targetSeconds: { type: 'integer', description: 'Target episode length in seconds, 30..120 (default 90).' },
        confirmNewWork: { type: 'boolean', description: 'Must be true when a project is already active: the user explicitly asked for a separate new work.' },
      },
      required: ['title'],
    },
    async execute(args) {
      const active = await getActiveProject()
      if (active.projectId && args.confirmNewWork !== true) {
        const current = await getProject(active.projectId)
        throw new Error(`project "${current.title}" (${current.id}) is already active; work in it via ent_drama_status. Only pass confirmNewWork=true if the user explicitly asked for a separate new work.`)
      }
      return createDramaProject({ title: args.title, episodeTitle: args.episodeTitle, targetSeconds: args.targetSeconds, activate: true })
    },
  },
  {
    name: 'ent_drama_artifact_read',
    description: 'Read one stage artifact in full (story = 01 故事方案, script = 02 剧本).',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, artifact: { type: 'string', enum: ARTIFACT_KEYS } }, required: ['artifact'] },
    async execute(args) { return readArtifact({ projectId: await resolveProjectId(args.projectId), artifact: args.artifact }) },
  },
  {
    name: 'ent_drama_artifact_save',
    description: 'Replace one stage artifact. First call ent_drama_artifact_read and edit THAT text: keep every "## " heading and every "- **字段**：" line, replace only the 待填写 values. The previous version is kept in history; changing an artifact revokes the gate that approved it and all later gates.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, artifact: { type: 'string', enum: ARTIFACT_KEYS }, content: { type: 'string', description: 'Complete markdown file content.' } },
      required: ['artifact', 'content'],
    },
    async execute(args) { return saveArtifact({ projectId: await resolveProjectId(args.projectId), artifact: args.artifact, content: args.content }) },
  },
  {
    name: 'ent_drama_stage_set',
    description: 'Move the project to a stage. Advancing is one step at a time and requires the entry gate to be approved by the user in the workbench; moving back is always allowed.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, stage: { type: 'string', enum: STAGE_ORDER } }, required: ['stage'] },
    async execute(args) { return setStage({ projectId: await resolveProjectId(args.projectId), stage: args.stage }) },
  },
  {
    name: 'ent_drama_cast_save',
    description: 'Stage D2. Replace the whole character table and/or scene table (shots are not touched). Scene ids look like E001-S01. Returns the storyboard errors, so dangling references can be fixed at once.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        characters: { type: 'array', description: 'Complete character table (replaces the current one).', items: { type: 'object', properties: { id: { type: 'string', description: 'C01, C02…' }, name: { type: 'string' }, description: { type: 'string' }, ref_assets: { type: 'array', items: { type: 'string' } } }, required: ['id', 'name'] } },
        scenes: { type: 'array', description: 'Complete scene table (replaces the current one).', items: { type: 'object', properties: { id: { type: 'string' }, order: { type: 'integer' }, title: { type: 'string' }, location: { type: 'string' }, summary: { type: 'string' } }, required: ['id', 'title'] } },
      },
    },
    async execute(args) { return saveCast({ projectId: await resolveProjectId(args.projectId), characters: args.characters, scenes: args.scenes }) },
  },
  {
    name: 'ent_drama_shot_read',
    description: 'Read one shot in full with its scene and its own check issues. Call it before editing that shot.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, shot: SHOT_ID }, required: ['shot'] },
    async execute(args) { return readShot({ projectId: await resolveProjectId(args.projectId), shot: args.shot }) },
  },
  {
    name: 'ent_drama_shot_update',
    description: 'Change fields of ONE shot; every other shot stays exactly as it is. Never rewrite the whole episode: call this once per shot you touch. Editing picture/dialogue fields revokes the storyboard gate G2; editing only prompts or reference slots revokes only G3.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, shot: SHOT_ID, fields: SHOT_FIELDS }, required: ['shot', 'fields'] },
    async execute(args) { return updateShot({ projectId: await resolveProjectId(args.projectId), shot: args.shot, fields: args.fields }) },
  },
  {
    name: 'ent_drama_shot_add',
    description: 'Stage D2. Add one shot to a scene (at the end of the scene, or right after the shot given in after). Later shot ids are renumbered so numbering stays continuous across the episode.',
    parameters: {
      type: 'object',
      properties: { projectId: PROJECT_ID, scene: { type: 'string', description: 'Scene id such as E001-S02.' }, after: SHOT_ID, fields: SHOT_FIELDS },
      required: ['scene'],
    },
    async execute(args) { return addShot({ projectId: await resolveProjectId(args.projectId), scene: args.scene, after: args.after, fields: args.fields }) },
  },
  {
    name: 'ent_drama_shot_delete',
    description: 'Stage D2. Delete one shot; later shot ids are renumbered.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, shot: SHOT_ID }, required: ['shot'] },
    async execute(args) { return deleteShot({ projectId: await resolveProjectId(args.projectId), shot: args.shot }) },
  },
  {
    name: 'ent_drama_check',
    description: 'Deterministic storyboard checks: shot order and ids, durations (single shot ≤ 15 s, episode ≤ 120 s), character and scene references, missing prompts. Pass requirePrompts=true to treat missing prompts as errors (what the prompt gate G3 requires). Passing does not mean the shots look good.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, requirePrompts: { type: 'boolean' } } },
    async execute(args) { return checkDrama({ projectId: await resolveProjectId(args.projectId), requirePrompts: args.requirePrompts === true }) },
  },
  {
    name: 'ent_drama_csv_export',
    description: 'Write the storyboard table to exports/storyboard.csv. storyboard.json stays the single source of truth; CSV is only a view for spreadsheets.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID } },
    async execute(args) { return exportStoryboardCsv(await resolveProjectId(args.projectId)) },
  },
  {
    name: 'ent_drama_csv_preview',
    description: 'CSV import step 1+2 (preview and validate). Parses the CSV, lists every field change and checks the resulting storyboard. Writes nothing. Returns a hash to pass to ent_drama_csv_apply.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, csv: { type: 'string', description: 'Full CSV text with the exported header row.' } }, required: ['csv'] },
    async execute(args) { return previewStoryboardCsv({ projectId: await resolveProjectId(args.projectId), csv: args.csv }) },
  },
  {
    name: 'ent_drama_csv_apply',
    description: 'CSV import step 3 (apply). Pass the exact same csv text and the hash from ent_drama_csv_preview. Only existing shots are updated; shot ids and scenes cannot change. Blocked when the preview reported errors.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, csv: { type: 'string' }, hash: { type: 'string' } }, required: ['csv', 'hash'] },
    async execute(args) { return applyStoryboardCsv({ projectId: await resolveProjectId(args.projectId), csv: args.csv, hash: args.hash }) },
  },
  {
    name: 'ent_drama_skill_run',
    description: 'Run the official cloud skill enabled for this project on ONE stage. The skill text stays in the cloud; the generated result is written straight into the project and only a short summary comes back (counts, checks, cost) — do not re-read or re-write it unless the user asks. Billed from the account balance. Stages: story (D0, 故事方案 from the imported source), script (D1, 剧本 from the approved story plan), storyboard (D2, characters + scenes + shots; refuses when shots already exist — use the per-shot tools for changes), prompts (D3, image/negative/video prompts for up to 16 shots per call; by default only shots still missing a prompt, so repeat until remaining is 0). Each stage needs the earlier gate approved by the user in the workbench.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        stage: { type: 'string', enum: Object.keys(SKILL_STAGES) },
        instruction: { type: 'string', description: 'Optional one-paragraph task or revision request (max 4000 characters). Omit to use the stage default.' },
        shots: { type: 'array', items: { type: 'string' }, description: 'prompts stage only: shot ids to (re)generate. Omit to process the shots that still lack a prompt.' },
        includeSource: { type: 'boolean', description: 'script stage only: also send the imported source text (costs more tokens).' },
        confirmReplace: { type: 'boolean', description: 'storyboard stage only: must be true to replace an existing storyboard; only when the user asked to regenerate the whole storyboard.' },
      },
      required: ['stage'],
    },
    async execute(args) { return runDramaSkill({ projectId: await resolveProjectId(args.projectId), stage: args.stage, instruction: args.instruction, shots: args.shots, includeSource: args.includeSource === true, confirmReplace: args.confirmReplace === true }) },
  },
  {
    name: 'ent_drama_assets_list',
    description: 'List the project image assets (name, kind, status, file path, links to character / scene / shot), newest first, optionally filtered. Statuses: generating, succeeded, adopted (chosen by the user), rejected, failed. Image content is not returned; use the file path.',
    parameters: {
      type: 'object',
      properties: {
        projectId: PROJECT_ID,
        kind: { type: 'string', enum: ASSET_KINDS },
        character: { type: 'string', description: 'Character id such as C01.' },
        scene: { type: 'string', description: 'Scene id such as E001-S01.' },
        shot: SHOT_ID,
        status: { type: 'string', enum: ['generating', 'succeeded', 'adopted', 'rejected', 'failed'] },
      },
    },
    async execute(args) {
      const projectId = await resolveProjectId(args.projectId)
      const assets = await listAssets({ projectId, kind: args.kind, character: args.character, scene: args.scene, shot: args.shot, status: args.status })
      return { total: assets.length, assets: assets.map(item => ({ asset: item.id, name: item.name, kind: item.kind, status: item.status, file: assetPath(projectId, item), links: item.links, chargedYuan: item.charged_yuan, error: item.error })) }
    },
  },
  {
    name: 'ent_drama_shot_assets',
    description: 'Which assets a shot uses: its own keyframes, plus the images of the characters in the shot and of the scene it belongs to (reference assets). Call this to answer "which assets does shot X use"; it reads the asset library and changes nothing.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, shot: SHOT_ID }, required: ['shot'] },
    async execute(args) { return shotAssets({ projectId: await resolveProjectId(args.projectId), shot: args.shot }) },
  },
  {
    name: 'ent_drama_deliver_check',
    description: 'Read-only delivery check: for every shot, whether it has a finished video clip and a usable keyframe (status ready / missing_keyframe / missing_video), the real clip seconds versus the planned seconds, storyboard errors and warnings, and whether ffmpeg is available. Local only, free of charge. Call it before answering any question about whether the episode is ready to deliver; report missing shots by id, never describe a partial result as complete.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID } },
    async execute(args) {
      const report = await deliverCheck({ projectId: await resolveProjectId(args.projectId) })
      const { shots, ...rest } = report
      return { ...rest, shots: shots.map(item => ({ shot: item.id, scene: item.scene, status: item.status, plannedSeconds: item.planned_seconds, clipSeconds: item.video?.seconds ?? null, keyframe: item.keyframe, problem: item.problem })) }
    },
  },
  {
    name: 'ent_drama_deliver_build',
    description: 'Build the delivery folder deliver/ on this machine: a preview video joined from the finished clips (preview-partial.mp4 when any shot has no clip, preview.mp4 only when every shot has one), storyboard.csv, dialogue.csv, subtitles.srt, assets.json, cut-list.json and manifest.json with SHA-256 per file. Needs ffmpeg and at least one finished clip. Local only, free of charge, and replaces the previous deliver/ folder. Run it only when the user asks. Shots without a clip are NOT filled in and are returned in `missing`: tell the user the preview is incomplete and list those shot ids; never submit videos or retry on your own to fill them.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID } },
    async execute(args) { return deliverBuild({ projectId: await resolveProjectId(args.projectId) }) },
  },
]
