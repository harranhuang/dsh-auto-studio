/**
 * 密码、令牌、卡密与密文：只用 node:crypto，不引入原生依赖。
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

import { SignJWT, jwtVerify } from 'jose'

import { deriveKey } from './config.ts'

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: object) => Promise<Buffer>
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`
}

/* ------------------------------------------------------------------ 密码 */

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await scryptAsync(password, salt, 32, SCRYPT)
  return `scrypt$${SCRYPT.N}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64url'), expected.length, { ...SCRYPT, N: Number(n) })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/* ------------------------------------------------------------------ 令牌 */

export type TokenType = 'access' | 'admin'

export interface TokenClaims {
  /** 主体：账户 id 或管理员 id。 */
  sub: string
  /** 用途：access（客户端访问）或 admin（后台）。 */
  typ: TokenType
  /** 会话 id（客户端）或令牌版本（管理员），用于撤销。 */
  sid: string
  /** 过期时间（Unix 秒）。 */
  exp: number
}

const ISSUER = 'https://api.orange.tokence.cn'
const AUDIENCE: Record<TokenType, string> = { access: 'chengguo-client', admin: 'chengguo-admin' }

/**
 * 标准 JWT（HS256，jose 签发与校验）。
 * - 客户端令牌与后台令牌用不同的派生密钥和 audience，互相不能冒用；
 * - 校验时固定算法、issuer、audience，拒绝 alg=none 与算法混淆；
 * - 令牌只证明“是谁、哪个会话”；撤销由数据库里的会话/令牌版本决定。
 */
export class TokenSigner {
  private readonly keys: Record<TokenType, Uint8Array>
  constructor(secretKey: string) {
    this.keys = { access: deriveKey(secretKey, 'jwt:access'), admin: deriveKey(secretKey, 'jwt:admin') }
  }

  async sign(claims: TokenClaims): Promise<string> {
    return new SignJWT({ sid: claims.sid })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE[claims.typ])
      .setIssuedAt()
      .setExpirationTime(claims.exp)
      .sign(this.keys[claims.typ])
  }

  async verify(token: string, typ: TokenType): Promise<TokenClaims | undefined> {
    try {
      const { payload } = await jwtVerify(token, this.keys[typ], { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE[typ], requiredClaims: ['sub', 'exp', 'sid'] })
      if (typeof payload.sid !== 'string' || typeof payload.sub !== 'string') return undefined
      return { sub: payload.sub, typ, sid: payload.sid, exp: payload.exp! }
    } catch {
      return undefined
    }
  }
}

/** 不透明随机令牌（刷新令牌）与它的存储哈希。 */
export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashOpaque(secretKey: string, token: string): string {
  return createHmac('sha256', deriveKey(secretKey, 'opaque')).update(token).digest('hex')
}

/* ------------------------------------------------------------------ 卡密 */

// 去掉易混字符（0/O、1/I/L），4 组 × 4 位，约 80 bit 熵。
const CARD_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

export function newCardCode(): string {
  const bytes = randomBytes(16)
  let out = ''
  for (let index = 0; index < 16; index++) {
    out += CARD_ALPHABET[bytes[index]! % CARD_ALPHABET.length]
    if (index % 4 === 3 && index < 15) out += '-'
  }
  return `CG-${out}`
}

/** 用户输入的卡密归一化：去空白、转大写、补前缀。 */
export function normalizeCardCode(input: string): string {
  const compact = String(input ?? '').toUpperCase().replace(/[\s-]/g, '')
  const body = compact.startsWith('CG') ? compact.slice(2) : compact
  if (!/^[23456789A-HJKMNP-Z]{16}$/.test(body)) return ''
  return `CG-${body.match(/.{4}/g)!.join('-')}`
}

export function hashCardCode(secretKey: string, code: string): string {
  return createHmac('sha256', deriveKey(secretKey, 'card')).update(code).digest('hex')
}

/** 后台展示用：只露出末 4 位。 */
export function cardHint(code: string): string {
  return `CG-****-****-****-${code.slice(-4)}`
}

/* ------------------------------------------------------------------ 密文 */

/** AES-256-GCM 加密（上游 Key、卡密明文）。格式：v1.iv.tag.ciphertext（base64url）。 */
export class SecretBox {
  private readonly key: Buffer
  constructor(secretKey: string, purpose: string) { this.key = deriveKey(secretKey, `box:${purpose}`) }

  seal(plain: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
  }

  open(sealed: string): string {
    const [version, iv, tag, data] = sealed.split('.')
    if (version !== 'v1' || !iv || !tag || data === undefined) throw new Error('invalid sealed value')
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
  }
}

/** 只显示末 4 位的掩码。 */
export function maskSecret(value: string): string {
  return value.length <= 4 ? '****' : `****${value.slice(-4)}`
}
