/**
 * 云端图像生成测试：模拟上游，不调用真实模型。
 * 覆盖：按张结算、b64 与 url 两种返回、失败与空结果全额退回、余额不足不访问上游、
 * 只有提交者能查任务、参数校验、响应不含上游 Key。
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import type { FastifyInstance } from 'fastify'

import { Admins } from '../src/admin.ts'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { type Database, openDatabase } from '../src/db.ts'
import { TokenSigner } from '../src/security.ts'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const PNG_B64 = Buffer.from(PNG).toString('base64')
const KEY = 'sk-upstream-test-key-0001'

interface UpstreamCall { url: string; auth: string; body: Record<string, any> }
const calls: UpstreamCall[] = []
let downloads = 0
let mode: 'b64' | 'url' | 'fail' | 'empty' = 'b64'
const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input)
  if (url.endsWith('/models')) return Response.json({ data: [] })
  if (url.startsWith('https://img.example.com/')) { downloads++; return new Response(PNG, { headers: { 'content-type': 'image/png' } }) }
  calls.push({ url, auth: String((init?.headers as Record<string, string>)?.authorization ?? ''), body: JSON.parse(String(init?.body ?? '{}')) })
  if (mode === 'fail') return new Response(JSON.stringify({ error: 'boom' }), { status: 500 })
  if (mode === 'empty') return Response.json({ data: [] })
  if (mode === 'url') return Response.json({ data: [{ url: 'https://img.example.com/a.png' }] })
  return Response.json({ data: [{ b64_json: PNG_B64 }] })
}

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
const submit = (token: string, body: Record<string, unknown>) => call('POST', '/v1/client/images/jobs', { token, body })

/** 提交并轮询到任务结束。 */
async function generate(token: string, body: Record<string, unknown> = { prompt: '一位老人坐在窗边' }) {
  const accepted = await submit(token, body)
  assert.equal(accepted.status, 202, accepted.text)
  const jobId = accepted.json.jobId as string
  for (let i = 0; i < 300; i++) {
    const job = await call('GET', `/v1/client/images/jobs/${jobId}`, { token })
    if (job.json.status !== 'running') return { jobId, job }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('image job did not finish')
}

async function signUp(name: string, funded: string | null) {
  const device = { fingerprint: `device-${name}-0123456789abcdef`, name: `PC-${name}`, platform: 'win32', appVersion: '0.2.0' }
  const registered = await call('POST', '/v1/client/register', { body: { username: name, password: 'password-123', passwordConfirm: 'password-123', device } })
  assert.equal(registered.status, 200, JSON.stringify(registered.json))
  const token = registered.json.accessToken as string
  const card = await admin('POST', '/cards', { cardType: 'month', quantity: 1, note: 'images' })
  await call('POST', '/v1/client/activate', { token, body: { code: card.json.codes[0] } })
  const id = (await call('GET', '/v1/client/me', { token })).json.account.id as string
  if (funded) await admin('POST', `/accounts/${id}/balance`, { amountYuan: funded, reason: 'test' })
  return { token, id }
}

before(async () => {
  const config = loadConfig({
    CHENGGUO_SECRET_KEY: 'test-secret-key-test-secret-key-0123456789',
    CHENGGUO_ADMIN_USERNAME: 'owner',
    CHENGGUO_ADMIN_INITIAL_PASSWORD: 'owner-password-123',
    TRUST_PROXY: 'false',
  } as NodeJS.ProcessEnv)
  db = await openDatabase(undefined)
  await new Admins(db, config, new TokenSigner(config.secretKey)).ensureAdmin()
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_per_image, cost_per_image)
                  VALUES ('gpt-image-2', '橙果绘图模型', 'image', 'gpt-image-2-超分', true, 15000, 10000)`)
  app = await buildApp({ db, config, fetch: mockFetch, version: 'test' })
  const login = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
  assert.equal(login.status, 200)
  adminToken = login.json.token
  await admin('PATCH', '/upstream', { apiKey: KEY })
  user = await signUp('imageuser', '10')
})

after(async () => {
  await app.close()
  await db.close()
})

describe('云端图像生成', () => {
  test('按张结算：一张 0.015 元；响应只有图片、类型、模型和扣费', async () => {
    mode = 'b64'
    const start = Number(await balance(user.token))
    const { job } = await generate(user.token)
    assert.equal(job.json.status, 'done', job.text)
    assert.deepEqual(Object.keys(job.json.result).sort(), ['chargedYuan', 'image', 'mime', 'model'])
    assert.equal(job.json.result.image, PNG_B64)
    assert.equal(job.json.result.mime, 'image/png')
    assert.equal(job.json.result.model, 'gpt-image-2')
    assert.equal(job.json.result.chargedYuan, '0.015')
    assert.ok(!job.text.includes(KEY), '响应里不得出现上游 Key')
    assert.equal((start - Number(await balance(user.token))).toFixed(6), '0.015000')
  })

  test('上游请求：只用服务端 Key 和上游模型名，每次一张；尺寸按需传入', async () => {
    mode = 'b64'
    await generate(user.token, { prompt: '竖屏人物图', size: '1024x1536' })
    const sent = calls.at(-1)!
    assert.ok(sent.url.endsWith('/images/generations'))
    assert.equal(sent.auth, `Bearer ${KEY}`)
    assert.equal(sent.body.model, 'gpt-image-2-超分')
    assert.equal(sent.body.n, 1)
    assert.equal(sent.body.prompt, '竖屏人物图')
    assert.equal(sent.body.size, '1024x1536')
    await generate(user.token, { prompt: '不指定尺寸' })
    assert.ok(!('size' in calls.at(-1)!.body))
  })

  test('上游返回 url 时由云端下载并转成 base64', async () => {
    mode = 'url'
    const before = downloads
    const { job } = await generate(user.token)
    assert.equal(job.json.status, 'done', job.text)
    assert.equal(downloads, before + 1)
    assert.equal(job.json.result.image, PNG_B64)
    assert.equal(job.json.result.mime, 'image/png')
  })

  test('用量记录：units=1，成本价按张记入，供后台看毛利', async () => {
    const row = (await db.query<{ units: string | number; cost_amount: number; charged_amount: number; kind: string }>(
      `SELECT units, cost_amount, charged_amount, kind FROM usage_events WHERE model_id = 'gpt-image-2' AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1`,
    )).rows[0]!
    assert.equal(Number(row.units), 1)
    assert.equal(Number(row.charged_amount), 15000)
    assert.equal(Number(row.cost_amount), 10000)
    assert.equal(row.kind, 'image')
  })

  test('上游失败：全额退回，不扣费，任务报告错误码', async () => {
    mode = 'fail'
    const start = await balance(user.token)
    const { job } = await generate(user.token)
    assert.equal(job.json.status, 'failed')
    assert.equal(job.json.error.code, 'upstream_500')
    assert.equal(await balance(user.token), start)
  })

  test('上游没有返回图片：全额退回', async () => {
    mode = 'empty'
    const start = await balance(user.token)
    const { job } = await generate(user.token)
    assert.equal(job.json.status, 'failed')
    assert.equal(job.json.error.code, 'empty_result')
    assert.equal(await balance(user.token), start)
  })

  test('余额不足：任务失败，且不访问上游', async () => {
    mode = 'b64'
    const poor = await signUp('poorimageuser', '0.01')
    const before = calls.length
    const { job } = await generate(poor.token)
    assert.equal(job.json.status, 'failed')
    assert.equal(job.json.error.code, 'insufficient_balance')
    assert.equal(calls.length, before)
    assert.equal(await balance(poor.token), '0.01')
  })

  test('只有提交者能查任务；未登录被拒', async () => {
    mode = 'b64'
    const { jobId } = await generate(user.token)
    const other = await signUp('otherimageuser', null)
    assert.equal((await call('GET', `/v1/client/images/jobs/${jobId}`, { token: other.token })).status, 404)
    assert.equal((await call('GET', `/v1/client/images/jobs/${jobId}`)).status, 401)
    assert.equal((await call('POST', '/v1/client/images/jobs', { body: { prompt: 'x' } })).status, 401)
  })

  test('参数校验：提示词为空或过长、尺寸格式不对，都不访问上游', async () => {
    const before = calls.length
    assert.equal((await submit(user.token, { prompt: '   ' })).status, 400)
    assert.equal((await submit(user.token, { prompt: 'x'.repeat(4001) })).status, 400)
    const badSize = await submit(user.token, { prompt: '图', size: '1024*1536' })
    assert.equal(badSize.status, 400)
    assert.equal(badSize.json.error.code, 'invalid_size')
    assert.equal(calls.length, before)
  })

  test('后台统计：总览单独统计图像，文本统计不混入；用量接口可按类型筛选', async () => {
    const overview = await admin('GET', '/overview')
    const images = overview.json.images24h
    assert.ok(images.calls >= 5, `图像调用应被统计，实际 ${images.calls}`)
    assert.ok(images.images >= 3, `成功张数应被统计，实际 ${images.images}`)
    assert.ok(images.failed >= 2, `失败（上游失败与空结果）应被统计，实际 ${images.failed}`)
    assert.ok(images.successRate > 0 && images.successRate < 1)
    assert.notEqual(images.chargedYuan, '0')
    assert.notEqual(images.costYuan, '0')
    assert.equal(overview.json.usage24h.calls, 0, '图像调用不得计入文本统计')

    const onlyImages = await admin('GET', '/usage?kind=image&limit=100')
    assert.ok(onlyImages.json.data.length > 0)
    assert.ok(onlyImages.json.data.every((row: { kind: string }) => row.kind === 'image'))
    assert.equal((await admin('GET', '/usage?kind=text')).json.total, 0)

    const daily = await admin('GET', '/usage/daily?days=7')
    assert.ok(daily.json.data.some((row: { kind: string; model_id: string }) => row.kind === 'image' && row.model_id === 'gpt-image-2'))
  })

  test('没有上架的图像模型：任务失败并说明，不扣费', async () => {
    mode = 'b64'
    await admin('PATCH', '/models/gpt-image-2', { enabled: false })
    const start = await balance(user.token)
    const before = calls.length
    const { job } = await generate(user.token)
    assert.equal(job.json.status, 'failed')
    assert.equal(job.json.error.code, 'model_unavailable')
    assert.equal(calls.length, before)
    assert.equal(await balance(user.token), start)
    await admin('PATCH', '/models/gpt-image-2', { enabled: true })
  })
})
