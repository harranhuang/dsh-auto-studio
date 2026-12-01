#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  BUNDLED_SKILL_IDS,
  CLOUD_CONTRACT,
  GATEWAY_CONTRACT,
  PRODUCT,
  SKILL_CATEGORIES,
  SKILL_FAMILIES,
  SKILL_TIERS,
  UPSTREAM_BASELINE,
  defaultSkillBinding,
} from '../packages/ent-bundle/product.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

assert(PRODUCT.name === '橙果AI', 'product name drifted')
assert(PRODUCT.attribution === '基于 DeepSeek Harness 构建', 'attribution drifted')
assert(UPSTREAM_BASELINE.ref === 'dsh-v0.2.2-rc.3', 'upstream ref drifted')
assert(/^[a-f0-9]{40}$/.test(UPSTREAM_BASELINE.commit), 'upstream commit must be immutable')
assert(/^https:\/\/codeload\.github\.com\//.test(UPSTREAM_BASELINE.sourceArchiveUrl), 'upstream source archive URL missing')
assert(/^[a-f0-9]{64}$/.test(UPSTREAM_BASELINE.sourceArchiveSha256), 'upstream source archive hash must be immutable')
assert(GATEWAY_CONTRACT.defaultMode === 'managed', 'default gateway must be managed')
// P2：托管模式经橙果AI云端；客户端不知道上游地址，也不持有上游 Key。
assert(CLOUD_CONTRACT.baseUrl === 'https://api.orange.tokence.cn', 'cloud API base drifted')
assert(CLOUD_CONTRACT.llmBase === 'https://api.orange.tokence.cn/v1/llm', 'cloud LLM proxy base drifted')
assert(CLOUD_CONTRACT.route === 'chengguo' && GATEWAY_CONTRACT.managed.route === 'chengguo', 'managed route must be chengguo')
assert(GATEWAY_CONTRACT.managed.upstream === 'cloud', 'managed upstream must be held by the cloud')
assert(!JSON.stringify({ CLOUD_CONTRACT, GATEWAY_CONTRACT }).includes('api.tokence.co'), 'client contract must not know the upstream address')
assert(GATEWAY_CONTRACT.managed.userEditable === false, 'managed gateway must not be user editable')
assert(GATEWAY_CONTRACT.customer.adminGrantRequired === true, 'customer gateway must require admin grant')
assert(GATEWAY_CONTRACT.managed.textModel === 'deepseek-v4.1-flash-1017' && CLOUD_CONTRACT.textModel === 'deepseek-v4.1-flash-1017', 'steward model drifted')
assert(Object.keys(SKILL_TIERS).join() === 'lite,standard,full', 'skill tiers must be lite/standard/full')
for (const family of SKILL_FAMILIES) {
  assert(SKILL_CATEGORIES.some(category => category.id === family.category), `family ${family.id} has unknown category`)
  assert(family.tiers.every(tier => SKILL_TIERS[tier.tier] && tier.skillId && tier.release), `family ${family.id} has an invalid tier`)
  assert(new Set(family.tiers.map(tier => tier.tier)).size === family.tiers.length, `family ${family.id} repeats a tier`)
}
assert(BUNDLED_SKILL_IDS.join() === 'tokence-webnovel', 'P1 must ship exactly the novel skill')
assert(defaultSkillBinding('novel')['novel-writing']?.skillId === 'tokence-webnovel', 'novel default skill binding')
for (const skillId of BUNDLED_SKILL_IDS) await readFile(path.join(root, 'packages', 'ent-bundle', 'skills', skillId, 'SKILL.md'))

const bundlePackage = JSON.parse(await readFile(path.join(root, 'packages', 'ent-bundle', 'package.json'), 'utf8'))
assert(bundlePackage.files.includes('product.js'), 'product contract is not included in the bundle')
assert(bundlePackage.engines.dsh.includes('0.2.2-rc.3'), 'bundle dsh engine does not include pinned baseline')

const brandScript = await readFile(path.join(root, 'scripts', 'apply-upstream-brand.mjs'), 'utf8')
for (const required of [
  'apps/web/public/manifest.webmanifest', 'scripts/client-build-environment.ts',
  'packages/client/locale/src/locales/',
  'apps/desktop/src/main.ts', 'apps/desktop/src/locale.ts',
  'apps/desktop/scripts/desktop-package-environment.mjs', 'chengguo-tray.ico',
  'packages/product/ent-bundle', 'packages/util/official-bundles/src/bundles.ts',
  'apps/cli/package.json', 'apps/desktop/scripts/package-target.ts',
  'apps/desktop/scripts/dev.ts', 'tsdown.config.ts',
]) assert(brandScript.includes(required), `white-label patch missing ${required}`)
for (const asset of ['chengguo-icon.svg', 'chengguo-icon.png', 'chengguo-icon-180.png', 'chengguo-icon-192.png', 'chengguo-icon-512.png', 'chengguo-tray.ico']) {
  await readFile(path.join(root, 'product', 'brand', asset))
}

const readme = await readFile(path.join(root, 'README.md'), 'utf8')
for (const value of [PRODUCT.name, PRODUCT.attribution, UPSTREAM_BASELINE.ref, CLOUD_CONTRACT.baseUrl.replace('https://', '')]) {
  assert(readme.includes(value), `README missing ${value}`)
}

console.log('ok: product identity')
console.log('ok: immutable upstream baseline')
console.log('ok: managed/customer gateway contract')
console.log('ok: official skill catalog (category → family → tier)')
console.log('ok: repeatable desktop white-label patch + brand assets')

