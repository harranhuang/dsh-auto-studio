/**
 * 橙果AI的公开产品契约。
 *
 * 本文件不得包含 API Key、签名证书或管理员秘密。Host、校验脚本和白标补丁
 * 共用这里的值，避免产品名、上游基线和网关规则在多个位置漂移。
 */
export const PRODUCT = Object.freeze({
  id: 'chengguo-ai',
  name: '橙果AI',
  englishName: 'Chengguo AI',
  attribution: '基于 DeepSeek Harness 构建',
  attributionEnglish: 'Built on DeepSeek Harness',
  stage: 'P0',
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
    provider: 'tokence',
    upstreamBaseUrl: 'https://api.tokence.co',
    userEditable: false,
  }),
  customer: Object.freeze({
    adminGrantRequired: true,
    userEditableAfterGrant: true,
  }),
})

export const OFFICIAL_SKILLS = Object.freeze([
  Object.freeze({
    id: 'novel-chapter',
    name: '小说章节创作',
    category: '小说',
    description: '根据人物、设定、大纲和前文生成或改写章节候选稿。',
    stage: 'available',
  }),
  Object.freeze({
    id: 'consistency-check',
    name: '一致性检查',
    category: '审校',
    description: '检查章节、人物和结构中的确定性缺失与冲突线索。',
    stage: 'available',
  }),
  Object.freeze({
    id: 'drama-storyboard',
    name: 'AI 漫剧分镜',
    category: 'AI 漫剧',
    description: '把剧本拆成结构化镜头与生成提示词。小说验收后开放。',
    stage: 'planned',
  }),
])

