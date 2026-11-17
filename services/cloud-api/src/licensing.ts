/**
 * 账户、设备、会话与卡密授权（业务规则见 README 3.1.1）。
 *
 * - 注册只要用户名 + 密码；余额属于账户；
 * - 卡密一卡一机：激活时绑定账户与设备，换机必须管理员解绑；
 * - 续费覆盖：激活新卡时旧的有效卡作废，新卡从此刻起计时；
 * - 到期即停，不设宽限。
 */
import type { CloudConfig } from './config.ts'
import type { Database, Queryable } from './db.ts'
import { HttpError } from './errors.ts'
import {
  TokenSigner,
  cardHint,
  hashCardCode,
  hashOpaque,
  hashPassword,
  newCardCode,
  newId,
  newOpaqueToken,
  normalizeCardCode,
  SecretBox,
  verifyPassword,
} from './security.ts'

export const CARD_TYPES = Object.freeze({
  day: { label: '日卡', seconds: 24 * 3600 },
  day3: { label: '3日卡', seconds: 72 * 3600 },
  month: { label: '月卡', seconds: 30 * 24 * 3600 },
  year: { label: '年卡', seconds: 365 * 24 * 3600 },
} as const)
export type CardType = keyof typeof CARD_TYPES

const USERNAME_RE = /^[\p{L}\p{N}_.-]{3,32}$/u

export interface AccountRow {
  id: string
  username: string
  password_hash: string
  balance: number
  gateway_mode: 'managed' | 'customer'
  status: 'active' | 'disabled'
  created_at: string
}

export interface CardRow {
  id: string
  card_type: CardType
  status: string
  account_id: string | null
  device_fingerprint: string | null
  device_id: string | null
  activated_at: string | null
  expires_at: string | null
  code_hint: string
}

export interface DeviceInput {
  /** 客户端上报的机器标识（客户端已做哈希，不含任何硬件明文）。 */
  fingerprint: string
  name?: string
  platform?: string
  appVersion?: string
}

export interface SessionTokens {
  accessToken: string
  accessExpiresAt: string
  refreshToken: string
}

export interface Entitlement {
  /** 当前是否可用。 */
  active: boolean
  /** 不可用的原因。needs-rebind：管理员已解绑，需要在本机重新输入卡密。 */
  reason?: 'no-card' | 'expired' | 'device-mismatch' | 'needs-rebind' | 'account-disabled'
  card?: { type: CardType; label: string; hint: string; activatedAt: string; expiresAt: string }
}

export class Licensing {
  readonly signer: TokenSigner
  private readonly cardBox: SecretBox

  private readonly db: Database
  private readonly config: CloudConfig

  constructor(db: Database, config: CloudConfig) {
    this.db = db
    this.config = config
    this.signer = new TokenSigner(config.secretKey)
    this.cardBox = new SecretBox(config.secretKey, 'card-code')
  }

  /* ---------------------------------------------------------------- 账户 */

  async register(input: { username: string; password: string; passwordConfirm: string; device: DeviceInput }): Promise<SessionTokens> {
    const username = String(input.username ?? '').trim()
    if (!USERNAME_RE.test(username)) throw new HttpError(400, 'invalid_username', '用户名需 3–32 位，可用中英文、数字、下划线、点和短横线')
    validatePassword(input.password)
    if (input.password !== input.passwordConfirm) throw new HttpError(400, 'password_mismatch', '两次输入的密码不一致')
    const passwordHash = await hashPassword(input.password)
    const id = newId('acc')
    try {
      await this.db.query('INSERT INTO accounts (id, username, password_hash) VALUES ($1, $2, $3)', [id, username, passwordHash])
    } catch (error) {
      if (isUniqueViolation(error)) throw new HttpError(409, 'username_taken', '该用户名已被注册')
      throw error
    }
    return this.openSession(id, input.device)
  }

  async login(input: { username: string; password: string; device: DeviceInput }): Promise<SessionTokens> {
    const row = (await this.db.query<AccountRow>('SELECT * FROM accounts WHERE lower(username) = lower($1)', [String(input.username ?? '').trim()])).rows[0]
    // 用户不存在时也做一次哈希，避免通过响应时间探测用户名。
    const ok = row ? await verifyPassword(String(input.password ?? ''), row.password_hash) : await verifyPassword('x', DUMMY_HASH)
    if (!row || !ok) throw new HttpError(401, 'invalid_credentials', '用户名或密码错误')
    if (row.status !== 'active') throw new HttpError(403, 'account_disabled', '该账户已被停用，请联系客服')
    return this.openSession(row.id, input.device)
  }

  async changePassword(accountId: string, input: { oldPassword: string; newPassword: string; newPasswordConfirm: string }): Promise<void> {
    const row = await this.account(accountId)
    if (!await verifyPassword(String(input.oldPassword ?? ''), row.password_hash)) throw new HttpError(400, 'invalid_credentials', '原密码不正确')
    validatePassword(input.newPassword)
    if (input.newPassword !== input.newPasswordConfirm) throw new HttpError(400, 'password_mismatch', '两次输入的新密码不一致')
    await this.db.query('UPDATE accounts SET password_hash = $2 WHERE id = $1', [accountId, await hashPassword(input.newPassword)])
  }

  async account(accountId: string): Promise<AccountRow> {
    const row = (await this.db.query<AccountRow>('SELECT * FROM accounts WHERE id = $1', [accountId])).rows[0]
    if (!row) throw new HttpError(401, 'unauthorized', '登录已失效，请重新登录')
    return row
  }

  /* ---------------------------------------------------------------- 会话 */

  private async openSession(accountId: string, device: DeviceInput): Promise<SessionTokens> {
    const deviceId = await this.upsertDevice(accountId, device)
    const refreshToken = newOpaqueToken()
    const sessionId = newId('ses')
    const expires = new Date(Date.now() + this.config.refreshTokenTtl * 1000)
    await this.db.query(
      'INSERT INTO sessions (id, account_id, device_id, refresh_hash, expires_at) VALUES ($1, $2, $3, $4, $5)',
      [sessionId, accountId, deviceId, hashOpaque(this.config.secretKey, refreshToken), expires],
    )
    await this.db.query('UPDATE accounts SET last_seen_at = now() WHERE id = $1', [accountId])
    return { ...await this.accessFor(accountId, sessionId), refreshToken }
  }

  /** 刷新令牌轮换：旧的立即失效。 */
  async refresh(refreshToken: string, device?: Partial<DeviceInput>): Promise<SessionTokens> {
    const hash = hashOpaque(this.config.secretKey, String(refreshToken ?? ''))
    return this.db.tx(async (tx) => {
      const session = (await tx.query<{ id: string; account_id: string; device_id: string; expires_at: string; revoked_at: string | null }>(
        'SELECT * FROM sessions WHERE refresh_hash = $1 FOR UPDATE', [hash],
      )).rows[0]
      if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) {
        throw new HttpError(401, 'unauthorized', '登录已失效，请重新登录')
      }
      const account = (await tx.query<AccountRow>('SELECT * FROM accounts WHERE id = $1', [session.account_id])).rows[0]
      if (!account || account.status !== 'active') throw new HttpError(403, 'account_disabled', '该账户已被停用，请联系客服')
      const next = newOpaqueToken()
      await tx.query('UPDATE sessions SET refresh_hash = $2, expires_at = $3 WHERE id = $1', [
        session.id, hashOpaque(this.config.secretKey, next), new Date(Date.now() + this.config.refreshTokenTtl * 1000),
      ])
      await tx.query('UPDATE accounts SET last_seen_at = now() WHERE id = $1', [account.id])
      await tx.query(
        'UPDATE devices SET last_seen_at = now(), app_version = COALESCE(NULLIF($2, \'\'), app_version) WHERE id = $1',
        [session.device_id, String(device?.appVersion ?? '').slice(0, 40)],
      )
      return { ...await this.accessFor(account.id, session.id), refreshToken: next }
    })
  }

  async logout(sessionId: string): Promise<void> {
    await this.db.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [sessionId])
  }

  private async accessFor(accountId: string, sessionId: string): Promise<Omit<SessionTokens, 'refreshToken'>> {
    const exp = Math.floor(Date.now() / 1000) + this.config.accessTokenTtl
    return { accessToken: await this.signer.sign({ sub: accountId, typ: 'access', sid: sessionId, exp }), accessExpiresAt: new Date(exp * 1000).toISOString() }
  }

  /** 校验访问令牌；会话被撤销（登出、停用、解绑）立即失效。 */
  async authenticate(token: string): Promise<{ account: AccountRow; sessionId: string; deviceId: string; fingerprint: string }> {
    const claims = await this.signer.verify(token, 'access')
    if (!claims) throw new HttpError(401, 'unauthorized', '登录已失效，请重新登录')
    const row = (await this.db.query<AccountRow & { session_revoked: string | null; device_id: string; fingerprint: string }>(
      `SELECT a.*, s.revoked_at AS session_revoked, s.device_id, d.fingerprint
         FROM sessions s JOIN accounts a ON a.id = s.account_id JOIN devices d ON d.id = s.device_id
        WHERE s.id = $1 AND s.account_id = $2`,
      [claims.sid, claims.sub],
    )).rows[0]
    if (!row || row.session_revoked) throw new HttpError(401, 'unauthorized', '登录已失效，请重新登录')
    if (row.status !== 'active') throw new HttpError(403, 'account_disabled', '该账户已被停用，请联系客服')
    return { account: row, sessionId: claims.sid, deviceId: row.device_id, fingerprint: row.fingerprint }
  }

  private async upsertDevice(accountId: string, device: DeviceInput): Promise<string> {
    const fingerprint = validFingerprint(device?.fingerprint)
    const id = newId('dev')
    const row = (await this.db.query<{ id: string }>(
      `INSERT INTO devices (id, account_id, fingerprint, name, platform, app_version) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (account_id, fingerprint) DO UPDATE SET last_seen_at = now(), name = EXCLUDED.name,
         platform = EXCLUDED.platform, app_version = EXCLUDED.app_version
       RETURNING id`,
      [id, accountId, fingerprint, clip(device.name, 80), clip(device.platform, 40), clip(device.appVersion, 40)],
    )).rows[0]!
    return row.id
  }

  /* ---------------------------------------------------------------- 卡密 */

  async generateCards(input: { cardType: CardType; quantity: number; note?: string }): Promise<{ batchId: string; codes: string[] }> {
    const type = CARD_TYPES[input.cardType]
    if (!type) throw new HttpError(400, 'invalid_card_type', '未知的卡密类型')
    const quantity = Math.floor(Number(input.quantity))
    if (!(quantity >= 1 && quantity <= 1000)) throw new HttpError(400, 'invalid_quantity', '每批 1–1000 张')
    const batchId = newId('bat')
    const codes: string[] = []
    await this.db.tx(async (tx) => {
      await tx.query('INSERT INTO card_batches (id, card_type, quantity, note) VALUES ($1, $2, $3, $4)', [batchId, input.cardType, quantity, clip(input.note, 200)])
      for (let index = 0; index < quantity; index++) {
        const code = newCardCode()
        codes.push(code)
        await tx.query(
          `INSERT INTO cards (id, batch_id, code_hash, code_hint, code_enc, card_type, duration_seconds, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [newId('card'), batchId, hashCardCode(this.config.secretKey, code), cardHint(code), this.cardBox.seal(code), input.cardType, type.seconds, clip(input.note, 200)],
        )
      }
    })
    return { batchId, codes }
  }

  /** 管理员导出某张未使用的卡（明文只解密给管理员）。 */
  async revealCard(cardId: string): Promise<string> {
    const row = (await this.db.query<{ code_enc: string }>('SELECT code_enc FROM cards WHERE id = $1', [cardId])).rows[0]
    if (!row) throw new HttpError(404, 'not_found', '卡密不存在')
    return this.cardBox.open(row.code_enc)
  }

  /**
   * 激活卡密：绑定当前账户与当前设备。
   * - 已被其他账户或其他设备激活：拒绝（不能自助换机）；
   * - 本账户本设备重复输入同一张有效卡：幂等返回；
   * - 本账户已有有效卡：旧卡作废（superseded），新卡从现在起计时。
   */
  async activate(auth: { account: AccountRow; deviceId: string; fingerprint: string }, rawCode: string): Promise<Entitlement> {
    const code = normalizeCardCode(rawCode)
    if (!code) throw new HttpError(400, 'invalid_card', '卡密格式不正确')
    return this.db.tx(async (tx) => {
      const card = (await tx.query<CardRow & { duration_seconds: number }>(
        'SELECT * FROM cards WHERE code_hash = $1 FOR UPDATE', [hashCardCode(this.config.secretKey, code)],
      )).rows[0]
      if (!card) throw new HttpError(404, 'invalid_card', '卡密不存在，请检查后重新输入')
      if (card.status === 'disabled') throw new HttpError(403, 'card_disabled', '该卡密已被停用，请联系客服')
      if (card.status === 'revoked') throw new HttpError(403, 'card_revoked', '该卡密已被撤销，请联系客服')
      if (card.status === 'superseded') throw new HttpError(409, 'card_superseded', '该卡密已被续费覆盖，不能再次使用')
      if (card.status === 'active') {
        if (card.account_id !== auth.account.id) throw new HttpError(409, 'card_bound_elsewhere', '该卡密已被其他账户激活')
        if (new Date(card.expires_at!).getTime() <= Date.now()) throw new HttpError(403, 'card_expired', '该卡密已到期')
        if (card.device_fingerprint === null) {
          // 管理员解绑后的换机：绑定到当前设备，到期时间不变。
          await tx.query('UPDATE cards SET device_fingerprint = $2, device_id = $3, updated_at = now() WHERE id = $1', [card.id, auth.fingerprint, auth.deviceId])
        } else if (card.device_fingerprint !== auth.fingerprint) {
          throw new HttpError(409, 'card_bound_elsewhere', '该卡密已在其他设备上激活；如需换机，请联系客服解绑')
        }
        return this.entitlementIn(tx, auth.account, auth.fingerprint)
      }
      // 续费覆盖：本账户其他有效卡全部作废。
      await tx.query(
        `UPDATE cards SET status = 'superseded', updated_at = now()
          WHERE account_id = $1 AND status = 'active' AND id <> $2`,
        [auth.account.id, card.id],
      )
      await tx.query(
        `UPDATE cards SET status = 'active', account_id = $2, device_fingerprint = $3, device_id = $4,
                activated_at = now(), expires_at = now() + make_interval(secs => $5::double precision), updated_at = now()
          WHERE id = $1`,
        [card.id, auth.account.id, auth.fingerprint, auth.deviceId, card.duration_seconds],
      )
      return this.entitlementIn(tx, auth.account, auth.fingerprint)
    })
  }

  async entitlement(account: AccountRow, fingerprint: string): Promise<Entitlement> {
    return this.entitlementIn(this.db, account, fingerprint)
  }

  /** 当前授权：账户最新的有效卡；卡必须绑定在这台设备上且未到期。 */
  private async entitlementIn(q: Queryable, account: AccountRow, fingerprint: string): Promise<Entitlement> {
    if (account.status !== 'active') return { active: false, reason: 'account-disabled' }
    const card = (await q.query<CardRow>(
      `SELECT * FROM cards WHERE account_id = $1 AND status = 'active' ORDER BY activated_at DESC LIMIT 1`, [account.id],
    )).rows[0]
    if (!card) return { active: false, reason: 'no-card' }
    const info = {
      type: card.card_type,
      label: CARD_TYPES[card.card_type].label,
      hint: card.code_hint,
      activatedAt: new Date(card.activated_at!).toISOString(),
      expiresAt: new Date(card.expires_at!).toISOString(),
    }
    if (card.device_fingerprint === null) return { active: false, reason: 'needs-rebind', card: info }
    if (card.device_fingerprint !== fingerprint) return { active: false, reason: 'device-mismatch', card: info }
    if (new Date(card.expires_at!).getTime() <= Date.now()) return { active: false, reason: 'expired', card: info }
    return { active: true, card: info }
  }

  /** 要求当前设备有有效授权，否则抛 402/403。 */
  async requireEntitlement(auth: { account: AccountRow; fingerprint: string }): Promise<Entitlement> {
    const ent = await this.entitlement(auth.account, auth.fingerprint)
    if (ent.active) return ent
    const messages = {
      'no-card': '尚未激活卡密',
      expired: '卡密已到期，请续费后继续使用',
      'device-mismatch': '当前卡密绑定在其他设备上；如需换机，请联系客服解绑',
      'needs-rebind': '卡密已解绑，请在本机重新输入卡密完成绑定',
      'account-disabled': '该账户已被停用，请联系客服',
    } as const
    throw new HttpError(402, `license_${ent.reason}`, messages[ent.reason!])
  }

  /* ---------------------------------------------------------------- 管理操作 */

  async setCardStatus(cardId: string, action: 'disable' | 'enable' | 'revoke'): Promise<void> {
    const card = (await this.db.query<CardRow>('SELECT * FROM cards WHERE id = $1', [cardId])).rows[0]
    if (!card) throw new HttpError(404, 'not_found', '卡密不存在')
    if (action === 'disable') {
      if (!['unused', 'active'].includes(card.status)) throw new HttpError(409, 'invalid_state', '只有未使用或已激活的卡可以禁用')
      await this.db.query(`UPDATE cards SET status = 'disabled', updated_at = now() WHERE id = $1`, [cardId])
    } else if (action === 'enable') {
      if (card.status !== 'disabled') throw new HttpError(409, 'invalid_state', '只有已禁用的卡可以恢复')
      // 激活过的卡回到 active（到期时间照常流逝，禁用期间不补时）；从未激活的回到 unused。
      await this.db.query('UPDATE cards SET status = $2, updated_at = now() WHERE id = $1', [cardId, card.activated_at ? 'active' : 'unused'])
    } else {
      if (card.status === 'revoked') return
      await this.db.query(`UPDATE cards SET status = 'revoked', updated_at = now() WHERE id = $1`, [cardId])
    }
  }

  /** 只能删除从未激活过的卡；激活过的卡只能撤销，保留历史。 */
  async deleteCard(cardId: string): Promise<void> {
    const card = (await this.db.query<CardRow>('SELECT * FROM cards WHERE id = $1', [cardId])).rows[0]
    if (!card) throw new HttpError(404, 'not_found', '卡密不存在')
    if (card.account_id || card.activated_at) throw new HttpError(409, 'card_used', '已激活过的卡不能删除，请改用撤销')
    await this.db.query('DELETE FROM cards WHERE id = $1', [cardId])
  }

  /**
   * 人工解绑（换机）：清除卡的设备绑定，旧设备上的会话立即失效。
   * 卡仍属于原账户，到期时间不变；用户在新设备登录同一账户、重新输入这张卡即绑定新设备。
   */
  async unbindCard(cardId: string): Promise<void> {
    await this.db.tx(async (tx) => {
      const card = (await tx.query<CardRow>('SELECT * FROM cards WHERE id = $1 FOR UPDATE', [cardId])).rows[0]
      if (!card) throw new HttpError(404, 'not_found', '卡密不存在')
      if (card.status !== 'active' || !card.account_id) throw new HttpError(409, 'invalid_state', '只有已激活的卡可以解绑')
      if (card.device_fingerprint === null) return
      if (card.device_id) await tx.query('UPDATE sessions SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL', [card.device_id])
      await tx.query('UPDATE cards SET device_fingerprint = NULL, device_id = NULL, updated_at = now() WHERE id = $1', [cardId])
    })
  }

  async setAccountStatus(accountId: string, status: 'active' | 'disabled'): Promise<void> {
    const result = await this.db.query('UPDATE accounts SET status = $2 WHERE id = $1', [accountId, status])
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '账户不存在')
    if (status === 'disabled') await this.db.query('UPDATE sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL', [accountId])
  }

  async setGatewayMode(accountId: string, mode: 'managed' | 'customer'): Promise<void> {
    if (!['managed', 'customer'].includes(mode)) throw new HttpError(400, 'invalid_mode', '未知的网关模式')
    const result = await this.db.query('UPDATE accounts SET gateway_mode = $2 WHERE id = $1', [accountId, mode])
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '账户不存在')
  }

  async resetAccountPassword(accountId: string, password: string): Promise<void> {
    validatePassword(password)
    const result = await this.db.query('UPDATE accounts SET password_hash = $2 WHERE id = $1', [accountId, await hashPassword(password)])
    if (result.rowCount === 0) throw new HttpError(404, 'not_found', '账户不存在')
    await this.db.query('UPDATE sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL', [accountId])
  }
}

const DUMMY_HASH = 'scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

function validatePassword(password: unknown): void {
  const text = String(password ?? '')
  if (text.length < 8 || text.length > 128) throw new HttpError(400, 'weak_password', '密码长度需 8–128 位')
}

function validFingerprint(value: unknown): string {
  const text = String(value ?? '')
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(text)) throw new HttpError(400, 'invalid_device', '设备标识无效，请升级客户端')
  return text
}

function clip(value: unknown, max: number): string {
  return String(value ?? '').slice(0, max)
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string })?.code === '23505' || /unique|duplicate key/i.test(String((error as Error)?.message))
}
