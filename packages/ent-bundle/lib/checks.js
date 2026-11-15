/**
 * 确定性一致性检查（P7）：不调用模型，直接读项目数据产出问题清单。
 *
 * 产出：reviews/consistency-<scope>.json（可在工作台"审校结果"里看到）。
 * 检查项覆盖 MVP 验收 #4 的三类问题：人物缺失 / 设定冲突线索 / 分镜字段缺失。
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { getProject, listChapters, listStoryboards, projectsRoot, readChapter, readDoc, saveDoc } from './projects.js'

function issue(severity, code, message, detail = {}) {
  return { severity, code, message, ...detail }
}

async function safeDoc(projectId, kind, name) {
  try {
    return (await readDoc({ projectId, kind, name })).content
  } catch {
    return null
  }
}

function extractCharacters(doc) {
  if (!doc) return []
  const list = Array.isArray(doc) ? doc : Array.isArray(doc.characters) ? doc.characters : Array.isArray(doc.cards) ? doc.cards : []
  return list
    .map(entry => (typeof entry === 'string' ? entry : entry?.name))
    .filter(name => typeof name === 'string' && name.trim().length > 0)
}

async function checkNovel(projectId, issueList) {
  const charactersDoc = await safeDoc(projectId, 'characters')
  const characterNames = extractCharacters(charactersDoc)
  if (!charactersDoc) {
    issueList.push(issue('warning', 'novel/characters-missing', '缺少人物设定（characters/cards.json）。'))
  } else if (characterNames.length === 0) {
    issueList.push(issue('warning', 'novel/characters-empty', '人物设定里没有有效人物条目。'))
  }

  const outlineDoc = await safeDoc(projectId, 'outline')
  if (!outlineDoc) {
    issueList.push(issue('warning', 'novel/outline-missing', '缺少大纲（outline/outline.json）；章纲/钩子/伏笔未记录。'))
  }

  const chapters = await listChapters(projectId)
  if (chapters.length === 0) {
    issueList.push(issue('warning', 'novel/no-chapters', '还没有正式章节。'))
    return
  }

  for (const chapter of chapters) {
    if (!/^ch-\d{3}$/.test(chapter.name)) {
      issueList.push(issue('warning', 'novel/chapter-name', `章节命名不是 ch-00N：${chapter.name}`, { chapter: chapter.name }))
    }
    let content = ''
    try {
      content = (await readChapter({ projectId, name: chapter.name })).content
    } catch {
      issueList.push(issue('error', 'novel/chapter-unreadable', `章节无法读取：${chapter.name}`, { chapter: chapter.name }))
      continue
    }
    if (content.trim().length < 200) {
      issueList.push(issue('warning', 'novel/chapter-too-short', `章节过短（${content.trim().length} 字）：${chapter.name}`, { chapter: chapter.name, length: content.trim().length }))
    }
    if (characterNames.length > 0 && !characterNames.some(name => content.includes(name))) {
      issueList.push(issue('warning', 'novel/character-absent', `本章未出现任何已登记人物：${chapter.name}`, { chapter: chapter.name, characters: characterNames }))
    }
  }
}

async function checkDrama(projectId, issueList) {
  const charactersDoc = await safeDoc(projectId, 'characters')
  const characterNames = extractCharacters(charactersDoc)
  const storyboards = await listStoryboards(projectId)
  if (storyboards.length === 0) {
    issueList.push(issue('warning', 'drama/no-storyboards', '还没有分镜表。'))
    return
  }

  for (const storyboard of storyboards) {
    const script = await safeDoc(projectId, 'episode', storyboard.name)
    if (!script) {
      issueList.push(issue('warning', 'drama/episode-script-missing', `分镜 ${storyboard.name} 找不到对应剧本 episodes/${storyboard.name}.md`, { storyboard: storyboard.name }))
    }
    let shots = []
    try {
      const data = JSON.parse(await readFile(path.join(projectsRoot(), projectId, 'storyboard', `${storyboard.name}.json`), 'utf8'))
      shots = Array.isArray(data) ? data : Array.isArray(data?.shots) ? data.shots : []
    } catch {
      issueList.push(issue('error', 'drama/storyboard-unreadable', `分镜 JSON 无法解析：${storyboard.name}`, { storyboard: storyboard.name }))
      continue
    }
    if (shots.length === 0) {
      issueList.push(issue('warning', 'drama/storyboard-empty', `分镜表没有镜头：${storyboard.name}`, { storyboard: storyboard.name }))
      continue
    }

    const required = ['shot', 'durationSec', 'shotSize', 'camera', 'location', 'action', 'prompt']
    let missingReported = 0
    let totalDuration = 0
    shots.forEach((shot, index) => {
      for (const field of required) {
        if (shot?.[field] === undefined || shot[field] === null || shot[field] === '') {
          if (missingReported < 12) {
            issueList.push(issue('error', 'drama/shot-field-missing', `分镜 ${storyboard.name} 第 ${index + 1} 个镜头缺少字段：${field}`, { storyboard: storyboard.name, shotIndex: index, field }))
            missingReported += 1
          }
        }
      }
      const duration = Number(shot?.durationSec)
      if (!(duration > 0)) {
        issueList.push(issue('error', 'drama/shot-duration-invalid', `分镜 ${storyboard.name} 第 ${index + 1} 个镜头时长无效`, { storyboard: storyboard.name, shotIndex: index }))
      } else {
        totalDuration += duration
      }
      const shotNumber = Number(shot?.shot)
      if (!Number.isInteger(shotNumber) || shotNumber !== index + 1) {
        issueList.push(issue('error', 'drama/shot-numbering', `分镜 ${storyboard.name} 镜号不连续（第 ${index + 1} 个镜头为 ${shot?.shot}）`, { storyboard: storyboard.name, shotIndex: index }))
      }
      const cast = Array.isArray(shot?.characters) ? shot.characters : []
      for (const name of cast) {
        if (characterNames.length > 0 && !characterNames.includes(name)) {
          issueList.push(issue('warning', 'drama/character-unknown', `分镜 ${storyboard.name} 镜头 ${shotNumber} 的人物未登记：${name}`, { storyboard: storyboard.name, character: name }))
        }
      }
    })
    if (!(totalDuration > 0)) {
      issueList.push(issue('warning', 'drama/total-duration-invalid', `分镜 ${storyboard.name} 总时长无效`, { storyboard: storyboard.name }))
    }
  }
}

export async function runConsistencyChecks({ projectId, scope = 'all' }) {
  if (!['all', 'novel', 'drama'].includes(scope)) throw new Error('scope must be all/novel/drama')
  const project = await getProject(projectId)
  const issueList = []
  if (scope === 'all' || scope === 'novel') await checkNovel(projectId, issueList)
  if (scope === 'all' || scope === 'drama') await checkDrama(projectId, issueList)

  const summary = {
    errors: issueList.filter(item => item.severity === 'error').length,
    warnings: issueList.filter(item => item.severity === 'warning').length,
    infos: issueList.filter(item => item.severity === 'info').length,
    total: issueList.length,
  }
  const report = {
    schemaVersion: 1,
    kind: 'consistency',
    scope,
    projectId,
    projectTitle: project.title,
    checkedAt: new Date().toISOString(),
    summary,
    issues: issueList.slice(0, 200),
    truncated: issueList.length > 200,
  }
  const name = `consistency-${scope}`
  const saved = await saveDoc({ projectId, kind: 'review', name, content: report })
  return { report, reviewName: name, savedAt: saved.savedAt }
}
