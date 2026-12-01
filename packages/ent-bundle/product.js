/**
 * 橙果AI的公开产品契约。
 *
 * 本文件不得包含 API Key、签名证书或管理员秘密。Host、校验脚本和白标补丁
 * 共用这里的值，避免产品名、上游基线、网关规则和技能目录在多个位置漂移。
 */
export const PRODUCT = Object.freeze({
  id: 'chengguo-ai',
  name: '橙果AI',
  englishName: 'Chengguo AI',
  attribution: '基于 DeepSeek Harness 构建',
  attributionEnglish: 'Built on DeepSeek Harness',
  stage: 'P4.5',
})

/**
 * 橙果AI云端契约（P2）。
 *
 * 桌面端只认识这个地址；Tokence 主 Key 只在云端（管理员后台设置），客户端拿到的是
 * 每个账户自己的短期访问令牌，经凭据引用 CHENGGUO_ACCESS_TOKEN 注入模型路由 `chengguo`。
 */
export const CLOUD_CONTRACT = Object.freeze({
  baseUrl: 'https://api.orange.tokence.cn',
  llmBase: 'https://api.orange.tokence.cn/v1/llm',
  route: 'chengguo',
  /** P4.5：工作台默认对话模型是管家，由它选择网关里的其他模型。 */
  textModel: 'deepseek-v4.1-flash-1017',
  accessTokenRef: 'CHENGGUO_ACCESS_TOKEN',
})

export const UPSTREAM_BASELINE = Object.freeze({
  repository: 'https://github.com/deepseek-ai/deepseek-harness.git',
  ref: 'dsh-v0.2.2-rc.3',
  commit: '38a6a5c965aa99ab525161efb7cc5cf1fe62fced',
  sourceArchiveUrl: 'https://codeload.github.com/DeepSeek-ai/deepseek-harness/zip/refs/tags/dsh-v0.2.2-rc.3',
  sourceArchiveSha256: 'c7430c7b3d2dc7f70a50f28d37b00a8a24105f7d5821ae678622e8f6d2ee741c',
  license: 'MIT',
  selectedAt: '2026-11-16',
})

export const GATEWAY_CONTRACT = Object.freeze({
  defaultMode: 'managed',
  modes: ['managed', 'customer'],
  managed: Object.freeze({
    provider: 'chengguo',
    route: 'chengguo',
    textModel: 'deepseek-v4.1-flash-1017',
    /** 上游由云端持有，客户端不知道也不需要知道。 */
    upstream: 'cloud',
    userEditable: false,
  }),
  customer: Object.freeze({
    adminGrantRequired: true,
    userEditableAfterGrant: true,
    /** 企业自有网关账户在「模型设置」页添加自己的 OpenAI 兼容供应商。 */
    settingsSurface: 'ui-settings-models',
  }),
})

/**
 * 官方技能目录：品类（category）→ 家族（family）→ 档位（tier）→ 发行版（release）。
 *
 * - 品类决定技能出现在哪类项目里（小说 / AI 漫剧 / 未来的带货等）。
 * - 家族是同一用途的能力（例如「漫剧剧本」）；一个项目在每个家族里只启用一个档位。
 * - 档位是用户可选的能力/成本等级：lite 轻量、standard 通用、full 满血。
 * - 发行版是档位内的具体版本；用户选档位，发行版由官方更新。
 * - delivery：bundled 表示正文随客户端分发；cloud 表示正文只在橙果云端执行（P3 起）。
 * - 上下架由云端技能目录（管理员后台）决定；本地目录是离线时的结构参照。
 */
export const SKILL_TIERS = Object.freeze({
  lite: Object.freeze({ label: '轻量版', cost: '低', note: '速度快、消耗少，适合试写和快速迭代。' }),
  standard: Object.freeze({ label: '通用版', cost: '中', note: '质量与消耗平衡，适合日常生产。' }),
  full: Object.freeze({ label: '满血版', cost: '高', note: '规则最完整、质量最高，Token 消耗最大。' }),
})

export const SKILL_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'novel', label: '小说', projectTypes: ['novel'] }),
  Object.freeze({ id: 'drama', label: 'AI 漫剧', projectTypes: ['drama'] }),
])

export const SKILL_FAMILIES = Object.freeze([
  Object.freeze({
    id: 'novel-writing',
    category: 'novel',
    name: '网文创作与审稿',
    description: '从题材种子写成可投稿的短篇/中短篇，或独立审读成稿给出证据化诊断与返修复验。',
    defaultTier: 'standard',
    tiers: Object.freeze([
      Object.freeze({
        tier: 'standard',
        skillId: 'tokence-webnovel',
        name: '爆款网文大师',
        release: '1.0.1',
        stage: 'available',
        delivery: 'bundled',
        description: '一个技能搞定写与审：立项→概念→人物→大纲→正文→修润→投稿包装；默认第一人称，知乎风/小程序风/下沉世情风。',
      }),
    ]),
  }),
  Object.freeze({
    id: 'drama-script',
    category: 'drama',
    name: '漫剧剧本',
    description: '下沉世情漫剧剧本：故事引擎、人物关系网、分集地图与剧本正文。',
    defaultTier: 'standard',
    tiers: Object.freeze([
      Object.freeze({ tier: 'lite', skillId: 'howhow-astra-drama', name: 'Astra 剧本', release: '1.0', stage: 'available', delivery: 'cloud', description: '轻量剧本流程，适合快速出分集与试写。' }),
      Object.freeze({ tier: 'standard', skillId: 'howhow-gpt-drama', name: 'GPT 剧本', release: '1.0', stage: 'available', delivery: 'cloud', description: '通用剧本流程，覆盖立项、引擎、分集与正文。' }),
      Object.freeze({ tier: 'full', skillId: 'howhow-claude-drama', name: 'Claude 剧本', release: '1.1', stage: 'available', delivery: 'cloud', description: '完整编剧规则与多轮过稿，质量最高、消耗最大。' }),
    ]),
  }),
  Object.freeze({
    id: 'drama-storyboard',
    category: 'drama',
    name: '漫剧分镜与提示词',
    description: '把剧本拆成结构化镜头，并生成图像与视频提示词。',
    defaultTier: 'standard',
    tiers: Object.freeze([
      Object.freeze({ tier: 'lite', skillId: 'howhow-astra-visual', name: 'Astra 分镜', release: '1.0', stage: 'available', delivery: 'cloud', description: '轻量分镜与提示词。' }),
      Object.freeze({ tier: 'standard', skillId: 'howhow-gpt-visual', name: 'GPT 分镜', release: '1.0', stage: 'available', delivery: 'cloud', description: '通用分镜与提示词。' }),
      Object.freeze({ tier: 'full', skillId: 'howhow-storyboard', name: 'Claude 分镜', release: '1.1', stage: 'available', delivery: 'cloud', description: '完整导演规则与模型专用提示词写法，消耗最大。' }),
    ]),
  }),
])

/** 本地有技能文件可供 Agent 加载的技能 id：随包正文，或云端技能的薄壳（只有能力说明与调用入口，正文在云端）。 */
export const PROVIDED_SKILL_IDS = Object.freeze(
  SKILL_FAMILIES.flatMap(family => family.tiers)
    .filter(tier => tier.stage === 'available')
    .map(tier => tier.skillId),
)

/** 随客户端分发、当前可用的技能 id（技能提供方只暴露这些）。 */
export const BUNDLED_SKILL_IDS = Object.freeze(
  SKILL_FAMILIES.flatMap(family => family.tiers)
    .filter(tier => tier.stage === 'available' && tier.delivery === 'bundled')
    .map(tier => tier.skillId),
)

/** 某项目类型默认绑定的技能：每个可用家族取默认档位（不可用则取第一个可用档位）。 */
export function defaultSkillBinding(projectType) {
  const categories = SKILL_CATEGORIES.filter(category => category.projectTypes.includes(projectType)).map(category => category.id)
  const binding = {}
  for (const family of SKILL_FAMILIES.filter(item => categories.includes(item.category))) {
    const available = family.tiers.filter(tier => tier.stage === 'available')
    const chosen = available.find(tier => tier.tier === family.defaultTier) ?? available[0]
    if (chosen) binding[family.id] = { tier: chosen.tier, skillId: chosen.skillId }
  }
  return binding
}

/** 校验并解析一个家族档位选择。 */
export function resolveSkillTier(familyId, tier) {
  const family = SKILL_FAMILIES.find(item => item.id === familyId)
  if (!family) throw new Error('unknown skill family')
  const entry = family.tiers.find(item => item.tier === tier)
  if (!entry) throw new Error('unknown skill tier')
  if (entry.stage !== 'available') throw new Error('this skill tier is not available yet')
  return { family, entry }
}
