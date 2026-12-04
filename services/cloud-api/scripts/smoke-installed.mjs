/** Windows 安装版验收。传入已安装的应用 exe，使用临时工作区和内存云端。 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Admins } from '../src/admin.ts'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { openDatabase } from '../src/db.ts'
import { TokenSigner } from '../src/security.ts'

const exe = process.argv[2]
assert.ok(process.platform === 'win32' && exe && path.isAbsolute(exe), '请传入 Windows 安装目录中的应用 exe 绝对路径')
const root = await mkdtemp(path.join(tmpdir(), 'chengguo-installed-'))
const skill = 'howhow-gpt-drama'
const skillsDir = path.join(root, 'skills')
const sentence = '暴雨封路，一名送信人必须在天亮前找到收信人。'
let fixture
await mkdir(path.join(skillsDir, skill, 'references'), { recursive: true })
for (const file of ['SKILL.md', ...['audience-and-product', 'story-architecture', 'original-mode', 'blockbuster-iteration'].map(name => 'references/' + name + '.md')]) {
  await writeFile(path.join(skillsDir, skill, file), '安装验收使用的测试技能资料。')
}
const password = randomBytes(18).toString('hex')
const config = loadConfig({ CHENGGUO_SECRET_KEY: randomBytes(32).toString('hex'), CHENGGUO_ADMIN_INITIAL_PASSWORD: password, CHENGGUO_SKILLS_DIR: skillsDir })
const db = await openDatabase(undefined)
let generations = 0
const app = await buildApp({ db, config, version: 'installed-smoke', fetch: async (_url, init) => {
  assert.ok(JSON.parse(String(init?.body)).messages.length > 0)
  generations++
  return Response.json({ choices: [{ message: { role: 'assistant', content: fixture } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } })
} })
let desktop
function stopDesktop() {
  if (desktop?.pid && desktop.exitCode === null) spawnSync('taskkill.exe', ['/PID', String(desktop.pid), '/T', '/F'], { windowsHide: true })
}
try {
  await new Admins(db, config, new TokenSigner(config.secretKey)).ensureAdmin()
  await db.query("INSERT INTO models (id, display_name, kind, upstream_model, enabled, price_input_per_m, price_output_per_m) VALUES ('gemini-3.8-flash', '测试模型', 'text', 'gemini-3.8-flash', true, 2000000, 8000000)")
  const cloud = await app.listen({ host: '127.0.0.1', port: 0 })
  const post = async (url, body, token, method = 'POST') => {
    const res = await fetch(cloud + '/v1/admin' + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })
    assert.ok(res.ok, url + ' ' + res.status)
    return res.json()
  }
  const { token } = await post('/login', { username: config.adminUsername, password })
  const { codes } = await post('/cards', { quantity: 1, cardType: 'day' }, token)
  await post('/upstream', { apiKey: 'p7-mock-gateway-credential' }, token, 'PATCH')
  async function launch() {
    desktop = spawn(exe, ['--user-data-dir=' + path.join(root, 'electron')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DSH_HOME: path.join(root, 'harness'), ENT_STUDIO_ROOT: path.join(root, 'projects'), CHENGGUO_CLOUD_BASE_URL: cloud } })
    let output = ''
    desktop.stdout.on('data', chunk => { output = (output + chunk).slice(-32768) })
    desktop.stderr.resume()
    for (let i = 0; i < 240; i++) {
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+/)?.[0]
      if (url) {
        const auth = await fetch(url, { redirect: 'manual' })
        const cookie = auth.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
        assert.ok(cookie, '本机宿主未签发会话')
        return async (route, method = 'GET', body, expected = 200) => {
          const res = await fetch(new URL(url).origin + '/api/ent-studio' + route, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
          const value = await res.json()
          assert.equal(res.status, expected, route + ' ' + (value.error ?? ''))
          return value
        }
      }
      assert.equal(desktop.exitCode, null, '桌面进程提前退出')
      await delay(500)
    }
    throw new Error('等待桌面宿主超时')
  }
  const host = await launch()
  assert.equal((await host('/ping')).stage, 'P7')
  assert.equal((await host('/cloud/status')).cloud.locked, true)
  await host('/projects', 'POST', { title: '未授权创建' }, 402)
  const registered = await host('/cloud/register', 'POST', { username: 'p7pilot', password, passwordConfirm: password })
  assert.equal(registered.cloud.entitlement.active, false)
  await post('/accounts/' + registered.cloud.account.id + '/balance', { amountYuan: '1', reason: '安装验收模拟余额' }, token)
  const activated = await host('/cloud/activate', 'POST', { code: codes[0] })
  assert.equal(activated.cloud.locked, false)
  assert.equal(Number(activated.cloud.balance.yuan), 1)
  assert.ok((await host('/bootstrap')).skills.families.length > 0)
  const novel = await host('/projects', 'POST', { type: 'novel', title: '送信人' }, 201)
  assert.equal(novel.project.type, 'novel')
  await host('/projects/' + novel.project.id + '/check', 'POST', {})
  const drama = await host('/projects', 'POST', { type: 'drama', title: '送信人漫剧' }, 201)
  const project = '/projects/' + drama.project.id
  await host(project + '/skills', 'PUT', { familyId: 'drama-script', tier: 'standard' })
  const template = await host(project + '/artifacts?artifact=story')
  fixture = template.content.replaceAll('待填写', sentence)
  const { run } = await host(project + '/skill-run', 'POST', { stage: 'story' })
  assert.equal(run.skill, skill)
  assert.equal(generations, 1)
  assert.equal((await readFile(path.join(root, 'projects', drama.project.id, run.saved), 'utf8')).trim(), fixture.trim())
  assert.ok(Number(run.chargedYuan) > 0)
  stopDesktop()
  await delay(1200)
  const reopened = await launch()
  const status = await reopened('/cloud/retry', 'POST', {})
  assert.equal(status.cloud.locked, false)
  assert.equal(Number(status.cloud.balance.yuan), 1 - Number(run.chargedYuan))
  assert.ok((await reopened('/projects')).projects.some(p => p.id === novel.project.id))
  if (process.argv[3]) {
    const overview = await fetch(cloud + '/v1/admin/overview', { headers: { authorization: 'Bearer ' + token } })
    assert.ok(overview.ok)
    const data = await overview.json()
    assert.ok(data.versions.some(row => row.version === process.argv[3]), '云端未收到安装版的真实版本号')
    assert.equal(data.usage24h.skillCalls, 1)
  }
  console.log('PASS: installed desktop lock, registration, activation, balance, skill catalog, novel, drama skill saved to disk, session and projects after restart.')
} finally {
  stopDesktop()
  await app.close()
  await db.close()
}
