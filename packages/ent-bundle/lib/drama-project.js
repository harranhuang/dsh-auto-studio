/**
 * 漫剧项目的组合操作（P3）：创建（橙果项目 + 漫剧生产结构 + 设为当前项目）。
 * 工作台按钮与 Agent 工具调用同一函数，避免两套逻辑。
 */
import { createProject, setActiveProject } from './projects.js'
import { initDramaProduction } from './drama.js'

export async function createDramaProject({ title, episodeTitle, targetSeconds, activate = true }) {
  const project = await createProject({ title, type: 'drama' })
  const state = await initDramaProduction({ projectId: project.id, title: project.title, episodeTitle, targetSeconds })
  if (activate) await setActiveProject(project.id)
  return { project, state }
}
