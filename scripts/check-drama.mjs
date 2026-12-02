#!/usr/bin/env node
/**
 * 橙果AI P3 漫剧数据层检查（CI 与本机）。不调用任何模型，不需要 DSH 运行时：
 * 阶段与门禁、按镜修改、镜号重排、CSV preview→validate→apply 往返、确定性检查。
 *
 * 用法：node scripts/check-drama.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const lib = file => import(pathToFileURL(path.join(root, 'packages', 'ent-bundle', 'lib', file)).href)
const tmp = await mkdtemp(path.join(tmpdir(), 'chengguo-drama-'))
// 项目根目录指向临时目录，不碰真实项目。
process.env.ENT_STUDIO_ROOT = tmp
const ok = message => console.log('ok:', message)
const rejects = async (fn, pattern, label) => {
  try { await fn() } catch (error) {
    assert.match(String(error?.message), pattern, `${label}: unexpected error ${error?.message}`)
    return
  }
  assert.fail(`${label}: expected rejection`)
}

try {
  const drama = await lib('drama.js')
  const model = await lib('drama-model.js')
  const csv = await lib('drama-csv.js')
  const { createDramaProject } = await lib('drama-project.js')
  const by = '测试账户'

  // 1) 项目、阶段门、产物骨架、历史快照与门禁失效
  const { project } = await createDramaProject({ title: '检查样板', targetSeconds: 60 })
  const id = project.id
  const gate = name => drama.approveGate({ projectId: id, gate: name, approvedBy: by })
  const stage = name => drama.setStage({ projectId: id, stage: name })
  const read = artifact => drama.readArtifact({ projectId: id, artifact })
  const save = (artifact, content) => drama.saveArtifact({ projectId: id, artifact, content })
  assert.equal(project.type, 'drama')
  assert.equal((await drama.readState(id)).stage, 'D0')
  await rejects(() => stage('D1'), /requires G0/, 'D1 needs G0')
  await rejects(() => gate('G0'), /unfilled/, 'G0 blocked by placeholders')
  await rejects(() => drama.saveCast({ projectId: id, scenes: [] }), /belongs to stage D2/, 'cast before D2')
  await rejects(() => save('story', '# 只有一行'), /template structure/, 'skeleton must be kept')
  const story = (await read('story')).content.replaceAll('待填写', '已填')
  await save('story', story)
  await gate('G0')
  const changed = await save('story', `${story}补充`)
  assert.deepEqual(changed.revokedGates, ['G0'])
  assert.ok(changed.historyFile)
  await gate('G0')
  await stage('D1')
  await rejects(() => stage('D3'), /one step/, 'one step at a time')
  await save('script', (await read('script')).content.replaceAll('待填写', '第一场'))
  await gate('G1')
  await stage('D2')
  ok('stage gates, template skeleton, history snapshot and gate invalidation')

  // 2) 人物、场次、12 镜与确定性检查
  const characters = [{ id: 'C01', name: '我', description: '重生的女主角' }, { id: 'C02', name: '奶奶', description: '固执的老人' }]
  const scenes = [1, 2, 3].map(n => ({ id: model.sceneId('E001', n), order: n, title: `场次${n}`, location: '家中', summary: '' }))
  await drama.saveCast({ projectId: id, characters, scenes })
  await rejects(() => drama.addShot({ projectId: id, scene: 'E001-S09' }), /not found/, 'unknown scene')
  await rejects(() => drama.addShot({ projectId: id, scene: scenes[0].id, fields: { order: 3 } }), /unknown shot field/, 'protected field')
  for (const scene of scenes) {
    for (let n = 1; n <= 4; n += 1) {
      await drama.addShot({ projectId: id, scene: scene.id, fields: { framing: '中景', camera: '固定', action: `${scene.id}动作${n}`, dialogue: n === 1 ? '台词，带逗号' : '', duration_seconds: 5, characters: ['C01'] } })
    }
  }
  let doc = await drama.readStoryboard(id)
  assert.deepEqual(doc.shots.map(shot => shot.order), Array.from({ length: 12 }, (_, i) => i + 1))
  assert.equal(doc.shots[4].id, 'E001-S02-SH005')
  assert.equal(doc.shots[11].id, 'E001-S03-SH012')
  const first = doc.shots[0].id
  const report = await drama.checkDrama({ projectId: id })
  assert.equal(report.errors, 0)
  assert.equal(report.totalSeconds, 60)
  assert.equal(report.missingPrompts.length, 24)
  const long = await drama.updateShot({ projectId: id, shot: first, fields: { duration_seconds: 20 } })
  assert.ok(long.issues.some(issue => issue.includes('不得超过')))
  await drama.updateShot({ projectId: id, shot: first, fields: { duration_seconds: 5 } })
  const dangling = await drama.updateShot({ projectId: id, shot: first, fields: { characters: ['C99'] } })
  assert.ok(dangling.issues.some(issue => issue.includes('C99')))
  await drama.updateShot({ projectId: id, shot: first, fields: { characters: ['C01'] } })
  assert.equal((await drama.checkDrama({ projectId: id })).errors, 0)
  ok('12 shots, continuous numbering, duration and reference checks')

  // 3) 提示词门禁：缺提示词时 G2 可批、G3 不可批；按镜写提示词不动其他镜头，也不让分镜门禁失效
  await gate('G2')
  await stage('D3')
  await rejects(() => gate('G3'), /storyboard check found/, 'G3 needs every prompt')
  const before = await drama.readStoryboard(id)
  const target = before.shots[4].id
  const one = await drama.updateShot({ projectId: id, shot: target, fields: { image_prompt: '图像提示词', video_prompt: '视频提示词', reference_slots: [{ kind: 'character', ref: 'C01' }] } })
  assert.deepEqual(one.revokedGates, [])
  assert.equal((await drama.readState(id)).gates.G2.approved, true)
  const afterOne = await drama.readStoryboard(id)
  afterOne.shots.forEach((shot, index) => { if (shot.id !== target) assert.deepEqual(shot, before.shots[index]) })
  const badSlot = await drama.updateShot({ projectId: id, shot: target, fields: { reference_slots: [{ kind: 'character', ref: 'C99' }] } })
  assert.ok(badSlot.issues.some(issue => issue.includes('C99')))
  for (const shot of afterOne.shots) {
    await drama.updateShot({ projectId: id, shot: shot.id, fields: { image_prompt: `图像-${shot.id}`, negative_prompt: '低清晰度, 多余手指', video_prompt: `视频-${shot.id}`, reference_slots: [{ kind: 'character', ref: 'C01' }] } })
  }
  const full = await drama.checkDrama({ projectId: id, requirePrompts: true })
  assert.equal(full.errors, 0)
  assert.equal(full.missingPrompts.length, 0)
  await gate('G3')
  await stage('D4')
  ok('prompt gate: per-shot edits leave other shots and the storyboard gate untouched')

  // 4) CSV：导出 → 预览 → 校验 → 应用；往返不丢字段，坏导入被拦下
  const nasty = '特写,"镜头"\n第二行'
  await drama.updateShot({ projectId: id, shot: target, fields: { video_prompt: nasty, reference_slots: [{ kind: 'character', ref: 'C01' }, { kind: 'prop', ref: '玉镯', asset_id: 'A-7' }] } })
  await gate('G3')
  const exported = await drama.exportStoryboardCsv(id)
  const raw = await readFile(path.join(tmp, id, exported.file), 'utf8')
  assert.equal(raw.charCodeAt(0), 0xFEFF)
  const parsed = csv.parseCsv(raw)
  assert.equal(parsed.length, 13)
  assert.equal(parsed[5][parsed[0].indexOf('视频提示词')], nasty)
  const same = await drama.previewStoryboardCsv({ projectId: id, csv: raw })
  assert.equal(same.ok, true)
  assert.equal(same.rows, 12)
  assert.equal(same.changes.length, 0)
  const doc2 = await drama.readStoryboard(id)
  const edited = structuredClone(doc2)
  edited.shots[2].image_prompt = '改过的图像提示词'
  const editedCsv = csv.storyboardToCsv(edited)
  const pv = await drama.previewStoryboardCsv({ projectId: id, csv: editedCsv })
  assert.equal(pv.ok, true)
  assert.equal(pv.changedShots, 1)
  assert.deepEqual(pv.changes.map(item => `${item.shot}:${item.field}`), [`${doc2.shots[2].id}:image_prompt`])
  await rejects(() => drama.applyStoryboardCsv({ projectId: id, csv: editedCsv, hash: 'x' }), /hash does not match/, 'wrong hash')
  const applied = await drama.applyStoryboardCsv({ projectId: id, csv: editedCsv, hash: pv.hash })
  assert.equal(applied.applied, 1)
  assert.deepEqual(applied.revokedGates, ['G3'])
  assert.equal((await drama.readStoryboard(id)).shots[2].image_prompt, '改过的图像提示词')
  assert.equal((await drama.readState(id)).gates.G2.approved, true)
  const ghost = csv.storyboardToCsv(doc2).replace(doc2.shots[0].id, 'E001-S01-SH099')
  const blocked = await drama.previewStoryboardCsv({ projectId: id, csv: ghost })
  assert.equal(blocked.ok, false)
  assert.ok(blocked.errors.some(error => error.includes('不存在')))
  await rejects(() => drama.applyStoryboardCsv({ projectId: id, csv: ghost, hash: blocked.hash }), /import blocked/, 'blocked import')
  const moved = structuredClone(doc2)
  moved.shots[0].scene_id = 'E001-S02'
  const movedPreview = await drama.previewStoryboardCsv({ projectId: id, csv: csv.storyboardToCsv(moved) })
  assert.ok(movedPreview.errors.some(error => error.includes('场次')))
  const badColumn = await drama.previewStoryboardCsv({ projectId: id, csv: '镜号,奇怪列\nE001-S01-SH001,x' })
  assert.ok(badColumn.errors.some(error => error.includes('未知列')))
  ok('CSV export/preview/apply round trip keeps every field; bad imports are blocked')

  // 5) 删镜与插镜后镜号整集重排，工作台状态能从场次定位到每个镜头
  await drama.deleteShot({ projectId: id, shot: doc2.shots[3].id })
  let doc3 = await drama.readStoryboard(id)
  assert.equal(doc3.shots.length, 11)
  assert.deepEqual(doc3.shots.map(shot => shot.order), Array.from({ length: 11 }, (_, i) => i + 1))
  assert.equal(doc3.shots[10].id, 'E001-S03-SH011')
  await drama.addShot({ projectId: id, scene: 'E001-S01', after: doc3.shots[0].id, fields: { action: '补一镜', duration_seconds: 5 } })
  doc3 = await drama.readStoryboard(id)
  assert.equal(doc3.shots.length, 12)
  assert.equal(doc3.shots[1].id, 'E001-S01-SH002')
  assert.equal(doc3.shots[11].id, 'E001-S03-SH012')
  const state = await drama.readState(id)
  assert.equal(state.gates.G2.approved, false)
  assert.equal(state.gates.G3.approved, false)
  const status = await drama.dramaStatus(id)
  assert.equal(status.scenes.flatMap(scene => scene.shots).length, 12)
  assert.equal(status.unassignedShots.length, 0)
  assert.equal(status.scenes[0].shots[1].has_image_prompt, false)
  ok('delete/insert renumbering and scene-to-shot status')

  // 6) Agent 工具边界：没有批准门禁、采纳或整集重写分镜的工具；镜号、镜序、场次不可由 Agent 修改
  const { DRAMA_TOOL_DEFS } = await lib('drama-tools.js')
  const names = DRAMA_TOOL_DEFS.map(tool => tool.name)
  assert.equal(new Set(names).size, names.length)
  assert.ok(names.every(name => name.startsWith('ent_drama_')))
  assert.ok(!names.some(name => /approve|revoke|accept|gate|storyboard_save|write_file/.test(name)), 'no gate approval or whole-storyboard write tool')
  for (const required of ['ent_drama_status', 'ent_drama_shot_update', 'ent_drama_check', 'ent_drama_csv_preview', 'ent_drama_csv_apply']) assert.ok(names.includes(required), `${required} missing`)
  const update = DRAMA_TOOL_DEFS.find(tool => tool.name === 'ent_drama_shot_update')
  assert.equal(update.parameters.properties.fields.additionalProperties, false)
  for (const protectedField of ['id', 'order', 'scene_id']) assert.ok(!(protectedField in update.parameters.properties.fields.properties), `${protectedField} must not be editable`)
  ok('agent tool boundary: no gate approval or whole-episode rewrite; shot id, order and scene are protected')

  // 7) 云端技能执行（桌面端）：模拟云端客户端，验证结果落盘、只回摘要、按批处理与保护
  const { setCloudClient } = await lib('cloud-state.js')
  const { runDramaSkill, MAX_BATCH } = await lib('drama-skills.js')
  assert.equal(MAX_BATCH, 16)
  assert.ok(DRAMA_TOOL_DEFS.some(tool => tool.name === 'ent_drama_skill_run'))
  const tail = (context, title) => context.split('## ' + title + '\n')[1].trim()
  const STORY = '当前故事方案（保留全部标题与字段，替换待填写）'
  const SCRIPT = '当前剧本（保留全部标题与字段，替换待填写）'
  const board = { characters: [{ id: 'a', name: '我' }, { id: 'b', name: '奶奶' }], scenes: [{ id: 's1', title: '考场' }, { id: 's2', title: '家中' }], shots: [] }
  for (let n = 0; n < 20; n += 1) board.shots.push({ scene_id: n < 10 ? 's1' : 's2', duration_seconds: 4, framing: '中景', action: `动作${n}`, characters: [n % 2 ? '奶奶' : 'a'] })
  const replies = {
    story: args => tail(args.context, STORY).replaceAll('待填写', '已填'),
    script: args => tail(args.context, SCRIPT).replaceAll('待填写', '第一场：考场'),
    storyboard: () => ['```json', JSON.stringify(board), '```'].join('\n'),
    prompts: args => JSON.stringify({ shots: JSON.parse(tail(args.context, '待写提示词的镜头')).map(row => ({ id: row.id, image_prompt: `图-${row.id}`, negative_prompt: '低清', video_prompt: `视频-${row.id}` })) }),
  }
  const seen = []
  let broken = false
  setCloudClient({ snapshot: () => ({ locked: false }), runSkill: async args => { seen.push(args); return { text: broken ? '不是JSON' : replies[args.stage](args), model: 'mock', usage: { inputTokens: 10, outputTokens: 5 }, chargedYuan: '0.001' } } })
  const made = await createDramaProject({ title: '云端技能样板', targetSeconds: 60 })
  const pid = made.project.id
  const approve = name => drama.approveGate({ projectId: pid, gate: name, approvedBy: by })
  const go = name => drama.setStage({ projectId: pid, stage: name })
  await rejects(() => runDramaSkill({ projectId: pid, stage: 'script' }), /runs from stage D1/, 'script before D1')
  await drama.saveSource({ projectId: pid, content: '素材：奶奶的小抄。' })
  const storyRun = await runDramaSkill({ projectId: pid, stage: 'story' })
  assert.equal(storyRun.skill, 'howhow-gpt-drama')
  assert.equal(storyRun.unfilledLines, 0)
  assert.equal(storyRun.chargedYuan, '0.001')
  assert.ok(!('text' in storyRun) && !JSON.stringify(storyRun).includes('已填'), 'only a summary comes back to the agent')
  assert.ok(seen[0].context.includes('素材：奶奶的小抄。'))
  await approve('G0')
  await go('D1')
  await runDramaSkill({ projectId: pid, stage: 'script' })
  assert.ok(seen.at(-1).context.includes('故事方案（用户已批准）') && !seen.at(-1).context.includes('素材：奶奶'), 'source is sent only on request')
  await approve('G1')
  await go('D2')
  const sb = await runDramaSkill({ projectId: pid, stage: 'storyboard' })
  assert.equal(sb.shots, 20)
  assert.equal(sb.check.ok, true)
  const built = await drama.readStoryboard(pid)
  assert.deepEqual(built.characters.map(item => item.id), ['C01', 'C02'])
  assert.equal(built.shots[0].id, 'E001-S01-SH001')
  assert.equal(built.shots[19].id, 'E001-S02-SH020')
  assert.deepEqual(built.shots[1].characters, ['C02'])
  await rejects(() => runDramaSkill({ projectId: pid, stage: 'storyboard' }), /already has 20 shots/, 'no silent regenerate')
  await approve('G2')
  await go('D3')
  const firstRun = await runDramaSkill({ projectId: pid, stage: 'prompts' })
  assert.equal(firstRun.applied, MAX_BATCH)
  assert.equal(firstRun.remaining, 4)
  const secondRun = await runDramaSkill({ projectId: pid, stage: 'prompts' })
  assert.equal(secondRun.applied, 4)
  assert.equal(secondRun.remaining, 0)
  assert.deepEqual([firstRun.notReturned, secondRun.notReturned], [[], []])
  await rejects(() => runDramaSkill({ projectId: pid, stage: 'prompts' }), /already has all three/, 'nothing left to write')
  await rejects(() => runDramaSkill({ projectId: pid, stage: 'prompts', shots: ['E001-S09-SH999'] }), /unknown shot id/, 'unknown shot')
  assert.equal((await drama.checkDrama({ projectId: pid, requirePrompts: true })).errors, 0)
  assert.equal((await drama.readState(pid)).gates.G2.approved, true, 'prompt runs leave the storyboard gate alone')
  broken = true
  await rejects(() => runDramaSkill({ projectId: pid, stage: 'prompts', shots: ['E001-S01-SH001'] }), /kept at runs/, 'unparsable result is kept, not lost')
  broken = false
  assert.equal((await readdir(path.join(tmp, pid, 'runs'))).length, 1)
  setCloudClient(undefined)
  await rejects(() => runDramaSkill({ projectId: pid, stage: 'prompts', shots: ['E001-S01-SH001'] }), /cloud client is not available/, 'needs the cloud client')
  ok('cloud skill run: results land in the project, only a summary returns, 16-shot batches, no silent regenerate, raw result kept on parse failure')

  // 8) 薄壳：云端技能在客户端包里只有一个很小的 SKILL.md，没有分册、脚本或示例
  const { SKILL_FAMILIES } = await lib('../product.js')
  const cloudSkills = SKILL_FAMILIES.flatMap(family => family.tiers).filter(tier => tier.delivery === 'cloud')
  assert.equal(cloudSkills.length, 6)
  for (const tier of cloudSkills) {
    const dir = path.join(root, 'packages', 'ent-bundle', 'skills', tier.skillId)
    assert.deepEqual(await readdir(dir, { recursive: true }), ['SKILL.md'], `${tier.skillId} must ship only SKILL.md`)
    const shell = await readFile(path.join(dir, 'SKILL.md'), 'utf8')
    assert.ok(shell.length < 4000 && shell.includes('ent_drama_skill_run'), `${tier.skillId} must be a thin shell`)
  }
  ok('thin shells: 6 cloud skills ship a single small SKILL.md, no references, scripts or examples')

  // 9) 图像资产库与网关工具（P4.5）：模拟云端网关，验证管家选模型后的命名落盘、关联、筛选、重复生成保护、失败记录，且不动分镜和门禁
  const assets = await lib('assets.js')
  const images = await lib('drama-images.js')
  const gateway = await lib('gateway.js')
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
  const drawn = []
  const sent = []
  let failNext = false
  const catalog = [{ id: 'img-model', kind: 'image', name: '绘图' }, { id: 'text-model', kind: 'text', name: '写作' }]
  setCloudClient({
    snapshot: () => ({ locked: false }),
    gatewayModels: async () => ({ models: catalog }),
    runGateway: async args => {
      sent.push(args)
      if (failNext) { failNext = false; throw new Error('云端失败') }
      if (args.model === 'img-model') { drawn.push(args.prompt); return { kind: 'image', image: PNG.toString('base64'), mime: 'image/png', model: 'img-model', chargedYuan: '0.015' } }
      return { kind: 'text', text: '这是生成的文字', model: 'text-model', chargedYuan: '0.0002' }
    },
  })
  const draw = args => gateway.gatewayRun({ projectId: pid, model: 'img-model', ...args })
  const cur = await drama.readStoryboard(pid)
  await drama.saveCast({ projectId: pid, characters: cur.characters.map(item => ({ ...item, description: `${item.name}的设定` })), scenes: cur.scenes.map(item => ({ ...item, location: '老屋', summary: '一场戏' })) })
  await approve('G2')
  await approve('G3')
  const sbFile = path.join(tmp, pid, 'storyboard.json')
  const sbBefore = await readFile(sbFile, 'utf8')
  const gatesBefore = JSON.stringify((await drama.readState(pid)).gates)
  const shot9 = (await drama.readStoryboard(pid)).shots[4]
  const person = await draw({ prompt: '角色设定图：我的设定，竖屏构图', assetKind: 'character', target: 'C01' })
  assert.equal(person.name, 'C01-我-001')
  assert.ok(person.file.endsWith('C01-我-001.png'))
  assert.ok((await readFile(person.file)).equals(PNG), 'the image bytes must land on disk')
  assert.equal(person.chargedYuan, '0.015')
  assert.ok(!('image' in person), 'the image content must not come back to the steward')
  assert.ok(drawn[0].includes('我的设定'), 'the prompt is the one the steward wrote')
  assert.equal(sent[0].size, '1024x1536', 'portrait 2:3 is the default size')
  const place = await draw({ prompt: '场景参考图：考场', assetKind: 'scene', target: 'E001-S01' })
  assert.equal(place.name, 'E001-S01-考场-001')
  const frame = await draw({ prompt: `图-${shot9.id}`, assetKind: 'keyframe', target: shot9.id })
  assert.equal(frame.name, `${shot9.id}-关键帧-001`)
  assert.deepEqual(frame.links, { character: null, scene: shot9.scene_id, shot: shot9.id })
  const cover = await draw({ prompt: '漫剧封面海报：《云端技能样板》', assetKind: 'cover' })
  assert.equal(cover.name, '封面-001')
  const callsBefore = drawn.length
  await rejects(() => draw({ prompt: '再来一张', assetKind: 'character', target: 'C01' }), /already has an image/, 'no silent regenerate')
  assert.equal(drawn.length, callsBefore, 'a refused regenerate must not reach the cloud')
  await rejects(() => draw({ model: 'nope', prompt: '图', assetKind: 'cover', confirmRegenerate: true }), /not available/, 'a model outside the catalog is refused')
  await rejects(() => draw({ prompt: '   ', assetKind: 'cover', confirmRegenerate: true }), /must not be empty/, 'empty prompt')
  await rejects(() => draw({ prompt: '图', assetKind: 'bogus' }), /assetKind must be one of/, 'unknown asset kind')
  assert.equal(drawn.length, callsBefore, 'refused calls must not reach the cloud')
  const again = await draw({ prompt: '再来一张', assetKind: 'character', target: 'C01', confirmRegenerate: true })
  assert.equal(again.name, 'C01-我-002')
  assert.deepEqual(again.replaced, ['C01-我-001'])
  failNext = true
  await rejects(() => draw({ prompt: '奶奶的设定图', assetKind: 'character', target: 'C02' }), /云端失败/, 'cloud failure surfaces')
  const failed = await assets.listAssets({ projectId: pid, status: 'failed' })
  assert.equal(failed.length, 1)
  assert.ok(failed[0].error.includes('云端失败') && failed[0].file === null)
  const retried = await draw({ prompt: '奶奶的设定图', assetKind: 'character', target: 'C02' })
  assert.equal(retried.name, 'C02-奶奶-002', 'a failed record does not block a retry')
  assert.equal(await readFile(sbFile, 'utf8'), sbBefore, 'generating images must not touch storyboard.json')
  assert.equal(JSON.stringify((await drama.readState(pid)).gates), gatesBefore, 'generating images must not revoke any gate')
  assert.equal((await assets.listAssets({ projectId: pid, kind: 'character' })).length, 4)
  assert.equal((await assets.listAssets({ projectId: pid, kind: 'keyframe', shot: shot9.id })).length, 1)
  let used = await images.shotAssets({ projectId: pid, shot: shot9.id })
  assert.equal(used.keyframes.length, 1)
  assert.equal(used.characterRefs[0].character, 'C01')
  assert.equal(used.characterRefs[0].assets.length, 2)
  assert.equal(used.sceneRefs.length, 1)
  assert.equal((await assets.setAssetStatus({ projectId: pid, id: person.asset, status: 'adopted' })).status, 'adopted')
  await assets.setAssetStatus({ projectId: pid, id: again.asset, status: 'rejected' })
  used = await images.shotAssets({ projectId: pid, shot: shot9.id })
  assert.equal(used.characterRefs[0].assets.length, 1, 'a rejected image is no longer offered as a reference')
  await rejects(() => assets.setAssetStatus({ projectId: pid, id: person.asset, status: 'failed' }), /status must be one of/, 'users cannot set system statuses')
  const got = await assets.readAssetFile({ projectId: pid, id: person.asset })
  assert.ok(got.buffer.equals(PNG))
  const empty = await createDramaProject({ title: '空项目' })
  await rejects(() => gateway.gatewayRun({ projectId: empty.project.id, model: 'img-model', prompt: '图', assetKind: 'character', target: 'C01' }), /from stage D2/, 'character images need D2')
  await rejects(() => draw({ prompt: '图', assetKind: 'character', target: 'C99' }), /not found/, 'unknown character')
  for (const required of ['ent_drama_assets_list', 'ent_drama_shot_assets']) assert.ok(DRAMA_TOOL_DEFS.some(tool => tool.name === required), `${required} missing`)
  assert.ok(!DRAMA_TOOL_DEFS.some(tool => tool.name === 'ent_drama_image_generate'), 'the old fixed image tool is retired')
  assert.deepEqual(gateway.GATEWAY_TOOL_DEFS.map(tool => tool.name), ['ent_gateway_models', 'ent_gateway_run', 'ent_gateway_tasks'])
  assert.ok(![...DRAMA_TOOL_DEFS, ...gateway.GATEWAY_TOOL_DEFS].some(tool => /adopt|reject|delete_asset|asset_delete/.test(tool.name)), 'adopting or rejecting images is for the user only')
  const listed = await gateway.GATEWAY_TOOL_DEFS[0].execute({ kind: 'image' })
  assert.deepEqual(listed.models.map(model => model.id), ['img-model'], 'the catalog tool can filter by kind')

  // 文本：参考内容由工具按名字读取并交给云端，结果直接落盘，管家只拿到路径、字数和短预览
  const textRun = await gateway.gatewayRun({ projectId: pid, model: 'text-model', prompt: '把故事方案润色一下', system: '你是编剧', context: ['story'], fileName: '润色' })
  assert.equal(textRun.savedAs, 'file')
  assert.equal(textRun.chars, '这是生成的文字'.length)
  assert.equal(await readFile(textRun.file, 'utf8'), '这是生成的文字', 'the text lands on disk as a plain file')
  assert.ok(!('text' in textRun) && textRun.preview.includes('这是生成的文字'), 'only a short preview comes back')
  assert.ok(sent.at(-1).context.includes('已填'), 'the named artifact is sent as reference')
  assert.equal(sent.at(-1).system, '你是编剧')
  await rejects(() => gateway.gatewayRun({ projectId: pid, model: 'text-model', prompt: '写', context: ['bogus'] }), /not an artifact/, 'unknown context name')
  await rejects(() => gateway.gatewayRun({ projectId: pid, model: 'text-model', prompt: '写', candidateScene: 1 }), /novel project/, 'candidates are for novel projects')

  setCloudClient(undefined)
  await rejects(() => draw({ prompt: '图', assetKind: 'character', target: 'C01', confirmRegenerate: true }), /cloud client is not available/, 'needs the cloud client')
  ok('gateway tools: steward-chosen model, naming and disk, links and filters, duplicate guard, failure records, text saved as file, storyboard and gates untouched, user-only adopt/reject')

  // 10) 视频任务（P5）：假云端。提交落本机记录并带幂等键，网络中断后用同一个键补提交，成片取回落盘并关联镜头，失败不留成片，非法请求在请求云端之前被拒绝
  const videos = await lib('videos.js')
  const vstore = await lib('video-store.js')
  const { mkdir, writeFile } = await import('node:fs/promises')
  const MP4 = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 9, 9, 9, 9])
  const submits = []
  const taskKeys = new Map()
  let netDown = false
  let upstreamState = 'running'
  const rates = { '480P': 0.03, '720P': 0.05 }
  const videoCatalog = [{ id: 'vid-model', kind: 'video', name: '视频', price: { perSecondYuanByResolution: { '480P': '0.03', '720P': '0.05' } } }]
  setCloudClient({
    snapshot: () => ({ locked: false }),
    gatewayModels: async () => ({ models: videoCatalog }),
    runGateway: async () => { throw new Error('video must not go through runGateway') },
    submitVideo: async args => {
      submits.push(args)
      if (netDown) throw Object.assign(new Error('unreachable'), { status: 0 })
      if (!taskKeys.has(args.idempotencyKey)) taskKeys.set(args.idempotencyKey, `vid_${taskKeys.size + 1}`)
      return { taskId: taskKeys.get(args.idempotencyKey), status: 'running', holdYuan: String(Number((rates[args.resolution] * args.duration).toFixed(6))) }
    },
    videoTask: async taskId => ({ taskId, status: upstreamState, chargedYuan: '0.25', error: upstreamState === 'failed' ? { code: 'upstream_failed', message: '生成失败' } : null }),
    downloadVideo: async (taskId, dest) => { await mkdir(path.dirname(dest), { recursive: true }); await writeFile(dest, MP4) },
  })
  const vrun = args => gateway.gatewayRun({ projectId: pid, model: 'vid-model', ...args })
  const vshots = (await drama.readStoryboard(pid)).shots
  const [shotA, shotB, shotC] = vshots

  // 默认参数、提交只返回摘要
  const sub = await vrun({ prompt: '日出时分的海面', target: shotA.id })
  assert.equal(sub.kind, 'video')
  assert.equal(sub.status, 'running')
  assert.equal(sub.estimatedYuan, '0.25', '720P x 5 s at the catalog rate')
  assert.equal(sub.name, `${shotA.id}-视频-001`)
  assert.equal(sub.file, null, 'nothing is on disk until the cloud finishes')
  assert.ok(!('prompt' in sub) && !JSON.stringify(sub).includes('日出时分'), 'the steward does not get the prompt back')
  assert.equal(submits[0].duration, 5)
  assert.equal(submits[0].resolution, '720P')
  assert.equal(submits[0].ratio, '9:16', 'portrait is the default')
  assert.ok(String(submits[0].idempotencyKey).startsWith('ent-'), 'every submit carries an idempotency key')

  // 同一镜头已有视频：必须确认；非法请求在请求云端之前被拒绝
  const sentBefore = submits.length
  await rejects(() => vrun({ prompt: '再来一条', target: shotA.id }), /already has a video/, 'no silent regenerate')
  await rejects(() => vrun({ prompt: '图', target: shotB.id, resolution: '1080P' }), /not offered/, 'a resolution the model does not price')
  await rejects(() => vrun({ prompt: '图', target: shotB.id, duration: 99 }), /duration must be/, 'duration out of range')
  await rejects(() => vrun({ prompt: '图', target: shotB.id, ratio: 'wide' }), /ratio must look like/, 'bad ratio')
  await rejects(() => vrun({ prompt: '图', target: 'E001-S99-SH999' }), /not found/, 'unknown shot')
  await rejects(() => gateway.gatewayRun({ projectId: empty.project.id, model: 'vid-model', prompt: '图', target: 'E001-S01-SH001' }), /from stage D3/, 'videos need D3')
  assert.equal(submits.length, sentBefore, 'refused requests must not reach the cloud')

  // 云端还在生成：保持进行中；完成后成片取回项目，关联到镜头
  let vlist = await videos.listVideoTasks({ projectId: pid })
  assert.equal(vlist[0].status, 'running')
  upstreamState = 'succeeded'
  vlist = await videos.listVideoTasks({ projectId: pid })
  const done = vlist.find(item => item.shot === shotA.id)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.chargedYuan, '0.25')
  assert.ok(done.file.endsWith(`${shotA.id}-视频-001.mp4`))
  assert.ok((await readFile(done.file)).equals(MP4), 'the video bytes must land on disk')
  const stored = await vstore.listVideos({ projectId: pid, shot: shotA.id })
  assert.equal(stored.length, 1)
  assert.equal(stored[0].scene, shotA.scene_id)
  assert.ok(!('prompt' in stored[0]) && !('idempotency_key' in stored[0]), 'the public view has neither prompt nor idempotency key')
  assert.ok(stored[0].prompt_excerpt.includes('日出'))
  assert.ok((await vstore.readVideoFile({ projectId: pid, id: stored[0].id })).buffer.equals(MP4))

  // 网络中断：结果未知，记录保留，补提交用同一个幂等键，云端只会建一个任务
  upstreamState = 'running'
  netDown = true
  await rejects(() => vrun({ prompt: '夜景海面', target: shotB.id, resolution: '480P' }), /unconfirmed/, 'an unknown submit result is reported as unconfirmed')
  assert.equal((await vstore.listVideos({ projectId: pid, shot: shotB.id }))[0].status, 'submitting')
  await rejects(() => vrun({ prompt: '夜景海面', target: shotB.id, resolution: '480P' }), /already has a video/, 'an unconfirmed submit also blocks a blind resubmit')
  await videos.listVideoTasks({ projectId: pid })
  assert.equal((await vstore.listVideos({ projectId: pid, shot: shotB.id }))[0].status, 'submitting', 'still unconfirmed while the network is down')
  netDown = false
  await videos.listVideoTasks({ projectId: pid })
  assert.equal((await vstore.listVideos({ projectId: pid, shot: shotB.id }))[0].status, 'running')
  const keys = new Set(submits.filter(item => item.prompt === '夜景海面').map(item => item.idempotencyKey))
  assert.equal(keys.size, 1, 'every retry reuses the same idempotency key')
  assert.equal(taskKeys.size, 2, 'the cloud created one task per shot, not one per attempt')
  upstreamState = 'succeeded'
  await videos.listVideoTasks({ projectId: pid })
  assert.equal((await vstore.listVideos({ projectId: pid, shot: shotB.id }))[0].status, 'succeeded')

  // 云端判失败：不留成片，记录失败原因，失败的不挡重新提交
  upstreamState = 'running'
  await vrun({ prompt: '雨夜', target: shotC.id, resolution: '480P' })
  upstreamState = 'failed'
  const failedList = await videos.listVideoTasks({ projectId: pid })
  const failedTask = failedList.find(item => item.shot === shotC.id)
  assert.equal(failedTask.status, 'failed')
  assert.equal(failedTask.file, null)
  assert.equal(failedTask.chargedYuan, '0')
  assert.ok(failedTask.error.includes('生成失败'))
  upstreamState = 'running'
  const retry = await vrun({ prompt: '雨夜', target: shotC.id, resolution: '480P' })
  assert.equal(retry.name, `${shotC.id}-视频-002`, 'a failed record does not block a retry')

  // 用户明确要新版本：带确认才重新提交
  const regen = await vrun({ prompt: '日出，换个机位', target: shotA.id, confirmRegenerate: true })
  assert.equal(regen.name, `${shotA.id}-视频-002`)

  // 工具：任务查询只给摘要，目录可按视频筛选，分镜与门禁不动
  const tasksTool = gateway.GATEWAY_TOOL_DEFS.find(tool => tool.name === 'ent_gateway_tasks')
  const taskReport = await tasksTool.execute({ projectId: pid, shot: shotA.id })
  assert.equal(taskReport.tasks.length, 2)
  assert.ok(!JSON.stringify(taskReport).includes('日出'), 'task summaries carry no prompt')
  const videoModels = await gateway.GATEWAY_TOOL_DEFS[0].execute({ kind: 'video' })
  assert.deepEqual(videoModels.models.map(model => model.id), ['vid-model'])
  assert.equal(await readFile(sbFile, 'utf8'), sbBefore, 'generating videos must not touch storyboard.json')
  assert.equal(JSON.stringify((await drama.readState(pid)).gates), gatesBefore, 'generating videos must not revoke any gate')

  setCloudClient(undefined)
  await rejects(() => vrun({ prompt: '图', target: shotB.id, confirmRegenerate: true }), /cloud client is not available/, 'needs the cloud client')
  ok('video tasks: defaults and estimate, local record with idempotency key, duplicate guard, refused before the cloud, network drop retried with the same key, download to disk and link to the shot, failures leave no file, no prompt back to the steward, storyboard and gates untouched')

  // 11) 交付与拼装（P6）：完整性检查、ffmpeg 预览成片、台词与字幕清单、manifest；缺失镜头不伪装
  {
    const deliver = await lib('deliver.js')
    const fsp = await import('node:fs/promises')
    const { spawnSync } = await import('node:child_process')
    const { createHash } = await import('node:crypto')
    const { projectsRoot } = await lib('projects.js')
    for (const required of ['ent_drama_deliver_check', 'ent_drama_deliver_build']) assert.ok(DRAMA_TOOL_DEFS.some(tool => tool.name === required), `${required} missing`)
    assert.ok(![...DRAMA_TOOL_DEFS, ...gateway.GATEWAY_TOOL_DEFS].some(tool => /approve|deliver_(publish|upload|zip)/.test(tool.name)), 'delivery tools never approve a gate')

    // 纯函数：时间轴只含有成片的镜头，台词清单照样列出缺成片的镜头，字幕不含缺成片的镜头
    const fakeCheck = { shots: [
      { id: 'E001-S01-SH001', scene: 'E001-S01', planned_seconds: 5, video: { file: 'assets/videos/a.mp4', name: 'a', seconds: 2.5 } },
      { id: 'E001-S01-SH002', scene: 'E001-S01', planned_seconds: 5, video: null },
      { id: 'E001-S02-SH003', scene: 'E001-S02', planned_seconds: 5, video: { file: 'assets/videos/c.mp4', name: 'c', seconds: 4 } },
    ] }
    const fakeDoc = { shots: [
      { id: 'E001-S01-SH001', scene_id: 'E001-S01', characters: ['C01'], dialogue: '你好，"世界"' },
      { id: 'E001-S01-SH002', scene_id: 'E001-S01', characters: [], dialogue: '没有成片的对白' },
      { id: 'E001-S02-SH003', scene_id: 'E001-S02', characters: [], dialogue: '' },
    ] }
    const cut = deliver.buildCutList(fakeCheck)
    assert.deepEqual(cut.map(item => [item.shot, item.start, item.end]), [['E001-S01-SH001', 0, 2.5], ['E001-S02-SH003', 2.5, 6.5]], 'a missing shot takes no time on the timeline')
    const fakeSrt = deliver.buildSrt(fakeDoc, cut)
    assert.ok(fakeSrt.startsWith('1') && fakeSrt.includes('00:00:00,000 --> 00:00:02,500') && fakeSrt.includes('你好'), 'subtitle uses the real clip timing')
    assert.ok(!fakeSrt.includes('没有成片的对白'), 'no subtitle for a shot without a clip')
    const fakeCsv = deliver.buildDialogueCsv(fakeDoc, cut)
    assert.equal(fakeCsv.charCodeAt(0), 0xFEFF, 'BOM so spreadsheets open it')
    assert.ok(fakeCsv.includes('""世界""'), 'quotes are escaped')
    assert.ok(/E001-S01-SH002,E001-S01,,没有成片的对白,,,missing_video/.test(fakeCsv), 'a shot without a clip is still listed')

    const exe = await deliver.findFfmpeg()
    if (!exe) {
      ok('delivery (pure parts only): ffmpeg was not found, so the check / assemble steps were SKIPPED here; set CHENGGUO_FFMPEG to run them')
    } else {
      const dp = (await createDramaProject({ title: '交付检查', targetSeconds: 60, activate: false })).project.id
      const dir = path.join(projectsRoot(), dp)
      const plan = [['E001-S01', 1, 2, '第一句'], ['E001-S01', 2, 3, ''], ['E001-S02', 3, 4, '第三句']]
      const board = {
        schema_version: '1.0',
        episode: { id: 'E001', title: '交付检查', target_seconds: 60 },
        characters: [],
        scenes: [{ id: 'E001-S01', order: 1, title: '一', location: '屋内', summary: '' }, { id: 'E001-S02', order: 2, title: '二', location: '屋外', summary: '' }],
        shots: plan.map(([scene, order, seconds, dialogue]) => ({ id: `${scene}-SH${String(order).padStart(3, '0')}`, order, scene_id: scene, duration_seconds: seconds, characters: [], reference_slots: [], framing: '近景', camera: '固定', action: '动作', dialogue, notes: '', image_prompt: '', negative_prompt: '', video_prompt: '' })),
      }
      await fsp.writeFile(path.join(dir, 'storyboard.json'), JSON.stringify(board, null, 2))
      await fsp.mkdir(path.join(dir, 'assets', 'videos'), { recursive: true })
      const clip = (name, args) => {
        const run = spawnSync(exe, ['-y', '-hide_banner', '-loglevel', 'error', ...args, path.join(dir, 'assets', 'videos', `${name}.mp4`)])
        assert.equal(run.status, 0, `ffmpeg fixture ${name}: ${run.stderr}`)
      }
      const n1 = 'E001-S01-SH001-视频-001'
      const n2 = 'E001-S01-SH002-视频-001'
      const n3 = 'E001-S02-SH003-视频-001'
      // 第一条带音轨（480x854，2 秒），第三条无音轨且尺寸不同（320x568，3 秒）：拼接要统一规格并给无声片补静音
      clip(n1, ['-f', 'lavfi', '-i', 'color=c=red:s=480x854:d=2:r=24', '-f', 'lavfi', '-i', 'sine=frequency=440:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'])
      clip(n3, ['-f', 'lavfi', '-i', 'color=c=blue:s=320x568:d=3:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'])
      let seq = 0
      const rec = (shot, scene, name) => { seq += 1; return { id: `v-test${seq}`, stem: name, name, model: 'vid-model', shot, scene, status: 'succeeded', task_id: `t${seq}`, idempotency_key: `k${seq}`, prompt: '提示词', duration_s: 5, resolution: '480P', ratio: '9:16', hold_yuan: '0.15', charged_yuan: '0.15', file: `assets/videos/${name}.mp4`, mime: 'video/mp4', error: null, created_at: `2026-12-02T10:00:0${seq}.000Z`, updated_at: `2026-12-02T10:00:0${seq}.000Z` } }
      const tasks = [rec('E001-S01-SH001', 'E001-S01', n1), rec('E001-S02-SH003', 'E001-S02', n3)]
      const writeIndex = () => fsp.writeFile(path.join(dir, 'assets', 'videos', 'index.json'), JSON.stringify({ schema_version: '1.0', tasks }, null, 2))
      await writeIndex()
      const boardBefore = await readFile(path.join(dir, 'storyboard.json'), 'utf8')
      const gatesNow = JSON.stringify((await drama.readState(dp)).gates)

      // 检查：逐镜状态、实际时长、音轨与尺寸
      let rep = await deliver.deliverCheck({ projectId: dp })
      assert.equal(rep.totals.shots, 3)
      assert.equal(rep.totals.withVideo, 2)
      assert.deepEqual(rep.missing, ['E001-S01-SH002'])
      assert.equal(rep.complete, false)
      assert.equal(rep.canBuild, true)
      assert.ok(Math.abs(rep.totals.clipSeconds - 5) < 0.5, `clip seconds come from the files, got ${rep.totals.clipSeconds}`)
      assert.equal(rep.shots[0].video.hasAudio, true)
      assert.equal(rep.shots[2].video.hasAudio, false)
      assert.equal(rep.shots[2].video.width, 320)
      assert.equal(rep.shots[1].status, 'missing_video')

      // 构建：部分预览，缺失镜头逐条列出，draft=true
      const built = await deliver.deliverBuild({ projectId: dp })
      assert.equal(built.draft, true)
      assert.equal(built.preview, 'deliver/preview-partial.mp4')
      assert.equal(built.shotsInPreview, 2)
      assert.deepEqual(built.missing, ['E001-S01-SH002'])
      const manifest = await deliver.readDeliverManifest(dp)
      assert.equal(manifest.draft, true)
      assert.deepEqual(manifest.missing.map(item => item.shot), ['E001-S01-SH002'])
      assert.ok(Math.abs(manifest.stats.preview_seconds - 5) < 0.6, `preview length is the sum of the clips, got ${manifest.stats.preview_seconds}`)
      for (const file of manifest.files) {
        const data = await readFile(path.join(dir, 'deliver', file.path))
        assert.equal(createHash('sha256').update(data).digest('hex'), file.sha256, `${file.path} hash`)
        assert.equal(data.length, file.bytes, `${file.path} bytes`)
      }
      const roles = new Set(manifest.files.map(item => item.role))
      for (const role of ['preview', 'storyboard', 'dialogue', 'subtitles', 'asset-list', 'cut-list', 'clip']) assert.ok(roles.has(role), `manifest lists a ${role}`)
      const pv = await deliver.probeClip(exe, path.join(dir, 'deliver', 'preview-partial.mp4'))
      assert.deepEqual([pv.width, pv.height, pv.hasAudio], [480, 854, true], 'unified size, with an audio track')
      const srtText = await readFile(path.join(dir, 'deliver', 'subtitles.srt'), 'utf8')
      assert.ok(srtText.includes('第一句') && srtText.includes('第三句'))
      const assetsText = await readFile(path.join(dir, 'deliver', 'assets.json'), 'utf8')
      assert.ok(!assetsText.includes('提示词') && !JSON.stringify(manifest).includes('提示词'), 'no prompts in the delivery folder')
      assert.equal(await readFile(path.join(dir, 'storyboard.json'), 'utf8'), boardBefore, 'delivery must not touch storyboard.json')
      assert.equal(JSON.stringify((await drama.readState(dp)).gates), gatesNow, 'delivery must not touch any gate')

      // 失败不动旧目录：找不到 ffmpeg 时拒绝，旧的 deliver/ 原样保留，没有残留暂存目录
      const savedEnv = process.env.CHENGGUO_FFMPEG
      const restoreEnv = () => { if (savedEnv === undefined) delete process.env.CHENGGUO_FFMPEG; else process.env.CHENGGUO_FFMPEG = savedEnv }
      process.env.CHENGGUO_FFMPEG = path.join(tmp, 'no-such-ffmpeg.exe')
      try {
        const manifestBefore = await readFile(path.join(dir, 'deliver', 'manifest.json'), 'utf8')
        const noExe = await deliver.deliverCheck({ projectId: dp })
        assert.equal(noExe.ffmpeg, false)
        assert.equal(noExe.canBuild, false)
        await rejects(() => deliver.deliverBuild({ projectId: dp }), /ffmpeg not found/, 'no ffmpeg')
        assert.equal(await readFile(path.join(dir, 'deliver', 'manifest.json'), 'utf8'), manifestBefore, 'a failed build keeps the previous deliver folder')
        assert.deepEqual((await fsp.readdir(dir)).filter(name => name.startsWith('.deliver-')), [], 'no staging folder is left behind')
      } finally {
        restoreEnv()
      }

      // 损坏的成片算缺失并写明原因，不当作成功
      await fsp.writeFile(path.join(dir, 'assets', 'videos', `${n2}.mp4`), 'not a video')
      tasks.push(rec('E001-S01-SH002', 'E001-S01', n2))
      await writeIndex()
      rep = await deliver.deliverCheck({ projectId: dp })
      assert.equal(rep.shots[1].status, 'missing_video')
      assert.match(String(rep.shots[1].problem), /无法读取/)

      // 补齐后重建：文件名变成 preview.mp4，draft=false，旧目录整体被替换
      clip(n2, ['-f', 'lavfi', '-i', 'color=c=green:s=480x854:d=1:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'])
      const full = await deliver.deliverBuild({ projectId: dp })
      assert.equal(full.draft, false)
      assert.equal(full.preview, 'deliver/preview.mp4')
      assert.deepEqual(full.missing, [])
      assert.ok(Math.abs(full.previewSeconds - 6) < 0.8, `complete preview length, got ${full.previewSeconds}`)
      const names = await fsp.readdir(path.join(dir, 'deliver'))
      assert.ok(names.includes('preview.mp4') && !names.includes('preview-partial.mp4'), 'a rebuild replaces the whole folder')

      // 一条成片都没有：拒绝构建，不生成空预览
      const empty = (await createDramaProject({ title: '无成片', targetSeconds: 60, activate: false })).project.id
      await rejects(() => deliver.deliverBuild({ projectId: empty }), /no finished video clips/, 'nothing to assemble')

      // Agent 工具：只返回逐镜摘要，不带文件路径
      const checkTool = DRAMA_TOOL_DEFS.find(tool => tool.name === 'ent_drama_deliver_check')
      const toolReport = await checkTool.execute({ projectId: dp })
      assert.equal(toolReport.shots.length, 3)
      assert.ok(!JSON.stringify(toolReport).includes('.mp4'), 'the steward gets statuses, not file paths')
      ok('delivery: per-shot check with real clip seconds, partial preview marks draft and lists every missing shot, unified size with silent track for clips without audio, manifest hashes match, corrupt clip counts as missing, failed build keeps the old folder, complete rebuild replaces it, nothing to assemble is refused, storyboard and gates untouched')
    }
  }

  console.log('drama checks passed')
} finally {
  await rm(tmp, { recursive: true, force: true })
}
