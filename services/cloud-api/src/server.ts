/**
 * 进程入口：读取配置、打开数据库并迁移、确保管理员存在、写入默认模型、启动 HTTP、定时清理。
 */
import { readFileSync } from 'node:fs'

import { buildApp } from './app.ts'
import { Billing } from './billing.ts'
import { loadConfig } from './config.ts'
import { openDatabase } from './db.ts'
import { Admins, Attempts } from './admin.ts'
import { Catalog } from './catalog.ts'
import { Upstream } from './proxy.ts'
import { advanceAllVideoTasks, failInterruptedVideoTasks } from './video-tasks.ts'
import { TokenSigner } from './security.ts'

const config = loadConfig()
const db = await openDatabase(config.databaseUrl)
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string

const adminState = await new Admins(db, config, new TokenSigner(config.secretKey)).ensureAdmin()
if (adminState === 'missing-password') console.warn('[cloud-api] no admin yet: set CHENGGUO_ADMIN_INITIAL_PASSWORD and restart')

// 首次部署写入默认文本模型（价格为 0，等待管理员在后台定价并上架）。
await db.query(
  `INSERT INTO models (id, display_name, kind, upstream_model, enabled, context_window, max_output_tokens)
   VALUES ('gemini-3.8-flash', '橙果写作模型', 'text', 'gemini-3.8-flash', false, 1000000, 32768)
   ON CONFLICT (id) DO NOTHING`,
)

// P4.5：管家模型（工作台默认对话模型）使用管家 Key 槽位；同样价格为 0 并默认下架，由管理员定价并上架。
await db.query(
  `INSERT INTO models (id, display_name, kind, upstream_model, enabled, context_window, max_output_tokens, key_slot)
   VALUES ('deepseek-v4.1-flash-1017', '橙果管家模型', 'text', 'deepseek-v4.1-flash-1017', false, 1000000, 32768, 'steward')
   ON CONFLICT (id) DO NOTHING`,
)

const app = await buildApp({ db, config, version })
const billing = new Billing(db)
const attempts = new Attempts(db)
const catalog = new Catalog(db, new Upstream(db, config.secretKey), fetch)
const released = await billing.releaseStale(0)
if (released) app.log.warn({ released }, 'released stale holds left by a previous process')
// 提交到一半就退出的视频任务拿不到上游任务号，预扣已由上一行退回，这里把任务标为失败。
await failInterruptedVideoTasks(db, 0)

const timer = setInterval(() => {
  billing.releaseStale(30).catch(error => app.log.error({ err: error }, 'releaseStale failed'))
  failInterruptedVideoTasks(db, 30).catch(error => app.log.error({ err: error }, 'failInterruptedVideoTasks failed'))
  attempts.prune().catch(error => app.log.error({ err: error }, 'prune failed'))
}, 10 * 60 * 1000)
timer.unref()

// 每小时同步一次上游模型目录（失败只记日志；也可在后台手动触发）。
const catalogTimer = setInterval(() => {
  catalog.sync().catch(error => app.log.warn({ err: error }, 'catalog sync failed'))
}, 60 * 60 * 1000)
catalogTimer.unref()

// P5：每 10 秒推进一次未结束的视频任务（进程重启后从库里接着查）。
const videoDeps = { db, billing, upstream: new Upstream(db, config.secretKey), fetch, warn: (message: string) => app.log.warn(message) }
let advancingVideos = false
const videoTimer = setInterval(() => {
  if (advancingVideos) return
  advancingVideos = true
  advanceAllVideoTasks(videoDeps).catch(error => app.log.warn({ err: error }, 'video advance failed')).finally(() => { advancingVideos = false })
}, 10_000)
videoTimer.unref()

await app.listen({ host: config.host, port: config.port })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    clearInterval(timer)
    await app.close()
    await db.close()
    process.exit(0)
  })
}
