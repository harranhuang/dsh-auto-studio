/**
 * 管理员（唯一一个）：登录、改密、操作日志与限流。
 */
import type { CloudConfig } from './config.ts'
import type { Database } from './db.ts'
import { HttpError } from './errors.ts'
import { TokenSigner, hashPassword, newId, verifyPassword } from './security.ts'

interface AdminRow { id: string; username: string; password_hash: string; token_version: number }

export class Admins {
  private readonly db: Database
  private readonly config: CloudConfig
  private readonly signer: TokenSigner
  constructor(db: Database, config: CloudConfig, signer: TokenSigner) { this.db = db; this.config = config; this.signer = signer }

  /** 首次启动：库里没有管理员且配置了初始密码时创建。 */
  async ensureAdmin(): Promise<'created' | 'exists' | 'missing-password'> {
    const existing = (await this.db.query('SELECT 1 FROM admins LIMIT 1')).rowCount
    if (existing) return 'exists'
    if (!this.config.adminInitialPassword) return 'missing-password'
    if (this.config.adminInitialPassword.length < 12) throw new Error('CHENGGUO_ADMIN_INITIAL_PASSWORD must be at least 12 characters')
    await this.db.query('INSERT INTO admins (id, username, password_hash) VALUES ($1, $2, $3)', [
      newId('adm'), this.config.adminUsername, await hashPassword(this.config.adminInitialPassword),
    ])
    return 'created'
  }

  async login(username: string, password: string): Promise<{ token: string; expiresAt: string; username: string }> {
    const row = (await this.db.query<AdminRow>('SELECT * FROM admins WHERE username = $1', [String(username ?? '')])).rows[0]
    const ok = row ? await verifyPassword(String(password ?? ''), row.password_hash) : false
    if (!row || !ok) throw new HttpError(401, 'invalid_credentials', '用户名或密码错误')
    const exp = Math.floor(Date.now() / 1000) + this.config.adminTokenTtl
    return { token: await this.signer.sign({ sub: row.id, typ: 'admin', sid: String(row.token_version), exp }), expiresAt: new Date(exp * 1000).toISOString(), username: row.username }
  }

  async authenticate(token: string): Promise<AdminRow> {
    const claims = await this.signer.verify(token, 'admin')
    if (!claims) throw new HttpError(401, 'unauthorized', '请重新登录')
    const row = (await this.db.query<AdminRow>('SELECT * FROM admins WHERE id = $1', [claims.sub])).rows[0]
    if (!row || String(row.token_version) !== claims.sid) throw new HttpError(401, 'unauthorized', '请重新登录')
    return row
  }

  /** 改密后旧令牌全部失效。 */
  async changePassword(adminId: string, oldPassword: string, newPassword: string): Promise<void> {
    const row = (await this.db.query<AdminRow>('SELECT * FROM admins WHERE id = $1', [adminId])).rows[0]
    if (!row || !await verifyPassword(String(oldPassword ?? ''), row.password_hash)) throw new HttpError(400, 'invalid_credentials', '原密码不正确')
    if (String(newPassword ?? '').length < 12) throw new HttpError(400, 'weak_password', '管理员密码至少 12 位')
    await this.db.query('UPDATE admins SET password_hash = $2, token_version = token_version + 1, updated_at = now() WHERE id = $1', [adminId, await hashPassword(newPassword)])
  }
}

export async function audit(db: Database, entry: { actor: string; action: string; target?: string; detail?: unknown; ip?: string }): Promise<void> {
  await db.query('INSERT INTO audit_log (id, actor, action, target, detail, ip) VALUES ($1, $2, $3, $4, $5, $6)', [
    newId('aud'), entry.actor, entry.action, entry.target ?? '',
    typeof entry.detail === 'string' ? entry.detail : JSON.stringify(entry.detail ?? {}), entry.ip ?? '',
  ])
}

/**
 * 失败尝试限流：窗口内同一主体失败次数超过上限即拒绝。只记录失败，成功不计。
 */
export class Attempts {
  private readonly db: Database
  constructor(db: Database) { this.db = db }

  async check(scope: string, subject: string, limit: number, windowMinutes: number): Promise<void> {
    const count = (await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM attempts WHERE scope = $1 AND subject = $2 AND created_at > now() - make_interval(mins => $3::int)`,
      [scope, subject, windowMinutes],
    )).rows[0]!.n
    if (count >= limit) throw new HttpError(429, 'too_many_attempts', '尝试次数过多，请稍后再试')
  }

  async fail(scope: string, subject: string): Promise<void> {
    await this.db.query('INSERT INTO attempts (scope, subject) VALUES ($1, $2)', [scope, subject])
  }

  async prune(): Promise<void> {
    await this.db.query(`DELETE FROM attempts WHERE created_at < now() - interval '1 day'`)
  }
}
