/**
 * P4.5 上游 Key 槽位测试：模拟上游，不调用真实模型。
 * 覆盖：旧单 Key 兜底、各槽位用各自的 Key、模型可指定槽位、后台只显示掩码、非法槽位被拒绝。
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
const LEGACY = 'sk-legacy-test-key-0001'
const KEYS = { steward: 'sk-steward-test-key-1111', text: 'sk-text-test-key-2222', image: 'sk-image-test-key-3333', video: 'sk-video-test-key-4444' }

const calls: Array<{ url: string; auth: string }> = []
const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input)
  const auth = String((init?.headers as Record<string, string>)?.authorization ?? '')
  if (url.endsWith('/models')) { calls.push({ url, auth }); return Response.json({ data: [{ id: 'm1' }] }) }
  calls.push({ url, auth })
  if (url.endsWith('/images/generations')) return Response.json({ data: [{ b64_json: PNG_B64 }] })
  return Response.json({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } })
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

async function chat(model: string) {
  const response = await call('POST', '/v1/llm/chat/completions', { token: user.token, body: { model, messages: [{ role: 'user', content: 'hi' }] } })
  assert.equal(response.status, 200, response.text)
  return calls.at(-1)!
}

async function generateImage() {
  const accepted = await call('POST', '/v1/client/images/jobs', { token: user.token, body: { prompt: '一位老人坐在窗边' } })
  assert.equal(accepted.status, 202, accepted.text)
  for (let i = 0; i < 300; i++) {
    const job = await call('GET', `/v1/client/images/jobs/${accepted.json.jobId}`, { token: user.token })
    if (job.json.status !== 'running') { assert.equal(job.json.status, 'done', job.text); return calls.at(-1)! }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('image job did not finish')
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
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m)
                  VALUES ('plain-text', '普通文本', 'text', 'up-text', true, 1000000, 2000000)`)
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m, key_slot)
                  VALUES ('steward-chat', '管家', 'text', 'up-steward', true, 1000000, 2000000, 'steward')`)
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_per_image)
                  VALUES ('img', '绘图', 'image', 'up-img', true, 15000)`)
  app = await buildApp({ db, config, fetch: mockFetch, version: 'test' })
  const login = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
  assert.equal(login.status, 200)
  adminToken = login.json.token

  const device = { fingerprint: 'device-slotuser-0123456789abcdef', name: 'PC-slot', platform: 'win32', appVersion: '0.2.0' }
  const registered = await call('POST', '/v1/client/register', { body: { username: 'slotuser', password: 'password-123', passwordConfirm: 'password-123', device } })
  assert.equal(registered.status, 200, JSON.stringify(registered.json))
  const token = registered.json.accessToken as string
  const card = await admin('POST', '/cards', { cardType: 'month', quantity: 1, note: 'slots' })
  await call('POST', '/v1/client/activate', { token, body: { code: card.json.codes[0] } })
  const id = (await call('GET', '/v1/client/me', { token })).json.account.id as string
  await admin('POST', `/accounts/${id}/balance`, { amountYuan: '10', reason: 'test' })
  user = { token, id }
})

after(async () => {
  await app.close()
  await db.close()
})

describe('上游 Key 槽位', () => {
  test('只设了旧的单 Key：所有类型都用它兜底', async () => {
    await admin('PATCH', '/upstream', { apiKey: LEGACY })
    assert.equal((await chat('plain-text')).auth, `Bearer ${LEGACY}`)
    assert.equal((await generateImage()).auth, `Bearer ${LEGACY}`)
  })

  test('设置四个槽位：文本、图像、管家各用各自的 Key', async () => {
    const saved = await admin('PATCH', '/upstream', { slotKeys: KEYS })
    assert.equal(saved.status, 200, saved.text)
    assert.equal((await chat('plain-text')).auth, `Bearer ${KEYS.text}`, '没指定槽位的文本模型走文本槽位')
    assert.equal((await chat('steward-chat')).auth, `Bearer ${KEYS.steward}`, '指定管家槽位的模型走管家槽位')
    assert.equal((await generateImage()).auth, `Bearer ${KEYS.image}`, '图像模型走图像槽位')
  })

  test('后台只显示掩码，响应与操作日志里没有任何 Key 明文', async () => {
    const described = await admin('GET', '/upstream')
    assert.equal(described.json.slots.steward.masked, '****1111')
    assert.equal(described.json.slots.video.masked, '****4444')
    assert.equal(described.json.slots.video.configured, true)
    const audit = await admin('GET', '/audit?limit=50')
    for (const secret of [LEGACY, ...Object.values(KEYS)]) {
      assert.ok(!described.text.includes(secret), '上游设置响应不得含 Key')
      assert.ok(!audit.text.includes(secret), '操作日志不得含 Key')
    }
  })

  test('测试连接可按槽位进行，用的是该槽位的 Key', async () => {
    const result = await admin('POST', '/upstream/test', { slot: 'image' })
    assert.equal(result.json.ok, true, result.text)
    assert.equal(calls.at(-1)!.auth, `Bearer ${KEYS.image}`)
    assert.equal((await admin('POST', '/upstream/test', { slot: 'nope' })).status, 400)
  })

  test('非法槽位名、过短的 Key 都被拒绝', async () => {
    assert.equal((await admin('PATCH', '/upstream', { slotKeys: { bogus: 'sk-whatever-1234567' } })).status, 400)
    assert.equal((await admin('PATCH', '/upstream', { slotKeys: { text: 'short' } })).status, 400)
    assert.equal((await chat('plain-text')).auth, `Bearer ${KEYS.text}`, '被拒绝的修改不改变现有 Key')
  })

  test('模型可指定与清除槽位；非法槽位被拒绝；用法说明可保存', async () => {
    const set = await admin('PATCH', '/models/plain-text', { key_slot: 'steward', usage_guide: '写文案时使用' })
    assert.equal(set.status, 200, set.text)
    assert.equal(set.json.key_slot, 'steward')
    assert.equal(set.json.usage_guide, '写文案时使用')
    assert.equal((await chat('plain-text')).auth, `Bearer ${KEYS.steward}`)
    const cleared = await admin('PATCH', '/models/plain-text', { key_slot: '' })
    assert.equal(cleared.json.key_slot, null)
    assert.equal((await chat('plain-text')).auth, `Bearer ${KEYS.text}`)
    assert.equal((await admin('PATCH', '/models/plain-text', { key_slot: 'bogus' })).status, 400)
  })
})
