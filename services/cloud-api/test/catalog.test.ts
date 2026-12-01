/**
 * P4.5 模型目录同步测试：模拟上游公开价目表与各槽位的 /models，不调用真实模型。
 * 覆盖：固定价图像自动对齐、已有模型按上游名匹配、新模型默认下架并带槽位、汇率读不到不改价、重复同步幂等、价目表不可用。
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import type { FastifyInstance } from 'fastify'

import { Admins } from '../src/admin.ts'
import { buildApp } from '../src/app.ts'
import { idFor, kindOf, parseFixedPrice } from '../src/catalog.ts'
import { loadConfig } from '../src/config.ts'
import { type Database, openDatabase } from '../src/db.ts'
import { TokenSigner } from '../src/security.ts'

const KEYS = { steward: 'sk-steward-cat-key-1111', text: 'sk-text-cat-key-2222', image: 'sk-image-cat-key-3333', video: 'sk-video-cat-key-4444' }
const FIXED = 'tier("base", fixed(0.002054794521))'
const TOKEN_EXPR = 'tier("base", p * 0.13698630137 + c * 0.547945205479)'

const PRICING: Array<{ model_name: string; supported_endpoint_types: string[]; billing_expr?: string }> = [
  { model_name: 'gpt-image-2-超分', supported_endpoint_types: ['image-generation', 'openai'], billing_expr: FIXED },
  { model_name: 'gpt-image-2.5-超分', supported_endpoint_types: ['image-generation', 'openai'], billing_expr: FIXED },
  { model_name: 'deepseek-v4.1-flash-1017', supported_endpoint_types: ['openai'], billing_expr: TOKEN_EXPR },
  { model_name: 'gemini-3.8-flash', supported_endpoint_types: ['openai'], billing_expr: TOKEN_EXPR },
]
const LISTING: Record<string, string[]> = {
  [KEYS.steward]: ['deepseek-v4.1-flash-1017'],
  [KEYS.text]: ['gemini-3.8-flash'],
  [KEYS.image]: ['gpt-image-2-超分', 'gpt-image-2.5-超分'],
  [KEYS.video]: [],
}
let statusOk = true
let pricingOk = true

const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input)
  const key = String((init?.headers as Record<string, string> | undefined)?.authorization ?? '').replace('Bearer ', '')
  if (url.endsWith('/api/status')) return statusOk ? Response.json({ data: { usd_exchange_rate: 7.3 } }) : new Response('down', { status: 500 })
  if (url.endsWith('/api/pricing')) return pricingOk ? Response.json({ data: PRICING }) : new Response('down', { status: 500 })
  if (url.endsWith('/models')) {
    const ids = LISTING[key]
    return ids ? Response.json({ data: ids.map(id => ({ id })) }) : new Response('no', { status: 401 })
  }
  return new Response('?', { status: 404 })
}

let db: Database
let app: FastifyInstance
let adminToken = ''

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

interface Row { id: string; kind: string; enabled: boolean; key_slot: string | null; price_per_image: number | string; price_synced: boolean; upstream_model: string }
const row = async (id: string) => (await db.query<Row>('SELECT id, kind, enabled, key_slot, price_per_image, price_synced, upstream_model FROM models WHERE id = $1', [id])).rows[0]

before(async () => {
  const config = loadConfig({
    CHENGGUO_SECRET_KEY: 'test-secret-key-test-secret-key-0123456789',
    CHENGGUO_ADMIN_USERNAME: 'owner',
    CHENGGUO_ADMIN_INITIAL_PASSWORD: 'owner-password-123',
    TRUST_PROXY: 'false',
  } as NodeJS.ProcessEnv)
  db = await openDatabase(undefined)
  await new Admins(db, config, new TokenSigner(config.secretKey)).ensureAdmin()
  // 旧编号的图像模型（P4 手填的价格是错的）与一个价格为 0 的文本模型。
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_per_image) VALUES ('gpt-image-2', '橙果绘图模型', 'image', 'gpt-image-2-超分', true, 20000)`)
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled) VALUES ('gemini-3.8-flash', '橙果写作模型', 'text', 'gemini-3.8-flash', false)`)
  app = await buildApp({ db, config, fetch: mockFetch, version: 'test' })
  const login = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
  assert.equal(login.status, 200)
  adminToken = login.json.token
  await admin('PATCH', '/upstream', { baseUrl: 'https://ai.example.com/v1', slotKeys: KEYS })
})

after(async () => {
  await app.close()
  await db.close()
})

describe('纯函数', () => {
  test('只解析固定价表达式，其他一律不认', () => {
    assert.equal(parseFixedPrice(FIXED), 0.002054794521)
    assert.equal(parseFixedPrice(TOKEN_EXPR), undefined)
    assert.equal(parseFixedPrice('tier("base", fixed(0))'), undefined)
    assert.equal(parseFixedPrice(undefined), undefined)
  })
  test('模型类型与编号', () => {
    assert.equal(kindOf('x', ['image-generation']), 'image')
    assert.equal(kindOf('h3-video-frames', ['openai']), 'video')
    assert.equal(kindOf('doubao-seedance-2.0', ['openai']), 'video')
    assert.equal(kindOf('gemini-3.8-flash', ['openai']), 'text')
    assert.equal(idFor('gpt-image-2.5-超分'), 'gpt-image-2.5')
    assert.match(idFor('超分'), /^m-[0-9a-f]{8}$/)
  })
})

describe('模型目录同步', () => {
  test('首次同步：已有模型按上游名对齐价格；新模型默认下架并记下槽位', async () => {
    const result = await admin('POST', '/catalog/sync')
    assert.equal(result.status, 200, result.text)
    assert.equal(result.json.rateKnown, true)
    assert.equal(result.json.seen, 4)

    const old = (await row('gpt-image-2'))!
    assert.equal(Number(old.price_per_image), 15000, '0.002054794521 × 7.3 = 0.015 元')
    assert.equal(old.price_synced, true)
    assert.equal(old.enabled, true, '已有模型的上下架状态不变')
    assert.deepEqual(result.json.repriced, ['gpt-image-2'])

    const newImage = (await row('gpt-image-2.5'))!
    assert.equal(newImage.kind, 'image')
    assert.equal(newImage.enabled, false, '新模型默认下架')
    assert.equal(Number(newImage.price_per_image), 15000)
    assert.equal(newImage.key_slot, null, '图像模型走图像槽位，不必单独记')

    const steward = (await row('deepseek-v4.1-flash-1017'))!
    assert.equal(steward.kind, 'text')
    assert.equal(steward.enabled, false)
    assert.equal(steward.key_slot, 'steward', '管家 Key 发现的文本模型要记下管家槽位')

    assert.ok(result.json.added.includes('gpt-image-2.5') && result.json.added.includes('deepseek-v4.1-flash-1017'))
    assert.ok(result.json.needsPrice.includes('deepseek-v4.1-flash-1017'), '文本价格不自动定，列入待填')
    assert.ok(result.json.needsPrice.includes('gemini-3.8-flash'), '已有但价格为 0 的文本模型也列入待填')
    assert.ok(!result.text.includes(KEYS.image), '响应里不得出现 Key')
  })

  test('重复同步幂等：没有新增，也没有价格变化', async () => {
    const again = await admin('POST', '/catalog/sync')
    assert.deepEqual(again.json.added, [])
    assert.deepEqual(again.json.repriced, [])
  })

  test('上游改价后同步会跟上；手填的价格被覆盖为上游价', async () => {
    PRICING[1]!.billing_expr = 'tier("base", fixed(0.004109589041))'
    const result = await admin('POST', '/catalog/sync')
    assert.deepEqual(result.json.repriced, ['gpt-image-2.5'])
    assert.equal(Number((await row('gpt-image-2.5'))!.price_per_image), 30000)
    PRICING[1]!.billing_expr = FIXED
    await admin('POST', '/catalog/sync')
    assert.equal(Number((await row('gpt-image-2.5'))!.price_per_image), 15000)
  })

  test('汇率读不到：新模型照常加入，但价格不定、不改任何已有价格', async () => {
    statusOk = false
    PRICING.push({ model_name: 'gpt-image-3-超分', supported_endpoint_types: ['image-generation'], billing_expr: FIXED })
    LISTING[KEYS.image]!.push('gpt-image-3-超分')
    await db.query('UPDATE models SET price_per_image = 1 WHERE id = $1', ['gpt-image-2'])
    const result = await admin('POST', '/catalog/sync')
    statusOk = true
    assert.equal(result.json.rateKnown, false)
    assert.deepEqual(result.json.repriced, [])
    assert.equal(Number((await row('gpt-image-2'))!.price_per_image), 1, '汇率未知时不动已有价格')
    const added = (await row('gpt-image-3'))!
    assert.equal(Number(added.price_per_image), 0)
    assert.equal(added.price_synced, false)
    assert.ok(result.json.needsPrice.includes('gpt-image-3'))
    // 汇率恢复后自动补上
    const fixedUp = await admin('POST', '/catalog/sync')
    assert.ok(fixedUp.json.repriced.includes('gpt-image-2') && fixedUp.json.repriced.includes('gpt-image-3'))
    assert.equal(Number((await row('gpt-image-3'))!.price_per_image), 15000)
  })

  test('上游价目表读不到：同步失败并说明，不改动任何模型', async () => {
    pricingOk = false
    const before = (await db.query('SELECT count(*)::int AS n FROM models')).rows[0] as { n: number }
    const result = await admin('POST', '/catalog/sync')
    pricingOk = true
    assert.equal(result.status, 502)
    assert.equal(result.json.error.code, 'pricing_unavailable')
    assert.equal(((await db.query('SELECT count(*)::int AS n FROM models')).rows[0] as { n: number }).n, before.n)
  })

  test('未登录不能触发同步；操作日志只记数量，不含 Key', async () => {
    assert.equal((await call('POST', '/v1/admin/catalog/sync')).status, 401)
    const audit = await admin('GET', '/audit?limit=50')
    assert.ok(audit.text.includes('catalog.sync'))
    for (const secret of Object.values(KEYS)) assert.ok(!audit.text.includes(secret))
  })
})
