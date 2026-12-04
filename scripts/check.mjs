#!/usr/bin/env node
/**
 * 橙果AI P1 确定性检查（CI 与本机）。不调用任何模型，不需要 DSH 运行时。
 *
 *   1. 语法与 JSON；
 *   2. 产品壳：上游入口收敛、品牌槽、宿主绑定、Tokence 路由只用凭据引用；
 *   3. Agent 工具边界：没有门禁批准/采纳/正式稿写入工具，没有通用写文件工具；
 *   4. 小说生产线：阶段门、门禁顺序、未填项拦截、修改失效、候选采纳、检查、导出；
 *   5. 官方技能：提供方只暴露当前项目绑定的技能，正文附带橙果运行环境说明。
 *
 * 用法：node scripts/check.mjs
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const bundle = path.join(root, 'packages', 'ent-bundle')
const load = file => import(pathToFileURL(path.join(bundle, file)).href)

function fail(message) {
  console.error('FAIL:', message)
  process.exit(1)
}
function ok(message) { console.log('ok:', message) }
async function rejects(fn, pattern, label) {
  try { await fn() } catch (error) {
    if (pattern && !pattern.test(String(error?.message))) fail(`${label}: unexpected error ${error?.message}`)
    return
  }
  fail(`${label}: expected rejection`)
}

// 1) 语法与 JSON
const sources = ['index.js', 'preset.js', 'client.js', 'product.js', 'lib/projects.js', 'lib/novel.js', 'lib/novel-checks.js', 'lib/novel-export.js', 'lib/novel-project.js', 'lib/drama.js', 'lib/drama-model.js', 'lib/drama-csv.js', 'lib/drama-project.js', 'lib/drama-tools.js', 'lib/drama-routes.js', 'lib/drama-skills.js', 'lib/skills.js', 'lib/cloud.js', 'lib/cloud-state.js']
for (const file of sources) {
  const result = spawnSync(process.execPath, ['--check', path.join(bundle, file)], { stdio: 'pipe', encoding: 'utf8' })
  if (result.status !== 0) fail(`${file} syntax: ${result.stderr}`)
}
ok(`syntax (${sources.length} files)`)
for (const file of ['package.json', 'locale/en.json', 'locale/zh.json', 'skills/tokence-webnovel/templates/10-params.json']) JSON.parse(readFileSync(path.join(bundle, file), 'utf8'))
ok('json')

// 2) 产品壳与网关
{
  const patch = readFileSync(path.join(bundle, 'cordis.patch.yml'), 'utf8')
  for (const id of ['deepseek-account', 'llm-deepseek', 'llm-deepseek-account', 'ui-settings-account', 'ui-settings-models', 'ui-settings-general', 'ui-model-selection', 'ui-plugin-manager', 'ui-settings-plugin-inventory', 'schedule', 'ui-schedule', 'ui-brand-official', 'ui-agent-preset', 'entry-customization', 'ui-settings-plugins', 'ui-settings-shell']) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (!new RegExp(`- id: ${escaped}\\r?\\n\\s+disabled: true`).test(patch)) fail(`upstream row ${id} is not disabled`)
  }
  if (!/default: ent-studio\r?\n\s+selectedDefault: ent-studio/.test(patch)) fail('fixed Agent preset missing')
  const client = readFileSync(path.join(bundle, 'client.js'), 'utf8')
  if (!client.includes('sidebar.brand.mark') || !client.includes('retainedBy?.mainView')) fail('brand slots or Host binding missing')
  const gateway = readFileSync(path.join(bundle, 'gateway.patch.yml'), 'utf8')
  if (!/baseURL: https:\/\/api\.orange\.tokence\.cn\/v1\/llm/.test(gateway)) fail('managed route must point at the Chengguo cloud proxy')
  if (!/apiKeyEnv: CHENGGUO_ACCESS_TOKEN/.test(gateway)) fail('managed route must use the per-user access token reference')
  if (!/provider: chengguo\r?\n\s+model: deepseek-v4\.1-flash-1017/.test(gateway)) fail('default model must be chengguo/deepseek-v4.1-flash-1017 (the steward)')
  // 发行包里不得出现开发直连：任何指向 Tokence 上游的地址或 TOKENCE_API_KEY 引用都不允许。
  const shipped = ['gateway.patch.yml', 'cordis.patch.yml', 'presets/ent.patch.yml', 'index.js', 'preset.js', 'client.js', 'product.js', 'lib/cloud.js', 'lib/cloud-state.js']
  for (const file of shipped) {
    const text = readFileSync(path.join(bundle, file), 'utf8')
    if (/api\.tokence\.co\b|TOKENCE_API_KEY/.test(text)) fail(`${file} still references the Tokence upstream (dev-direct bypass)`)
  }
  const pkg = JSON.parse(readFileSync(path.join(bundle, 'package.json'), 'utf8'))
  if (!pkg.dsh.bundle.patch.includes('./gateway.patch.yml') || !pkg.files.includes('gateway.patch.yml')) fail('gateway patch not shipped')
  ok('product shell + managed route via Chengguo cloud, no dev-direct bypass')
}

// 2.5) 仓库中不得出现上游密钥
{
  const tracked = spawnSync('git', ['-C', root, 'ls-files'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  for (const file of tracked) {
    if (/\.(png|ico|jpg|zip)$/i.test(file)) continue
    let text
    try { text = readFileSync(path.join(root, file), 'utf8') } catch { continue }
    if (/\bsk-[A-Za-z0-9]{32,}\b/.test(text)) fail(`tracked file contains an API key: ${file}`)
  }
  if (tracked.some(file => /(^|\/)\.env(\.|$)/.test(file) && !file.endsWith('.env.example'))) fail('a .env file is tracked')
  ok(`no API keys in ${tracked.length} tracked files`)
}

// 3) Agent 工具边界
{
  const preset = await load('preset.js')
  if (!preset.inject.includes('tools') || !preset.inject.includes('skills')) fail('preset inject')
  const names = new Set(preset.TOOL_DEFS.map(tool => tool.name))
  for (const required of ['ent_novel_status', 'ent_novel_artifact_save', 'ent_novel_stage_set', 'ent_scene_candidate_save', 'ent_novel_check', 'ent_novel_export']) {
    if (!names.has(required)) fail(`missing tool ${required}`)
  }
  for (const tool of names) {
    if (/approve|accept|reject|revoke|gate|scene_save$|image|tts|video|task_/.test(tool)) fail(`Agent must not have ${tool}`)
  }
  const presetPatch = readFileSync(path.join(bundle, 'presets', 'ent.patch.yml'), 'utf8')
  if (!/write: false\r?\n\s+edit: false/.test(presetPatch)) fail('generic write/edit must be disabled for the Agent')
  if (/tool-bash|tool-shell|skill-filesystem/.test(presetPatch)) fail('preset must not mount shell or local skill discovery')
  ok(`Agent tools: ${names.size} business tools, no approval/acceptance/formal-write/media`)
}

// 4) 小说生产线
const tempRoot = await mkdtemp(path.join(tmpdir(), 'chengguo-check-'))
process.env.ENT_STUDIO_ROOT = tempRoot
try {
  const projects = await load('lib/projects.js')
  const novel = await load('lib/novel.js')
  const checks = await load('lib/novel-checks.js')
  const exporter = await load('lib/novel-export.js')
  const factory = await load('lib/novel-project.js')

  const { project, state } = await factory.createNovelProject({ title: 'CI 样板', length: 'short', style: 'zhihu' })
  if (state.stage !== 'S0' || project.gatewayMode !== 'managed') fail('create defaults')
  if (project.skills?.['novel-writing']?.skillId !== 'tokence-webnovel') fail('default skill binding')
  if ((await projects.getActiveProject()).projectId !== project.id) fail('create activates project')
  const id = project.id
  ok('create novel project from skill templates')

  const bound = await projects.bindProjectContext({ projectId: id, workspaceId: 'workspace-ci', workspacePath: 'E:\\测试工作区\\小说', sessionId: 'session-ci' })
  if (bound.binding.sessionId !== 'session-ci') fail('binding')
  ok('workspace/session binding')

  const fill = async artifact => {
    const current = await novel.readArtifact({ projectId: id, artifact })
    return novel.saveArtifact({ projectId: id, artifact, content: current.content.replace(/待填写|待补充/g, '已填') })
  }
  await rejects(() => novel.setStage({ projectId: id, stage: 'S1' }), /requires G0/, 'stage without gate')
  await rejects(() => fill('concepts'), /belongs to stage S1/, 'artifact ahead of its stage')
  await rejects(() => novel.saveArtifact({ projectId: id, artifact: 'brief', content: '# 立项单\n\n## 核心梗\n自由格式' }), /保留小标题和字段名/, 'artifact must keep the template structure')
  const tools = new Map((await load('preset.js')).TOOL_DEFS.map(tool => [tool.name, tool]))
  await rejects(() => tools.get('ent_novel_create').execute({ title: '另一部', length: 'short', style: 'zhihu' }), /already active/, 'no duplicate project while one is active')
  await rejects(() => novel.saveSceneCandidate({ projectId: id, scene: 1, content: 'x' }), /starts at S4/, 'prose before S4')
  await rejects(() => novel.approveGate({ projectId: id, gate: 'G0', approvedBy: '作者' }), /unfilled/, 'approve unfilled brief')
  await rejects(() => novel.approveGate({ projectId: id, gate: 'G1', approvedBy: '作者', selectedOptionId: 'A' }), /must be approved before/, 'gate order')
  await fill('brief')
  await novel.approveGate({ projectId: id, gate: 'G0', approvedBy: '作者' })
  await rejects(() => novel.setStage({ projectId: id, stage: 'S2' }), /one step/, 'skip a stage')
  await novel.setStage({ projectId: id, stage: 'S1' })
  const revoked = await fill('brief').then(() => novel.readArtifact({ projectId: id, artifact: 'brief' })).then(doc => novel.saveArtifact({ projectId: id, artifact: 'brief', content: doc.content + '\n补充' }))
  if (!revoked.revokedGates.includes('G0') || !revoked.historyFile) fail('editing an approved artifact must revoke its gate and keep history')
  ok('stage gates, gate order, unfilled guard, revoke-on-edit')

  await novel.approveGate({ projectId: id, gate: 'G0', approvedBy: '作者' })
  await fill('concepts')
  await rejects(() => novel.approveGate({ projectId: id, gate: 'G1', approvedBy: '作者' }), /concept A, B or C/, 'G1 needs a selection')
  await novel.approveGate({ projectId: id, gate: 'G1', approvedBy: '作者', selectedOptionId: 'b' })
  if ((await novel.readState(id)).selected_option_id !== 'B') fail('G1 selection')
  if (!/\*\*用户选择\*\*：B/.test((await novel.readArtifact({ projectId: id, artifact: 'concepts' })).content)) fail('G1 must record the user choice in 02-概念方案.md')
  await novel.setStage({ projectId: id, stage: 'S2' })
  await novel.setStage({ projectId: id, stage: 'S3' })
  await fill('characters'); await fill('outline')
  await novel.approveGate({ projectId: id, gate: 'G2', approvedBy: '作者' })
  await novel.setStage({ projectId: id, stage: 'S4' })
  ok('G1 concept selection, S2→S4')

  const c1 = await novel.saveSceneCandidate({ projectId: id, scene: 1, content: '# 第01场 雨夜\n\n我站在门口，雨下得很大。“你来干什么？”她问。', note: '初稿' })
  const c2 = await novel.saveSceneCandidate({ projectId: id, scene: 1, content: '# 第01场 雨夜\n\n第二版。', note: '另一版' })
  await rejects(() => novel.readScene({ projectId: id, scene: 1 }), /no formal text/, 'candidate must not be formal text')
  const accepted = await novel.acceptSceneCandidate({ projectId: id, candidateId: c1.id })
  if (accepted.file !== '正文/第01场.md') fail('accept target')
  const other = await novel.readSceneCandidate({ projectId: id, candidateId: c2.id })
  if (other.status !== 'superseded') fail('sibling candidate superseded')
  await novel.approveGate({ projectId: id, gate: 'G3', approvedBy: '作者' })
  const c3 = await novel.saveSceneCandidate({ projectId: id, scene: 1, content: '# 第01场 雨夜\n\n第三版，我回头。', note: '修订' })
  const second = await novel.acceptSceneCandidate({ projectId: id, candidateId: c3.id })
  if (!second.historyFile) fail('accept must snapshot previous formal text')
  if ((await novel.readState(id)).gates.G3.approved) fail('accepting new prose must revoke G3')
  await rejects(() => novel.acceptSceneCandidate({ projectId: id, candidateId: c3.id }), /not pending/, 'accept twice')
  ok('scene candidates: pending → accepted, superseded siblings, history snapshot, G3 revoke')

  const report = await checks.checkNovel({ projectId: id })
  if (report.stage !== 'S4' || typeof report.summary.errors !== 'number') fail('checkNovel shape')
  const stats = checks.analyzeText('我仿佛看见他。“走吧。”')
  if (stats.chars !== 8 || stats.aiHitTotal < 1 || stats.dialogueRatio !== 0.25) fail('analyzeText')
  ok(`deterministic check (${report.summary.errors} errors / ${report.summary.warnings} warnings) + stats`)

  const delivery = await exporter.exportNovelDelivery(id)
  if (!delivery.draft || !delivery.files.includes('manifest.json')) fail('draft export')
  const manifest = JSON.parse(await readFile(path.join(tempRoot, id, '交付', 'manifest.json'), 'utf8'))
  if (!manifest.files.every(file => /^[a-f0-9]{64}$/.test(file.sha256))) fail('manifest hashes')
  ok('delivery export with sha256 manifest')

  const review = await factory.saveNovelReview({ projectId: id, name: 'review-r1', content: '# 审稿报告', conclusion: '返修后复验' })
  if (review.file !== 'reviews/review-r1.md') fail('review save')
  await rejects(() => factory.saveNovelReview({ projectId: id, name: 'r2', content: 'x', conclusion: '优秀' }), /conclusion/, 'review conclusion set')
  ok('review report')

  // 5) 官方技能提供方
  const skills = await load('lib/skills.js')
  let provider
  let invalidations = 0
  skills.registerOfficialSkills({
    effect(fn) { fn() },
    logger: { warn() {} },
    skills: { registerProvider(factoryFn) { provider = factoryFn({ invalidate() { invalidations++ }, signal: new AbortController().signal }); return () => {} } },
  })
  const listed = await provider.list({})
  if (!listed.complete || listed.candidates.map(item => item.name).join() !== 'tokence-webnovel') fail('provider lists the bound skill')
  const loaded = await provider.get(listed.candidates[0], {})
  if (!loaded.content.includes('橙果AI运行环境') || !loaded.content.includes('模式 A')) fail('skill body + runtime adapter')
  const raw = await readFile(path.join(bundle, 'skills', 'tokence-webnovel', 'SKILL.md'), 'utf8')
  if (raw.includes('橙果AI运行环境')) fail('original SKILL.md must stay unmodified')
  await rm(path.join(tempRoot, 'active-project.json'))
  if ((await provider.list({})).candidates.length !== 0) fail('no active project → no skills in context')
  await projects.setActiveProject(id)
  if (invalidations < 1) fail('active project change must invalidate the skill catalog')
  ok('official skill provider: bound-only catalog, runtime adapter, original untouched')

  // 6) 云端客户端（P2）：锁定判定、模型请求守卫、网关模式切换插件行。用假的凭据存储与插件管理器，不联网。
  {
    const cloudModule = await load('lib/cloud.js')
    const state = await load('lib/cloud-state.js')
    const records = new Map()
    const refs = new Map()
    const plugins = new Map(cloudModule.CUSTOMER_GATEWAY_ROWS.map(id => [id, false]))
    const saved = []
    let selection = { provider: 'someone-else', model: 'x' }
    const fakeCtx = {
      logger: { warn() {} },
      get(name) {
        if (name === 'credentials') return {
          async readRecord(key) { return records.get(key) },
          async modifyRecord(key, mutate) { const next = await mutate(records.get(key)); if (next) records.set(key, next); return next },
          async deleteRecord(key) { records.delete(key) },
          async set(ref, value) { refs.set(ref, value) },
          async unset(ref) { refs.delete(ref) },
        }
        if (name === 'pluginManager') return {
          async listPlugins() { return [...plugins].map(([id, enabled]) => ({ entryId: `e-${id}`, patchId: id, enabled })) },
          async setPluginEnabled(entryId, enabled) { plugins.set(entryId.slice(2), enabled); return {} },
        }
        if (name === 'agentDefaultModel') return { currentSelection: () => selection, async saveSelection(next) { saved.push(next); selection = next } }
        return undefined
      },
    }
    const client = new cloudModule.CloudClient(fakeCtx, { appVersion: '9.9.9' })
    state.setCloudClient(client)
    const headers = () => new Headers()

    client.set({ phase: 'signed-out' })
    if (!client.snapshot().locked || client.snapshot().lockReason !== 'signed-out') fail('signed-out must lock')
    await rejects(async () => cloudModule.guardModelRequest(client, { provider: 'chengguo' }, headers()), /登录/, 'model call while signed out')
    await rejects(async () => state.requireUnlocked(), /登录/, 'Agent tool while signed out')

    client.set({ phase: 'offline', error: 'x' })
    if (client.snapshot().lockReason !== 'offline') fail('offline must lock (no offline grace)')
    await rejects(async () => cloudModule.guardModelRequest(client, { provider: 'chengguo' }, headers()), /连不上/, 'model call while offline')

    client.set({ phase: 'ready', entitlement: { active: false, reason: 'expired' }, gatewayMode: 'managed' })
    if (client.snapshot().lockReason !== 'expired') fail('expired card must lock')

    client.set({ phase: 'ready', entitlement: { active: true }, gatewayMode: 'managed' })
    if (client.snapshot().locked) fail('active card must unlock')
    state.requireUnlocked()
    const managedHeaders = cloudModule.guardModelRequest(client, { provider: 'chengguo', purpose: 'agent' }, headers())
    if (managedHeaders.get('x-chengguo-app-version') !== '9.9.9') fail('managed calls carry the app version')
    await rejects(async () => cloudModule.guardModelRequest(client, { provider: 'my-own-gateway' }, headers()), /托管/, 'managed account cannot use another provider')

    await client.applyGatewayMode('customer')
    if (![...plugins.values()].every(Boolean)) fail('customer mode must enable the model settings surface')
    client.set({ gatewayMode: 'customer' })
    if (cloudModule.guardModelRequest(client, { provider: 'my-own-gateway' }, headers()).get('x-chengguo-app-version')) fail('own-gateway calls must not carry Chengguo headers')
    client.set({ gatewayMode: 'managed' })

    await client.applyGatewayMode('managed')
    if ([...plugins.values()].some(Boolean)) fail('managed mode must hide the model settings surface')
    if (saved.at(-1)?.provider !== 'chengguo') fail('switching back to managed restores the chengguo default model')

    await client.storeAccess({ accessToken: 'tok-1', accessExpiresAt: new Date(Date.now() + 600000).toISOString() })
    if (refs.get('CHENGGUO_ACCESS_TOKEN') !== 'tok-1') fail('access token is written to the credential reference the route reads')
    // 回归：技能执行不在一条长连接里等。提交任务后用短请求轮询：某次轮询连不上要重试，云端报告的失败要还原成带真实错误码的错误，每个请求仍是 15 秒超时。
    // （曾经用 280 秒的非流式长请求，链路中某一层把它切断，云端照常跑完并扣费，客户端却丢了结果。）
    {
      const realTimeout = AbortSignal.timeout
      const realFetch = globalThis.fetch
      const savedPoll = client.skillPollMs
      const timeouts = []
      const calls = []
      const refreshes = []
      let polls = 0
      let mode = 'ok'
      AbortSignal.timeout = ms => { timeouts.push(ms); return realTimeout.call(AbortSignal, ms) }
      globalThis.fetch = async (url, init) => {
        const pathname = new URL(String(url)).pathname
        // 技能结束后会立刻刷新余额（GET /v1/client/me）：单独记录，不算提交或轮询。
        if (pathname === '/v1/client/me') { refreshes.push(mode); return Response.json({ balance: { micro: 5000000, yuan: '5' } }) }
        calls.push(`${init?.method ?? 'GET'} ${pathname}`)
        if (init?.method === 'POST') return Response.json({ jobId: 'job_1' }, { status: 202 })
        polls++
        if (mode === 'failed') return Response.json({ status: 'failed', error: { code: 'upstream_500', message: '模型服务暂时不可用，请稍后重试', status: 502 } })
        if (mode === 'down' || polls === 2) throw new TypeError('fetch failed')
        if (polls === 1) return Response.json({ status: 'running' })
        return Response.json({ status: 'done', result: { text: 'ok', model: 'm', usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }, chargedYuan: '0' } })
      }
      client.skillPollMs = 1
      const task = { skillId: 'howhow-gpt-drama', stage: 'story', instruction: 'x', context: 'y' }
      let result
      let failure
      let down
      let firstRunCalls
      try {
        result = await client.runSkill(task)
        firstRunCalls = [...calls]
        mode = 'failed'
        failure = await client.runSkill(task).catch(error => error)
        mode = 'down'
        polls = 0
        down = await client.runSkill(task).catch(error => error)
      } finally {
        AbortSignal.timeout = realTimeout
        globalThis.fetch = realFetch
        client.skillPollMs = savedPoll
      }
      if (result?.text !== 'ok') fail('a finished job must return its result')
      // 余额刷新是 runSkill 结束后发出的后台请求：成功、失败、连不上各刷新一次，结果进入快照，不依赖 60 秒心跳。
      await new Promise(resolve => setTimeout(resolve, 20))
      if (refreshes.join(',') !== 'ok,failed,down') fail(`every skill run (finished, failed or dropped) must refresh the balance once, got ${refreshes.join(',')}`)
      if (client.snapshot().balance?.yuan !== '5') fail('the refreshed balance must reach the snapshot right after a skill run')
      const jobPath = 'GET /v1/client/skills/jobs/job_1'
      if (firstRunCalls.join('|') !== ['POST /v1/client/skills/jobs', jobPath, jobPath, jobPath].join('|')) fail(`skill runs must submit a job and poll it (one poll retried after a dropped connection), got ${firstRunCalls.join(', ')}`)
      if (calls.some(call => call.endsWith('/skills/run'))) fail('skill runs must not use the long synchronous endpoint')
      if (!timeouts.length || timeouts.some(ms => ms !== 15000)) fail(`every cloud request keeps the 15 s timeout, got ${timeouts.join(',')}`)
      if (!(failure instanceof cloudModule.CloudError) || failure.status !== 502 || failure.code !== 'upstream_500') fail(`a failed job must be restored as CloudError 502/upstream_500, got ${failure?.status}/${failure?.code}`)
      if (!(down instanceof cloudModule.CloudError) || down.code !== 'unreachable' || polls !== 21) fail(`polling must give up after 20 dropped polls in a row, got ${down?.code} after ${polls} polls`)
      ok('cloud client: skill runs submit a job and poll with short requests (retries a dropped poll, restores a failed job as an error, 15 s per request)')
    }
    // 回归（P4）：图像任务与技能共用「提交加短请求轮询」，走图像接口；成功、失败、连不上都立刻刷新余额；不使用同步长连接。
    {
      const realFetch = globalThis.fetch
      const realTimeout = AbortSignal.timeout
      const savedPoll = client.skillPollMs
      const calls = []
      const refreshes = []
      const bodies = []
      const imageTimeouts = []
      let polls = 0
      let mode = 'ok'
      AbortSignal.timeout = ms => { imageTimeouts.push(ms); return realTimeout.call(AbortSignal, ms) }
      globalThis.fetch = async (url, init) => {
        const pathname = new URL(String(url)).pathname
        if (pathname === '/v1/client/me') { refreshes.push(mode); return Response.json({ balance: { micro: 4000000, yuan: '4' } }) }
        calls.push(`${init?.method ?? 'GET'} ${pathname}`)
        if (init?.method === 'POST') { bodies.push(JSON.parse(String(init.body))); return Response.json({ jobId: 'img_1' }, { status: 202 }) }
        polls++
        if (mode === 'failed') return Response.json({ status: 'failed', error: { code: 'upstream_400', message: '图像服务拒绝了这条提示词，请修改后重试', status: 400 } })
        if (mode === 'down') throw new TypeError('fetch failed')
        if (polls === 1) return Response.json({ status: 'running' })
        return Response.json({ status: 'done', result: { image: 'aGk=', mime: 'image/png', model: 'gpt-image-2', chargedYuan: '0.015' } })
      }
      client.skillPollMs = 1
      let result
      let failure
      let down
      let firstRunCalls
      try {
        result = await client.runImage({ prompt: '一位老人', size: '1024x1536' })
        firstRunCalls = [...calls]
        mode = 'failed'
        failure = await client.runImage({ prompt: '一位老人' }).catch(error => error)
        mode = 'down'
        polls = 0
        down = await client.runImage({ prompt: '一位老人' }).catch(error => error)
      } finally {
        AbortSignal.timeout = realTimeout
        globalThis.fetch = realFetch
        client.skillPollMs = savedPoll
      }
      // 回归：图像结果带 2–3 MB 的 base64，慢线路上 15 秒收不完（曾因此扣费后一直超时）：轮询请求放宽到 120 秒，提交请求仍是 15 秒。
      if (!imageTimeouts.includes(120000) || !imageTimeouts.includes(15000)) fail(`image polls must allow 120 s per request while submits keep 15 s, got ${[...new Set(imageTimeouts)].join(',')}`)
      if (result?.image !== 'aGk='|| result.mime !== 'image/png' || result.chargedYuan !== '0.015') fail('a finished image job must return image, mime and charge')
      await new Promise(resolve => setTimeout(resolve, 20))
      if (refreshes.join(',') !== 'ok,failed,down') fail(`every image run (finished, failed or dropped) must refresh the balance once, got ${refreshes.join(',')}`)
      const imagePoll = 'GET /v1/client/images/jobs/img_1'
      if (firstRunCalls.join('|') !== ['POST /v1/client/images/jobs', imagePoll, imagePoll].join('|')) fail(`image runs must submit a job and poll it, got ${firstRunCalls.join(', ')}`)
      if (calls.some(call => call.includes('/skills/'))) fail('image runs must not touch the skill endpoints')
      if (bodies[0]?.prompt !== '一位老人' || bodies[0]?.size !== '1024x1536') fail('the prompt and size are sent to the cloud')
      if ('size' in bodies[1]) fail('size is omitted when not given')
      if (!(failure instanceof cloudModule.CloudError) || failure.status !== 400 || failure.code !== 'upstream_400') fail(`a failed image job must be restored as CloudError 400/upstream_400, got ${failure?.status}/${failure?.code}`)
      if (!(down instanceof cloudModule.CloudError) || down.code !== 'unreachable' || polls !== 21) fail(`image polling must give up after 20 dropped polls in a row, got ${down?.code} after ${polls} polls`)
      ok('cloud client: image runs submit a job and poll the image endpoint, refresh the balance every time, restore failures as errors')
    }
    // 回归（P7）：兑换算力码走 POST /v1/client/redeem；成功后立刻刷新账户（余额、充值链接）；失败原样抛出云端错误码，且不改动余额。
    {
      const realFetch = globalThis.fetch
      const calls = []
      const bodies = []
      let mode = 'ok'
      globalThis.fetch = async (url, init) => {
        const pathname = new URL(String(url)).pathname
        calls.push(`${init?.method ?? 'GET'} ${pathname}`)
        if (pathname === '/v1/client/redeem') {
          bodies.push(JSON.parse(String(init.body)))
          if (mode === 'used') return Response.json({ error: { code: 'code_redeemed', message: '该兑换码已被使用' } }, { status: 409 })
          return Response.json({ amountYuan: '20', balanceYuan: '25' })
        }
        if (pathname === '/v1/client/me') return Response.json({ account: { id: 'a1', username: 'tester' }, entitlement: { active: true }, balance: { micro: 25000000, yuan: '25' }, gatewayMode: 'managed', rechargeUrl: 'https://shop.example.com/recharge' })
        return Response.json({})
      }
      let result
      let failure
      let balanceAfterFailure
      let callsAfterSuccess
      try {
        result = await client.redeem('CG-AAAA-BBBB-CCCC-DDDD')
        callsAfterSuccess = [...calls]
        const snapshotAfterSuccess = client.snapshot()
        mode = 'used'
        failure = await client.redeem('CG-AAAA-BBBB-CCCC-DDDD').catch(error => error)
        balanceAfterFailure = client.snapshot().balance?.yuan
        if (snapshotAfterSuccess.balance?.yuan !== '25') fail(`redeem must refresh the balance right away, got ${snapshotAfterSuccess.balance?.yuan}`)
        if (snapshotAfterSuccess.rechargeUrl !== 'https://shop.example.com/recharge') fail('the recharge url from the cloud must reach the snapshot')
      } finally {
        globalThis.fetch = realFetch
      }
      if (result?.amountYuan !== '20' || result.balanceYuan !== '25') fail('a successful redeem must return amountYuan and balanceYuan')
      if (callsAfterSuccess.join('|') !== ['POST /v1/client/redeem', 'GET /v1/client/me'].join('|')) fail(`redeem must post the code then reload the account, got ${callsAfterSuccess.join(', ')}`)
      if (bodies[0]?.code !== 'CG-AAAA-BBBB-CCCC-DDDD') fail('the code is sent to the cloud as given')
      if (!(failure instanceof cloudModule.CloudError) || failure.status !== 409 || failure.code !== 'code_redeemed') fail(`a used code must be restored as CloudError 409/code_redeemed, got ${failure?.status}/${failure?.code}`)
      if (balanceAfterFailure !== '25') fail('a failed redeem must not change the balance')
      ok('cloud client: redeem posts the code, refreshes balance and recharge url, restores a used code as an error')
    }
    await client.writeSession({ refreshToken: 'r-1' })
    await client.clearSession()
    if (refs.has('CHENGGUO_ACCESS_TOKEN') || records.size) fail('logout must clear the stored session and token')
    state.setCloudClient(undefined)
    ok('cloud client: lock reasons, model-request guard, gateway mode toggles, token storage')
  }
} finally {
  await rm(tempRoot, { recursive: true, force: true })
}

console.log('ALL CHECKS PASSED')
