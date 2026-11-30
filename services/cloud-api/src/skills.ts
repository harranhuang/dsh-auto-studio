/**
 * 官方技能目录（云端下发版）：品类 → 家族 → 档位 → 发行版。
 *
 * 与桌面端 packages/ent-bundle/product.js 的目录同构；P2 的上下架只控制某个档位是否在技能市场出现。
 * 新增品类/家族时在此登记，管理员后台即可上下架；技能正文的云端执行在 P3 实现。
 */
export interface SkillTier {
  tier: 'lite' | 'standard' | 'full'
  skillId: string
  name: string
  release: string
  stage: 'available' | 'planned'
  delivery: 'bundled' | 'cloud'
  description: string
}

export interface SkillFamily {
  id: string
  category: string
  name: string
  description: string
  defaultTier: SkillTier['tier']
  tiers: SkillTier[]
}

export const SKILL_TIERS = {
  lite: { label: '轻量版', cost: '低', note: '速度快、消耗少，适合试写和快速迭代。' },
  standard: { label: '通用版', cost: '中', note: '质量与消耗平衡，适合日常生产。' },
  full: { label: '满血版', cost: '高', note: '规则最完整、质量最高，Token 消耗最大。' },
} as const

export const SKILL_CATEGORIES = [
  { id: 'novel', label: '小说', projectTypes: ['novel'] },
  { id: 'drama', label: 'AI 漫剧', projectTypes: ['drama'] },
]

export const SKILL_FAMILIES: SkillFamily[] = [
  {
    id: 'novel-writing', category: 'novel', name: '网文创作与审稿', defaultTier: 'standard',
    description: '从题材种子写成可投稿的短篇/中短篇，或独立审读成稿给出证据化诊断与返修复验。',
    tiers: [
      { tier: 'standard', skillId: 'tokence-webnovel', name: '爆款网文大师', release: '1.0.1', stage: 'available', delivery: 'bundled', description: '一个技能搞定写与审：立项→概念→人物→大纲→正文→修润→投稿包装；默认第一人称，知乎风/小程序风/下沉世情风。' },
    ],
  },
  {
    id: 'drama-script', category: 'drama', name: '漫剧剧本', defaultTier: 'standard',
    description: '下沉世情漫剧剧本：故事引擎、人物关系网、分集地图与剧本正文。',
    tiers: [
      { tier: 'lite', skillId: 'howhow-astra-drama', name: 'Astra 剧本', release: '1.0', stage: 'available', delivery: 'cloud', description: '轻量剧本流程，适合快速出分集与试写。' },
      { tier: 'standard', skillId: 'howhow-gpt-drama', name: 'GPT 剧本', release: '1.0', stage: 'available', delivery: 'cloud', description: '通用剧本流程，覆盖立项、引擎、分集与正文。' },
      { tier: 'full', skillId: 'howhow-claude-drama', name: 'Claude 剧本', release: '1.1', stage: 'available', delivery: 'cloud', description: '完整编剧规则与多轮过稿，质量最高、消耗最大。' },
    ],
  },
  {
    id: 'drama-storyboard', category: 'drama', name: '漫剧分镜与提示词', defaultTier: 'standard',
    description: '把剧本拆成结构化镜头，并生成图像与视频提示词。',
    tiers: [
      { tier: 'lite', skillId: 'howhow-astra-visual', name: 'Astra 分镜', release: '1.0', stage: 'available', delivery: 'cloud', description: '轻量分镜与提示词。' },
      { tier: 'standard', skillId: 'howhow-gpt-visual', name: 'GPT 分镜', release: '1.0', stage: 'available', delivery: 'cloud', description: '通用分镜与提示词。' },
      { tier: 'full', skillId: 'howhow-storyboard', name: 'Claude 分镜', release: '1.1', stage: 'available', delivery: 'cloud', description: '完整导演规则与模型专用提示词写法，消耗最大。' },
    ],
  },
]

export const ALL_SKILL_IDS = new Set(SKILL_FAMILIES.flatMap(family => family.tiers.map(tier => tier.skillId)))

/** 应用上下架状态后的目录；下架的档位从家族中移除，家族无档位时整体不出现。 */
export function catalogWith(listed: Map<string, boolean>): { tiers: typeof SKILL_TIERS; categories: typeof SKILL_CATEGORIES; families: SkillFamily[] } {
  const families = SKILL_FAMILIES
    .map(family => ({ ...family, tiers: family.tiers.filter(tier => listed.get(tier.skillId) !== false) }))
    .filter(family => family.tiers.length > 0)
  return { tiers: SKILL_TIERS, categories: SKILL_CATEGORIES, families }
}
