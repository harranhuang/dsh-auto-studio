/**
 * 云端运行配置：全部来自环境变量（服务器上的 /opt/chengguo/.env，不进 Git）。
 *
 * Tokence Key 不在这里：管理员在后台填写，用 SECRET_KEY 加密后存进数据库。
 */
import { createHash } from 'node:crypto'

export interface CloudConfig {
  /** 监听地址。 */
  readonly host: string
  readonly port: number
  /** PostgreSQL 连接串；为空时使用内存数据库（仅测试）。 */
  readonly databaseUrl: string | undefined
  /** 主密钥：派生令牌签名、卡密哈希与上游密钥加密所需的子密钥。 */
  readonly secretKey: string
  /** 管理员用户名与初始密码（首次启动写入，之后在后台修改）。 */
  readonly adminUsername: string
  readonly adminInitialPassword: string | undefined
  /** 管理员后台静态文件目录（构建产物）；不存在时不提供后台页面。 */
  readonly adminStaticDir: string | undefined
  /** 云端技能正文目录（只在服务器上，不进 Git、镜像或客户端包）；为空时云端技能执行不可用。 */
  readonly skillsDir: string | undefined
  /** 访问令牌与刷新令牌有效期（秒）。 */
  readonly accessTokenTtl: number
  readonly refreshTokenTtl: number
  readonly adminTokenTtl: number
  /** 只信任来自这些代理的 X-Forwarded-For。 */
  readonly trustProxy: boolean
}

function integer(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`)
  return value
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CloudConfig {
  const secretKey = env.CHENGGUO_SECRET_KEY ?? ''
  if (secretKey.length < 32) throw new Error('CHENGGUO_SECRET_KEY must be at least 32 characters')
  return {
    host: env.HOST ?? '0.0.0.0',
    port: integer('PORT', 8080),
    databaseUrl: env.DATABASE_URL || undefined,
    secretKey,
    adminUsername: env.CHENGGUO_ADMIN_USERNAME || 'admin',
    adminInitialPassword: env.CHENGGUO_ADMIN_INITIAL_PASSWORD || undefined,
    adminStaticDir: env.CHENGGUO_ADMIN_STATIC_DIR || undefined,
    skillsDir: env.CHENGGUO_SKILLS_DIR || undefined,
    accessTokenTtl: integer('ACCESS_TOKEN_TTL', 15 * 60),
    refreshTokenTtl: integer('REFRESH_TOKEN_TTL', 30 * 24 * 3600),
    adminTokenTtl: integer('ADMIN_TOKEN_TTL', 12 * 3600),
    trustProxy: env.TRUST_PROXY !== 'false',
  }
}

/** 从主密钥派生用途隔离的子密钥（换一个用途就换一把钥匙）。 */
export function deriveKey(secretKey: string, purpose: string): Buffer {
  return createHash('sha256').update(`chengguo:${purpose}:`).update(secretKey).digest()
}
