/**
 * HTTP 应用（Fastify）：
 *   /v1/health                  健康检查
 *   /v1/client/*                桌面端：注册、登录、刷新、激活、授权状态、余额、技能目录
 *   /v1/llm/*                   OpenAI 兼容模型代理（只对 managed 账户）
 *   /v1/admin/*                 管理员后台接口
 *   /                           管理员后台静态页面（admin 域名）
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'

import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'

import { Admins, Attempts, audit } from './admin.ts'
import { Billing, Recharge, microToYuan, type ModelRow, yuanToMicro } from './billing.ts'
import type { CloudConfig } from './config.ts'
import type { Database } from './db.ts'
import { HttpError } from './errors.ts'
import { CARD_TYPES, type CardType, Licensing } from './licensing.ts'
import { type ChatBody, SseUsageTap, Upstream, estimateHold, isKeySlot, readUsage, slotFor } from './proxy.ts'
import { MAX_IMAGE_PROMPT_CHARS, isImageSize, runImage } from './image-runner.ts'
import { Catalog } from './catalog.ts'
import { MAX_GATEWAY_INPUT_CHARS, listGatewayModels, resolveGatewayModel, runGateway } from './gateway-runner.ts'
import { SkillJobs } from './skill-jobs.ts'
import { type VideoTaskRow, findVideoTask, submitVideo, videoTaskView } from './video-runner.ts'
import { advanceVideoTask, openVideoContent } from './video-tasks.ts'
import { MAX_INPUT_CHARS, SkillLibrary, isSkillStage, runSkill } from './skill-runner.ts'
import { ALL_SKILL_IDS, catalogWith } from './skills.ts'

export interface AppDeps {
  db: Database
  config: CloudConfig
  /** 测试注入：替换上游 fetch。 */
  fetch?: typeof fetch
  version?: string
  /** 测试注入：技能任务的保留时长与单账户并发上限。默认保留 15 分钟，每账户最多同时 2 个。 */
  skillJobs?: { keepMs?: number; maxRunningPerAccount?: number }
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { db, config } = deps
  const upstreamFetch = deps.fetch ?? fetch
  const licensing = new Licensing(db, config)
  const billing = new Billing(db)
  const recharge = new Recharge(db, config.secretKey)
  const upstream = new Upstream(db, config.secretKey)
  const catalog = new Catalog(db, upstream, upstreamFetch)
  const admins = new Admins(db, config, licensing.signer)
  const attempts = new Attempts(db)
  const skills = new SkillLibrary(config.skillsDir)
  const skillJobs = new SkillJobs(deps.skillJobs)
  const imageJobs = new SkillJobs(deps.skillJobs)
  const gatewayJobs = new SkillJobs(deps.skillJobs)

  const app = Fastify({
    trustProxy: config.trustProxy,
    bodyLimit: 8 * 1024 * 1024,
    logger: { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] },
  })

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) return reply.status(error.status).send({ error: { code: error.code, message: error.message } })
    const status = (error as { statusCode?: number }).statusCode
    if (status && status < 500) return reply.status(status).send({ error: { code: 'bad_request', message: '请求格式不正确' } })
    request.log.error({ err: error }, 'unhandled error')
    return reply.status(500).send({ error: { code: 'internal', message: '服务器内部错误，请稍后重试' } })
  })

  const bearer = (request: FastifyRequest): string => {
    const header = String(request.headers.authorization ?? '')
    if (!header.startsWith('Bearer ')) throw new HttpError(401, 'unauthorized', '请先登录')
    return header.slice(7).trim()
  }
  const clientAuth = (request: FastifyRequest) => licensing.authenticate(bearer(request))
  const adminAuth = (request: FastifyRequest) => admins.authenticate(bearer(request))
  const body = <T>(request: FastifyRequest): T => (request.body ?? {}) as T

  /* ---------------------------------------------------------------- 公共 */

  app.get('/v1/health', async () => ({ ok: true, service: 'chengguo-cloud-api', version: deps.version ?? 'dev' }))

  /* ---------------------------------------------------------------- 客户端：账户 */

  app.post('/v1/client/register', async (request) => {
    await attempts.check('register', request.ip, 10, 60)
    const input = body<{ username: string; password: string; passwordConfirm: string; device: never }>(request)
    try {
      return await licensing.register(input)
    } catch (error) {
      await attempts.fail('register', request.ip)
      throw error
    }
  })

  app.post('/v1/client/login', async (request) => {
    const input = body<{ username: string; password: string; device: never }>(request)
    const name = String(input.username ?? '').toLowerCase()
    await attempts.check('login-ip', request.ip, 30, 15)
    await attempts.check('login-user', name, 10, 15)
    try {
      return await licensing.login(input)
    } catch (error) {
      if (error instanceof HttpError && error.code === 'invalid_credentials') {
        await attempts.fail('login-ip', request.ip)
        await attempts.fail('login-user', name)
      }
      throw error
    }
  })

  app.post('/v1/client/refresh', async (request) => {
    const input = body<{ refreshToken: string; device?: { appVersion?: string } }>(request)
    return licensing.refresh(input.refreshToken, input.device)
  })

  app.post('/v1/client/logout', async (request) => {
    const auth = await clientAuth(request)
    await licensing.logout(auth.sessionId)
    return { ok: true }
  })

  app.post('/v1/client/password', async (request) => {
    const auth = await clientAuth(request)
    await licensing.changePassword(auth.account.id, body(request))
    return { ok: true }
  })

  /** 桌面端启动与心跳：账户、授权、余额、网关模式一次返回。 */
  app.get('/v1/client/me', async (request) => {
    const auth = await clientAuth(request)
    const entitlement = await licensing.entitlement(auth.account, auth.fingerprint)
    const fresh = await licensing.account(auth.account.id)
    const rechargeUrl = (await db.query<{ value: string }>(`SELECT value FROM settings WHERE key = 'recharge.url'`)).rows[0]?.value ?? ''
    return {
      account: { id: fresh.id, username: fresh.username, createdAt: new Date(fresh.created_at).toISOString() },
      entitlement,
      balance: { micro: fresh.balance, yuan: microToYuan(fresh.balance) },
      gatewayMode: fresh.gateway_mode,
      rechargeUrl,
      serverTime: new Date().toISOString(),
    }
  })

  app.post('/v1/client/activate', async (request) => {
    const auth = await clientAuth(request)
    await attempts.check('activate', auth.account.id, 10, 15)
    try {
      const entitlement = await licensing.activate(auth, body<{ code: string }>(request).code)
      return { entitlement }
    } catch (error) {
      if (error instanceof HttpError && ['invalid_card', 'card_bound_elsewhere'].includes(error.code)) await attempts.fail('activate', auth.account.id)
      throw error
    }
  })

  /** 兑换算力码：登录后一次性兑换，余额即时到账。 */
  app.post('/v1/client/redeem', async (request) => {
    const auth = await clientAuth(request)
    await attempts.check('redeem', auth.account.id, 10, 15)
    try {
      const result = await recharge.redeem(auth.account.id, body<{ code: string }>(request).code)
      return result
    } catch (error) {
      if (error instanceof HttpError && ['code_not_found', 'code_redeemed', 'code_disabled'].includes(error.code)) {
        await attempts.fail('redeem', auth.account.id)
      }
      throw error
    }
  })

  app.get('/v1/client/ledger', async (request) => {
    const auth = await clientAuth(request)
    const rows = (await db.query<{ kind: string; amount: number; balance_after: number; reason: string; created_at: string }>(
      `SELECT kind, amount, balance_after, reason, created_at FROM ledger WHERE account_id = $1 AND kind IN ('admin_credit', 'admin_debit', 'redeem')
        ORDER BY created_at DESC LIMIT 50`, [auth.account.id],
    )).rows
    const usage = (await db.query<{ day: string; calls: number; charged: number; input: number; output: number }>(
      `SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day, count(*)::int AS calls,
              COALESCE(sum(charged_amount), 0)::bigint AS charged, COALESCE(sum(input_tokens), 0)::bigint AS input, COALESCE(sum(output_tokens), 0)::bigint AS output
         FROM usage_events WHERE account_id = $1 AND status = 'succeeded' AND created_at > now() - interval '30 days'
        GROUP BY 1 ORDER BY 1 DESC`, [auth.account.id],
    )).rows
    return {
      topups: rows.map(row => ({ kind: row.kind, yuan: microToYuan(row.amount), balanceAfter: microToYuan(row.balance_after), reason: row.reason, at: new Date(row.created_at).toISOString() })),
      usage: usage.map(row => ({ day: row.day, calls: row.calls, yuan: microToYuan(Number(row.charged)), inputTokens: Number(row.input), outputTokens: Number(row.output) })),
    }
  })

  /** 技能目录：已登录即可读（未激活时客户端也需要显示技能市场骨架）。 */
  app.get('/v1/client/skills', async (request) => {
    await clientAuth(request)
    return catalogWith(await skillListing())
  })

  /** 可用模型与价格（托管账户在端内展示单价）。 */
  app.get('/v1/client/models', async (request) => {
    await clientAuth(request)
    return { models: (await billing.listModels({ enabledOnly: true })).map(publicModel) }
  })

  /* ---------------------------------------------------------------- 模型代理 */

  const proxyAuth = async (request: FastifyRequest) => {
    const auth = await clientAuth(request)
    await licensing.requireEntitlement(auth)
    if (auth.account.gateway_mode !== 'managed') throw new HttpError(403, 'gateway_customer', '当前账户使用企业自有网关，请在模型设置中配置')
    return auth
  }

  app.get('/v1/llm/models', async (request) => {
    await proxyAuth(request)
    const models = await billing.listModels({ enabledOnly: true, kind: 'text' })
    return { object: 'list', data: models.map(model => ({ id: model.id, object: 'model', owned_by: 'chengguo', name: model.display_name, context_window: model.context_window, max_tokens: model.max_output_tokens })) }
  })

  app.post('/v1/llm/chat/completions', async (request, reply) => {
    const auth = await proxyAuth(request)
    const input = body<ChatBody>(request)
    const model = await billing.model(String(input.model ?? ''))
    if (!model || !model.enabled || model.kind !== 'text') throw new HttpError(404, 'model_not_found', '模型不可用')
    const settings = await upstream.settings(slotFor(model))
    if (!settings.apiKey) throw new HttpError(503, 'upstream_unconfigured', '服务暂未就绪，请稍后再试')

    const { amount, maxOutput } = estimateHold(model, input)
    const appVersion = String(request.headers['x-chengguo-app-version'] ?? '')
    const usageId = await billing.hold({ accountId: auth.account.id, deviceId: auth.deviceId, model, amount, appVersion, purpose: String(request.headers['x-chengguo-purpose'] ?? '') })
    const started = Date.now()
    const forward: ChatBody = { ...input, model: model.upstream_model }
    if (forward.max_completion_tokens !== undefined) forward.max_completion_tokens = maxOutput
    else forward.max_tokens = maxOutput
    if (input.stream) forward.stream_options = { ...(input.stream_options ?? {}), include_usage: true }

    const abort = new AbortController()
    request.raw.once('close', () => { if (!reply.raw.writableEnded) abort.abort() })
    let response: Response
    try {
      response = await upstreamFetch(`${settings.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.apiKey}`, accept: input.stream ? 'text/event-stream' : 'application/json' },
        body: JSON.stringify(forward),
        signal: abort.signal,
      })
    } catch (error) {
      await billing.release(usageId, { errorCode: abort.signal.aborted ? 'client_aborted' : 'upstream_unreachable', latencyMs: Date.now() - started })
      throw new HttpError(502, 'upstream_unreachable', '模型服务暂时不可用，请稍后重试')
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '')
      await billing.release(usageId, { errorCode: `upstream_${response.status}`, latencyMs: Date.now() - started })
      // 上游错误体只含错误类型/说明，不含提示词；截断后记入日志便于排障，不回传给客户端。
      request.log.warn({ status: response.status, model: model.id, upstream: text.slice(0, 500) }, 'upstream error')
      // 透传上游的错误码类别（限流、上下文超长等），但不透传上游原文以免泄露路由细节。
      const status = response.status === 429 ? 429 : response.status === 400 ? 400 : 502
      return reply.status(status).send({ error: { code: `upstream_${response.status}`, message: upstreamMessage(response.status, text) } })
    }

    if (!input.stream) {
      const json = await response.json() as Record<string, unknown>
      const usage = readUsage(json.usage)
      if (usage) await billing.settle(usageId, { model, usage, latencyMs: Date.now() - started })
      else await billing.release(usageId, { errorCode: 'usage_missing', latencyMs: Date.now() - started })
      return { ...json, model: model.id }
    }

    reply.raw.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' })
    const tap = new SseUsageTap()
    let failed: string | undefined
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        tap.push(chunk)
        if (!reply.raw.write(chunk)) await new Promise(resolve => reply.raw.once('drain', resolve))
      }
      tap.end()
    } catch {
      failed = abort.signal.aborted ? 'client_aborted' : 'stream_interrupted'
    }
    reply.raw.end()
    const latencyMs = Date.now() - started
    // 只要上游报告了 usage 就按实际计费（即使客户端中途断开，上游已生成的 Token 也已产生成本）。
    if (tap.usage) await billing.settle(usageId, { model, usage: tap.usage, latencyMs })
    else await billing.release(usageId, { errorCode: failed ?? 'usage_missing', latencyMs })
    return reply
  })

  /** 校验并整理一次技能执行请求；同步接口与任务接口共用。返回的 run 才真正调用模型。 */
  const prepareSkillRun = async (request: FastifyRequest) => {
    const auth = await proxyAuth(request)
    const input = body<{ skillId?: string; stage?: string; instruction?: string; context?: string }>(request)
    const skillId = String(input.skillId ?? '')
    const stage = String(input.stage ?? '')
    const instruction = String(input.instruction ?? '').trim()
    const context = String(input.context ?? '')
    if (!ALL_SKILL_IDS.has(skillId) || (await skillListing()).get(skillId) === false) throw new HttpError(404, 'skill_not_found', '技能不可用')
    if (!isSkillStage(stage) || !skills.supports(skillId, stage)) throw new HttpError(400, 'invalid_stage', '该技能没有这个阶段')
    if (!instruction || instruction.length > 4000) throw new HttpError(400, 'invalid_instruction', '任务说明为空或过长')
    if (instruction.length + context.length > MAX_INPUT_CHARS) throw new HttpError(413, 'context_too_large', '项目内容过长，请缩小范围后重试')
    const appVersion = String(request.headers['x-chengguo-app-version'] ?? '')
    return {
      accountId: auth.account.id,
      run: () => runSkill(
        { billing, upstream, library: skills, fetch: upstreamFetch, warn: message => app.log.warn(message) },
        { accountId: auth.account.id, deviceId: auth.deviceId },
        { skillId, stage, instruction, context, appVersion },
      ),
    }
  }

  /** 同步执行：技能正文只在服务器参与模型调用，响应里只有生成结果。耗时较长的生成请用下面的任务接口。 */
  app.post('/v1/client/skills/run', async request => (await prepareSkillRun(request)).run())

  /**
   * 任务接口：提交后立即返回任务号，模型调用在后台跑完并结算；客户端用短请求轮询。
   * 一次生成可能持续数分钟，长连接会被链路上的某一层切断（云端照常跑完并扣费，客户端却丢了结果），所以不在一条连接里等。
   */
  app.post('/v1/client/skills/jobs', async (request, reply) => {
    const { accountId, run } = await prepareSkillRun(request)
    const jobId = skillJobs.start(accountId, run, error => request.log.error({ err: error }, 'unhandled error in skill job'))
    return reply.status(202).send({ jobId })
  })

  /** 查询任务：只有提交者本人能看到；只需登录，卡过期后也能取回已经付费的结果。 */
  app.get<{ Params: { id: string } }>('/v1/client/skills/jobs/:id', async (request, reply) => {
    const auth = await clientAuth(request)
    const job = skillJobs.get(auth.account.id, request.params.id)
    if (!job) throw new HttpError(404, 'job_not_found', '任务不存在或已过期，请重新发起')
    return reply.header('cache-control', 'no-store').send(job)
  })

  /**
   * 图像任务（P4）：文生图。与技能任务同一套“提交即返回、短请求轮询”：一张图可能要几十秒，不占一条长连接。
   * 每次一张；按张固定价预扣，成功结算，失败退回。结果（base64）只在内存里保留 15 分钟，不落盘、不进日志。
   */
  app.post('/v1/client/images/jobs', async (request, reply) => {
    const auth = await proxyAuth(request)
    const input = body<{ prompt?: string; size?: string }>(request)
    const prompt = String(input.prompt ?? '').trim()
    const size = input.size === undefined || input.size === '' ? undefined : String(input.size)
    if (!prompt || prompt.length > MAX_IMAGE_PROMPT_CHARS) throw new HttpError(400, 'invalid_prompt', `提示词为空或超过 ${MAX_IMAGE_PROMPT_CHARS} 字`)
    if (size !== undefined && !isImageSize(size)) throw new HttpError(400, 'invalid_size', '图片尺寸格式应为 宽x高，例如 1024x1536')
    const appVersion = String(request.headers['x-chengguo-app-version'] ?? '')
    const jobId = imageJobs.start(
      auth.account.id,
      () => runImage(
        { billing, upstream, fetch: upstreamFetch, warn: message => app.log.warn(message) },
        { accountId: auth.account.id, deviceId: auth.deviceId },
        { prompt, ...(size ? { size } : {}), appVersion, purpose: 'image' },
      ),
      error => request.log.error({ err: error }, 'unhandled error in image job'),
    )
    return reply.status(202).send({ jobId })
  })

  /** 查询图像任务：只有提交者本人能看到；只需登录，卡过期后也能取回已经付费的图片。 */
  app.get<{ Params: { id: string } }>('/v1/client/images/jobs/:id', async (request, reply) => {
    const auth = await clientAuth(request)
    const job = imageJobs.get(auth.account.id, request.params.id)
    if (!job) throw new HttpError(404, 'job_not_found', '任务不存在或已过期，请重新发起')
    return reply.header('cache-control', 'no-store').send(job)
  })

  /**
   * 通用网关调用（P4.5）：管家按模型目录选模型，云端按模型类型转发到白名单路径（图像生成、文本补全）。
   * 与图像、技能任务同一套“提交即返回、短请求轮询”；预扣、结算、失败退回与单次金额上限都在云端，
   * 管家只拿到结果、模型和扣费，看不到上游地址和 Key。
   */
  app.get('/v1/client/gateway/models', async (request) => {
    await proxyAuth(request)
    const videos = (await billing.listModels({ enabledOnly: true, kind: 'video' })).filter(model => model.key_slot !== 'steward')
    return { models: [...(await listGatewayModels(billing)), ...videos].map(model => ({ ...publicModel(model), usageGuide: model.usage_guide })) }
  })

  app.post('/v1/client/gateway/jobs', async (request, reply) => {
    const auth = await proxyAuth(request)
    const input = body<{ model?: string; prompt?: string; system?: string; context?: string; size?: string }>(request)
    const model = await resolveGatewayModel(billing, String(input.model ?? ''))
    const prompt = String(input.prompt ?? '').trim()
    const system = input.system === undefined || input.system === '' ? undefined : String(input.system)
    const context = input.context === undefined || input.context === '' ? undefined : String(input.context)
    const size = input.size === undefined || input.size === '' ? undefined : String(input.size)
    if (!prompt) throw new HttpError(400, 'invalid_prompt', '提示词不能为空')
    if (model.kind === 'image') {
      if (prompt.length > MAX_IMAGE_PROMPT_CHARS) throw new HttpError(400, 'invalid_prompt', `图像提示词超过 ${MAX_IMAGE_PROMPT_CHARS} 字`)
      if (size !== undefined && !isImageSize(size)) throw new HttpError(400, 'invalid_size', '图片尺寸格式应为 宽x高，例如 1024x1536')
    } else if (prompt.length + (system?.length ?? 0) + (context?.length ?? 0) > MAX_GATEWAY_INPUT_CHARS) {
      throw new HttpError(413, 'context_too_large', '内容过长，请缩小范围后重试')
    }
    const appVersion = String(request.headers['x-chengguo-app-version'] ?? '')
    const jobId = gatewayJobs.start(
      auth.account.id,
      () => runGateway(
        { billing, upstream, fetch: upstreamFetch, warn: message => app.log.warn(message) },
        { accountId: auth.account.id, deviceId: auth.deviceId },
        model,
        { prompt, ...(system ? { system } : {}), ...(context ? { context } : {}), ...(size ? { size } : {}), appVersion },
      ),
      error => request.log.error({ err: error }, 'unhandled error in gateway job'),
    )
    return reply.status(202).send({ jobId })
  })

  app.get<{ Params: { id: string } }>('/v1/client/gateway/jobs/:id', async (request, reply) => {
    const auth = await clientAuth(request)
    const job = gatewayJobs.get(auth.account.id, request.params.id)
    if (!job) throw new HttpError(404, 'job_not_found', '任务不存在或已过期，请重新发起')
    return reply.header('cache-control', 'no-store').send(job)
  })

  /**
   * 视频任务（P5）：任务落库，重启不丢；同一幂等键重复提交返回原任务、不再扣费；
   * 成片由云端用同一把 Key 取回并流式交给客户端，客户端看不到上游地址和 Key。
   */
  const MAX_ACTIVE_VIDEO_TASKS = 3
  const videoDeps = () => ({ db, billing, upstream, fetch: upstreamFetch, warn: (message: string) => app.log.warn(message) })

  app.post('/v1/client/video/tasks', async (request, reply) => {
    const auth = await proxyAuth(request)
    const input = body<{ model?: string; prompt?: string; duration?: number; resolution?: string; ratio?: string; idempotencyKey?: string }>(request)
    const model = await billing.model(String(input.model ?? ''))
    if (!model || model.kind !== 'video' || !model.enabled || model.key_slot === 'steward') throw new HttpError(404, 'model_unavailable', '模型不可用，请先查看可用模型列表')
    const idempotencyKey = String(input.idempotencyKey ?? '')
    const known = (await db.query('SELECT 1 FROM video_tasks WHERE account_id = $1 AND idempotency_key = $2', [auth.account.id, idempotencyKey])).rowCount > 0
    if (!known) {
      const active = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM video_tasks WHERE account_id = $1 AND status IN ('submitting', 'running')`, [auth.account.id])).rows[0]?.n ?? 0)
      if (active >= MAX_ACTIVE_VIDEO_TASKS) throw new HttpError(429, 'too_many_runs', '已有视频任务在生成中，请等它们完成后再提交')
    }
    const view = await submitVideo(videoDeps(), { accountId: auth.account.id, deviceId: auth.deviceId }, model, {
      prompt: String(input.prompt ?? ''), duration: input.duration === undefined ? 5 : Number(input.duration),
      resolution: String(input.resolution ?? '720P'), ratio: String(input.ratio ?? '9:16'), idempotencyKey,
      appVersion: String(request.headers['x-chengguo-app-version'] ?? ''),
    })
    return reply.status(view.replayed ? 200 : 202).send(view)
  })

  app.get('/v1/client/video/tasks', async (request, reply) => {
    const auth = await clientAuth(request)
    const rows = (await db.query<VideoTaskRow>('SELECT * FROM video_tasks WHERE account_id = $1 ORDER BY created_at DESC LIMIT 50', [auth.account.id])).rows
    for (const row of rows) void advanceVideoTask(videoDeps(), row).catch(() => {})
    return reply.header('cache-control', 'no-store').send({ tasks: rows.map(videoTaskView) })
  })

  app.get<{ Params: { id: string } }>('/v1/client/video/tasks/:id', async (request, reply) => {
    const auth = await clientAuth(request)
    let row = await findVideoTask(db, auth.account.id, request.params.id)
    if (!row) throw new HttpError(404, 'task_not_found', '任务不存在')
    await advanceVideoTask(videoDeps(), row).catch(() => {})
    row = (await findVideoTask(db, auth.account.id, request.params.id)) ?? row
    return reply.header('cache-control', 'no-store').send(videoTaskView(row))
  })

  app.get<{ Params: { id: string } }>('/v1/client/video/tasks/:id/content', async (request, reply) => {
    const auth = await clientAuth(request)
    const row = await findVideoTask(db, auth.account.id, request.params.id)
    if (!row) throw new HttpError(404, 'task_not_found', '任务不存在')
    const fetched = await openVideoContent(videoDeps(), row)
    const length = fetched.headers.get('content-length')
    reply.header('content-type', fetched.headers.get('content-type') ?? 'video/mp4').header('cache-control', 'no-store')
    if (length) reply.header('content-length', length)
    return reply.send(Readable.fromWeb(fetched.body as never))
  })

  /* ---------------------------------------------------------------- 管理员 */

  app.post('/v1/admin/login', async (request) => {
    await attempts.check('admin-login', request.ip, 10, 15)
    const input = body<{ username: string; password: string }>(request)
    try {
      const result = await admins.login(input.username, input.password)
      await audit(db, { actor: result.username, action: 'admin.login', ip: request.ip })
      return result
    } catch (error) {
      await attempts.fail('admin-login', request.ip)
      throw error
    }
  })

  const adminRoute = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, handler: (request: FastifyRequest, admin: { id: string; username: string }, reply: FastifyReply) => Promise<unknown>) => {
    app.route({ method, url: `/v1/admin${url}`, handler: async (request, reply) => handler(request, await adminAuth(request), reply) })
  }
  const log = (request: FastifyRequest, admin: { username: string }, action: string, target: string, detail?: unknown) =>
    audit(db, { actor: admin.username, action, target, detail, ip: request.ip })

  adminRoute('POST', '/password', async (request, admin) => {
    const input = body<{ oldPassword: string; newPassword: string }>(request)
    await admins.changePassword(admin.id, input.oldPassword, input.newPassword)
    await log(request, admin, 'admin.password', admin.id)
    return { ok: true }
  })

  adminRoute('GET', '/me', async (_request, admin) => ({ username: admin.username }))

  adminRoute('GET', '/overview', async () => {
    const one = async (sql: string) => Number(Object.values((await db.query(sql)).rows[0] ?? { n: 0 })[0] ?? 0)
    const usage = (await db.query<{ calls: number; ok: number; charged: number; cost: number; input: number; output: number }>(
      `SELECT count(*)::int AS calls, count(*) FILTER (WHERE status = 'succeeded')::int AS ok,
              COALESCE(sum(charged_amount), 0)::bigint AS charged, COALESCE(sum(cost_amount), 0)::bigint AS cost,
              COALESCE(sum(input_tokens), 0)::bigint AS input, COALESCE(sum(output_tokens), 0)::bigint AS output
         FROM usage_events WHERE created_at > now() - interval '24 hours' AND status <> 'pending' AND kind = 'text'`,
    )).rows[0]!
    const images = (await db.query<{ calls: number; ok: number; charged: number; cost: number; units: number }>(
      `SELECT count(*)::int AS calls, count(*) FILTER (WHERE status = 'succeeded')::int AS ok,
              COALESCE(sum(charged_amount), 0)::bigint AS charged, COALESCE(sum(cost_amount), 0)::bigint AS cost,
              COALESCE(sum(units) FILTER (WHERE status = 'succeeded'), 0)::int AS units
         FROM usage_events WHERE created_at > now() - interval '24 hours' AND status <> 'pending' AND kind = 'image'`,
    )).rows[0]!
    const videos = (await db.query<{ calls: number; ok: number; charged: number; cost: number; seconds: number }>(
      `SELECT count(*)::int AS calls, count(*) FILTER (WHERE status = 'succeeded')::int AS ok,
              COALESCE(sum(charged_amount), 0)::bigint AS charged, COALESCE(sum(cost_amount), 0)::bigint AS cost,
              COALESCE(sum(units) FILTER (WHERE status = 'succeeded'), 0)::int AS seconds
         FROM usage_events WHERE created_at > now() - interval '24 hours' AND status <> 'pending' AND kind = 'video'`,
    )).rows[0]!
    const videoTasks = (await db.query<{ running: number }>(
      `SELECT count(*) FILTER (WHERE status IN ('submitting', 'running'))::int AS running FROM video_tasks`,
    )).rows[0]!
    const versions = (await db.query<{ app_version: string; n: number }>(
      `SELECT app_version, count(*)::int AS n FROM devices WHERE last_seen_at > now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
    )).rows
    const errors = (await db.query<{ error_code: string; n: number }>(
      `SELECT error_code, count(*)::int AS n FROM usage_events WHERE status = 'failed' AND created_at > now() - interval '7 days'
        GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
    )).rows
    return {
      accounts: await one('SELECT count(*)::int FROM accounts'),
      activeLicenses: await one(`SELECT count(DISTINCT account_id)::int FROM cards WHERE status = 'active' AND expires_at > now()`),
      online15m: await one(`SELECT count(*)::int FROM accounts WHERE last_seen_at > now() - interval '15 minutes'`),
      dau: await one(`SELECT count(*)::int FROM accounts WHERE last_seen_at > now() - interval '1 day'`),
      wau: await one(`SELECT count(*)::int FROM accounts WHERE last_seen_at > now() - interval '7 days'`),
      mau: await one(`SELECT count(*)::int FROM accounts WHERE last_seen_at > now() - interval '30 days'`),
      cards: {
        unused: await one(`SELECT count(*)::int FROM cards WHERE status = 'unused' AND activated_at IS NULL`),
        active: await one(`SELECT count(*)::int FROM cards WHERE status = 'active' AND expires_at > now()`),
        expired: await one(`SELECT count(*)::int FROM cards WHERE status = 'active' AND expires_at <= now()`),
      },
      usage24h: {
        skillCalls: await one(`SELECT count(*)::int FROM usage_events WHERE created_at > now() - interval '24 hours' AND kind = 'text' AND purpose LIKE 'skill:%'`),
        calls: usage.calls, successRate: usage.calls ? Number((usage.ok / usage.calls).toFixed(4)) : null,
        chargedYuan: microToYuan(Number(usage.charged)), costYuan: microToYuan(Number(usage.cost)),
        inputTokens: Number(usage.input), outputTokens: Number(usage.output),
      },
      images24h: {
        calls: images.calls, images: Number(images.units), failed: images.calls - images.ok,
        successRate: images.calls ? Number((images.ok / images.calls).toFixed(4)) : null,
        chargedYuan: microToYuan(Number(images.charged)), costYuan: microToYuan(Number(images.cost)),
      },
      videos24h: {
        calls: videos.calls, seconds: Number(videos.seconds), failed: videos.calls - videos.ok, running: videoTasks.running,
        successRate: videos.calls ? Number((videos.ok / videos.calls).toFixed(4)) : null,
        chargedYuan: microToYuan(Number(videos.charged)), costYuan: microToYuan(Number(videos.cost)),
      },
      balanceTotalYuan: microToYuan(await one('SELECT COALESCE(sum(balance), 0)::bigint FROM accounts')),
      versions: versions.map(row => ({ version: row.app_version || '未知', devices: row.n })),
      topErrors7d: errors,
      upstream: await upstream.describe(),
    }
  })

  /* 账户 */
  adminRoute('GET', '/accounts', async (request) => {
    const q = request.query as Record<string, string>
    const { limit, offset } = paging(q)
    const params: unknown[] = []
    const filters: string[] = []
    if (q.q) filters.push(`(lower(a.username) LIKE $${params.push(`%${q.q.toLowerCase()}%`)} OR a.id = $${params.push(q.q)})`)
    if (q.balance === 'positive') filters.push('a.balance > 0')
    if (q.balance === 'empty') filters.push('a.balance <= 0')
    if (q.expiry === 'soon') filters.push("c.expires_at > now() AND c.expires_at <= now() + interval '7 days'")
    if (q.expiry === 'expired') filters.push('c.expires_at <= now()')
    if (q.expiry === 'none') filters.push('c.id IS NULL')
    const from = `FROM accounts a LEFT JOIN LATERAL (
      SELECT id, card_type, expires_at, device_fingerprint FROM cards
      WHERE account_id = a.id AND status = 'active' ORDER BY activated_at DESC LIMIT 1
    ) c ON true`
    const where = filters.length ? 'WHERE ' + filters.join(' AND ') : ''
    const rows = (await db.query(
      `SELECT a.id, a.username, a.balance, a.gateway_mode, a.status, a.note, a.created_at, a.last_seen_at,
              c.card_type, c.expires_at, c.device_fingerprint IS NOT NULL AS device_bound,
              (SELECT count(*)::int FROM devices d WHERE d.account_id = a.id) AS devices
         ${from} ${where} ORDER BY a.created_at DESC, a.id LIMIT ${limit} OFFSET ${offset}`, params,
    )).rows
    const total = Number((await db.query(`SELECT count(*)::int AS n ${from} ${where}`, params)).rows[0]!.n)
    return { total, data: rows.map(row => ({ ...row, balance_yuan: microToYuan(Number(row.balance)) })) }
  })

  adminRoute('GET', '/accounts/:id', async (request) => {
    const { id } = request.params as { id: string }
    const account = (await db.query('SELECT id, username, balance, gateway_mode, status, note, created_at, last_seen_at FROM accounts WHERE id = $1', [id])).rows[0]
    if (!account) throw new HttpError(404, 'not_found', '账户不存在')
    const cards = (await db.query(`SELECT id, card_type, status, code_hint, activated_at, expires_at, device_fingerprint IS NOT NULL AS device_bound FROM cards WHERE account_id = $1 ORDER BY activated_at DESC NULLS LAST`, [id])).rows
    const devices = (await db.query('SELECT id, name, platform, app_version, created_at, last_seen_at FROM devices WHERE account_id = $1 ORDER BY last_seen_at DESC', [id])).rows
    const ledger = (await db.query('SELECT id, kind, amount, balance_after, reason, usage_id, created_at FROM ledger WHERE account_id = $1 ORDER BY created_at DESC LIMIT 100', [id])).rows
    return {
      ...account, balance_yuan: microToYuan(Number(account.balance)), cards, devices,
      ledger: ledger.map(row => ({ ...row, amount_yuan: microToYuan(Number(row.amount)), balance_after_yuan: microToYuan(Number(row.balance_after)) })),
    }
  })

  adminRoute('PATCH', '/accounts/:id', async (request, admin) => {
    const { id } = request.params as { id: string }
    const input = body<{ status?: 'active' | 'disabled'; gatewayMode?: 'managed' | 'customer'; note?: string; password?: string }>(request)
    if (input.status) { await licensing.setAccountStatus(id, input.status); await log(request, admin, `account.${input.status === 'active' ? 'enable' : 'disable'}`, id) }
    if (input.gatewayMode) { await licensing.setGatewayMode(id, input.gatewayMode); await log(request, admin, 'account.gateway', id, { mode: input.gatewayMode }) }
    if (input.note !== undefined) await db.query('UPDATE accounts SET note = $2 WHERE id = $1', [id, String(input.note).slice(0, 500)])
    if (input.password) { await licensing.resetAccountPassword(id, input.password); await log(request, admin, 'account.reset_password', id) }
    return { ok: true }
  })

  adminRoute('POST', '/accounts/:id/balance', async (request, admin) => {
    const { id } = request.params as { id: string }
    const input = body<{ amountYuan: string; reason: string }>(request)
    const amount = yuanToMicro(input.amountYuan)
    const balance = await billing.adjust(id, amount, input.reason)
    await log(request, admin, amount > 0 ? 'balance.credit' : 'balance.debit', id, { yuan: microToYuan(amount), reason: input.reason })
    return { balanceYuan: microToYuan(balance) }
  })

  /* 卡密 */
  adminRoute('GET', '/cards', async (request) => {
    const q = request.query as Record<string, string>
    const { limit, offset } = paging(q)
    const params: unknown[] = []
    const where: string[] = []
    if (q.status === 'expired') where.push(`c.status = 'active' AND c.expires_at <= now()`)
    else if (q.status === 'active') where.push(`c.status = 'active' AND c.expires_at > now()`)
    else if (q.status) where.push(`c.status = $${params.push(q.status)}`)
    if (q.type) where.push(`c.card_type = $${params.push(q.type)}`)
    if (q.batch) where.push(`c.batch_id = $${params.push(q.batch)}`)
    if (q.q) where.push(`(c.code_hint LIKE $${params.push(`%${q.q.toUpperCase().slice(-4)}`)} OR a.username ILIKE $${params.push(`%${q.q}%`)} OR c.id = $${params.push(q.q)})`)
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const rows = (await db.query(
      `SELECT c.id, c.batch_id, c.code_hint, c.card_type, c.status, c.note, c.activated_at, c.expires_at, c.created_at,
              c.account_id, a.username, c.device_fingerprint IS NOT NULL AS device_bound, d.name AS device_name, d.app_version, d.last_seen_at
         FROM cards c LEFT JOIN accounts a ON a.id = c.account_id LEFT JOIN devices d ON d.id = c.device_id
         ${clause} ORDER BY c.created_at DESC LIMIT ${limit} OFFSET ${offset}`, params,
    )).rows
    const total = Number((await db.query(`SELECT count(*)::int AS n FROM cards c LEFT JOIN accounts a ON a.id = c.account_id ${clause}`, params)).rows[0]!.n)
    return { total, data: rows.map(row => ({ ...row, display_status: displayStatus(row) })) }
  })

  adminRoute('POST', '/cards', async (request, admin) => {
    const input = body<{ cardType: CardType; quantity: number; note?: string }>(request)
    const result = await licensing.generateCards(input)
    await log(request, admin, 'card.generate', result.batchId, { cardType: input.cardType, quantity: result.codes.length, note: input.note ?? '' })
    return result
  })

  adminRoute('GET', '/cards/:id/code', async (request, admin) => {
    const { id } = request.params as { id: string }
    const code = await licensing.revealCard(id)
    await log(request, admin, 'card.reveal', id)
    return { code }
  })

  adminRoute('POST', '/cards/:id/:action', async (request, admin) => {
    const { id, action } = request.params as { id: string; action: string }
    if (action === 'unbind') await licensing.unbindCard(id)
    else if (['disable', 'enable', 'revoke'].includes(action)) await licensing.setCardStatus(id, action as 'disable')
    else throw new HttpError(404, 'not_found', '未知操作')
    await log(request, admin, `card.${action}`, id)
    return { ok: true }
  })

  adminRoute('DELETE', '/cards/:id', async (request, admin) => {
    const { id } = request.params as { id: string }
    await licensing.deleteCard(id)
    await log(request, admin, 'card.delete', id)
    return { ok: true }
  })

  adminRoute('GET', '/card-types', async () => ({ data: Object.entries(CARD_TYPES).map(([id, type]) => ({ id, label: type.label, seconds: type.seconds })) }))

  /* 设备 */
  adminRoute('GET', '/devices', async (request) => {
    const { limit, offset } = paging(request.query as Record<string, string>)
    const rows = (await db.query(
      `SELECT d.id, d.account_id, a.username, d.name, d.platform, d.app_version, d.created_at, d.last_seen_at
         FROM devices d JOIN accounts a ON a.id = d.account_id ORDER BY d.last_seen_at DESC LIMIT ${limit} OFFSET ${offset}`,
    )).rows
    return { total: Number((await db.query('SELECT count(*)::int AS n FROM devices')).rows[0]!.n), data: rows }
  })

  /* 模型与价格 */
  adminRoute('GET', '/models', async () => ({ data: (await billing.listModels()).map(adminModel) }))

  adminRoute('POST', '/models', async (request, admin) => {
    const input = body<Record<string, unknown>>(request)
    const id = String(input.id ?? '').trim()
    if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(id)) throw new HttpError(400, 'invalid_id', '模型 ID 只能用小写字母、数字、点、下划线和短横线')
    const values = modelValues(input, true)
    try {
      await db.query(
        `INSERT INTO models (id, display_name, kind, upstream_model, enabled, context_window, max_output_tokens, price_input_per_m, price_output_per_m,
                             price_per_image, price_per_second, cost_input_per_m, cost_output_per_m, cost_per_image, cost_per_second, sort_order, key_slot, usage_guide, price_tiers)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb)`,
        [id, values.display_name, values.kind, values.upstream_model, values.enabled, values.context_window, values.max_output_tokens,
          values.price_input_per_m, values.price_output_per_m, values.price_per_image, values.price_per_second,
          values.cost_input_per_m, values.cost_output_per_m, values.cost_per_image, values.cost_per_second, values.sort_order, values.key_slot ?? null, values.usage_guide ?? '', JSON.stringify(values.price_tiers ?? {})],
      )
    } catch (error) {
      if (/unique|duplicate/i.test(String((error as Error).message)) || (error as { code?: string }).code === '23505') throw new HttpError(409, 'exists', '模型 ID 已存在')
      throw error
    }
    await log(request, admin, 'model.create', id, input)
    return adminModel((await billing.model(id))!)
  })

  adminRoute('PATCH', '/models/:id', async (request, admin) => {
    const { id } = request.params as { id: string }
    const current = await billing.model(id)
    if (!current) throw new HttpError(404, 'not_found', '模型不存在')
    const input = body<Record<string, unknown>>(request)
    const values = { ...current, ...modelValues(input, false) }
    await db.query(
      `UPDATE models SET display_name = $2, kind = $3, upstream_model = $4, enabled = $5, context_window = $6, max_output_tokens = $7,
              price_input_per_m = $8, price_output_per_m = $9, price_per_image = $10, price_per_second = $11,
              cost_input_per_m = $12, cost_output_per_m = $13, cost_per_image = $14, cost_per_second = $15, sort_order = $16, key_slot = $17, usage_guide = $18, price_tiers = $19::jsonb, updated_at = now()
        WHERE id = $1`,
      [id, values.display_name, values.kind, values.upstream_model, values.enabled, values.context_window, values.max_output_tokens,
        values.price_input_per_m, values.price_output_per_m, values.price_per_image, values.price_per_second,
        values.cost_input_per_m, values.cost_output_per_m, values.cost_per_image, values.cost_per_second, values.sort_order, values.key_slot ?? null, values.usage_guide ?? '', JSON.stringify(values.price_tiers ?? {})],
    )
    await log(request, admin, 'model.update', id, input)
    return adminModel((await billing.model(id))!)
  })

  /* ---------------------------------------------------------------- 算力充值码（管理后台） */

  adminRoute('GET', '/recharge-codes', async (request) => {
    const q = request.query as { status?: string; batch?: string; q?: string }
    return recharge.list(q)
  })

  adminRoute('POST', '/recharge-codes', async (request, admin) => {
    const input = body<{ tier: number; quantity: number; note?: string }>(request)
    const result = await recharge.generate(input)
    await log(request, admin, 'recharge.generate', result.batchId, { tier: result.tier, quantity: result.codes.length, note: input.note ?? '' })
    return result
  })

  adminRoute('POST', '/recharge-codes/:id/disable', async (request, admin) => {
    const { id } = request.params as { id: string }
    await recharge.disable(id)
    await log(request, admin, 'recharge.disable', id, {})
    return { ok: true }
  })

  /* ---------------------------------------------------------------- 充值跳转链接设置 */

  adminRoute('GET', '/settings/recharge-url', async () => {
    const row = (await db.query<{ value: string }>(`SELECT value FROM settings WHERE key = 'recharge.url'`)).rows[0]
    return { rechargeUrl: row?.value ?? '' }
  })

  adminRoute('PATCH', '/settings/recharge-url', async (request, admin) => {
    const { rechargeUrl } = body<{ rechargeUrl: string }>(request)
    const url = String(rechargeUrl ?? '').trim()
    if (url && !/^https?:\/\/.+/.test(url)) throw new HttpError(400, 'invalid_url', '链接必须以 http:// 或 https:// 开头')
    await db.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ('recharge.url', $1, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [url],
    )
    await log(request, admin, 'recharge.url_update', 'recharge.url', { url })
    return { ok: true }
  })


  /* 上游网关 */
  adminRoute('GET', '/upstream', async () => upstream.describe())

  adminRoute('PATCH', '/upstream', async (request, admin) => {
    const input = body<{ baseUrl?: string; apiKey?: string; slotKeys?: Record<string, string> }>(request)
    await upstream.update(input)
    // 操作日志不记录 Key，只记录“更新了哪些槽位的 Key”。
    const changedSlots = Object.entries(input.slotKeys ?? {}).filter(([, value]) => value).map(([slot]) => slot)
    await log(request, admin, 'upstream.update', 'upstream', { baseUrl: input.baseUrl, apiKeyChanged: input.apiKey !== undefined, slotsChanged: changedSlots })
    return upstream.describe()
  })

  /** 用当前上游配置请求 /models，验证地址与 Key 可用（不产生费用）。 */
  adminRoute('POST', '/upstream/test', async (request) => {
    const requested = ((request.body ?? {}) as { slot?: unknown }).slot
    if (requested !== undefined && requested !== '' && !isKeySlot(requested)) throw new HttpError(400, 'invalid_slot', '未知的 Key 槽位')
    const settings = await upstream.settings(isKeySlot(requested) ? requested : undefined)
    if (!settings.apiKey) throw new HttpError(400, 'upstream_unconfigured', '尚未设置上游 Key')
    const started = Date.now()
    try {
      const response = await upstreamFetch(`${settings.baseUrl}/models`, { headers: { authorization: `Bearer ${settings.apiKey}` }, signal: AbortSignal.timeout(15_000) })
      const json = response.ok ? await response.json() as { data?: Array<{ id: string }> } : undefined
      return { ok: response.ok, status: response.status, latencyMs: Date.now() - started, models: json?.data?.map(item => item.id).slice(0, 200) ?? [] }
    } catch {
      return { ok: false, status: 0, latencyMs: Date.now() - started, models: [] }
    }
  })

  /** 手动同步模型目录：用各槽位 Key 发现模型，固定价图像自动对齐价格；新模型默认下架。 */
  adminRoute('POST', '/catalog/sync', async (request, admin) => {
    const report = await catalog.sync()
    await log(request, admin, 'catalog.sync', 'catalog', { seen: report.seen, added: report.added.length, repriced: report.repriced.length, needsPrice: report.needsPrice.length })
    return report
  })

  /* 用量 */
  adminRoute('GET', '/usage', async (request) => {
    const q = request.query as Record<string, string>
    const { limit, offset } = paging(q)
    const params: unknown[] = []
    const where: string[] = []
    if (q.account) where.push(`u.account_id = $${params.push(q.account)}`)
    if (q.model) where.push(`u.model_id = $${params.push(q.model)}`)
    if (q.status) where.push(`u.status = $${params.push(q.status)}`)
    if (q.kind) where.push(`u.kind = $${params.push(q.kind)}`)
    if (q.from) where.push(`u.created_at >= $${params.push(q.from)}`)
    if (q.to) where.push(`u.created_at < $${params.push(q.to)}`)
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const rows = (await db.query(
      `SELECT u.id, u.account_id, a.username, u.model_id, u.status, u.charged_amount, u.cost_amount, u.input_tokens, u.output_tokens,
              u.cached_tokens, u.kind, u.units, u.latency_ms, u.error_code, u.app_version, u.purpose, u.created_at
         FROM usage_events u JOIN accounts a ON a.id = u.account_id ${clause} ORDER BY u.created_at DESC LIMIT ${limit} OFFSET ${offset}`, params,
    )).rows
    const total = Number((await db.query(`SELECT count(*)::int AS n FROM usage_events u ${clause}`, params)).rows[0]!.n)
    return {
      total,
      data: rows.map(row => ({ ...row, charged_yuan: microToYuan(Number(row.charged_amount)), cost_yuan: row.cost_amount === null ? null : microToYuan(Number(row.cost_amount)) })),
    }
  })

  adminRoute('GET', '/usage/daily', async (request) => {
    const days = Math.min(Math.max(Number((request.query as Record<string, string>).days ?? 30), 1), 180)
    const rows = (await db.query<{ day: string; model_id: string; calls: number; ok: number; charged: number; cost: number; input: number; output: number; p50: number }>(
      `SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day, model_id, max(kind) AS kind, count(*)::int AS calls,
              count(*) FILTER (WHERE status = 'succeeded')::int AS ok, COALESCE(sum(charged_amount), 0)::bigint AS charged,
              COALESCE(sum(cost_amount), 0)::bigint AS cost, COALESCE(sum(input_tokens), 0)::bigint AS input,
              COALESCE(sum(output_tokens), 0)::bigint AS output, COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms), 0)::int AS p50
         FROM usage_events WHERE status <> 'pending' AND created_at > now() - make_interval(days => $1::int)
        GROUP BY 1, 2 ORDER BY 1 DESC, 2`, [days],
    )).rows
    return { data: rows.map(row => ({ ...row, charged_yuan: microToYuan(Number(row.charged)), cost_yuan: microToYuan(Number(row.cost)), success_rate: row.calls ? Number((row.ok / row.calls).toFixed(4)) : null })) }
  })

  /* 技能上下架 */
  adminRoute('GET', '/skills', async () => {
    const listing = await skillListing()
    return { data: catalogWith(new Map()).families.flatMap(family => family.tiers.map(tier => ({ ...tier, family: family.name, category: family.category, listed: listing.get(tier.skillId) !== false }))) }
  })

  adminRoute('PATCH', '/skills/:skillId', async (request, admin) => {
    const { skillId } = request.params as { skillId: string }
    if (!ALL_SKILL_IDS.has(skillId)) throw new HttpError(404, 'not_found', '技能不存在')
    const listed = Boolean(body<{ listed: boolean }>(request).listed)
    await db.query(
      'INSERT INTO skill_states (skill_id, listed) VALUES ($1, $2) ON CONFLICT (skill_id) DO UPDATE SET listed = EXCLUDED.listed, updated_at = now()',
      [skillId, listed],
    )
    await log(request, admin, listed ? 'skill.list' : 'skill.unlist', skillId)
    return { ok: true }
  })

  /* 操作日志 */
  adminRoute('GET', '/audit', async (request) => {
    const { limit, offset } = paging(request.query as Record<string, string>)
    const rows = (await db.query(`SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`)).rows
    return { total: Number((await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0]!.n), data: rows }
  })

  /* ---------------------------------------------------------------- 后台静态页 */

  if (config.adminStaticDir && existsSync(path.join(config.adminStaticDir, 'index.html'))) {
    const { default: fastifyStatic } = await import('@fastify/static')
    // wildcard 模式按请求实时查找文件，替换构建产物后无需重启。
    // 带哈希的 /assets/* 长缓存；index.html 不缓存，保证发布后立即生效。
    await app.register(fastifyStatic, {
      root: path.resolve(config.adminStaticDir),
      wildcard: true,
      index: false,
      cacheControl: false,
      setHeaders(res, file) {
        res.setHeader('cache-control', ASSET_PATH.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache')
      },
    })
    app.setNotFoundHandler((request, reply) => {
      const url = request.url.split('?')[0]!
      // 只有“页面路由”回落到 index.html；缺失的静态资源和接口返回 404，避免把 HTML 当脚本返回。
      if (request.method === 'GET' && !url.startsWith('/v1/') && !url.startsWith('/assets/') && !FILE_EXTENSION.test(url)) {
        return reply.header('cache-control', 'no-cache').sendFile('index.html')
      }
      return reply.status(404).send({ error: { code: 'not_found', message: '不存在' } })
    })
    app.get('/', (_request, reply) => reply.header('cache-control', 'no-cache').sendFile('index.html'))
  }

  async function skillListing(): Promise<Map<string, boolean>> {
    const rows = (await db.query<{ skill_id: string; listed: boolean }>('SELECT skill_id, listed FROM skill_states')).rows
    return new Map(rows.map(row => [row.skill_id, row.listed]))
  }

  return app
}

/** 后台构建产物里带哈希的资源目录（Windows 与 Linux 路径分隔符都匹配）。 */
const ASSET_PATH = /[\\/]assets[\\/]/
/** URL 末段带扩展名，视为静态文件请求而不是页面路由。 */
const FILE_EXTENSION = /\.[a-z0-9]+$/i

function paging(q: Record<string, string>): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 500)
  const offset = Math.max(Number(q.offset ?? 0) || 0, 0)
  return { limit, offset }
}

function displayStatus(row: Record<string, unknown>): string {
  if (row.status === 'active' && row.expires_at && new Date(String(row.expires_at)).getTime() <= Date.now()) return 'expired'
  if (row.status === 'active' && !row.device_bound) return 'unbound'
  return String(row.status)
}

function publicModel(model: ModelRow) {
  return {
    id: model.id, name: model.display_name, kind: model.kind, contextWindow: model.context_window, maxOutputTokens: model.max_output_tokens,
    price: model.kind === 'text'
      ? { inputPerMillionYuan: microToYuan(model.price_input_per_m), outputPerMillionYuan: microToYuan(model.price_output_per_m) }
      : model.kind === 'image' ? { perImageYuan: microToYuan(model.price_per_image) }
        : { perSecondYuanByResolution: Object.fromEntries(Object.entries(model.price_tiers ?? {}).map(([resolution, micro]) => [resolution, microToYuan(Number(micro))])) },
  }
}

function adminModel(model: ModelRow) {
  const yuan = (value: number | null) => value === null ? null : microToYuan(Number(value))
  return {
    ...model,
    price_input_per_m_yuan: yuan(model.price_input_per_m), price_output_per_m_yuan: yuan(model.price_output_per_m),
    price_per_image_yuan: yuan(model.price_per_image), price_per_second_yuan: yuan(model.price_per_second),
    cost_input_per_m_yuan: yuan(model.cost_input_per_m), cost_output_per_m_yuan: yuan(model.cost_output_per_m),
    cost_per_image_yuan: yuan(model.cost_per_image), cost_per_second_yuan: yuan(model.cost_per_second),
    price_tiers_yuan: Object.fromEntries(Object.entries(model.price_tiers ?? {}).map(([resolution, micro]) => [resolution, microToYuan(Number(micro))])),
  }
}

/** 后台表单 → 模型字段。价格以元填写，存为微元；成本价留空表示未知。 */
function modelValues(input: Record<string, unknown>, creating: boolean): Partial<ModelRow> & Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const text = (key: string, max: number) => { if (input[key] !== undefined) out[key] = String(input[key]).trim().slice(0, max) }
  text('display_name', 80)
  text('upstream_model', 120)
  text('usage_guide', 2000)
  if (input.key_slot !== undefined) {
    if (input.key_slot === null || input.key_slot === '') out.key_slot = null
    else if (isKeySlot(input.key_slot)) out.key_slot = input.key_slot
    else throw new HttpError(400, 'invalid_slot', 'Key 槽位只能是 steward / text / image / video，或留空按类型选择')
  }
  if (input.kind !== undefined) {
    if (!['text', 'image', 'video'].includes(String(input.kind))) throw new HttpError(400, 'invalid_kind', '模型类型只能是 text / image / video')
    out.kind = input.kind
  }
  if (input.enabled !== undefined) out.enabled = Boolean(input.enabled)
  for (const key of ['context_window', 'max_output_tokens', 'sort_order']) {
    if (input[key] === undefined) continue
    const value = Number(input[key])
    if (!Number.isInteger(value) || value < 0) throw new HttpError(400, 'invalid_number', `${key} 必须是非负整数`)
    out[key] = value
  }
  for (const key of ['price_input_per_m', 'price_output_per_m', 'price_per_image', 'price_per_second']) {
    const raw = input[`${key}_yuan`]
    if (raw === undefined || raw === '') continue
    const micro = yuanToMicro(raw)
    if (micro < 0) throw new HttpError(400, 'invalid_amount', '价格不能为负')
    out[key] = micro
  }
  for (const key of ['cost_input_per_m', 'cost_output_per_m', 'cost_per_image', 'cost_per_second']) {
    const raw = input[`${key}_yuan`]
    if (raw === undefined) continue
    out[key] = raw === '' || raw === null ? null : yuanToMicro(raw)
  }
  if (input.price_tiers_yuan !== undefined) {
    const raw = input.price_tiers_yuan
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'invalid_tiers', '分辨率分档价应为 { 480P: 元每秒 } 这样的对象')
    const tiers: Record<string, number> = {}
    for (const [resolution, yuan] of Object.entries(raw as Record<string, unknown>)) {
      if (!/^[0-9]{3,4}P$/.test(resolution)) throw new HttpError(400, 'invalid_resolution', '分档的键应为 480P、720P 这样的写法')
      const micro = yuanToMicro(yuan)
      if (micro <= 0) throw new HttpError(400, 'invalid_amount', '分档价必须大于 0')
      tiers[resolution] = micro
    }
    out.price_tiers = tiers
  }
  if (creating) {
    if (!out.display_name) throw new HttpError(400, 'invalid_name', '请填写显示名称')
    if (!out.upstream_model) throw new HttpError(400, 'invalid_upstream', '请填写上游模型名')
    return {
      kind: 'text', enabled: true, context_window: 1_000_000, max_output_tokens: 32_768, sort_order: 0,
      price_input_per_m: 0, price_output_per_m: 0, price_per_image: 0, price_per_second: 0,
      cost_input_per_m: null, cost_output_per_m: null, cost_per_image: null, cost_per_second: null,
      key_slot: null, usage_guide: '', price_tiers: {},
      ...out,
    } as never
  }
  return out as never
}

function upstreamMessage(status: number, text: string): string {
  if (status === 429) return '请求过于频繁，请稍后重试'
  if (status === 400 && /context|token|length/i.test(text)) return '内容超过模型上下文长度，请压缩会话后重试'
  if (status === 400) return '请求参数被模型服务拒绝'
  return '模型服务暂时不可用，请稍后重试'
}
