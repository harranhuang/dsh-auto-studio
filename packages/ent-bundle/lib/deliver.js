/**
 * 交付与拼装（P6）：完整性检查、ffmpeg 预览成片、台词与字幕清单、素材清单、剪辑清单、manifest。
 *
 * - 只在本机做确定性处理，不调用云端、不扣费、不改 storyboard.json 和门禁；
 * - 每镜取最新一条状态为 succeeded 且文件存在的视频；缺失的镜头逐条列出，不补黑屏、不用关键帧冒充；
 * - 只要有镜头缺失，manifest.draft 为 true，预览文件名带 partial；
 * - 构建先写到 deliver/.build-<随机串>/，成功后整体改名，失败时旧的交付目录保持不变。
 */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { assetPath, listAssets } from './assets.js'
import { storyboardToCsv } from './drama-csv.js'
import { checkDrama, readState, readStoryboard } from './drama.js'
import { atomicWrite } from './fs-atomic.js'
import { projectsRoot, touchProject } from './projects.js'
import { readRecords, videoPath } from './video-store.js'

export const DELIVER_DIR = 'deliver'
export const FFMPEG_ENV = 'CHENGGUO_FFMPEG'

function projectDir(projectId) {
  if (typeof projectId !== 'string' || !/^p-[a-z0-9]{8}$/.test(projectId)) throw new Error('invalid projectId')
  return path.join(projectsRoot(), projectId)
}

const sha256 = data => createHash('sha256').update(data).digest('hex')
const exists = file => stat(file).then(() => true, () => false)

/* [section: ffmpeg] 查找 ffmpeg、读取时长、运行命令 */
const EXE = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'

/** 查找顺序：环境变量 CHENGGUO_FFMPEG、包内 bin/、系统 PATH。找不到返回 null；环境变量指向不存在的文件也视为找不到，不静默换别的。 */
export async function findFfmpeg() {
  const fromEnv = process.env[FFMPEG_ENV]
  if (fromEnv) return (await exists(fromEnv)) ? fromEnv : null
  const bundled = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', EXE)
  if (await exists(bundled)) return bundled
  for (const dir of String(process.env.PATH ?? '').split(path.delimiter)) {
    if (dir && (await exists(path.join(dir, EXE)))) return path.join(dir, EXE)
  }
  return null
}

function run(exe, args, { timeoutMs = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true })
    let stderr = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('ffmpeg timed out')) }, timeoutMs)
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-20000) })
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => { clearTimeout(timer); resolve({ code, stderr }) })
  })
}

/** 没有 ffprobe，用 ffmpeg -i 的输出读时长、分辨率和是否有音轨（该命令不带输出文件，退出码为 1 属正常）。 */
export async function probeClip(exe, file) {
  const { stderr } = await run(exe, ['-hide_banner', '-i', file], { timeoutMs: 30000 })
  const time = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  if (!time) throw new Error(`cannot read the duration of ${path.basename(file)}`)
  const video = /Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(stderr)
  return {
    seconds: Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]),
    width: video ? Number(video[1]) : null,
    height: video ? Number(video[2]) : null,
    hasAudio: /Stream #\S+[^\n]*Audio:/.test(stderr),
  }
}

/* [section: check] 逐镜汇总视频与关键帧，生成检查报告 */
const round2 = value => Math.round(value * 100) / 100

/**
 * 只读。每镜状态：ready（有成片也有关键帧）、missing_keyframe（有成片、没有可用关键帧，不影响拼接）、
 * missing_video（没有可用成片，预览里会缺这一镜）。成片时长以文件为准，不以分镜里写的秒数为准。
 */
export async function deliverCheck({ projectId }) {
  const [state, doc, report, records, keyframes] = await Promise.all([
    readState(projectId), readStoryboard(projectId), checkDrama({ projectId }), readRecords(projectId), listAssets({ projectId, kind: 'keyframe' }),
  ])
  const ffmpeg = await findFfmpeg()
  const keyed = new Set(keyframes.filter(item => item.file && item.status !== 'rejected' && item.status !== 'failed').map(item => item.links.shot))
  const shots = []
  for (const shot of doc.shots) {
    let video = null
    let problem = null
    const candidates = records
      .filter(item => item.shot === shot.id && item.status === 'succeeded' && item.file)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    for (const record of candidates) {
      const file = videoPath(projectId, record)
      if (!file || !(await exists(file))) { problem = problem ?? '成片文件不在项目目录里'; continue }
      const clip = { id: record.id, name: record.name, file: record.file, path: file, charged_yuan: record.charged_yuan, resolution: record.resolution, ratio: record.ratio }
      if (ffmpeg) {
        try { Object.assign(clip, await probeClip(ffmpeg, file)) } catch (error) { problem = `成片无法读取：${error.message}`; continue }
      }
      video = clip
      problem = null
      break
    }
    const keyframe = keyed.has(shot.id)
    shots.push({
      id: shot.id, order: shot.order, scene: shot.scene_id, planned_seconds: shot.duration_seconds, dialogue: Boolean(shot.dialogue),
      keyframe, video, problem, status: !video ? 'missing_video' : keyframe ? 'ready' : 'missing_keyframe',
    })
  }
  const have = shots.filter(item => item.video)
  const missing = shots.filter(item => !item.video).map(item => item.id)
  return {
    projectId,
    episode: doc.episode,
    stage: state.stage,
    gates: state.gates ?? {},
    ffmpeg: Boolean(ffmpeg),
    storyboard: { errors: report.errors, warnings: report.warnings, issues: report.issues.slice(0, 20) },
    totals: {
      shots: shots.length,
      withVideo: have.length,
      missingVideo: missing.length,
      missingKeyframe: shots.filter(item => item.status === 'missing_keyframe').length,
      plannedSeconds: report.totalSeconds,
      clipSeconds: round2(have.reduce((sum, item) => sum + (item.video.seconds ?? 0), 0)),
    },
    missing,
    complete: shots.length > 0 && missing.length === 0,
    canBuild: Boolean(ffmpeg) && have.length > 0,
    shots,
  }
}

/* [section: files] 台词 CSV、SRT、素材清单、剪辑清单（纯函数，不碰磁盘） */
const round3 = value => Math.round(value * 1000) / 1000
const pad = (value, width = 2) => String(value).padStart(width, '0')
const csvCell = value => (/[",\r\n]/.test(String(value ?? '')) ? `"${String(value).replace(/"/g, '""')}"` : String(value ?? ''))
const csvLine = cells => cells.map(csvCell).join(',')

function srtTime(seconds) {
  const total = Math.max(0, Math.round(seconds * 1000))
  return `${pad(Math.floor(total / 3600000))}:${pad(Math.floor(total / 60000) % 60)}:${pad(Math.floor(total / 1000) % 60)},${pad(total % 1000, 3)}`
}

/** 剪辑清单：只含有成片的镜头，按镜序排列，时间轴按成片实际时长累加（缺失镜头不占时间）。 */
export function buildCutList(check) {
  let cursor = 0
  const clips = []
  for (const shot of check.shots) {
    if (!shot.video) continue
    const seconds = shot.video.seconds ?? shot.planned_seconds
    clips.push({ order: clips.length + 1, shot: shot.id, scene: shot.scene, file: shot.video.file, clip_name: shot.video.name, start: round3(cursor), end: round3(cursor + seconds), seconds: round3(seconds) })
    cursor += seconds
  }
  return clips
}

/** 台词清单：全部有对白的镜头；没有成片的镜头照样列出，起止时间留空并标 missing_video，方便补拍后对照。 */
export function buildDialogueCsv(doc, cutList) {
  const timing = new Map(cutList.map(clip => [clip.shot, clip]))
  const rows = [csvLine(['镜号', '场次', '人物', '对白', '预览起点(秒)', '预览终点(秒)', '状态'])]
  for (const shot of doc.shots) {
    if (!shot.dialogue) continue
    const clip = timing.get(shot.id)
    rows.push(csvLine([shot.id, shot.scene_id, shot.characters.join('/'), shot.dialogue, clip ? clip.start : '', clip ? clip.end : '', clip ? 'in_preview' : 'missing_video']))
  }
  return `﻿${rows.join('\r\n')}\r\n`
}

/** 旁挂字幕：每条对白覆盖它所在镜头的整段成片；对白原文取自分镜，不改写；没有成片的镜头不出现。 */
export function buildSrt(doc, cutList) {
  const dialogue = new Map(doc.shots.map(shot => [shot.id, shot.dialogue]))
  const entries = cutList.filter(clip => dialogue.get(clip.shot))
  return entries.map((clip, index) => `${index + 1}\n${srtTime(clip.start)} --> ${srtTime(clip.end)}\n${dialogue.get(clip.shot)}\n`).join('\n')
}

/** 素材清单：用到的成片与图片（不含被拒绝和失败的），不含提示词。 */
export function buildAssetList(check, images) {
  return {
    schema_version: '1.0',
    videos: check.shots.filter(item => item.video).map(item => ({ shot: item.id, file: item.video.file, seconds: item.video.seconds ?? null, resolution: item.video.resolution ?? null, ratio: item.video.ratio ?? null, charged_yuan: item.video.charged_yuan ?? null })),
    images: images.map(item => ({ asset: item.id, name: item.name, kind: item.kind, status: item.status, file: item.file, links: item.links, charged_yuan: item.charged_yuan ?? null })),
  }
}

/** 读已构建的交付清单；还没构建过返回 null。 */
export async function readDeliverManifest(projectId) {
  try {
    return JSON.parse(await readFile(path.join(projectDir(projectId), DELIVER_DIR, 'manifest.json'), 'utf8'))
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

/** 读预览成片字节。文件名取自 manifest，且必须落在 deliver/ 之内。 */
export async function readDeliverPreview(projectId) {
  const manifest = await readDeliverManifest(projectId)
  const entry = manifest?.files?.find(item => item.role === 'preview')
  if (!entry) throw Object.assign(new Error('no preview yet: build the delivery folder first'), { status: 404 })
  const root = path.join(projectDir(projectId), DELIVER_DIR)
  const full = path.resolve(root, entry.path)
  if (!full.startsWith(root + path.sep)) throw Object.assign(new Error('invalid preview path'), { status: 404 })
  return { entry, buffer: await readFile(full) }
}

/* [section: build] 构建交付目录与 manifest */
const building = new Set()
const json = value => `${JSON.stringify(value, null, 2)}\n`
const even = value => Math.max(2, Math.round(value / 2) * 2)
const ROLES = { 'storyboard.csv': 'storyboard', 'dialogue.csv': 'dialogue', 'subtitles.srt': 'subtitles', 'assets.json': 'asset-list', 'cut-list.json': 'cut-list' }

/** 统一规格拼接：缩放补边、24fps、yuv420p；成片没有音轨就给它配同样长的静音轨，保证 concat 的音视频成对。 */
function filterGraph(clips, width, height) {
  const parts = []
  clips.forEach((clip, k) => {
    parts.push(`[${clip.vi}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p[v${k}]`)
    parts.push(`[${clip.ai}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${k}]`)
  })
  parts.push(`${clips.map((_, k) => `[v${k}][a${k}]`).join('')}concat=n=${clips.length}:v=1:a=1[v][a]`)
  return parts.join(';')
}

/**
 * 构建交付目录。先在项目目录下的暂存目录里生成全部文件，成功后把旧 deliver/ 换成新的；
 * 任何一步失败，旧的交付目录原样保留。同一项目同一时刻只允许一次构建。
 */
export async function deliverBuild({ projectId }) {
  const dir = projectDir(projectId)
  if (building.has(projectId)) throw new Error('a delivery build is already running for this project')
  building.add(projectId)
  const stage = path.join(dir, `.deliver-build-${randomBytes(4).toString('hex')}`)
  try {
    const check = await deliverCheck({ projectId })
    const exe = await findFfmpeg()
    if (!exe) throw new Error(`ffmpeg not found: set ${FFMPEG_ENV} or put ffmpeg on PATH. Only delivery needs it.`)
    const cutList = buildCutList(check)
    if (cutList.length === 0) throw new Error(`no finished video clips yet, nothing to assemble. Shots without a video: ${check.missing.join(', ') || '(no shots)'}`)
    const doc = await readStoryboard(projectId)
    const images = []
    for (const item of await listAssets({ projectId })) {
      if (item.file && item.status !== 'rejected' && item.status !== 'failed' && (await exists(assetPath(projectId, item)))) images.push(item)
    }
    await mkdir(path.join(stage, 'assets', 'videos'), { recursive: true })
    await mkdir(path.join(stage, 'assets', 'images'), { recursive: true })
    const withVideo = check.shots.filter(item => item.video)
    const width = even(withVideo[0].video.width ?? 480)
    const height = even(withVideo[0].video.height ?? 854)
    const args = ['-y', '-hide_banner']
    const clips = []
    let input = 0
    for (const shot of withVideo) {
      const clip = { vi: input }
      args.push('-i', shot.video.path)
      input += 1
      if (shot.video.hasAudio) clip.ai = clip.vi
      else { args.push('-f', 'lavfi', '-t', String(shot.video.seconds), '-i', 'anullsrc=r=44100:cl=stereo'); clip.ai = input; input += 1 }
      clips.push(clip)
    }
    const previewName = check.complete ? 'preview.mp4' : 'preview-partial.mp4'
    const made = await run(exe, [...args, '-filter_complex', filterGraph(clips, width, height), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', path.join(stage, previewName)])
    if (made.code !== 0) throw new Error(`ffmpeg failed: ${made.stderr.split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300)}`)
    const preview = await probeClip(exe, path.join(stage, previewName))
    const texts = { 'storyboard.csv': storyboardToCsv(doc), 'dialogue.csv': buildDialogueCsv(doc, cutList), 'subtitles.srt': buildSrt(doc, cutList), 'assets.json': json(buildAssetList(check, images)), 'cut-list.json': json({ schema_version: '1.0', clips: cutList }) }
    for (const [name, content] of Object.entries(texts)) await writeFile(path.join(stage, name), content, 'utf8')
    const files = [[previewName, 'preview'], ...Object.keys(texts).map(name => [name, ROLES[name]])]
    for (const shot of withVideo) {
      const rel = `assets/videos/${path.basename(shot.video.path)}`
      await copyFile(shot.video.path, path.join(stage, rel))
      files.push([rel, 'clip'])
    }
    for (const item of images) {
      const rel = `assets/images/${path.basename(item.file)}`
      await copyFile(assetPath(projectId, item), path.join(stage, rel))
      files.push([rel, `image-${item.kind}`])
    }
    const listed = []
    for (const [rel, role] of files) {
      const data = await readFile(path.join(stage, rel))
      listed.push({ path: rel, role, sha256: sha256(data), bytes: data.length })
    }
    const manifest = {
      schema_version: '1.0',
      generated_at: new Date().toISOString(),
      draft: !check.complete,
      project: { id: projectId, episode: doc.episode, stage: check.stage, gates: Object.fromEntries(Object.entries(check.gates).map(([key, value]) => [key, Boolean(value?.approved)])) },
      stats: { shots: check.totals.shots, shots_in_preview: cutList.length, preview_seconds: round2(preview.seconds), planned_seconds: check.totals.plannedSeconds, storyboard_errors: check.storyboard.errors, storyboard_warnings: check.storyboard.warnings },
      missing: check.shots.filter(item => !item.video).map(item => ({ shot: item.id, scene: item.scene, reason: item.problem ?? 'no finished video' })),
      files: listed,
    }
    await writeFile(path.join(stage, 'manifest.json'), json(manifest), 'utf8')
    const target = path.join(dir, DELIVER_DIR)
    const old = path.join(dir, `.deliver-old-${randomBytes(4).toString('hex')}`)
    const hadOld = await exists(target)
    if (hadOld) await rename(target, old)
    try { await rename(stage, target) } catch (error) { if (hadOld) await rename(old, target); throw error }
    if (hadOld) await rm(old, { recursive: true, force: true })
    await touchProject(projectId)
    return { dir: DELIVER_DIR, preview: `${DELIVER_DIR}/${previewName}`, draft: manifest.draft, shotsInPreview: cutList.length, shots: check.totals.shots, missing: check.missing, previewSeconds: round2(preview.seconds), files: listed.length + 1 }
  } finally {
    building.delete(projectId)
    await rm(stage, { recursive: true, force: true }).catch(() => {})
  }
}
