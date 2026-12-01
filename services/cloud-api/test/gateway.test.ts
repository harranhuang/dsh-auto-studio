/**
 * P4.5 通用网关调用测试：模拟上游，不调用真实模型。
 * 覆盖：模型目录只列可用模型、图像与文本按各自槽位的 Key 转发、按量结算、失败与余额不足不扣费、
 * 单次预扣上限、不可用模型被拒、只有提交者能查任务、响应不含 Key。
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import type { FastifyInstance } from 'fastify'

import { Admins } from '../src/admin.ts'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { type Database, openDatabase } from '../src/db.ts'
import { TokenSigner } from '../src/security.ts'

const PNG_B64 = Buffer.from(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])).toString('base64')
const KEYS = { steward: 'sk-steward-gw-key-1111', text: 'sk-text-gw-key-2222', image: 'sk-image-gw-key-3333', video: 'sk-video-gw-key-4444' }

interface UpstreamCall { url: string; auth: string; body: Record<string, any> }
const calls: UpstreamCall[] = []
let mode: 'ok' | 'fail' = 'ok'
const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input)
  const auth = String((init?.headers as Record<string, string>)?.authorization ?? '')
  calls.push({ url, auth, body: JSON.parse(String(init?.body ?? '{}')) })
  if (mode === 'fail') return new Response(JSON.stringify({ error: 'boom' }), { status: 500 })
  if (url.endsWith('/images/generations')) return Response.json({ data: [{ b64_json: PNG_B64 }] })
  return Response.json({ choices: [{ message: { content: '写好了' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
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
const submit = (token: string, body: Record<string, unknown>) => call('POST', '/v1/client/gateway/jobs', { token, body })

/** 提交并轮询到任务结束。 */
async function run(token: string, body: Record<string, unknown>) {
  const accepted = await submit(token, body)
  assert.equal(accepted.status, 202, accepted.text)
  const jobId = accepted.json.jobId as string
  for (let i = 0; i < 300; i++) {
    const job = await call('GET', `/v1/client/gateway/jobs/${jobId}`, { token })
    if (job.json.status !== 'running') return { jobId, job }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('gateway job did not finish')
}

async function signUp(name: string, funded: string | null) {
  const device = { fingerprint: `device-${name}-0123456789abcdef`, name: `PC-${name}`, platform: 'win32', appVersion: '0.2.0' }
  const registered = await call('POST', '/v1/client/register', { body: { username: name, password: 'password-123', passwordConfirm: 'password-123', device } })
  assert.equal(registered.status, 200, JSON.stringify(registered.json))
  const token = registered.json.accessToken as string
  const card = await admin('POST', '/cards', { cardType: 'month', quantity: 1, note: 'gateway' })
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
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m, usage_guide)
                  VALUES ('g-text', '写作模型', 'text', 'up-text', true, 1000000, 2000000, '写文案、剧本、小说时使用')`)
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_per_image, usage_guide)
                  VALUES ('g-img', '绘图模型', 'image', 'up-img', true, 15000, '文生图，尺寸如 1024x1536')`)
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m, key_slot)
                  VALUES ('g-steward', '管家', 'text', 'up-steward', true, 1000000, 2000000, 'steward')`)
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_per_image)
                  VALUES ('g-off', '下架的绘图', 'image', 'up-off', false, 15000)`)
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m)
                  VALUES ('g-pricey', '很贵的文本', 'text', 'up-pricey', true, 1000000, 200000000)`)
  app = await buildApp({ db, config, fetch: mockFetch, version: 'test' })
  const login = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
  assert.equal(login.status, 200)
  adminToken = login.json.token
  await admin('PATCH', '/upstream', { slotKeys: KEYS })
  user = await signUp('gatewayuser', '10')
})

after(async () => {
  await app.close()
  await db.close()
})

describe('通用网关调用', () => {
  test('模型目录：只列上架的文本与图像模型，不含管家与下架的；带价格和用法说明', async () => {
    const listed = await call('GET', '/v1/client/gateway/models', { token: user.token })
    assert.equal(listed.status, 200, listed.text)
    const ids = (listed.json.models as Array<{ id: string }>).map(model => model.id)
    assert.ok(ids.includes('g-text') && ids.includes('g-img'))
    assert.ok(!ids.includes('g-steward'), '管家自己的对话模型不在目录里')
    assert.ok(!ids.includes('g-off'), '下架的不在目录里')
    const image = (listed.json.models as Array<Record<string, any>>).find(model => model.id === 'g-img')!
    assert.equal(image.price.perImageYuan, '0.015')
    assert.equal(image.usageGuide, '文生图，尺寸如 1024x1536')
    for (const secret of Object.values(KEYS)) assert.ok(!listed.text.includes(secret))
    assert.ok(!listed.text.includes('up-img'), '目录里不暴露上游模型名')
    assert.equal((await call('GET', '/v1/client/gateway/models')).status, 401)
  })

  test('图像：用图像槽位的 Key 和上游模型名，一张 0.015 元', async () => {
    mode = 'ok'
    const start = Number(await balance(user.token))
    const { job } = await run(user.token, { model: 'g-img', prompt: '一位老人坐在窗边', size: '1024x1536' })
    assert.equal(job.json.status, 'done', job.text)
    assert.equal(job.json.result.kind, 'image')
    assert.equal(job.json.result.image, PNG_B64)
    assert.equal(job.json.result.model, 'g-img')
    assert.equal(job.json.result.chargedYuan, '0.015')
    const sent = calls.at(-1)!
    assert.ok(sent.url.endsWith('/images/generations'))
    assert.equal(sent.auth, `Bearer ${KEYS.image}`)
    assert.equal(sent.body.model, 'up-img')
    assert.equal(sent.body.size, '1024x1536')
    assert.equal((start - Number(await balance(user.token))).toFixed(6), '0.015000')
    assert.ok(!job.text.includes(KEYS.image))
  })

  test('文本：用文本槽位的 Key，系统提示与参考内容进上游消息，按实际用量结算', async () => {
    mode = 'ok'
    const { job } = await run(user.token, { model: 'g-text', prompt: '写第一场', system: '你是编剧', context: '人物：固执奶奶' })
    assert.equal(job.json.status, 'done', job.text)
    assert.deepEqual(Object.keys(job.json.result).sort(), ['chargedYuan', 'kind', 'model', 'text'])
    assert.equal(job.json.result.text, '写好了')
    assert.equal(job.json.result.chargedYuan, '0.00002', '10 输入 + 5 输出 Token')
    const sent = calls.at(-1)!
    assert.ok(sent.url.endsWith('/chat/completions'))
    assert.equal(sent.auth, `Bearer ${KEYS.text}`)
    assert.equal(sent.body.model, 'up-text')
    assert.equal(sent.body.messages[0].role, 'system')
    assert.ok(String(sent.body.messages[1].content).includes('人物：固执奶奶'))
  })

  test('用量记录：图像按张、文本按 Token，用途分别标记为网关图像与网关文本', async () => {
    const purposes = (await db.query<{ purpose: string }>(`SELECT DISTINCT purpose FROM usage_events WHERE status = 'succeeded'`)).rows.map(row => row.purpose)
    assert.ok(purposes.includes('gateway:image') && purposes.includes('gateway:text'))
  })

  test('上游失败：全额退回，任务报告错误码', async () => {
    mode = 'fail'
    const start = await balance(user.token)
    const text = await run(user.token, { model: 'g-text', prompt: '写第二场' })
    assert.equal(text.job.json.status, 'failed')
    assert.equal(text.job.json.error.code, 'upstream_500')
    const image = await run(user.token, { model: 'g-img', prompt: '一张图' })
    assert.equal(image.job.json.status, 'failed')
    assert.equal(await balance(user.token), start)
    mode = 'ok'
  })

  test('单次预扣上限：太贵的调用不访问上游、不扣费', async () => {
    const start = await balance(user.token)
    const before = calls.length
    const { job } = await run(user.token, { model: 'g-pricey', prompt: '写一段' })
    assert.equal(job.json.status, 'failed')
    assert.equal(job.json.error.code, 'too_expensive')
    assert.equal(calls.length, before)
    assert.equal(await balance(user.token), start)
  })

  test('余额不足：任务失败，且不访问上游', async () => {
    const poor = await signUp('poorgatewayuser', '0.001')
    const before = calls.length
    const { job } = await run(poor.token, { model: 'g-img', prompt: '一张图' })
    assert.equal(job.json.status, 'failed')
    assert.equal(job.json.error.code, 'insufficient_balance')
    assert.equal(calls.length, before)
  })

  test('不可用的模型：管家模型、下架模型、不存在的模型都被拒绝，不访问上游', async () => {
    const before = calls.length
    for (const model of ['g-steward', 'g-off', 'nope']) {
      const rejected = await submit(user.token, { model, prompt: 'x' })
      assert.equal(rejected.status, 404, model)
      assert.equal(rejected.json.error.code, 'model_unavailable')
    }
    assert.equal(calls.length, before)
  })

  test('参数校验：提示词为空、图像尺寸格式不对，都不访问上游', async () => {
    const before = calls.length
    assert.equal((await submit(user.token, { model: 'g-text', prompt: '   ' })).status, 400)
    const badSize = await submit(user.token, { model: 'g-img', prompt: '图', size: '1024*1536' })
    assert.equal(badSize.status, 400)
    assert.equal(badSize.json.error.code, 'invalid_size')
    assert.equal((await submit(user.token, { model: 'g-img', prompt: 'x'.repeat(4001) })).status, 400)
    assert.equal(calls.length, before)
  })

  test('只有提交者能查任务；未登录被拒', async () => {
    const { jobId } = await run(user.token, { model: 'g-img', prompt: '一张图' })
    const other = await signUp('othergatewayuser', null)
    assert.equal((await call('GET', `/v1/client/gateway/jobs/${jobId}`, { token: other.token })).status, 404)
    assert.equal((await call('GET', `/v1/client/gateway/jobs/${jobId}`)).status, 401)
    assert.equal((await call('POST', '/v1/client/gateway/jobs', { body: { model: 'g-img', prompt: 'x' } })).status, 401)
  })
})
