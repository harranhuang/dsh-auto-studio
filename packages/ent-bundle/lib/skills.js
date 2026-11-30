/**
 * 橙果AI官方技能提供方（P2）。
 *
 * 通过 DSH 正式的 ctx.skills.registerProvider 暴露随包技能；由于本模块在「橙果AI」preset
 * 作用域内挂载，技能只出现在橙果AI会话里，不写入用户的 $DSH_HOME/skills。
 *
 * delivery=bundled 的技能提供完整正文；delivery=cloud 的技能只提供「薄壳」SKILL.md
 * （能力说明与调用入口），正文留在云端，由 ent_drama_skill_run 调用执行（见 README 2.5.1）。
 *
 * P2：未授权或离线时目录为空；管理员在后台下架的技能也不进入目录（以云端目录为准）。
 */
import { cloudClient } from './cloud-state.js'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { PROVIDED_SKILL_IDS } from '../product.js'
import { getActiveProject, getProject, onSkillSelectionChange } from './projects.js'

const SKILLS_ROOT = fileURLToPath(new URL('../skills/', import.meta.url))

/** 与 @deepseek-ai/dsh-skill 导出的 BUNDLED_SKILL_RANK 相同。 */
const BUNDLED_RANK = 600

/** 解析 SKILL.md 的 frontmatter，只取 description；其余字段作为 metadata 透传。 */
export function parseSkillFile(raw, file) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (!match) throw new Error(`${file} has no YAML frontmatter`)
  const metadata = {}
  let currentKey = null
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([a-z_][a-z0-9_-]*):\s*(.*)$/i.exec(line)
    if (pair) {
      currentKey = pair[1]
      const value = pair[2].trim()
      metadata[currentKey] = value === '' ? [] : value.replace(/^["']|["']$/g, '')
    } else if (currentKey && /^\s*-\s+/.test(line) && Array.isArray(metadata[currentKey])) {
      metadata[currentKey].push(line.replace(/^\s*-\s+/, '').replace(/^["']|["']$/g, ''))
    }
  }
  const description = metadata.description
  if (typeof description !== 'string' || !description) throw new Error(`${file} has no description`)
  return { description, metadata, content: raw.slice(match[0].length).trim() }
}

/**
 * 橙果AI运行环境说明：加载技能时追加在原文之后，原 SKILL.md 保持不变。
 * 它把技能里面向 WorkBuddy/Python 的操作映射到橙果AI业务工具，并覆盖原文的「运行环境与路径」「校验命令」两节。
 */
const RUNTIME_ADAPTERS = {
  'tokence-webnovel': `## 橙果AI运行环境（覆盖上文「运行环境与路径」「校验命令」）

本技能在橙果AI中运行，项目目录、模板和脚本由橙果AI提供，不使用 WorkBuddy 路径，也不运行 Python 脚本。

| 技能原文 | 在橙果AI中改用 |
|---|---|
| \`init_project.py\` 建项目 | 项目已由工作台或 \`ent_novel_create\` 初始化，直接读 \`ent_novel_status\` |
| 读/写 \`project-state.json\` | \`ent_novel_status\` 读取；阶段推进用 \`ent_novel_stage_set\`；门禁只由用户在工作台批准，你不能写 |
| 写 \`01-立项单.md\`…\`04-大纲.md\`、\`07-投稿包.md\`、\`08\`/\`09\` | \`ent_novel_artifact_save\`（artifact = brief / concepts / characters / outline / submission / selfcheck / coldread），先 \`ent_novel_artifact_read\` 取当前全文再整体改写 |
| 写 \`正文/第NN场.md\` | \`ent_scene_candidate_save\`（每场一份候选）；用户在工作台采纳后才成为正式正文 |
| \`check.py\` | \`ent_novel_check\`（可传 stage） |
| \`stats.py\` | \`ent_novel_stats\` |
| \`export.py\` | \`ent_novel_export\`（S6 且 G5 批准后） |
| \`review_check.py\` / 模式 B 审稿 | 读 \`ent_scene_read\` 的正式正文，审稿报告用 \`ent_novel_review_save\` 保存 |
| 读 references/、templates/ | 用 read 工具读本技能目录下的相对路径 |

门禁到达时：用 3–6 行告诉用户该审什么、在工作台哪里点「批准」，然后停止本轮，不要继续写下一阶段。
`,
}

async function readSkill(skillId) {
  const file = path.join(SKILLS_ROOT, skillId, 'SKILL.md')
  const parsed = parseSkillFile(await readFile(file, 'utf8'), file)
  const adapter = RUNTIME_ADAPTERS[skillId]
  return { file, ...parsed, content: adapter ? `${parsed.content}\n\n${adapter}` : parsed.content }
}

export function registerOfficialSkills(ctx) {
  let stopListening = () => {}
  ctx.effect(() => ctx.skills.registerProvider(control => {
    stopListening = onSkillSelectionChange(() => control.invalidate())
    return {
      name: 'chengguo-official',
      async list() {
        const candidates = []
        let complete = true
        for (const skillId of await boundSkillIds()) {
          try {
            const skill = await readSkill(skillId)
            const directory = path.dirname(skill.file).split(path.sep).join('/')
            candidates.push({
              name: skillId,
              description: skill.description,
              invocation: { modelInvocable: true, userInvocable: true },
              provider: 'chengguo-official',
              source: 'bundled',
              rank: BUNDLED_RANK,
              resourceBase: { kind: 'directory', path: directory },
              locator: skill.file,
            })
          } catch (error) {
            complete = complete && error?.code === 'ENOENT'
            ctx.logger?.warn?.(`[ent-bundle] official skill ${skillId} unavailable: ${error?.message ?? error}`)
          }
        }
        return { candidates, complete }
      },
      async get(candidate) {
        const { rank: _rank, locator: _locator, ...summary } = candidate
        if (!(await boundSkillIds()).includes(candidate.name)) { control.invalidate(); return undefined }
        try {
          const skill = await readSkill(candidate.name)
          return { ...summary, content: skill.content }
        } catch (error) {
          if (error?.code === 'ENOENT') { control.invalidate(); return undefined }
          throw error
        }
      },
    }
  }), 'ent-studio: official skill provider')
  ctx.effect(() => () => stopListening(), 'ent-studio: skill selection listener')
}

/**
 * 当前项目绑定、且随包可用的技能。没有当前项目时目录为空：
 * 未启用的技能不进入模型上下文（README P1 验收条件）。
 */
async function boundSkillIds() {
  const client = cloudClient()
  if (client?.snapshot?.().locked) return []
  const listed = await cloudListedSkillIds(client)
  const active = await getActiveProject()
  if (!active.projectId) return []
  const project = await getProject(active.projectId)
  const bound = Object.values(project.skills ?? {}).map(entry => entry?.skillId).filter(Boolean)
  return PROVIDED_SKILL_IDS.filter(skillId => bound.includes(skillId) && (!listed || listed.has(skillId)))
}

/** 云端目录里仍在架的技能 id；拿不到时（例如测试环境没有云端客户端）返回 undefined，不做过滤。 */
let listedCache = { at: 0, ids: undefined }
async function cloudListedSkillIds(client) {
  if (!client?.skills) return undefined
  if (Date.now() - listedCache.at < 60_000) return listedCache.ids
  try {
    const catalog = await client.skills()
    const ids = new Set(catalog.families.flatMap(family => family.tiers.map(tier => tier.skillId)))
    listedCache = { at: Date.now(), ids }
    return ids
  } catch {
    return listedCache.ids
  }
}
