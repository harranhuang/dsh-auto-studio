/**
 * 橙果AI云端客户端（Host 侧，P2）。
 *
 * 职责：
 *   - 保存登录会话（刷新令牌）在 DSH 凭据存储里，不写项目文件、不写日志；
 *   - 定时刷新短期访问令牌，并写入凭据引用 CHENGGUO_ACCESS_TOKEN：模型路由 `chengguo`
 *     通过 apiKeyEnv 读取它，因此每次模型调用都带当前用户自己的令牌，令牌轮换无需重启；
 *   - 心跳拉取 /v1/client/me：账户、卡密授权、余额、网关模式；
 *   - 判定是否锁定：未登录、无有效卡、连不上云端都锁定（不设离线宽限）；
 *   - 按网关模式切换模型路由与「模型设置」页：customer 账户才出现供应商设置。
 *
 * 设备标识：机器信息的 SHA-256（不含任何硬件明文），首次生成后保存在 $DSH_HOME。
 */
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { hostname, platform, userInfo } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { CLOUD_CONTRACT } from '../product.js'

const SESSION_RECORD = 'ent-bundle/chengguo-session'
const ACCESS_REF = 'CHENGGUO_ACCESS_TOKEN'
const REFRESH_MARGIN_MS = 2 * 60 * 1000
const HEARTBEAT_MS = 60 * 1000
const REQUEST_TIMEOUT_MS = 15 * 1000
/** 云端技能执行一次可能生成数分钟，所以不在一条长连接里等：提交任务后用短请求轮询。 */
const SKILL_POLL_MS = 3 * 1000
/** 轮询总时长：云端对上游的等待上限是 280 秒，这里留出余量。 */
const SKILL_JOB_MAX_MS = 6 * 60 * 1000
/** 轮询时连续连不上云端的容忍次数；任何一次成功都会清零。 */
const SKILL_POLL_MAX_UNREACHABLE = 20
/** 成片下载（P5）：云端代为取回后流式交给客户端，几十 MB 的文件在慢线路上也要给足时间。 */
const VIDEO_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000

/** 云端地址：发行版固定为产品域名；开发时可用 CHENGGUO_CLOUD_BASE_URL 指向本机。 */
export function cloudBaseUrl() {
  return (process.env.CHENGGUO_CLOUD_BASE_URL || CLOUD_CONTRACT.baseUrl).replace(/\/+$/, '')
}

function dshHome() {
  return process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
}

let cachedDevice
/** 设备标识：首次生成并持久化；重装系统或更换主板后会变成新设备（需管理员解绑）。 */
export async function deviceInfo(appVersion) {
  if (!cachedDevice) {
    const file = path.join(dshHome(), 'chengguo-device.json')
    let stored
    try { stored = JSON.parse(await readFile(file, 'utf8')) } catch { stored = undefined }
    if (!stored?.fingerprint) {
      const seed = [hostname(), platform(), safeUser(), randomUUID()].join('|')
      stored = { fingerprint: createHash('sha256').update(seed).digest('base64url'), createdAt: new Date().toISOString() }
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, JSON.stringify(stored, null, 2), { mode: 0o600 })
    }
    cachedDevice = { fingerprint: stored.fingerprint, name: hostname().slice(0, 80), platform: platform() }
  }
  return { ...cachedDevice, appVersion }
}

function safeUser() {
  try { return userInfo().username } catch { return '' }
}

export class CloudError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * 每个 Host 一个实例。状态变化通过 onChange 通知（工作台据此刷新锁屏）。
 */
export class CloudClient {
  constructor(ctx, { appVersion }) {
    this.ctx = ctx
    this.appVersion = appVersion
    this.state = { phase: 'starting', account: null, entitlement: null, balance: null, gatewayMode: 'managed', rechargeUrl: '', error: null, checkedAt: null }
    this.listeners = new Set()
    this.timer = undefined
    this.refreshing = undefined
    this.accessExpiresAt = 0
    /** 技能任务的轮询间隔（毫秒）；检查脚本里会调小。 */
    this.skillPollMs = SKILL_POLL_MS
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }

  /** 工作台显示与锁定判断所需的公开状态（不含任何令牌）。 */
  snapshot() {
    const s = this.state
    const locked = s.phase !== 'ready' || !s.entitlement?.active
    return {
      baseUrl: cloudBaseUrl(),
      phase: s.phase,
      locked,
      lockReason: lockReason(s),
      account: s.account,
      entitlement: s.entitlement,
      balance: s.balance,
      gatewayMode: s.gatewayMode,
      rechargeUrl: s.rechargeUrl ?? '',
      error: s.error,
      checkedAt: s.checkedAt,
    }
  }

  async start() {
    const session = await this.readSession()
    if (!session) { this.set({ phase: 'signed-out' }); return }
    await this.refresh().catch(() => {})
    this.schedule()
  }

  stop() { clearTimeout(this.timer) }

  schedule() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.tick() }, HEARTBEAT_MS)
    this.timer.unref?.()
  }

  async tick() {
    try {
      if (!(await this.readSession())) return
      if (Date.now() > this.accessExpiresAt - REFRESH_MARGIN_MS) await this.refresh()
      else await this.loadMe()
    } catch { /* 状态已在 set 中记录 */ } finally { this.schedule() }
  }

  /* ------------------------------------------------------------ 账户 */

  async register({ username, password, passwordConfirm }) {
    const tokens = await this.request('POST', '/v1/client/register', { username, password, passwordConfirm, device: await deviceInfo(this.appVersion) })
    await this.adopt(tokens)
  }

  async login({ username, password }) {
    const tokens = await this.request('POST', '/v1/client/login', { username, password, device: await deviceInfo(this.appVersion) })
    await this.adopt(tokens)
  }

  async logout() {
    const access = await this.accessToken()
    if (access) await this.request('POST', '/v1/client/logout', {}, access).catch(() => {})
    await this.clearSession()
    this.set({ phase: 'signed-out', account: null, entitlement: null, balance: null, gatewayMode: 'managed', error: null })
    await this.applyGatewayMode('managed')
  }

  async activate(code) {
    const access = await this.requireAccess()
    const result = await this.request('POST', '/v1/client/activate', { code }, access)
    await this.loadMe()
    return result.entitlement
  }

  /** 兑换算力码：成功后立刻刷新账户状态（余额、充值链接），返回云端的兑换结果。 */
  async redeem(code) {
    const access = await this.requireAccess()
    const result = await this.request('POST', '/v1/client/redeem', { code }, access)
    await this.loadMe().catch(() => {})
    return result
  }

  async changePassword(body) {
    await this.request('POST', '/v1/client/password', body, await this.requireAccess())
  }

  async ledger() {
    return this.request('GET', '/v1/client/ledger', undefined, await this.requireAccess())
  }

  /**
   * 云端技能执行：只提交任务说明与项目上下文，返回生成结果（text、model、usage、chargedYuan）。
   * 技能正文只在云端参与模型调用，不会出现在这里的返回值里，也就不会进入本地会话记录。
   */
  async runSkill(task) {
    try {
      return await this.runSkillJob(task)
    } finally {
      // 云端的预扣、结算或退款都已完成：立刻刷新余额，右栏不必等下一次 60 秒心跳（刷新失败不影响技能结果）。
      this.refreshBalance()
    }
  }

  runSkillJob({ skillId, stage, instruction, context }) {
    return this.runJob('/v1/client/skills/jobs', { skillId, stage, instruction, context })
  }

  /**
   * 云端文生图（P4）：返回 { image（base64）, mime, model, chargedYuan }。提示词只发给云端，由云端转给上游。
   * 与技能同样走“提交任务加短请求轮询”，结束后立即刷新余额。
   */
  async runImage({ prompt, size }) {
    try {
      // 结果里带着 base64 图片（约 2–3 MB），在慢线路上 15 秒收不完：图像任务的单次请求放宽到 120 秒。
      return await this.runJob('/v1/client/images/jobs', { prompt, ...(size ? { size } : {}) }, { pollTimeoutMs: 120_000 })
    } finally {
      this.refreshBalance()
    }
  }

  /** 网关模型目录（P4.5）：云端列出可用的文本、图像与视频模型、价格和用法说明，管家据此选模型。 */
  async gatewayModels() {
    return this.request('GET', '/v1/client/gateway/models', undefined, await this.requireAccess())
  }

  /**
   * 通用网关调用（P4.5）：管家选定模型后提交，云端按模型类型转发并计费。
   * 返回 { kind: 'image', image, mime, model, chargedYuan } 或 { kind: 'text', text, model, chargedYuan }。
   */
  async runGateway({ model, prompt, system, context, size }) {
    try {
      return await this.runJob('/v1/client/gateway/jobs', { model, prompt, ...(system ? { system } : {}), ...(context ? { context } : {}), ...(size ? { size } : {}) }, { pollTimeoutMs: 120_000 })
    } finally {
      this.refreshBalance()
    }
  }

  /**
   * 视频任务（P5）：提交后云端落库并在后台生成，这里只提交、查询和取回成片。
   * 同一个 idempotencyKey 重复提交返回原任务、不再扣费，所以网络中断后可以安全补提交。
   */
  async submitVideo({ model, prompt, duration, resolution, ratio, idempotencyKey }) {
    try {
      return await this.request('POST', '/v1/client/video/tasks', { model, prompt, duration, resolution, ratio, idempotencyKey }, await this.requireAccess(), 60_000)
    } finally {
      this.refreshBalance()
    }
  }

  async videoTask(taskId) {
    const view = await this.request('GET', `/v1/client/video/tasks/${encodeURIComponent(taskId)}`, undefined, await this.requireAccess())
    // 任务结束时云端已经结算或退款：立刻刷新余额。
    if (view?.status === 'succeeded' || view?.status === 'failed') this.refreshBalance()
    return view
  }

  async videoTasks() {
    return this.request('GET', '/v1/client/video/tasks', undefined, await this.requireAccess())
  }

  /** 取回成片并流式写到 dest（先写 .part 再改名，中断不留半个文件）。云端代为下载，这里看不到上游地址和 Key。 */
  async downloadVideo(taskId, dest) {
    const access = await this.requireAccess()
    let response
    try {
      response = await fetch(`${cloudBaseUrl()}/v1/client/video/tasks/${encodeURIComponent(taskId)}/content`, {
        headers: { authorization: `Bearer ${access}`, 'x-chengguo-app-version': this.appVersion },
        signal: AbortSignal.timeout(VIDEO_DOWNLOAD_TIMEOUT_MS),
      })
    } catch {
      throw new CloudError(0, 'unreachable', '无法连接橙果AI云端，请检查网络')
    }
    if (!response.ok) {
      const json = await response.json().catch(() => ({}))
      throw new CloudError(response.status, json?.error?.code ?? 'error', json?.error?.message ?? `云端返回 ${response.status}`)
    }
    if (!response.body) throw new CloudError(502, 'invalid_response', '云端没有返回成片内容')
    await mkdir(path.dirname(dest), { recursive: true })
    const part = `${dest}.part`
    try {
      await pipeline(Readable.fromWeb(response.body), createWriteStream(part))
      await rename(part, dest)
    } catch (error) {
      await rm(part, { force: true }).catch(() => {})
      throw error instanceof CloudError ? error : new CloudError(0, 'unreachable', '取回成片时连接中断，请稍后重试')
    }
  }

  /** 后台刷新余额：失败不影响调用结果，下一次心跳会再核对。 */
  refreshBalance() {
    void this.request('GET', '/v1/client/me', undefined, this.access).then(me => { if (me?.balance) this.set({ balance: me.balance }) }, () => {})
  }

  /** 提交任务并轮询到结束：技能与图像共用。base 是任务接口路径（不含任务号）。 */
  async runJob(base, payload, { pollTimeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    const { jobId } = await this.request('POST', base, payload, await this.requireAccess())
    if (!jobId) throw new CloudError(502, 'invalid_response', '云端没有返回任务号')
    // 云端在后台跑完并结算；这里用短请求轮询。链路上任何一跳的空闲超时或断连，都不会再让已经付费的结果丢掉。
    const deadline = Date.now() + SKILL_JOB_MAX_MS
    let unreachable = 0
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, this.skillPollMs))
      let job
      try {
        job = await this.request('GET', `${base}/${encodeURIComponent(jobId)}`, undefined, await this.requireAccess(), pollTimeoutMs)
        unreachable = 0
      } catch (error) {
        if (error instanceof CloudError && error.code === 'unreachable' && ++unreachable <= SKILL_POLL_MAX_UNREACHABLE) continue
        throw error
      }
      if (job?.status === 'done' && job.result) return job.result
      if (job?.status === 'failed') throw new CloudError(Number(job.error?.status) || 502, job.error?.code ?? 'error', job.error?.message ?? '云端返回错误')
    }
    throw new CloudError(504, 'timeout', '等待云端结果超时，请稍后重试')
  }

  async skills() {
    return this.request('GET', '/v1/client/skills', undefined, await this.requireAccess())
  }

  /* ------------------------------------------------------------ 令牌 */

  async adopt(tokens) {
    await this.writeSession({ refreshToken: tokens.refreshToken })
    await this.storeAccess(tokens)
    await this.loadMe()
    this.schedule()
  }

  async refresh() {
    if (this.refreshing) return this.refreshing
    this.refreshing = (async () => {
      const session = await this.readSession()
      if (!session) { this.set({ phase: 'signed-out' }); return }
      try {
        const tokens = await this.request('POST', '/v1/client/refresh', { refreshToken: session.refreshToken, device: { appVersion: this.appVersion } })
        await this.writeSession({ refreshToken: tokens.refreshToken })
        await this.storeAccess(tokens)
        await this.loadMe()
      } catch (error) {
        if (error instanceof CloudError && (error.status === 401 || error.status === 403)) {
          await this.clearSession()
          this.set({ phase: 'signed-out', account: null, entitlement: null, balance: null, error: error.message })
          return
        }
        // 网络不通：锁定为“云端未连接”（不设离线宽限），恢复后下一次心跳自动解锁。
        if (error instanceof CloudError && error.code === 'unreachable') this.set({ phase: 'offline', error: error.message })
        throw error
      }
    })().finally(() => { this.refreshing = undefined })
    return this.refreshing
  }

  async storeAccess(tokens) {
    this.accessExpiresAt = Date.parse(tokens.accessExpiresAt) || Date.now() + 10 * 60 * 1000
    const credentials = this.ctx.get('credentials')
    if (credentials) await credentials.set(ACCESS_REF, tokens.accessToken)
    this.access = tokens.accessToken
  }

  async accessToken() {
    if (this.access && Date.now() < this.accessExpiresAt - REFRESH_MARGIN_MS) return this.access
    if (!(await this.readSession())) return undefined
    await this.refresh().catch(() => {})
    return this.access
  }

  async requireAccess() {
    const token = await this.accessToken()
    if (!token) throw new CloudError(401, 'unauthorized', '请先登录')
    return token
  }

  async loadMe() {
    try {
      const access = this.access ?? await this.requireAccess()
      const me = await this.request('GET', '/v1/client/me', undefined, access)
      this.set({ phase: 'ready', account: me.account, entitlement: me.entitlement, balance: me.balance, gatewayMode: me.gatewayMode, rechargeUrl: me.rechargeUrl ?? '', error: null })
      await this.applyGatewayMode(me.gatewayMode)
    } catch (error) {
      if (error instanceof CloudError && error.status === 401) { await this.refresh(); return }
      this.set({ phase: error instanceof CloudError && error.code === 'unreachable' ? 'offline' : this.state.phase === 'ready' ? 'offline' : 'error', error: error.message })
      throw error
    }
  }

  /* ------------------------------------------------------------ 网关模式 */

  /**
   * 托管：默认模型 = chengguo 路由，「模型设置」页关闭。
   * 企业自有：打开「模型设置」页，用户在其中添加自己的供应商并在对话里选择模型；
   * 切回托管时页面立即关闭，默认模型恢复为 chengguo。
   */
  async applyGatewayMode(mode) {
    if (this.appliedMode === mode) return
    this.appliedMode = mode
    const manager = this.ctx.get('pluginManager')
    try {
      for (const id of CUSTOMER_GATEWAY_ROWS) {
        const row = (await manager?.listPlugins?.())?.find(item => item.patchId === id)
        if (row && row.enabled !== (mode === 'customer')) await manager.setPluginEnabled(row.entryId, mode === 'customer')
      }
      if (mode === 'managed') {
        const defaults = this.ctx.get('agentDefaultModel')
        const current = defaults?.currentSelection?.()
        if (current && current.provider !== CLOUD_CONTRACT.route) {
          await defaults.saveSelection({ provider: CLOUD_CONTRACT.route, model: CLOUD_CONTRACT.textModel })
        }
      }
    } catch (error) {
      this.appliedMode = undefined
      this.ctx.logger?.warn?.(`[ent-bundle] gateway mode ${mode} not applied: ${error?.message ?? error}`)
    }
  }

  /* ------------------------------------------------------------ 存储与网络 */

  async readSession() {
    const record = await this.ctx.get('credentials')?.readRecord?.(SESSION_RECORD)
    const payload = record?.payload
    return payload?.refreshToken ? payload : undefined
  }

  async writeSession(payload) {
    const credentials = this.ctx.get('credentials')
    if (!credentials?.modifyRecord) throw new Error('credential store unavailable')
    await credentials.modifyRecord(SESSION_RECORD, async () => ({ kind: 'grant', payload: { version: 1, ...payload } }))
  }

  async clearSession() {
    const credentials = this.ctx.get('credentials')
    await credentials?.deleteRecord?.(SESSION_RECORD).catch(() => {})
    await credentials?.unset?.(ACCESS_REF).catch(() => {})
    this.access = undefined
    this.accessExpiresAt = 0
  }

  async request(method, pathname, body, accessToken, timeoutMs = REQUEST_TIMEOUT_MS) {
    let response
    try {
      response = await fetch(cloudBaseUrl() + pathname, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          'x-chengguo-app-version': this.appVersion,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      throw new CloudError(0, 'unreachable', '无法连接橙果AI云端，请检查网络')
    }
    const json = await response.json().catch(() => ({}))
    if (!response.ok) throw new CloudError(response.status, json?.error?.code ?? 'error', json?.error?.message ?? `云端返回 ${response.status}`)
    return json
  }

  set(patch) {
    this.state = { ...this.state, ...patch, checkedAt: new Date().toISOString() }
    for (const fn of this.listeners) { try { fn(this.snapshot()) } catch { /* ignore */ } }
  }
}

/**
 * 企业自有网关账户才启用的上游插件行：设置面板外壳、模型设置页、对话框里的模型选择。
 * 托管账户三者都关闭（普通用户看不到 Base URL / Key / 模型设置）。
 */
export const CUSTOMER_GATEWAY_ROWS = ['ui-settings-general', 'ui-settings-models', 'ui-model-selection']

/**
 * 模型请求守卫（在 llm-pi-ai 发出请求前同步执行，抛错即取消本次调用）：
 *   - 锁定（未登录、无有效卡、离线）时拒绝一切模型调用——企业自有网关的调用不经过我们，只能在这里拦；
 *   - 托管账户只允许 chengguo 路由；切回托管后，旧会话里残留的自有供应商也不能再用；
 *   - chengguo 路由附带客户端版本与调用用途，供后台统计（不含任何内容）。
 */
export function guardModelRequest(client, request, headers) {
  const snapshot = client.snapshot()
  if (snapshot.locked) throw new Error(lockMessage(snapshot.lockReason))
  const managedRoute = request.provider === CLOUD_CONTRACT.route
  if (snapshot.gatewayMode !== 'customer' && !managedRoute) {
    throw new Error('当前账户使用橙果AI托管模型，请在新会话中使用「橙果写作模型」')
  }
  if (managedRoute) {
    headers.set('x-chengguo-app-version', client.appVersion)
    if (request.purpose) headers.set('x-chengguo-purpose', String(request.purpose).slice(0, 40))
  }
  return headers
}

function lockMessage(reason) {
  return ({
    starting: '正在连接橙果AI云端，请稍候再试',
    'signed-out': '请先登录橙果AI',
    offline: '连不上橙果AI云端，请检查网络后重试',
    'no-card': '尚未激活卡密',
    expired: '卡密已到期，请续费后继续使用',
    'device-mismatch': '当前卡密绑定在其他设备上，请联系客服解绑',
    'needs-rebind': '卡密已解绑，请在本机重新输入卡密',
    'account-disabled': '该账户已被停用，请联系客服',
  })[reason] ?? '橙果AI未授权'
}

function lockReason(state) {
  if (state.phase === 'starting') return 'starting'
  if (state.phase === 'signed-out') return 'signed-out'
  if (state.phase === 'offline' || state.phase === 'error') return 'offline'
  if (!state.entitlement?.active) return state.entitlement?.reason ?? 'no-card'
  return null
}

