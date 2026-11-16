#!/usr/bin/env node
/**
 * 跨平台最小检查（CI 用）：
 *   1. JS 语法检查；
 *   2. JSON 解析检查；
 *   3. 数据层端到端：项目 → 文档 → 候选稿 → 采纳/历史 → 导出小说/分镜 CSV。
 *
 * 不依赖 DSH 运行时，可在 macOS / Windows / Linux 直接跑：
 *   node scripts/check.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const bundle = path.join(root, 'packages', 'ent-bundle')

function fail(message) {
  console.error('FAIL:', message)
  process.exit(1)
}

function ok(message) {
  console.log('ok:', message)
}

async function waitFor(fn, timeoutMs = 10_000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await fn()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  fail('waitFor timed out')
}

// 1) 语法
for (const file of ['index.js', 'preset.js', 'client.js', 'product.js', 'lib/projects.js', 'lib/images.js', 'lib/audio.js', 'lib/tasks.js', 'lib/checks.js']) {
  const result = spawnSync(process.execPath, ['--check', path.join(bundle, file)], { stdio: 'pipe', encoding: 'utf8' })
  if (result.status !== 0) fail(`${file} syntax: ${result.stderr}`)
  ok(`${file} syntax`)
}

// 2) JSON
for (const file of ['package.json', 'locale/en.json', 'locale/zh.json']) {
  JSON.parse(readFileSync(path.join(bundle, file), 'utf8'))
  ok(`${file} json`)
}

// 2.25) P0 产品壳必须收敛上游入口和品牌槽。
{
  const patch = readFileSync(path.join(bundle, 'cordis.patch.yml'), 'utf8')
  for (const id of [
    'deepseek-account', 'llm-deepseek', 'llm-deepseek-account',
    'ui-settings-account', 'ui-account-notifications', 'ui-settings-models', 'ui-settings-general', 'ui-model-selection', 'ui-plugin-manager',
    'ui-settings-plugin-inventory', 'schedule', 'ui-schedule',
    'desktop-product-telemetry', 'ui-brand-official', 'ui-agent-preset',
    'entry-customization', 'ui-settings-session-log', 'ui-settings-plugins', 'ui-settings-shell',
  ]) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (!new RegExp(`- id: ${escaped}\\r?\\n\\s+disabled: true`).test(patch)) fail(`P0 did not disable upstream row ${id}`)
  }
  const client = readFileSync(path.join(bundle, 'client.js'), 'utf8')
  if (!client.includes("sidebar.brand.mark") || !client.includes("sidebar.brand.name")) fail('P0 product brand slots missing')
  if (!client.includes("inject: ['slots', 'sessions', 'workspaces']") || !client.includes('retainedBy?.mainView')) fail('P0 real Host binding missing')
  if (!/- id: agent-preset-registry\r?\n\s+config:\r?\n\s+default: ent-studio\r?\n\s+selectedDefault: ent-studio/.test(patch)) fail('P0 fixed Agent preset missing')
  ok('P0 upstream entry isolation + product brand slots + real Host binding')
}

// 2.5) preset 插件导出（不调用 apply，只校验契约）
{
  const preset = await import(pathToFileURL(path.join(bundle, 'preset.js')).href)
  if (preset.name !== 'ent-tools') fail('preset.name')
  if (!Array.isArray(preset.inject) || !preset.inject.includes('tools')) fail('preset.inject')
  if (typeof preset.apply !== 'function') fail('preset.apply')
  ok('preset-scoped tool plugin exports')

  const registered = []
  preset.apply({
    effect(register) { register() },
    tools: { register(definition) { registered.push(definition); return () => {} } },
    logger: { info() {} },
  })
  const names = new Set(registered.map(definition => definition.name))
  for (const forbidden of ['ent_image_generate', 'ent_tts_generate', 'ent_task_start', 'ent_storyboard_export_csv']) {
    if (names.has(forbidden)) fail(`P0 exposed forbidden tool ${forbidden}`)
  }
  for (const required of ['ent_project_active_get', 'ent_project_activate', 'ent_project_bind_context', 'ent_chapter_candidate_save']) {
    if (!names.has(required)) fail(`P0 missing required tool ${required}`)
  }
  const saveDocTool = registered.find(definition => definition.name === 'ent_doc_save')
  let formalWriteRejected = false
  try { await saveDocTool.execute({ projectId: 'p-deadbeef', kind: 'chapter', name: 'ch-001', content: 'bad' }) } catch { formalWriteRejected = true }
  if (!formalWriteRejected) fail('P0 ent_doc_save allowed formal chapter overwrite')
  ok('P0 tool allowlist + formal chapter guard')
}

// 3) 数据层端到端
const tempRoot = await mkdtemp(path.join(tmpdir(), 'ent-studio-check-'))
process.env.ENT_STUDIO_ROOT = tempRoot

try {
  const projects = await import(pathToFileURL(path.join(bundle, 'lib', 'projects.js')).href)

  const project = await projects.createProject({ title: 'CI 冒烟项目', type: 'novel' })
  if (!project.id || !project.id.startsWith('p-')) fail('createProject id')
  if (project.gatewayMode !== 'managed') fail('project default gateway mode')
  if (project.binding?.workspaceId !== null || project.binding?.sessionId !== null) fail('project binding must start empty')
  ok(`createProject ${project.id}`)

  const active = await projects.setActiveProject(project.id)
  if (active.projectId !== project.id) fail('setActiveProject')
  const activeRead = await projects.getActiveProject()
  if (activeRead.projectId !== project.id) fail('getActiveProject')
  const bound = await projects.bindProjectContext({
    projectId: project.id,
    workspaceId: 'workspace-ci',
    workspacePath: 'E:\\测试工作区\\小说',
    sessionId: 'session-ci',
  })
  if (bound.binding.workspaceId !== 'workspace-ci' || bound.binding.sessionId !== 'session-ci') fail('bindProjectContext identities')
  if (bound.binding.workspacePath !== 'E:\\测试工作区\\小说') fail('bindProjectContext path')
  ok('active project + workspace/session binding')

  const list = await projects.listProjects()
  if (list.length !== 1) fail('listProjects length')
  ok('listProjects')

  await projects.saveDoc({ projectId: project.id, kind: 'characters', content: { characters: [{ name: '林夏' }] } })
  await projects.saveDoc({ projectId: project.id, kind: 'outline', content: { chapters: [{ name: 'ch-001', goal: '开场钩子' }] } })
  const doc = await projects.readDoc({ projectId: project.id, kind: 'characters' })
  if (doc.content.characters[0].name !== '林夏') fail('doc roundtrip')
  ok('doc read/save')

  const c1 = await projects.saveCandidate({ projectId: project.id, chapter: 'ch-001', content: '# 第一章\n\n初稿。', note: '初稿' })
  const pending = await projects.listCandidates({ projectId: project.id, status: 'pending' })
  if (pending.length !== 1) fail('candidate pending')
  await projects.acceptCandidate({ projectId: project.id, candidateId: c1.id })
  const chapter = await projects.readDoc({ projectId: project.id, kind: 'chapter', name: 'ch-001' })
  if (!chapter.content.includes('初稿')) fail('accept wrote chapter')
  ok('candidate accept')

  const c2 = await projects.saveCandidate({ projectId: project.id, chapter: 'ch-001', content: '# 第一章\n\n修订稿。', note: '修订' })
  const accepted2 = await projects.acceptCandidate({ projectId: project.id, candidateId: c2.id })
  if (!accepted2.historyFile) fail('history snapshot missing')
  ok('history snapshot')

  const novel = await projects.exportNovel(project.id)
  if (!novel.path.endsWith('novel.md')) fail('novel export path')
  ok(`novel export (${novel.chapters} chapters)`)

  await projects.saveDoc({
    projectId: project.id,
    kind: 'storyboard',
    name: 'ep-001',
    content: [
      { shot: 1, durationSec: 3, shotSize: '全景', camera: '固定', location: '街道', characters: ['林夏'], action: '雨夜撑伞', prompt: 'cinematic rain street', continuity: '首帧起始' },
      { shot: 2, durationSec: 2.5, shotSize: '特写', camera: '推', location: '街道', characters: ['林夏'], action: '眼神, 回头', dialogue: '谁？', prompt: 'close-up rain face', continuity: '接镜 1 尾帧' },
    ],
  })
  const csv = await projects.exportStoryboardCsv({ projectId: project.id, name: 'ep-001' })
  if (csv.shots !== 2) fail('storyboard export shots')
  ok(`storyboard csv (${csv.shots} shots, ${csv.columns.length} columns)`)

  const overview = await projects.projectOverview(project.id)
  if (overview.chapters.length !== 1 || overview.storyboards.length !== 1) fail('overview counts')
  if (overview.planning.world || !overview.planning.characters || !overview.planning.outline) fail('overview planning status')
  ok('project overview')

  // 4) P3：章节编辑 / 审校 / 资产 / 图像生成（mock provider）
  await projects.saveDoc({ projectId: project.id, kind: 'review', name: 'ch-001', content: { summary: '2 warnings', issues: [] } })
  const reviews = await projects.listReviews(project.id)
  if (reviews.length !== 1) fail('reviews list')
  ok('review save/list')

  const chapterRead = await projects.readChapter({ projectId: project.id, name: 'ch-001' })
  if (!chapterRead.content.includes('修订稿')) fail('chapter read')
  const savedChapter = await projects.saveChapter({ projectId: project.id, name: 'ch-001', content: '# 第一章\n\n手工编辑。' })
  if (!savedChapter.historyFile) fail('chapter edit history')
  const editedChapter = await projects.readChapter({ projectId: project.id, name: 'ch-001' })
  if (!editedChapter.content.includes('手工编辑')) fail('chapter edit content')
  ok('chapter edit + history')

  // 4.1) P7：历史回滚 + 确定性一致性检查
  const history = await projects.listChapterHistory({ projectId: project.id, name: 'ch-001' })
  if (history.length === 0) fail('chapter history list')
  const beforeRollback = await projects.readChapter({ projectId: project.id, name: 'ch-001' })
  const restored = await projects.rollbackChapter({ projectId: project.id, name: 'ch-001', file: history[0].file })
  if (restored.restoredFrom !== history[0].file) fail('rollback restoredFrom')
  const afterRollback = await projects.readChapter({ projectId: project.id, name: 'ch-001' })
  if (afterRollback.content === beforeRollback.content) fail('rollback content unchanged')
  const historyAfter = await projects.listChapterHistory({ projectId: project.id, name: 'ch-001' })
  if (historyAfter.length <= history.length) fail('rollback did not snapshot current version')
  ok('chapter history + rollback')

  await projects.saveDoc({
    projectId: project.id,
    kind: 'storyboard',
    name: 'ep-002',
    content: [{ shot: 2, durationSec: 0, action: '缺字段镜头' }],
  })
  const checks = await import(pathToFileURL(path.join(bundle, 'lib', 'checks.js')).href)
  const checked = await checks.runConsistencyChecks({ projectId: project.id, scope: 'all' })
  if (checked.reviewName !== 'consistency-all') fail('consistency review name')
  const codes = new Set(checked.report.issues.map(item => item.code))
  for (const code of ['novel/chapter-too-short', 'drama/episode-script-missing', 'drama/shot-field-missing', 'drama/shot-numbering']) {
    if (!codes.has(code)) fail(`consistency missing code ${code}`)
  }
  if (checked.report.summary.total < 3) fail('consistency issue count')
  const reviewsAfter = await projects.listReviews(project.id)
  const consistencyReview = reviewsAfter.find(review => review.name === 'consistency-all')
  if (!consistencyReview || consistencyReview.content?.kind !== 'consistency') fail('consistency review persisted')
  ok('deterministic consistency checks')

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
  const directAsset = await projects.saveAsset({ projectId: project.id, name: 'cover-001', bytes: png, mime: 'image/png', meta: { kind: 'image', prompt: 'direct', costUsd: 0.01 } })
  const assets = await projects.listAssets(project.id)
  if (assets.length !== 1) fail('assets list')
  const assetFile = await projects.readAssetFile({ projectId: project.id, file: directAsset.file })
  if (assetFile.mime !== 'image/png' || assetFile.bytes.length !== png.length) fail('asset file read')
  ok('asset save/read')

  const server = http.createServer((request, response) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      const respond = () => {
        if (response.writableEnded || response.destroyed) return
        if (request.url && request.url.includes('/audio/speech')) {
          response.writeHead(200, { 'content-type': 'audio/mpeg' })
          response.end(Buffer.from('49443304000000000000', 'hex'))
          return
        }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }))
      }
      if (body.includes('slow')) setTimeout(respond, 800)
      else respond()
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  process.env.ENT_IMAGE_BASE_URL = `http://127.0.0.1:${port}/v1`
  process.env.ENT_IMAGE_API_KEY = 'test-key'
  process.env.ENT_IMAGE_MODEL = 'mock-image'
  process.env.ENT_IMAGE_COST_USD = '0.02'
  process.env.ENT_IMAGE_BUDGET_USD = '1'
  try {
    const images = await import(pathToFileURL(path.join(bundle, 'lib', 'images.js')).href)
    if (!images.imageProviderStatus().configured) fail('image provider status')
    const generated = await images.generateImage({ projectId: project.id, prompt: 'mock prompt', name: 'cover-002' })
    if (!generated.file.endsWith('.png')) fail('generated asset file')
    const spent = await projects.budgetSpent(project.id)
    if (spent < 0.02) fail('image cost ledger')
    process.env.ENT_IMAGE_BUDGET_USD = '0.001'
    let budgetRejected = false
    try { await images.generateImage({ projectId: project.id, prompt: 'again', name: 'cover-003' }) } catch { budgetRejected = true }
    if (!budgetRejected) fail('image budget not enforced')
    ok('image generation (mock) + budget')

    process.env.ENT_TTS_BASE_URL = `http://127.0.0.1:${port}/v1`
    process.env.ENT_TTS_API_KEY = 'test-key'
    process.env.ENT_TTS_MODEL = 'mock-tts'
    process.env.ENT_TTS_VOICE = 'alloy'
    process.env.ENT_TTS_COST_USD = '0.015'
    process.env.ENT_TTS_BUDGET_USD = '1'
    const audio = await import(pathToFileURL(path.join(bundle, 'lib', 'audio.js')).href)
    if (!audio.ttsProviderStatus().configured) fail('tts provider status')
    const speech = await audio.generateSpeech({ projectId: project.id, text: '你好，世界。', name: 'vo-001' })
    if (!speech.file.endsWith('.mp3')) fail('tts asset file')
    const speechFile = await projects.readAssetFile({ projectId: project.id, file: speech.file })
    if (speechFile.mime !== 'audio/mpeg') fail('tts asset mime')
    process.env.ENT_TTS_BUDGET_USD = '0.001'
    let ttsBudgetRejected = false
    try { await audio.generateSpeech({ projectId: project.id, text: 'again', name: 'vo-002' }) } catch { ttsBudgetRejected = true }
    if (!ttsBudgetRejected) fail('tts budget not enforced')
    ok('tts generation (mock) + budget')

    // 5) P6：后台任务队列（成功 / 取消 / 重试）
    process.env.ENT_TASK_CONCURRENCY = '1'
    process.env.ENT_IMAGE_BUDGET_USD = '10'
    process.env.ENT_TTS_BUDGET_USD = '10'
    const tasks = await import(pathToFileURL(path.join(bundle, 'lib', 'tasks.js')).href)

    const imageTask = await tasks.startGenerationTask({ projectId: project.id, kind: 'image', params: { name: 'task-img-001', prompt: 'fast image' } })
    if (!imageTask.id.startsWith('task-')) fail('task id')
    const imageDone = await waitFor(async () => {
      const task = await tasks.getGenerationTask(project.id, imageTask.id)
      return task.status === 'succeeded' ? task : null
    })
    if (!imageDone.file) fail('image task asset')
    ok('image task succeeded')

    const ttsTask = await tasks.startGenerationTask({ projectId: project.id, kind: 'tts', params: { name: 'task-vo-001', text: '你好，世界。' } })
    const ttsDone = await waitFor(async () => {
      const task = await tasks.getGenerationTask(project.id, ttsTask.id)
      return task.status === 'succeeded' ? task : null
    })
    if (!ttsDone.file.endsWith('.mp3')) fail('tts task asset')
    ok('tts task succeeded')

    const slowTask = await tasks.startGenerationTask({ projectId: project.id, kind: 'image', params: { name: 'task-slow-001', prompt: 'slow image' } })
    await new Promise(resolve => setTimeout(resolve, 100))
    const cancelled = await tasks.cancelGenerationTask(project.id, slowTask.id)
    if (cancelled.status !== 'cancelled') fail('task cancel status')
    ok('task cancelled')

    const retried = await tasks.retryGenerationTask(project.id, slowTask.id)
    if (retried.id === slowTask.id) fail('retry created new task')
    await tasks.cancelGenerationTask(project.id, retried.id)
    ok('task retried (new task)')

    const listed = await tasks.listGenerationTasks(project.id)
    if (listed.length < 3) fail('task list')
    ok('task list')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }

  console.log('\nALL CHECKS PASSED')
} finally {
  // Windows 上后台任务可能在检查结束后仍在写 runs/，递归删除会偶发 ENOTEMPTY。
  await new Promise(resolve => setTimeout(resolve, 500))
  await rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
