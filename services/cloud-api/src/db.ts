/**
 * 数据库：生产用 PostgreSQL（pg），测试用内存 PGlite。两者都只暴露 query()/tx()。
 *
 * 金额一律用整数「微元」（1 元 = 1,000,000 微元）存储，避免浮点误差，
 * 也足够精确表示「每百万 Token 几毛钱」的单价折算到单次调用。
 */
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface QueryResult<T> { rows: T[]; rowCount: number }

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>
}

export interface Database extends Queryable {
  /** 在一个事务里运行；抛错即回滚。 */
  tx<T>(fn: (client: Queryable) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations')

export async function openDatabase(databaseUrl: string | undefined): Promise<Database> {
  const db = databaseUrl ? await openPostgres(databaseUrl) : await openMemory()
  await migrate(db)
  return db
}

async function openPostgres(url: string): Promise<Database> {
  const { default: pg } = await import('pg')
  // BIGINT 金额与计数按字符串返回，这里统一转成 number（远小于 2^53）。
  pg.types.setTypeParser(20, value => Number(value))
  const pool = new pg.Pool({ connectionString: url, max: 10 })
  return {
    async query(text, params) {
      const result = await pool.query(text, params as unknown[])
      return { rows: result.rows, rowCount: result.rowCount ?? 0 }
    },
    async tx(fn) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const value = await fn({
          async query(text, params) {
            const result = await client.query(text, params as unknown[])
            return { rows: result.rows, rowCount: result.rowCount ?? 0 }
          },
        })
        await client.query('COMMIT')
        return value
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}

async function openMemory(): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite')
  const lite = new PGlite()
  const wrap = (runner: { query: PGliteQuery }): Queryable => ({
    async query(text, params) {
      const result = await runner.query(text, params as unknown[])
      // 与 pg 一致：SELECT/RETURNING 的 rowCount 是返回行数，纯写语句才看 affectedRows。
      return { rows: result.rows as never[], rowCount: result.rows.length > 0 ? result.rows.length : (result.affectedRows ?? 0) }
    },
  })
  const base = wrap(lite as unknown as { query: PGliteQuery })
  // PGlite 是单连接：用一条 promise 链把事务串行化，等价于 pg 的连接池行为。
  let chain: Promise<unknown> = Promise.resolve()
  return {
    query: (text, params) => base.query(text, params),
    tx(fn) {
      const run = chain.then(() => lite.transaction(tx => fn(wrap(tx as unknown as { query: PGliteQuery }))))
      chain = run.catch(() => {})
      return run
    },
    close: () => lite.close(),
  }
}

type PGliteQuery = (text: string, params?: unknown[]) => Promise<{ rows: unknown[]; affectedRows?: number }>

/** 按文件名顺序执行 migrations/*.sql，已执行过的跳过。 */
async function migrate(db: Database): Promise<void> {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())')
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map(row => row.name))
  const files = (await readdir(MIGRATIONS_DIR)).filter(name => name.endsWith('.sql')).sort()
  for (const file of files) {
    if (done.has(file)) continue
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8')
    await db.tx(async (client) => {
      for (const statement of splitSql(sql)) await client.query(statement)
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
    })
  }
}

function splitSql(sql: string): string[] {
  return sql.split(/;\s*(?:\r?\n|$)/).map(part => part.replace(/^\s*--.*$/gm, '').trim()).filter(Boolean)
}
