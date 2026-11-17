/**
 * 后台静态页托管：替换构建产物无需重启；缺失的资源返回 404 而不是 index.html。
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

import type { FastifyInstance } from 'fastify'

import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { type Database, openDatabase } from '../src/db.ts'

let dir = ''
let db: Database
let app: FastifyInstance

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'cg-admin-static-'))
  await mkdir(path.join(dir, 'assets'))
  await writeFile(path.join(dir, 'index.html'), '<html>v1</html>')
  await writeFile(path.join(dir, 'assets', 'index-AAA.js'), 'console.log(1)')
  db = await openDatabase(undefined)
  const config = loadConfig({ CHENGGUO_SECRET_KEY: 'x'.repeat(40), CHENGGUO_ADMIN_STATIC_DIR: dir, TRUST_PROXY: 'false' } as NodeJS.ProcessEnv)
  app = await buildApp({ db, config })
})

after(async () => {
  await app.close()
  await db.close()
  await rm(dir, { recursive: true, force: true })
})

test('页面路由回落到 index.html，且不缓存', async () => {
  for (const url of ['/', '/cards', '/accounts?x=1']) {
    const response = await app.inject({ url })
    assert.equal(response.statusCode, 200, url)
    assert.match(response.body, /v1/)
    assert.equal(response.headers['cache-control'], 'no-cache')
  }
})

test('带哈希的资源长缓存；替换构建后新文件立即可用', async () => {
  const old = await app.inject({ url: '/assets/index-AAA.js' })
  assert.equal(old.statusCode, 200)
  assert.match(String(old.headers['content-type']), /javascript/)
  assert.match(String(old.headers['cache-control']), /immutable/)
  await writeFile(path.join(dir, 'assets', 'index-BBB.js'), 'console.log(2)')
  const fresh = await app.inject({ url: '/assets/index-BBB.js' })
  assert.equal(fresh.statusCode, 200)
  assert.match(String(fresh.headers['content-type']), /javascript/)
})

test('缺失的资源与未知接口返回 404，不返回 HTML', async () => {
  for (const url of ['/assets/missing.js', '/favicon.ico', '/v1/nope']) {
    const response = await app.inject({ url })
    assert.equal(response.statusCode, 404, url)
    assert.doesNotMatch(response.body, /<html>/)
  }
})
