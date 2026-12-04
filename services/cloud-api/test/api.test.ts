/**
 * 云端 API 行为测试：内存 PGlite + 模拟上游，不调用真实模型。
 * 覆盖 README 3.1.1 的全部规则与 P2 验收中可自动化的部分。
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'

import type { FastifyInstance } from 'fastify'

import { buildApp } from '../src/app.ts'
import { Admins } from '../src/admin.ts'
import { loadConfig } from '../src/config.ts'
import { type Database, openDatabase } from '../src/db.ts'
import { TokenSigner } from '../src/security.ts'

const config = loadConfig({
  CHENGGUO_SECRET_KEY: 'test-secret-key-test-secret-key-0123456789',
  CHENGGUO_ADMIN_USERNAME: 'owner',
  CHENGGUO_ADMIN_INITIAL_PASSWORD: 'owner-password-123',
  TRUST_PROXY: 'false',
} as NodeJS.ProcessEnv)

/** 模拟上游：按请求返回 SSE 或 JSON，并记录收到的请求。 */
const upstreamCalls: Array<{ url: string; auth: string; body: Record<string, unknown> }> = []
let upstreamMode: 'ok' | 'fail' | 'no-usage' = 'ok'
/** 上游响应延迟（毫秒）：并发测试用它让多个预扣真正重叠。 */
let upstreamDelayMs = 0
const mockFetch: typeof fetch = async (input, init) => {
  const url = String(input)
  const auth = String((init?.headers as Record<string, string>)?.authorization ?? '')
  if (url.endsWith('/models')) return Response.json({ data: [{ id: 'gemini-3.8-flash' }] })
  const body = JSON.parse(String(init?.body ?? '{}'))
  upstreamCalls.push({ url, auth, body })
  if (upstreamDelayMs) await new Promise(resolve => setTimeout(resolve, upstreamDelayMs))
  if (upstreamMode === 'fail') return new Response('{"error":"boom"}', { status: 500 })
  const usage = upstreamMode === 'no-usage' ? undefined : { prompt_tokens: 1000, completion_tokens: 500, prompt_tokens_details: { cached_tokens: 200 } }
  if (!body.stream) return Response.json({ id: 'x', choices: [{ message: { role: 'assistant', content: '你好' } }], ...(usage ? { usage } : {}) })
  const events = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: '你' } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: '好' } }] })}\n\n`,
    ...(usage ? [`data: ${JSON.stringify({ choices: [], usage })}\n\n`] : []),
    'data: [DONE]\n\n',
  ]
  return new Response(new ReadableStream({ start(controller) { for (const event of events) controller.enqueue(new TextEncoder().encode(event)); controller.close() } }), {
    headers: { 'content-type': 'text/event-stream' },
  })
}

let db: Database
let app: FastifyInstance
let adminToken = ''

const deviceA = { fingerprint: 'device-aaaaaaaaaaaaaaaa', name: 'PC-A', platform: 'win32', appVersion: '0.2.0' }
const deviceB = { fingerprint: 'device-bbbbbbbbbbbbbbbb', name: 'PC-B', platform: 'win32', appVersion: '0.2.0' }

async function call(method: string, url: string, options: { token?: string; body?: unknown } = {}) {
  const response = await app.inject({
    method: method as never, url,
    headers: { ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...(options.body ? { 'content-type': 'application/json' } : {}) },
    ...(options.body ? { payload: JSON.stringify(options.body) } : {}),
  })
  const text = response.body
  let json: Record<string, any> = {}
  try { json = JSON.parse(text) } catch { /* SSE */ }
  return { status: response.statusCode, json, text }
}

const admin = (method: string, url: string, body?: unknown) => call(method, `/v1/admin${url}`, { token: adminToken, body })

async function register(username: string, device = deviceA) {
  const result = await call('POST', '/v1/client/register', { body: { username, password: 'password-123', passwordConfirm: 'password-123', device } })
  assert.equal(result.status, 200, JSON.stringify(result.json))
  return result.json as { accessToken: string; refreshToken: string }
}

async function newCard(cardType = 'month') {
  const result = await admin('POST', '/cards', { cardType, quantity: 1, note: 'test' })
  assert.equal(result.status, 200, JSON.stringify(result.json))
  return result.json.codes[0] as string
}

async function cardIdFor(code: string) {
  const list = await admin('GET', `/cards?q=${code.slice(-4)}`)
  return list.json.data[0].id as string
}

before(async () => {
  db = await openDatabase(undefined)
  await new Admins(db, config, new TokenSigner(config.secretKey)).ensureAdmin()
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m, cost_input_per_m, cost_output_per_m)
                  VALUES ('gemini-3.8-flash', '橙果写作模型', 'text', 'gemini-3.8-flash', true, 2000000, 8000000, 1000000, 4000000)`)
  app = await buildApp({ db, config, fetch: mockFetch, version: 'test' })
  const login = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
  assert.equal(login.status, 200)
  adminToken = login.json.token
  await admin('PATCH', '/upstream', { apiKey: 'sk-upstream-test-key-0001' })
})

after(async () => {
  await app.close()
  await db.close()
})

describe('账户', () => {
  test('运营筛选可组合，分页总数与当前卡状态一致', async () => {
    const noCard = 'p7filterempty'
    const withCard = 'p7filteractive'
    await register(noCard)
    const session = await register(withCard)
    const code = await newCard('day')
    const active = await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code } })
    assert.equal(active.status, 200)
    const me = await call('GET', '/v1/client/me', { token: session.accessToken })
    const id = me.json.account.id
    assert.equal((await admin('POST', `/accounts/${id}/balance`, { amountYuan: '1', reason: 'P7 测试' })).status, 200)
    const list = async (query: string) => (await admin('GET', `/accounts?q=p7filter&${query}`)).json
    assert.equal((await list('limit=1')).total, 2)
    assert.deepEqual((await list('balance=positive&expiry=soon')).data.map((row: any) => row.username), [withCard])
    assert.equal((await list('balance=positive&expiry=soon&offset=1')).total, 1)
    assert.equal((await list('balance=positive&expiry=soon&offset=1')).data.length, 0)
    assert.deepEqual((await list('balance=empty&expiry=none')).data.map((row: any) => row.username), [noCard])
    await db.query("UPDATE cards SET expires_at = now() - interval '1 minute' WHERE account_id = $1", [id])
    assert.equal((await list('expiry=soon')).total, 0)
    assert.equal((await list('expiry=expired')).total, 1)
  })

  test('注册需要确认密码一致，用户名唯一（不区分大小写）', async () => {
    const mismatch = await call('POST', '/v1/client/register', { body: { username: 'alice', password: 'password-123', passwordConfirm: 'password-124', device: deviceA } })
    assert.equal(mismatch.json.error.code, 'password_mismatch')
    await register('alice')
    const dup = await call('POST', '/v1/client/register', { body: { username: 'ALICE', password: 'password-123', passwordConfirm: 'password-123', device: deviceA } })
    assert.equal(dup.json.error.code, 'username_taken')
  })

  test('登录、刷新令牌轮换（旧刷新令牌失效）、登出', async () => {
    const login = await call('POST', '/v1/client/login', { body: { username: 'alice', password: 'password-123', device: deviceA } })
    assert.equal(login.status, 200)
    const refreshed = await call('POST', '/v1/client/refresh', { body: { refreshToken: login.json.refreshToken } })
    assert.equal(refreshed.status, 200)
    const reused = await call('POST', '/v1/client/refresh', { body: { refreshToken: login.json.refreshToken } })
    assert.equal(reused.status, 401)
    const wrong = await call('POST', '/v1/client/login', { body: { username: 'alice', password: 'nope-nope-1', device: deviceA } })
    assert.equal(wrong.json.error.code, 'invalid_credentials')
    await call('POST', '/v1/client/logout', { token: refreshed.json.accessToken })
    const me = await call('GET', '/v1/client/me', { token: refreshed.json.accessToken })
    assert.equal(me.status, 401)
  })
})

describe('卡密', () => {
  test('有效卡密激活；绑定账户与设备；时长从激活时刻起算', async () => {
    const session = await register('bob')
    const before = await call('GET', '/v1/client/me', { token: session.accessToken })
    assert.equal(before.json.entitlement.active, false)
    assert.equal(before.json.entitlement.reason, 'no-card')
    const code = await newCard('day3')
    const started = Date.now()
    const activated = await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: code.toLowerCase().replace(/-/g, ' ') } })
    assert.equal(activated.status, 200, JSON.stringify(activated.json))
    assert.equal(activated.json.entitlement.active, true)
    const hours = (new Date(activated.json.entitlement.card.expiresAt).getTime() - started) / 3600_000
    assert.ok(hours > 71.9 && hours < 72.1, `3日卡应为 72 小时，实际 ${hours}`)
    // 同账户同设备重复输入：幂等
    const again = await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code } })
    assert.equal(again.json.entitlement.active, true)
  })

  test('无效卡密被拒；已在其他账户/设备激活的卡被拒', async () => {
    const session = await register('carol')
    const invalid = await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: 'CG-2222-3333-4444-5555' } })
    assert.equal(invalid.json.error.code, 'invalid_card')
    const code = await newCard()
    await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code } })
    const other = await register('dave')
    const stolen = await call('POST', '/v1/client/activate', { token: other.accessToken, body: { code } })
    assert.equal(stolen.json.error.code, 'card_bound_elsewhere')
    // 同一账户换到另一台设备：同样不能自助换机
    const otherDevice = await call('POST', '/v1/client/login', { body: { username: 'carol', password: 'password-123', device: deviceB } })
    const meOnB = await call('GET', '/v1/client/me', { token: otherDevice.json.accessToken })
    assert.equal(meOnB.json.entitlement.active, false)
    assert.equal(meOnB.json.entitlement.reason, 'device-mismatch')
    const moveToB = await call('POST', '/v1/client/activate', { token: otherDevice.json.accessToken, body: { code } })
    assert.equal(moveToB.json.error.code, 'card_bound_elsewhere')
  })

  test('管理员解绑后可在新设备激活；旧设备立即失效；到期时间不变', async () => {
    const onA = await register('erin', deviceA)
    const code = await newCard()
    const first = await call('POST', '/v1/client/activate', { token: onA.accessToken, body: { code } })
    const expiresAt = first.json.entitlement.card.expiresAt
    const id = await cardIdFor(code)
    assert.equal((await admin('POST', `/cards/${id}/unbind`)).status, 200)
    assert.equal((await call('GET', '/v1/client/me', { token: onA.accessToken })).status, 401, '旧设备会话应被撤销')
    const onB = await call('POST', '/v1/client/login', { body: { username: 'erin', password: 'password-123', device: deviceB } })
    const pending = await call('GET', '/v1/client/me', { token: onB.json.accessToken })
    assert.equal(pending.json.entitlement.reason, 'needs-rebind')
    const rebound = await call('POST', '/v1/client/activate', { token: onB.json.accessToken, body: { code } })
    assert.equal(rebound.json.entitlement.active, true)
    assert.equal(rebound.json.entitlement.card.expiresAt, expiresAt, '解绑换机不重新计时')
    // 旧设备重新登录也不能再用
    const backOnA = await call('POST', '/v1/client/login', { body: { username: 'erin', password: 'password-123', device: deviceA } })
    assert.equal((await call('GET', '/v1/client/me', { token: backOnA.json.accessToken })).json.entitlement.reason, 'device-mismatch')
  })

  test('续费覆盖：新卡从激活时刻重新计时，旧卡作废且不能再用', async () => {
    const session = await register('frank')
    const year = await newCard('year')
    await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: year } })
    const day = await newCard('day')
    const started = Date.now()
    const renewed = await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: day } })
    const hours = (new Date(renewed.json.entitlement.card.expiresAt).getTime() - started) / 3600_000
    assert.ok(hours > 23.9 && hours < 24.1, '新卡覆盖，剩余的年卡时长作废')
    assert.equal(renewed.json.entitlement.card.type, 'day')
    const reuse = await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: year } })
    assert.equal(reuse.json.error.code, 'card_superseded')
  })

  test('到期即停；禁用、撤销的卡不能使用；恢复后回到原状态', async () => {
    const session = await register('grace')
    const code = await newCard('day')
    await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code } })
    const id = await cardIdFor(code)
    await admin('POST', `/cards/${id}/disable`)
    assert.equal((await call('GET', '/v1/client/me', { token: session.accessToken })).json.entitlement.reason, 'no-card')
    await admin('POST', `/cards/${id}/enable`)
    assert.equal((await call('GET', '/v1/client/me', { token: session.accessToken })).json.entitlement.active, true)
    await db.query(`UPDATE cards SET expires_at = now() - interval '1 second' WHERE id = $1`, [id])
    assert.equal((await call('GET', '/v1/client/me', { token: session.accessToken })).json.entitlement.reason, 'expired')
    const proxied = await call('POST', '/v1/llm/chat/completions', { token: session.accessToken, body: { model: 'gemini-3.8-flash', messages: [] } })
    assert.equal(proxied.status, 402)
    assert.equal(proxied.json.error.code, 'license_expired')
    await admin('POST', `/cards/${id}/revoke`)
    const revoked = await newCard()
    const revokedId = await cardIdFor(revoked)
    await admin('POST', `/cards/${revokedId}/revoke`)
    const tryRevoked = await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: revoked } })
    assert.equal(tryRevoked.json.error.code, 'card_revoked')
  })

  test('只能删除未激活的卡；已激活的只能撤销', async () => {
    const unused = await newCard()
    assert.equal((await admin('DELETE', `/cards/${await cardIdFor(unused)}`)).status, 200)
    const session = await register('heidi')
    const used = await newCard()
    await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: used } })
    const del = await admin('DELETE', `/cards/${await cardIdFor(used)}`)
    assert.equal(del.json.error.code, 'card_used')
  })
})

describe('计费与代理', () => {
  let token = ''
  let accountId = ''

  before(async () => {
    const session = await register('ivan')
    token = session.accessToken
    await call('POST', '/v1/client/activate', { token, body: { code: await newCard() } })
    accountId = (await call('GET', '/v1/client/me', { token })).json.account.id
  })

  test('余额不足直接拒绝，不访问上游', async () => {
    const callsBefore = upstreamCalls.length
    const result = await call('POST', '/v1/llm/chat/completions', { token, body: { model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'hi' }], max_tokens: 1000 } })
    assert.equal(result.status, 402)
    assert.equal(result.json.error.code, 'insufficient_balance')
    assert.equal(upstreamCalls.length, callsBefore)
  })

  test('管理员加余额需填写原因并留流水', async () => {
    const noReason = await admin('POST', `/accounts/${accountId}/balance`, { amountYuan: '10', reason: '' })
    assert.equal(noReason.json.error.code, 'reason_required')
    const credited = await admin('POST', `/accounts/${accountId}/balance`, { amountYuan: '10.5', reason: '线下收款 #001' })
    assert.equal(credited.json.balanceYuan, '10.5')
    const overdraw = await admin('POST', `/accounts/${accountId}/balance`, { amountYuan: '-100', reason: '测试' })
    assert.equal(overdraw.json.error.code, 'insufficient_balance')
    const ledger = await call('GET', '/v1/client/ledger', { token })
    assert.equal(ledger.json.topups[0].reason, '线下收款 #001')
  })

  test('流式调用：服务端持有上游 Key；按实际用量结算（缓存按普通输入计）', async () => {
    const result = await call('POST', '/v1/llm/chat/completions', { token, body: { model: 'gemini-3.8-flash', stream: true, messages: [{ role: 'user', content: '写一句话' }], max_tokens: 4000 } })
    assert.equal(result.status, 200)
    assert.match(result.text, /data: \[DONE\]/)
    const last = upstreamCalls.at(-1)!
    assert.equal(last.auth, 'Bearer sk-upstream-test-key-0001', '上游 Key 只在服务端')
    assert.equal(last.body.stream_options && (last.body.stream_options as { include_usage: boolean }).include_usage, true)
    // 1000 输入 × 2 元/M + 500 输出 × 8 元/M = 0.002 + 0.004 = 0.006 元
    const me = await call('GET', '/v1/client/me', { token })
    assert.equal(me.json.balance.yuan, '10.494')
    const usage = await admin('GET', `/usage?account=${accountId}`)
    assert.equal(usage.json.data[0].status, 'succeeded')
    assert.equal(usage.json.data[0].charged_yuan, '0.006')
    assert.equal(usage.json.data[0].cost_yuan, '0.003')
    assert.equal(usage.json.data[0].cached_tokens, 200)
  })

  test('非流式调用同样结算；上游失败不扣费', async () => {
    const ok = await call('POST', '/v1/llm/chat/completions', { token, body: { model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'x' }] } })
    assert.equal(ok.status, 200)
    assert.equal(ok.json.model, 'gemini-3.8-flash')
    assert.equal((await call('GET', '/v1/client/me', { token })).json.balance.yuan, '10.488')
    upstreamMode = 'fail'
    const failed = await call('POST', '/v1/llm/chat/completions', { token, body: { model: 'gemini-3.8-flash', stream: true, messages: [] } })
    upstreamMode = 'ok'
    assert.equal(failed.status, 502)
    assert.equal((await call('GET', '/v1/client/me', { token })).json.balance.yuan, '10.488', '失败全额退回')
  })

  test('上游未返回 usage：不扣费并记录错误', async () => {
    upstreamMode = 'no-usage'
    await call('POST', '/v1/llm/chat/completions', { token, body: { model: 'gemini-3.8-flash', stream: true, messages: [] } })
    upstreamMode = 'ok'
    assert.equal((await call('GET', '/v1/client/me', { token })).json.balance.yuan, '10.488')
    const failed = await admin('GET', `/usage?account=${accountId}&status=failed`)
    assert.ok(failed.json.data.some((row: { error_code: string }) => row.error_code === 'usage_missing'))
  })

  test('并发调用不会透支：余额只够一次预扣时，另一次被拒', async () => {
    const session = await register('mallory')
    await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: await newCard() } })
    const id = (await call('GET', '/v1/client/me', { token: session.accessToken })).json.account.id
    // 预扣 = 输入估算 + 模型最大输出 32768 × 8 元/M ≈ 0.2625 元；给 0.4 元只够一次。
    await admin('POST', `/accounts/${id}/balance`, { amountYuan: '0.4', reason: 'test' })
    const request = () => call('POST', '/v1/llm/chat/completions', { token: session.accessToken, body: { model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'x' }], max_tokens: 1000 } })
    // 上游慢一点，保证第一笔预扣在其余请求到达时仍未结算。
    upstreamDelayMs = 300
    const results = await Promise.all([request(), request(), request()])
    upstreamDelayMs = 0
    assert.equal(results.filter(result => result.status === 200).length, 1)
    assert.ok(results.filter(result => result.status === 402).length === 2)
    const balance = Number((await db.query<{ balance: number }>('SELECT balance FROM accounts WHERE id = $1', [id])).rows[0]!.balance)
    assert.ok(balance >= 0)
  })

  test('预扣按模型最大输出：即使请求 max_tokens 很小、实际输出超出，也足额结算', async () => {
    const session = await register('nina')
    await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: await newCard() } })
    const id = (await call('GET', '/v1/client/me', { token: session.accessToken })).json.account.id
    // 余额只够“小 max_tokens”的预扣（旧逻辑），不够模型最大输出的预扣：新逻辑应直接拒绝而不是少扣。
    await admin('POST', `/accounts/${id}/balance`, { amountYuan: '0.01', reason: 'test' })
    const tooLow = await call('POST', '/v1/llm/chat/completions', { token: session.accessToken, body: { model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'x' }], max_tokens: 10 } })
    assert.equal(tooLow.status, 402)
    // 余额充足时：上游实际输出 500（远超请求的 10），按实际全额计费，不受请求上限影响。
    await admin('POST', `/accounts/${id}/balance`, { amountYuan: '1', reason: 'test' })
    const ok = await call('POST', '/v1/llm/chat/completions', { token: session.accessToken, body: { model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'x' }], max_tokens: 10 } })
    assert.equal(ok.status, 200)
    assert.equal(upstreamCalls.at(-1)!.body.max_tokens, 10, '转发给上游的上限仍取请求值')
    const usage = await admin('GET', `/usage?account=${id}&status=succeeded`)
    assert.equal(usage.json.data[0].charged_yuan, '0.006')
    assert.equal((await call('GET', '/v1/client/me', { token: session.accessToken })).json.balance.yuan, '1.004')
  })

  test('流水之和等于余额，没有遗留预扣', async () => {
    const sum = Number((await db.query<{ s: number }>('SELECT COALESCE(sum(amount), 0)::bigint AS s FROM ledger WHERE account_id = $1', [accountId])).rows[0]!.s)
    const balance = Number((await db.query<{ balance: number }>('SELECT balance FROM accounts WHERE id = $1', [accountId])).rows[0]!.balance)
    assert.equal(sum, balance)
    const pending = (await db.query(`SELECT 1 FROM usage_events WHERE account_id = $1 AND status = 'pending'`, [accountId])).rowCount
    assert.equal(pending, 0)
  })
})

describe('企业自有网关', () => {
  test('customer 账户不能用托管代理；切回后恢复', async () => {
    const session = await register('judy')
    await call('POST', '/v1/client/activate', { token: session.accessToken, body: { code: await newCard() } })
    const id = (await call('GET', '/v1/client/me', { token: session.accessToken })).json.account.id
    await admin('POST', `/accounts/${id}/balance`, { amountYuan: '1', reason: 'test' })
    await admin('PATCH', `/accounts/${id}`, { gatewayMode: 'customer' })
    const me = await call('GET', '/v1/client/me', { token: session.accessToken })
    assert.equal(me.json.gatewayMode, 'customer')
    const blocked = await call('POST', '/v1/llm/chat/completions', { token: session.accessToken, body: { model: 'gemini-3.8-flash', messages: [] } })
    assert.equal(blocked.json.error.code, 'gateway_customer')
    await admin('PATCH', `/accounts/${id}`, { gatewayMode: 'managed' })
    const ok = await call('POST', '/v1/llm/chat/completions', { token: session.accessToken, body: { model: 'gemini-3.8-flash', messages: [] } })
    assert.equal(ok.status, 200)
  })
})

describe('管理员', () => {
  test('未登录与错误令牌被拒；上游 Key 永不明文返回', async () => {
    assert.equal((await call('GET', '/v1/admin/overview')).status, 401)
    assert.equal((await call('GET', '/v1/admin/overview', { token: 'x.y' })).status, 401)
    const upstream = await admin('GET', '/upstream')
    assert.equal(upstream.json.apiKeyMasked, '****0001')
    const all = JSON.stringify((await admin('GET', '/overview')).json) + JSON.stringify((await admin('GET', '/audit')).json)
    assert.ok(!all.includes('sk-upstream-test-key-0001'))
  })

  test('客户端令牌不能访问管理接口', async () => {
    const session = await register('ken')
    assert.equal((await call('GET', '/v1/admin/overview', { token: session.accessToken })).status, 401)
  })

  test('令牌是标准 JWT：固定 HS256 / issuer / audience；篡改、alg=none、跨用途令牌都被拒', async () => {
    const session = await register('kim')
    const [header, payload] = session.accessToken.split('.').slice(0, 2).map(part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')))
    assert.deepEqual(header, { alg: 'HS256', typ: 'JWT' })
    assert.equal(payload.iss, 'https://api.orange.tokence.cn')
    assert.equal(payload.aud, 'chengguo-client')
    assert.ok(payload.sub && payload.sid && payload.exp && payload.iat)
    // 篡改 payload（换成别人的 sub）
    const forgedPayload = Buffer.from(JSON.stringify({ ...payload, sub: 'acc_someone_else' })).toString('base64url')
    const [h, , sig] = session.accessToken.split('.')
    assert.equal((await call('GET', '/v1/client/me', { token: `${h}.${forgedPayload}.${sig}` })).status, 401)
    // alg=none
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.`
    assert.equal((await call('GET', '/v1/client/me', { token: none })).status, 401)
    // 后台令牌不能当客户端令牌用
    assert.equal((await call('GET', '/v1/client/me', { token: adminToken })).status, 401)
    // 过期令牌
    const signer = new TokenSigner(config.secretKey)
    const expired = await signer.sign({ sub: payload.sub, typ: 'access', sid: payload.sid, exp: Math.floor(Date.now() / 1000) - 5 })
    assert.equal((await call('GET', '/v1/client/me', { token: expired })).status, 401)
  })

  test('总览统计、版本分布、操作日志', async () => {
    const overview = await admin('GET', '/overview')
    assert.ok(overview.json.accounts >= 10)
    assert.ok(overview.json.usage24h.calls >= 3)
    assert.ok(overview.json.versions.some((row: { version: string }) => row.version === '0.2.0'))
    const audit = await admin('GET', '/audit')
    const actions = new Set(audit.json.data.map((row: { action: string }) => row.action))
    for (const action of ['card.generate', 'card.unbind', 'balance.credit', 'account.gateway', 'upstream.update']) assert.ok(actions.has(action), action)
  })

  test('技能下架后不出现在客户端目录', async () => {
    const session = await register('leo')
    const before = await call('GET', '/v1/client/skills', { token: session.accessToken })
    assert.ok(before.json.families.some((family: { id: string }) => family.id === 'novel-writing'))
    await admin('PATCH', '/skills/tokence-webnovel', { listed: false })
    const after = await call('GET', '/v1/client/skills', { token: session.accessToken })
    assert.ok(!after.json.families.some((family: { id: string }) => family.id === 'novel-writing'))
    await admin('PATCH', '/skills/tokence-webnovel', { listed: true })
  })

  test('模型价格以元填写、按微元存储；改价立即生效', async () => {
    const created = await admin('POST', '/models', { id: 'test-model', display_name: '测试', upstream_model: 'up', price_input_per_m_yuan: '1.25', price_output_per_m_yuan: '3' })
    assert.equal(created.json.price_input_per_m, 1_250_000)
    const updated = await admin('PATCH', '/models/test-model', { price_output_per_m_yuan: '4.5', cost_output_per_m_yuan: '' })
    assert.equal(updated.json.price_output_per_m_yuan, '4.5')
    assert.equal(updated.json.cost_output_per_m, null)
  })

  test('登录失败限流', async () => {
    for (let index = 0; index < 10; index++) await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'wrong-password-x' } })
    const locked = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
    assert.equal(locked.status, 429)
  })

  test('算力码：生成、兑换、查列表、禁用', async () => {
    // 生成 2 张 20 元码
    const gen = await admin('POST', '/recharge-codes', { tier: 20, quantity: 2, note: '测试批次' })
    assert.equal(gen.status, 200)
    assert.equal(gen.json.codes.length, 2)
    assert.equal(gen.json.tier, 20)
    const [code1, code2] = gen.json.codes as string[]

    // 注册用户并充值后兑换
    const session = await register('recharge-user')
    const redeem = await call('POST', '/v1/client/redeem', { token: session.accessToken, body: { code: code1 } })
    assert.equal(redeem.status, 200)
    assert.equal(redeem.json.amountYuan, '20')

    // /me 返回新余额和 rechargeUrl 字段
    const me = await call('GET', '/v1/client/me', { token: session.accessToken })
    assert.equal(me.json.balance.yuan, '20')
    assert.ok('rechargeUrl' in me.json)

    // 重复兑换同一张码应报 409
    const dupe = await call('POST', '/v1/client/redeem', { token: session.accessToken, body: { code: code1 } })
    assert.equal(dupe.status, 409)

    // 格式不正确的码报 400
    const bad = await call('POST', '/v1/client/redeem', { token: session.accessToken, body: { code: 'NOT-A-VALID-CODE' } })
    assert.equal(bad.status, 400)

    // 管理员禁用第二张码
    const list = await admin('GET', '/recharge-codes')
    const row2 = (list.json.data as { code_hint: string; id: string }[]).find(r => r.code_hint.endsWith(code2!.slice(-4)))
    assert.ok(row2, '找不到 code2 的列表记录')
    const dis = await admin('POST', `/recharge-codes/${row2!.id}/disable`)
    assert.equal(dis.status, 200)

    // 禁用后兑换报 403
    const disRedeem = await call('POST', '/v1/client/redeem', { token: session.accessToken, body: { code: code2 } })
    assert.equal(disRedeem.status, 403)

    // 已禁用的码不能再禁用
    const disAgain = await admin('POST', `/recharge-codes/${row2!.id}/disable`)
    assert.equal(disAgain.status, 409)
  })

  test('充值链接：设置与读取', async () => {
    const before = await admin('GET', '/settings/recharge-url')
    assert.equal(before.status, 200)
    assert.ok('rechargeUrl' in before.json)

    const set = await admin('PATCH', '/settings/recharge-url', { rechargeUrl: 'https://faka.example.com/chengguo' })
    assert.equal(set.status, 200)

    const after = await admin('GET', '/settings/recharge-url')
    assert.equal(after.json.rechargeUrl, 'https://faka.example.com/chengguo')

    // 格式错误的链接报 400
    const bad = await admin('PATCH', '/settings/recharge-url', { rechargeUrl: 'not-a-url' })
    assert.equal(bad.status, 400)

    // 清空链接（允许空字符串）
    const clear = await admin('PATCH', '/settings/recharge-url', { rechargeUrl: '' })
    assert.equal(clear.status, 200)
  })
})
