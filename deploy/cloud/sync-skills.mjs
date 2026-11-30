#!/usr/bin/env node
/**
 * 把云端技能正文同步到服务器 /opt/chengguo/skills（容器内只读挂载为 /skills）。
 *
 * 技能正文不进 Git、不进镜像、不进客户端包：这里只从本机技能包目录里，挑出
 * services/cloud-api/src/skill-plans/*.json 列出的文件（入口 + 各阶段分册），整理后经 ssh 传到服务器。
 * 不在装载计划里的文件（脚本、测试、示例、其他分册）不会上传。
 * 只增不删：服务器上已有的旧文件不会被清理，需要时手动处理。
 *
 * 用法：node deploy/cloud/sync-skills.mjs <技能包根目录> [--host user@host] [--dry-run]
 *   技能包根目录：包含 Astra剧本SKILL、GPT剧本SKILL、Claude剧本SKILL-v1.1 等子目录的那一层。
 *   --dry-run：只整理并列出文件和体积，不上传。
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** skillId → 技能包根目录下的位置。Claude 剧本 v1 与 v1.1 逐文件一致、Claude 分镜 v1.1 是 v1 的增量，因此都取 v1.1。 */
const PACKS = {
  'howhow-astra-drama': 'Astra剧本SKILL/howhow-astra-drama',
  'howhow-astra-visual': 'Astra分镜SKILL/howhow-astra-visual',
  'howhow-gpt-drama': 'GPT剧本SKILL/howhow-gpt-drama',
  'howhow-gpt-visual': 'GPT分镜SKILL/howhow-gpt-visual',
  'howhow-claude-drama': 'Claude剧本SKILL-v1.1/howhow-claude-drama',
  'howhow-storyboard': 'Claude分镜SKILL-v1.1/howhow-storyboard',
}

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const hostIndex = args.indexOf('--host')
const host = hostIndex >= 0 ? args[hostIndex + 1] : 'root@101.126.34.111'
const root = args.find((arg, index) => !arg.startsWith('--') && (hostIndex < 0 || index !== hostIndex + 1))
if (!root) {
  console.error('用法：node deploy/cloud/sync-skills.mjs <技能包根目录> [--host user@host] [--dry-run]')
  process.exit(2)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const plansDir = path.join(here, '..', '..', 'services', 'cloud-api', 'src', 'skill-plans')
const stage = mkdtempSync(path.join(tmpdir(), 'chengguo-skills-'))
const cleanup = () => rmSync(stage, { recursive: true, force: true })

let missing = 0
const rows = []
for (const file of readdirSync(plansDir).filter(name => name.endsWith('.json')).sort()) {
  const plan = JSON.parse(readFileSync(path.join(plansDir, file), 'utf8'))
  const pack = PACKS[plan.skillId]
  if (!pack) {
    console.error(`没有登记 ${plan.skillId} 的技能包位置，请先加到 PACKS`)
    missing += 1
    continue
  }
  const files = [...new Set([plan.entry, ...Object.values(plan.stages).flat()])]
  let bytes = 0
  for (const relative of files) {
    const from = path.join(root, pack, relative)
    if (!existsSync(from)) {
      console.error(`缺少文件：${plan.skillId}/${relative}`)
      missing += 1
      continue
    }
    const to = path.join(stage, plan.skillId, relative)
    mkdirSync(path.dirname(to), { recursive: true })
    copyFileSync(from, to)
    bytes += statSync(from).size
  }
  rows.push(`${plan.skillId}  ${files.length} 个文件  ${bytes} 字节`)
}
for (const row of rows) console.log(row)

if (missing > 0) {
  cleanup()
  console.error(`有 ${missing} 处缺失，未上传`)
  process.exit(1)
}
if (dryRun) {
  cleanup()
  console.log('dry-run：已整理，没有上传')
  process.exit(0)
}

const remote = '/opt/chengguo/skills'
const command = `tar -cf - . | ssh ${host} "mkdir -p ${remote} && tar -xf - -C ${remote} && chmod -R a+rX ${remote}"`
const result = spawnSync('sh', ['-c', command], { cwd: stage, stdio: 'inherit' })
cleanup()
if (result.status !== 0) {
  console.error('上传失败')
  process.exit(1)
}
console.log(`已同步到 ${host}:${remote}`)
