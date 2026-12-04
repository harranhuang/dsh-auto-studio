/**
 * 云端技能执行测试：临时目录里放假技能文件 + 模拟上游，不调用真实模型。
 * 覆盖：响应不含技能正文、按阶段只装载对应分册、按实际用量计费、失败全额退回、各种拒绝条件。
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'

import type { FastifyInstance } from 'fastify'

import { Admins } from '../src/admin.ts'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { type Database, openDatabase } from '../src/db.ts'
import { HttpError } from '../src/errors.ts'
import { TokenSigner } from '../src/security.ts'
import { SkillJobs } from '../src/skill-jobs.ts'
import { SkillLibrary } from '../src/skill-runner.ts'

const SKILL = 'howhow-gpt-drama'
const STORY_FILES = ['references/audience-and-product.md', 'references/story-architecture.md', 'references/original-mode.md', 'references/blockbuster-iteration.md']
const SCRIPT_FILES = ['references/episode-map.md', 'references/screenplay-writing.md', 'references/character-and-dialogue-craft.md', 'references/production-review.md']
const mark = (file: string): string => `SECRET<${file}>`

interface UpstreamCall { auth: string; body: { model?: string; messages: Array<{ role: string; content: string }> } }
const calls: UpstreamCall[] = []
let mode: 'ok' | 'fail' | 'empty' = 'ok'
const mockFetch: typeof fetch = async (input, init) => {
  if (String(input).endsWith('/models')) return Response.json({ data: [] })
  calls.push({ auth: String((init?.headers as Record<string, string>)?.authorization ?? ''), body: JSON.parse(String(init?.body ?? '{}')) })
  if (mode === 'fail') return new Response('{"error":"boom"}', { status: 500 })
  const content = mode === 'empty' ? '   ' : '生成结果'
  return Response.json({ choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } })
}

let tmp = ''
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
const run = (token: string, body: Record<string, unknown>) => call('POST', '/v1/client/skills/run', { token, body })
const balance = async (token: string): Promise<string> => (await call('GET', '/v1/client/me', { token })).json.balance.yuan
const task = { skillId: SKILL, stage: 'story', instruction: '写故事方案', context: '项目内容-ABC' }

async function signUp(name: string, funded: string | null, gatewayMode?: 'customer') {
  const device = { fingerprint: `device-${name}-0123456789abcdef`, name: `PC-${name}`, platform: 'win32', appVersion: '0.2.0' }
  const registered = await call('POST', '/v1/client/register', { body: { username: name, password: 'password-123', passwordConfirm: 'password-123', device } })
  assert.equal(registered.status, 200, JSON.stringify(registered.json))
  const token = registered.json.accessToken as string
  const card = await admin('POST', '/cards', { cardType: 'month', quantity: 1, note: 'skills' })
  await call('POST', '/v1/client/activate', { token, body: { code: card.json.codes[0] } })
  const id = (await call('GET', '/v1/client/me', { token })).json.account.id as string
  if (funded) await admin('POST', `/accounts/${id}/balance`, { amountYuan: funded, reason: 'test' })
  if (gatewayMode) await admin('PATCH', `/accounts/${id}`, { gatewayMode })
  return { token, id }
}

before(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'chengguo-skills-'))
  for (const file of ['SKILL.md', ...STORY_FILES, ...SCRIPT_FILES]) {
    const target = path.join(tmp, SKILL, file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, `${mark(file)}\n技能正文`)
  }
  const config = loadConfig({
    CHENGGUO_SECRET_KEY: 'test-secret-key-test-secret-key-0123456789',
    CHENGGUO_ADMIN_USERNAME: 'owner',
    CHENGGUO_ADMIN_INITIAL_PASSWORD: 'owner-password-123',
    TRUST_PROXY: 'false',
    CHENGGUO_SKILLS_DIR: tmp,
  } as NodeJS.ProcessEnv)
  db = await openDatabase(undefined)
  await new Admins(db, config, new TokenSigner(config.secretKey)).ensureAdmin()
  await db.query(`INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m, cost_input_per_m, cost_output_per_m)
                  VALUES ('gemini-3.8-flash', '橙果写作模型', 'text', 'gemini-3.8-flash', true, 2000000, 8000000, 1000000, 4000000)`)
  app = await buildApp({ db, config, fetch: mockFetch, version: 'test' })
  const login = await call('POST', '/v1/admin/login', { body: { username: 'owner', password: 'owner-password-123' } })
  assert.equal(login.status, 200)
  adminToken = login.json.token
  await admin('PATCH', '/upstream', { apiKey: 'sk-upstream-test-key-0001' })
  user = await signUp('skilluser', '10')
})

after(async () => {
  await app.close()
  await db.close()
  await rm(tmp, { recursive: true, force: true })
})

describe('云端技能执行', () => {
  test('只返回生成结果；技能正文只进上游请求，不出现在响应里', async () => {
    const before = calls.length
    const result = await run(user.token, task)
    assert.equal(result.status, 200, result.text)
    assert.equal(result.json.text, '生成结果')
    assert.deepEqual(Object.keys(result.json).sort(), ['chargedYuan', 'model', 'text', 'usage'])
    assert.ok(!result.text.includes('SECRET<'), '响应里不得出现技能正文')
    assert.equal(calls.length, before + 1)
    const sent = calls.at(-1)!
    assert.equal(sent.auth, 'Bearer sk-upstream-test-key-0001', '上游 Key 只在服务端')
    assert.ok(sent.body.messages[0]!.content.includes(mark('SKILL.md')))
  })

  test('按阶段只装载对应分册；项目内容放在用户消息而不是系统提示词', async () => {
    await run(user.token, task)
    const system = calls.at(-1)!.body.messages[0]!.content
    for (const file of STORY_FILES) assert.ok(system.includes(mark(file)), `${file} 应被装载`)
    for (const file of SCRIPT_FILES) assert.ok(!system.includes(mark(file)), `${file} 不应在故事阶段装载`)
    assert.ok(system.includes('只输出完整的 Markdown'), '输出契约由云端附加')
    assert.ok(!system.includes('项目内容-ABC'))
    const message = calls.at(-1)!.body.messages[1]!
    assert.equal(message.role, 'user')
    assert.ok(message.content.includes('项目内容-ABC'))
    await run(user.token, { ...task, stage: 'script' })
    const script = calls.at(-1)!.body.messages[0]!.content
    assert.ok(script.includes(mark(SCRIPT_FILES[0]!)) && !script.includes(mark(STORY_FILES[0]!)))
  })

  test('同一技能同一阶段的系统提示词保持一致（上游缓存前缀稳定）', async () => {
    await run(user.token, { ...task, context: '内容一' })
    await run(user.token, { ...task, context: '内容二' })
    assert.equal(calls.at(-1)!.body.messages[0]!.content, calls.at(-2)!.body.messages[0]!.content)
  })

  test('按实际用量结算：1000 输入 × 2 + 500 输出 × 8 = 0.006 元', async () => {
    const skillCount = async () => (await admin('GET', '/overview')).json.usage24h.skillCalls
    const count = await skillCount()
    const start = Number(await balance(user.token))
    const result = await run(user.token, task)
    assert.equal(result.json.chargedYuan, '0.006')
    assert.equal(await skillCount(), count + 1)
    assert.equal(Number((start - Number(await balance(user.token))).toFixed(6)), 0.006)
    const usage = await admin('GET', `/usage?account=${user.id}`)
    assert.equal(usage.json.data[0].status, 'succeeded')
    assert.equal(usage.json.data[0].purpose, `skill:${SKILL}:story`)
  })

  test('上游失败与空结果都不扣费，并留下错误记录', async () => {
    const start = await balance(user.token)
    mode = 'fail'
    const failed = await run(user.token, task)
    mode = 'empty'
    const empty = await run(user.token, task)
    mode = 'ok'
    assert.equal(failed.status, 502)
    assert.equal(empty.status, 502)
    assert.equal(empty.json.error.code, 'empty_result')
    assert.equal(await balance(user.token), start, '失败全额退回')
    const rows = (await admin('GET', `/usage?account=${user.id}&status=failed`)).json.data as Array<{ error_code: string }>
    assert.ok(rows.some(row => row.error_code === 'upstream_500') && rows.some(row => row.error_code === 'empty_result'))
  })

  test('拒绝条件：不扣费，也不访问上游', async () => {
    const start = await balance(user.token)
    const before = calls.length
    const bad = async (body: Record<string, unknown>, status: number, code: string) => {
      const result = await run(user.token, body)
      assert.equal(result.status, status, JSON.stringify(body).slice(0, 80))
      assert.equal(result.json.error.code, code)
    }
    await bad({ ...task, skillId: 'no-such-skill' }, 404, 'skill_not_found')
    await bad({ ...task, stage: 'storyboard' }, 400, 'invalid_stage')
    await bad({ ...task, stage: 'nope' }, 400, 'invalid_stage')
    await bad({ ...task, instruction: '  ' }, 400, 'invalid_instruction')
    await bad({ ...task, context: 'x'.repeat(200_001) }, 413, 'context_too_large')
    await bad({ ...task, skillId: 'howhow-astra-drama' }, 503, 'skill_unavailable')
    await admin('PATCH', `/skills/${SKILL}`, { listed: false })
    await bad(task, 404, 'skill_not_found')
    await admin('PATCH', `/skills/${SKILL}`, { listed: true })
    assert.equal((await run(user.token, task)).status, 200, '重新上架后恢复可用')
    assert.equal(calls.length, before + 1, '被拒绝的请求都没有访问上游')
    assert.ok(Number(await balance(user.token)) < Number(start), '只有最后一次成功调用被扣费')
  })

  test('余额不足、企业自有网关账户、未登录都被拒绝', async () => {
    const poor = await signUp('skillpoor', null)
    const customer = await signUp('skillcustomer', '5', 'customer')
    const before = calls.length
    const noMoney = await run(poor.token, task)
    assert.equal(noMoney.status, 402)
    assert.equal(noMoney.json.error.code, 'insufficient_balance')
    assert.equal((await run(customer.token, task)).json.error.code, 'gateway_customer')
    assert.equal((await call('POST', '/v1/client/skills/run', { body: task })).status, 401)
    assert.equal(calls.length, before)
  })

  test('装载计划里的路径不能跳出技能目录', async () => {
    const plansDir = path.join(tmp, '_plans')
    await mkdir(plansDir, { recursive: true })
    await writeFile(path.join(plansDir, 'evil.json'), JSON.stringify({ skillId: 'evil', entry: '../outside.md', stages: { story: ['SKILL.md'] } }))
    const library = new SkillLibrary(tmp, plansDir)
    assert.ok(library.supports('evil', 'story'))
    assert.throws(() => library.system('evil', 'story'), (error: unknown) => error instanceof HttpError && error.code === 'skill_plan_invalid')
  })

  test('任务接口：提交立即返回任务号，轮询取回结果；只有提交者能取；同账户并发有上限；失败不扣费', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    let outcome: 'ok' | 'fail' = 'ok'
    const slow: typeof fetch = async input => {
      if (String(input).endsWith('/models')) return Response.json({ data: [] })
      await gate
      if (outcome === 'fail') return new Response(JSON.stringify({ error: 'boom' }), { status: 500 })
      return Response.json({ choices: [{ message: { role: 'assistant', content: '慢结果' } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } })
    }
    const env = {
      CHENGGUO_SECRET_KEY: 'test-secret-key-test-secret-key-0123456789',
      CHENGGUO_ADMIN_USERNAME: 'owner',
      CHENGGUO_ADMIN_INITIAL_PASSWORD: 'owner-password-123',
      TRUST_PROXY: 'false',
      CHENGGUO_SKILLS_DIR: tmp,
    } as NodeJS.ProcessEnv
    const jobApp = await buildApp({ db, config: loadConfig(env), fetch: slow, version: 'test', skillJobs: { maxRunningPerAccount: 1 } })
    const send = (method: 'GET' | 'POST', url: string, token?: string, payload?: unknown) => jobApp.inject({
      method, url,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { 'content-type': 'application/json' } : {}) },
      ...(payload ? { payload: JSON.stringify(payload) } : {}),
    })
    const waitJob = async (token: string, id: string): Promise<Record<string, any>> => {
      for (let i = 0; i < 150; i++) {
        const json = JSON.parse((await send('GET', `/v1/client/skills/jobs/${id}`, token)).body) as Record<string, any>
        if (json.status !== 'running') return json
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      throw new Error('job did not finish')
    }
    const other = await signUp('jobother', '1')
    const start = Number(await balance(user.token))
    try {
      const submitted = await send('POST', '/v1/client/skills/jobs', user.token, task)
      assert.equal(submitted.statusCode, 202, submitted.body)
      const jobId = JSON.parse(submitted.body).jobId as string
      assert.ok(jobId)
      assert.deepEqual(JSON.parse((await send('GET', `/v1/client/skills/jobs/${jobId}`, user.token)).body), { status: 'running' })
      assert.equal((await send('GET', `/v1/client/skills/jobs/${jobId}`, other.token)).statusCode, 404, '别人查不到')
      assert.equal((await send('GET', `/v1/client/skills/jobs/${jobId}`)).statusCode, 401, '未登录不能查')
      const crowded = await send('POST', '/v1/client/skills/jobs', user.token, task)
      assert.equal(crowded.statusCode, 429)
      assert.equal(JSON.parse(crowded.body).error.code, 'too_many_runs')

      release()
      const done = await waitJob(user.token, jobId)
      assert.equal(done.status, 'done')
      assert.equal(done.result.text, '慢结果')
      assert.equal(done.result.chargedYuan, '0.006')
      assert.ok(!JSON.stringify(done).includes('SECRET<'), '响应里不得出现技能正文')

      outcome = 'fail'
      const failedId = JSON.parse((await send('POST', '/v1/client/skills/jobs', user.token, task)).body).jobId as string
      const failed = await waitJob(user.token, failedId)
      assert.equal(failed.status, 'failed')
      assert.equal(failed.error.code, 'upstream_500')
      assert.equal(failed.error.status, 502)
      assert.equal(failed.result, undefined)
      assert.equal(Number((start - Number(await balance(user.token))).toFixed(6)), 0.006, '只有成功那次扣费，失败全额退回')
    } finally {
      await jobApp.close()
    }
  })

  test('任务结果只在内存里保留一段时间，过期即删', async () => {
    let clock = 1_000
    const jobs = new SkillJobs({ keepMs: 500, now: () => clock })
    const id = jobs.start('acc', async () => ({ text: 't', model: 'm', usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 }, chargedYuan: '0' }))
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(jobs.get('acc', id)?.status, 'done')
    assert.equal(jobs.get('other', id), undefined, '别的账户取不到')
    clock += 501
    assert.equal(jobs.get('acc', id), undefined, '过期即删')
  })
})
