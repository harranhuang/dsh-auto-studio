/**
 * P5 视频任务测试：模拟上游，不调用真实模型。
 * 覆盖：目录含视频模型与分档价、按分档预扣与按秒结算、幂等重复提交不重复扣费、提交失败与上游判失败全额退回、
 * 校验在预扣之前拒绝、只有提交者能查任务与取成片、并发上限、重启清理不退回进行中的任务、响应不含上游任务号和 Key。
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import type { FastifyInstance } from 'fastify'

import { Admins } from '../src/admin.ts'
import { buildApp } from '../src/app.ts'
import { Billing } from '../src/billing.ts'
import { type CloudConfig, loadConfig } from '../src/config.ts'
import { type Database, openDatabase } from '../src/db.ts'
import { Upstream } from '../src/proxy.ts'
import { TokenSigner } from '../src/security.ts'
import { advanceAllVideoTasks } from '../src/video-tasks.ts'

const VIDEO_BYTES = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4])
const KEYS = { steward: 'sk-steward-vid-key-1111', text: 'sk-text-vid-key-2222', image: 'sk-image-vid-key-3333', video: 'sk-video-vid-key-4444' }

interface UpstreamCall { url: string; auth: string; body: Record<string, any> }
const calls: UpstreamCall[] = []
let state = 'processing'
let submitMode: 'ok' | 'fail' = 'ok'
let submitted = 0
const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input)
  if (url.includes('/h3/v2/query/video_generation/')) return Response.json({ task: { id: 'up-task', status: state, ...(state === 'succeeded' ? { content: { url: 'https://example.invalid/v1/videos/up-task/content' }, usage: { output_seconds: 4 } } : {}) } })
  if (url.includes('/h3/v2/video_generation')) {
    submitted++
    calls.push({ url, auth: String((init?.headers as Record<string, string>)?.authorization ?? ''), body: JSON.parse(String(init?.body ?? '{}')) })
    if (submitMode === 'fail') return new Response(JSON.stringify({ error: 'boom' }), { status: 500 })
    return Response.json({ task_id: `up-task-${submitted}` })
  }
  if (url.includes('/videos/') && url.endsWith('/content')) return new Response(VIDEO_BYTES, { headers: { 'content-type': 'video/mp4' } })
  return new Response('{}', { status: 404 })
}

let config: CloudConfig
let db: Database
let app: FastifyInstance
let adminToken = ''
let user: { token: string; id: string }

async function call(method: string, url: string, options: { token?: string; body?: unknown } = {}) {
  const response = await app.inject({
    method: method as never, url,
    headers: { ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...(options.body ? { 'content-type': 'application/json' } : {}) },
    ...(options.body ? { payload: JSON.stringify(options.body) } : {}),
  })
  let json: Record<string, any> = {}
  try { json = JSON.parse(response.body) } catch { /* 非 JSON */ }
  return { status: response.statusCode, json, text: response.body }
}
const admin = (method: string, url: string, body?: unknown) => call(method, `/v1/admin${url}`, { token: adminToken, body })
const balance = async (token: string): Promise<string> => (await call('GET', '/v1/client/me', { token })).json.balance.yuan
const submit = (token: string, key: string, extra: Record<string, unknown> = {}) =>
  call('POST', '/v1/client/video/tasks', { token, body: { model: 'g-vid', prompt: '日出时分的海面', duration: 5, resolution: '480P', ratio: '9:16', idempotencyKey: key, ...extra } })
const task = (token: string, id: string) => call('GET', `/v1/client/video/tasks/${id}`, { token })
const advanceAll = () => advanceAllVideoTasks({ db, billing: new Billing(db), upstream: new Upstream(db, config.secretKey), fetch: mockFetch })

async function signUp(name: string, funded: string | null) {
  const device = { fingerprint: `device-${name}-0123456789abcdef`, name: `PC-${name}`, platform: 'win32', appVersion: '0.2.0' }
  const registered = await call('POST', '/v1/client/register', { body: { username: name, password: 'password-123', passwordConfirm: 'password-123', device } })
  assert.equal(registered.status, 200, JSON.stringify(registered.json))
  const token = registered.json.accessToken as string
  const card = await admin('POST', '/cards', { cardType: 'month', quantity: 1, note: 'video' })
  await call('POST', '/v1/client/activate', { token, body: { code: card.json.codes[0] } })
  const id = (await call('GET', '/v1/client/me', { token })).json.account.id as string
  if (funded) await admin('POST', `/accounts/${id}/balance`, { amountYuan: funded, reason: 'test' })
  return { token, id }
}

before(async () => {
  config = loadConfig({
    CHENGGUO_SECRET_KEY: 'test-secret-key-test-secret-key-0123456789',
    CHENGGUO_ADMIN_USERNAME: 'owner',
    CHENGGUO_ADMIN_INITIAL_PASSWORD: 'owner-password-123',
    TRUST_PROXY: 'false',
  } as NodeJS.ProcessEnv)
  db = await openDatabase(undefined)
  await new Admins(db, config, new TokenSigner(config.secretKey)).ensureAdmin()
  await db.query(
    `INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_tiers, usage_guide) VALUES ('g-vid', '视频模型', 'video', 'up-vid', true, $1::jsonb, '文生视频')`,
    [JSON.stringify({ '480P': 30000, '720P': 50000, '1080P': 300000 })],
  )
  app = await buildApp({ db, config, fetch: mockFetch, version: 'test' })
  const login = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
  assert.equal(login.status, 200)
  adminToken = login.json.token
  await admin('PATCH', '/upstream', { slotKeys: KEYS })
  user = await signUp('videouser', '10')
})

after(async () => {
  await app.close()
  await db.close()
})

describe('视频任务', () => {
  test('目录里有视频模型，价格按分辨率分档，不暴露上游模型名', async () => {
    const listed = await call('GET', '/v1/client/gateway/models', { token: user.token })
    assert.equal(listed.status, 200, listed.text)
    const video = (listed.json.models as Array<Record<string, any>>).find(model => model.id === 'g-vid')!
    assert.equal(video.kind, 'video')
    assert.equal(video.price.perSecondYuanByResolution['480P'], '0.03')
    assert.equal(video.price.perSecondYuanByResolution['720P'], '0.05')
    assert.ok(!listed.text.includes('up-vid'))
  })

  test('提交：按分档预扣，用视频 Key 调上游，响应没有上游任务号和 Key；同一幂等键重复提交不再扣费', async () => {
    state = 'processing'
    const before = await balance(user.token)
    assert.equal(before, '10')
    const accepted = await submit(user.token, 'key-a-00000001')
    assert.equal(accepted.status, 202, accepted.text)
    assert.equal(accepted.json.status, 'running')
    assert.equal(accepted.json.holdYuan, '0.15')
    assert.equal(await balance(user.token), '9.85')
    const last = calls.at(-1)!
    assert.equal(last.auth, `Bearer ${KEYS.video}`)
    assert.equal(last.body.model, 'up-vid')
    assert.equal(last.body.duration, 5)
    assert.equal(last.body.resolution, '480P')
    assert.equal(last.body.ratio, '9:16')
    assert.equal(last.body.content[0].text, '日出时分的海面')
    assert.ok(!accepted.text.includes('up-task-') && !accepted.text.includes('sk-'))

    const again = await submit(user.token, 'key-a-00000001')
    assert.equal(again.status, 200)
    assert.equal(again.json.taskId, accepted.json.taskId)
    assert.equal(await balance(user.token), '9.85', '重复提交不再扣费')
    assert.equal(submitted, 1, '重复提交不再请求上游')
  })

  test('重启清理不会退回进行中的视频任务的预扣', async () => {
    const released = await new Billing(db).releaseStale(0)
    assert.equal(released, 0)
    assert.equal(await balance(user.token), '9.85')
  })

  test('推进：上游进行中保持进行中；成功后按秒结算并能取回成片', async () => {
    const list = await call('GET', '/v1/client/video/tasks', { token: user.token })
    const id = list.json.tasks[0].taskId as string
    await advanceAll()
    assert.equal((await task(user.token, id)).json.status, 'running')
    state = 'succeeded'
    await advanceAll()
    const done = await task(user.token, id)
    assert.equal(done.json.status, 'succeeded', done.text)
    assert.equal(done.json.chargedYuan, '0.15')
    assert.equal(await balance(user.token), '9.85')
    const content = await app.inject({ method: 'GET', url: `/v1/client/video/tasks/${id}/content`, headers: { authorization: `Bearer ${user.token}` } })
    assert.equal(content.statusCode, 200)
    assert.equal(content.headers['content-type'], 'video/mp4')
    assert.deepEqual(Buffer.from(content.rawPayload), VIDEO_BYTES)
  })

  test('提交失败：全额退回，任务标记失败', async () => {
    submitMode = 'fail'
    const result = await submit(user.token, 'key-b-00000001')
    submitMode = 'ok'
    assert.equal(result.status, 502, result.text)
    assert.equal(await balance(user.token), '9.85')
    const list = await call('GET', '/v1/client/video/tasks', { token: user.token })
    assert.ok((list.json.tasks as Array<Record<string, any>>).some(item => item.status === 'failed' && item.error?.code === 'upstream_500'))
  })

  test('上游判失败：全额退回，任务带失败原因', async () => {
    state = 'processing'
    const accepted = await submit(user.token, 'key-c-00000001')
    assert.equal(accepted.status, 202, accepted.text)
    assert.equal(await balance(user.token), '9.7')
    state = 'failed'
    await advanceAll()
    const failed = await task(user.token, accepted.json.taskId)
    assert.equal(failed.json.status, 'failed')
    assert.equal(failed.json.error.code, 'upstream_failed')
    assert.equal(await balance(user.token), '9.85')
  })

  test('校验在预扣之前拒绝：不支持的分辨率、超过单次上限、坏的幂等键、超长时长', async () => {
    const sent = submitted
    const before = await balance(user.token)
    const unsupported = await submit(user.token, 'key-d-00000001', { resolution: '960P' })
    assert.equal(unsupported.status, 400)
    assert.equal(unsupported.json.error.code, 'resolution_unavailable')
    const pricey = await submit(user.token, 'key-d-00000002', { resolution: '1080P', duration: 15 })
    assert.equal(pricey.status, 400)
    assert.equal(pricey.json.error.code, 'too_expensive')
    assert.equal((await submit(user.token, 'bad key')).json.error.code, 'invalid_idempotency_key')
    assert.equal((await submit(user.token, 'key-d-00000003', { duration: 99 })).json.error.code, 'invalid_duration')
    assert.equal(submitted, sent, '没有请求上游')
    assert.equal(await balance(user.token), before, '没有预扣')
  })

  test('只有提交者能查任务和取成片；没有登录不能访问', async () => {
    const list = await call('GET', '/v1/client/video/tasks', { token: user.token })
    const id = list.json.tasks[0].taskId as string
    const other = await signUp('videoother', null)
    assert.equal((await task(other.token, id)).status, 404)
    const content = await app.inject({ method: 'GET', url: `/v1/client/video/tasks/${id}/content`, headers: { authorization: `Bearer ${other.token}` } })
    assert.equal(content.statusCode, 404)
    assert.equal((await call('GET', '/v1/client/video/tasks')).status, 401)
  })

  test('并发上限：同时进行的视频任务最多 3 个，超过直接拒绝且不扣费', async () => {
    state = 'processing'
    const before = await balance(user.token)
    for (const key of ['key-e-00000001', 'key-e-00000002', 'key-e-00000003']) assert.equal((await submit(user.token, key)).status, 202)
    const fourth = await submit(user.token, 'key-e-00000004')
    assert.equal(fourth.status, 429)
    assert.equal(fourth.json.error.code, 'too_many_runs')
    state = 'failed'
    await advanceAll()
    assert.equal(await balance(user.token), before, '全部失败后全额退回')
  })

  test('后台：录入分档价、非法值被拒绝、只改上下架不丢分档；目录同步显示新价格', async () => {
    const saved = await admin('PATCH', '/models/g-vid', { price_tiers_yuan: { '480P': '0.04', '720P': '0.06' } })
    assert.equal(saved.status, 200, JSON.stringify(saved.json))
    assert.equal(saved.json.price_tiers['480P'], 40000)
    assert.equal(saved.json.price_tiers_yuan['480P'], '0.04')
    assert.equal(saved.json.price_tiers_yuan['720P'], '0.06')
    assert.equal(saved.json.price_tiers['1080P'], undefined, '分档价整体替换，没填的分辨率不再提供')

    const badKey = await admin('PATCH', '/models/g-vid', { price_tiers_yuan: { '4K': '1' } })
    assert.equal(badKey.status, 400)
    assert.equal(badKey.json.error.code, 'invalid_resolution')
    const zero = await admin('PATCH', '/models/g-vid', { price_tiers_yuan: { '480P': '0' } })
    assert.equal(zero.status, 400)
    assert.equal(zero.json.error.code, 'invalid_amount')
    const notObject = await admin('PATCH', '/models/g-vid', { price_tiers_yuan: [1, 2] })
    assert.equal(notObject.status, 400)
    assert.equal(notObject.json.error.code, 'invalid_tiers')

    const toggled = await admin('PATCH', '/models/g-vid', { enabled: true })
    assert.equal(toggled.status, 200)
    assert.equal(toggled.json.price_tiers_yuan['480P'], '0.04', '只改上下架，分档价不丢')

    const listed = await call('GET', '/v1/client/gateway/models', { token: user.token })
    const video = (listed.json.models as Array<Record<string, any>>).find(model => model.id === 'g-vid')!
    assert.equal(video.price.perSecondYuanByResolution['480P'], '0.04')
    assert.equal(video.price.perSecondYuanByResolution['1080P'], undefined)

    // 恢复原来的分档，后面的用例不受影响。
    const restored = await admin('PATCH', '/models/g-vid', { price_tiers_yuan: { '480P': '0.03', '720P': '0.05', '1080P': '0.3' } })
    assert.equal(restored.status, 200)
    assert.equal(restored.json.price_tiers['1080P'], 300000)
  })

  test('后台概览：24 小时视频统计与前面的调用一致', async () => {
    const overview = await admin('GET', '/overview')
    assert.equal(overview.status, 200, overview.text)
    const stats = overview.json.videos24h
    assert.equal(stats.calls, 6, '1 次成功 + 提交失败 1 次 + 上游判失败 1 次 + 并发用例 3 次')
    assert.equal(stats.failed, 5)
    assert.equal(stats.seconds, 5, '只有成功的任务计成片秒数')
    assert.equal(stats.running, 0)
    assert.equal(stats.successRate, 0.1667)
    assert.equal(stats.chargedYuan, '0.15', '失败的全额退回，只有成功的一条扣费')
    assert.equal(overview.json.images24h.calls, 0, '视频不混进图像统计')
    assert.equal(overview.json.usage24h.calls, 0, '视频不混进文本统计')
  })
})
