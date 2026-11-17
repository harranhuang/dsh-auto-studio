/**
 * 小说项目的组合操作（P1）：创建（橙果项目 + 技能模板 + 设为当前项目）与审稿报告保存。
 * 工作台按钮与 Agent 工具调用同一组函数，避免两套逻辑。
 */
import { randomBytes } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { createProject, projectsRoot, setActiveProject, touchProject } from './projects.js'
import { initNovelProduction } from './novel.js'

const CONCLUSIONS = ['通过', '有条件通过', '返修后复验', '不通过']

export async function createNovelProject({ title, length, style, perspective, activate = true }) {
  const project = await createProject({ title, type: 'novel' })
  const state = await initNovelProduction({ projectId: project.id, title: project.title, length, style, perspective })
  if (activate) await setActiveProject(project.id)
  return { project, state }
}

export async function saveNovelReview({ projectId, name, content, conclusion }) {
  if (!/^[a-z0-9][a-z0-9._-]{0,47}$/.test(String(name ?? ''))) throw new Error('name must match [a-z0-9][a-z0-9._-]{0,47}')
  if (typeof content !== 'string' || !content.trim()) throw new Error('content must be non-empty markdown')
  if (!CONCLUSIONS.includes(conclusion)) throw new Error(`conclusion must be one of ${CONCLUSIONS.join(' / ')}`)
  const dir = path.join(projectsRoot(), projectId, 'reviews')
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, `${name}.md`)
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  await writeFile(tmp, content, 'utf8')
  await rename(tmp, file)
  const meta = { name, conclusion, savedAt: new Date().toISOString() }
  await writeFile(path.join(dir, `${name}.meta.json`), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  await touchProject(projectId)
  return { file: `reviews/${name}.md`, ...meta }
}
