/**
 * ent-bundle：Client 半（P3）。
 *
 * 侧栏入口 + 主面板工作台：
 *   - 项目总览：项目列表 / 新建 / 选择
 *   - 小说：章节编辑器（保存留 history）、候选稿 diff / 采纳 / 拒绝、审校结果、资产
 *   - 短剧·漫剧：分镜表列表、导出 CSV、资产（参考图）
 */
window.__ModuleLoader__.load({
  id: '@dsh-auto-studio/ent-bundle',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'ent-studio'
    const PANEL_LABEL = '文娱工作台'
    const TYPES = [
      { id: 'novel', label: '小说' },
      { id: 'drama', label: '短剧' },
      { id: 'comic', label: '漫剧' },
    ]
    const TYPE_LABEL = Object.fromEntries(TYPES.map(item => [item.id, item.label]))

    const COLORS = {
      text: 'var(--dsw-alias-text-primary, #1f2328)',
      muted: 'var(--dsw-alias-text-secondary, rgba(31,35,40,.62))',
      border: 'var(--dsw-alias-border, rgba(127,127,127,.28))',
      surface: 'var(--dsw-alias-bg-elevated, transparent)',
      accent: 'var(--dsw-alias-brand-primary, #247bbf)',
      accentSoft: 'var(--dsw-alias-bg-accent, rgba(36,123,191,.10))',
      danger: 'var(--dsw-alias-text-danger, #c0392b)',
      success: 'var(--dsw-alias-text-success, #1e8449)',
      codeBg: 'rgba(127,127,127,.07)',
    }

    async function api(path, options) {
      const response = await fetch('/api/ent-studio' + path, options)
      let json
      try { json = await response.json() } catch { json = null }
      if (!response.ok || !json || json.ok === false) {
        throw new Error((json && (json.error || json.message)) || ('HTTP ' + response.status))
      }
      return json
    }

    /* ------------------------------------------------------------ 基础组件 */

    function EntIcon() {
      return h('svg', {
        viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }),
        h('path', { d: 'M3 9h18' }),
        h('path', { d: 'M8 9v11' }),
        h('path', { d: 'M12 13h5' }),
        h('path', { d: 'M12 16h4' })
      )
    }

    function Button(props) {
      return h('button', {
        onClick: props.onClick, disabled: props.disabled, title: props.title,
        style: {
          fontSize: 12, lineHeight: '18px', padding: '4px 12px', borderRadius: 6,
          border: '1px solid ' + (props.danger ? COLORS.danger : props.primary ? COLORS.accent : COLORS.border),
          background: props.primary ? COLORS.accent : 'transparent',
          color: props.danger ? COLORS.danger : props.primary ? '#fff' : COLORS.text,
          cursor: props.disabled ? 'default' : 'pointer', opacity: props.disabled ? 0.5 : 1,
        },
      }, props.children)
    }

    function Card(props) {
      return h('div', { style: { border: '1px solid ' + COLORS.border, borderRadius: 10, padding: 14, background: COLORS.surface } }, props.children)
    }

    function Muted(props) {
      return h('div', { style: { fontSize: 12, color: COLORS.muted, lineHeight: 1.7 } }, props.children)
    }

    function SectionTitle(props) {
      return h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 } },
        h('div', { style: { fontSize: 13, fontWeight: 600 } }, props.title),
        props.actions
      )
    }

    function Feedback(props) {
      if (!props.message) return null
      const color = props.error ? COLORS.danger : COLORS.muted
      return h('div', { style: { fontSize: 12, color, marginBottom: 8 } }, props.message)
    }

    /* ------------------------------------------------------------ diff */

    function lineDiff(oldText, newText) {
      const a = String(oldText ?? '').split('\n')
      const b = String(newText ?? '').split('\n')
      if (a.length * b.length > 250000 || a.length > 1200 || b.length > 1200) {
        return [{ type: 'del', text: `（旧稿 ${a.length} 行，差异过大，仅显示新稿）` }].concat(b.map(text => ({ type: 'add', text })))
      }
      const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
      for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
          dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
        }
      }
      const out = []
      let i = 0, j = 0
      while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { out.push({ type: 'same', text: a[i] }); i++; j++ }
        else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: a[i] }); i++ }
        else { out.push({ type: 'add', text: b[j] }); j++ }
      }
      while (i < a.length) { out.push({ type: 'del', text: a[i] }); i++ }
      while (j < b.length) { out.push({ type: 'add', text: b[j] }); j++ }
      return out
    }

    function DiffView(props) {
      const lines = props.lines ?? []
      return h('div', {
        style: { marginTop: 8, border: '1px solid ' + COLORS.border, borderRadius: 6, overflow: 'auto', maxHeight: 260, background: COLORS.codeBg },
      },
        lines.map((line, index) => h('div', {
          key: index,
          style: {
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: 11.5, lineHeight: 1.6, padding: '0 10px', whiteSpace: 'pre-wrap',
            background: line.type === 'add' ? 'rgba(46,160,67,.14)' : line.type === 'del' ? 'rgba(248,81,73,.14)' : 'transparent',
            color: line.type === 'add' ? COLORS.success : line.type === 'del' ? COLORS.danger : COLORS.text,
          },
        }, (line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  ') + line.text))
      )
    }

    /* ------------------------------------------------------------ 项目 */

    function useProjects() {
      const [state, setState] = React.useState({ status: 'loading', projects: [], error: null })
      const load = React.useCallback(async () => {
        try {
          const json = await api('/projects')
          setState({ status: 'ready', projects: json.projects ?? [], error: null })
        } catch (error) {
          setState({ status: 'error', projects: [], error: String(error?.message ?? error) })
        }
      }, [])
      React.useEffect(() => { void load() }, [load])
      return [state, load]
    }

    function useOverview(projectId) {
      const [state, setState] = React.useState({ status: 'loading', data: null, error: null })
      const load = React.useCallback(async () => {
        if (!projectId) return
        try {
          const data = await api(`/projects/${projectId}/overview`)
          setState({ status: 'ready', data, error: null })
        } catch (error) {
          setState({ status: 'error', data: null, error: String(error?.message ?? error) })
        }
      }, [projectId])
      React.useEffect(() => { void load() }, [load])
      return [state, load]
    }

    function ProjectHeader(props) {
      const { project } = props
      return h(Card, null,
        h('div', { style: { fontSize: 14, fontWeight: 600, marginBottom: 4 } }, project.title),
        h('div', { style: { fontSize: 12, color: COLORS.muted } },
          `${TYPE_LABEL[project.type] ?? project.type} · ${project.id} · 更新于 ${String(project.updatedAt).replace('T', ' ').slice(0, 19)}`)
      )
    }

    function ProjectOverview(props) {
      const { state, reload } = props
      const [title, setTitle] = React.useState('')
      const [type, setType] = React.useState('novel')
      const [busy, setBusy] = React.useState(false)
      const [message, setMessage] = React.useState(null)

      async function create() {
        if (!title.trim() || busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api('/projects', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: title.trim(), type }),
          })
          setTitle('')
          setMessage('已创建：' + json.project.title)
          await reload()
          props.onSelect(json.project.id)
        } catch (error) {
          setMessage('创建失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 18 } },
        h(Card, null,
          h(SectionTitle, { title: '新建项目' }),
          h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
            h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: COLORS.muted } }, '项目名',
              h('input', {
                value: title, onChange: event => setTitle(event.target.value),
                placeholder: '例如：都市悬疑短剧 / 长篇小说',
                style: { width: 260, fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text },
              })
            ),
            h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: COLORS.muted } }, '类型',
              h('select', {
                value: type, onChange: event => setType(event.target.value),
                style: { fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text },
              }, TYPES.map(item => h('option', { key: item.id, value: item.id }, item.label)))
            ),
            h(Button, { primary: true, disabled: busy || !title.trim(), onClick: create }, busy ? '创建中…' : '创建项目')
          ),
          message ? h('div', { style: { marginTop: 8, fontSize: 12, color: COLORS.muted } }, message) : null
        ),
        h('div', null,
          h(SectionTitle, { title: '全部项目', actions: h(Muted, null, state.status === 'loading' ? '加载中…' : `${state.projects.length} 个`) }),
          state.status === 'error'
            ? h('div', { style: { fontSize: 12, color: COLORS.danger } }, '加载失败：' + state.error)
            : state.projects.length === 0
              ? h(Muted, null, '还没有项目。先创建一个，或在会话里让 Agent 调用 ent_project_create。')
              : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 } },
                  state.projects.map(project => h('button', {
                    key: project.id, onClick: () => props.onSelect(project.id),
                    style: {
                      textAlign: 'left', cursor: 'pointer', padding: 12, borderRadius: 10,
                      border: '1px solid ' + (props.selectedId === project.id ? COLORS.accent : COLORS.border),
                      background: props.selectedId === project.id ? COLORS.accentSoft : COLORS.surface,
                      color: COLORS.text,
                    },
                  },
                    h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 4 } }, project.title),
                    h('div', { style: { fontSize: 11, color: COLORS.muted } }, `${TYPE_LABEL[project.type] ?? project.type} · ${project.id}`),
                    h('div', { style: { fontSize: 11, color: COLORS.muted, marginTop: 4 } }, '更新于 ' + String(project.updatedAt).replace('T', ' ').slice(0, 19))
                  ))
                )
        )
      )
    }

    /* ------------------------------------------------------------ 资产 */

    function AssetsPanel(props) {
      const { project, onChanged } = props
      const [state, setState] = React.useState({ assets: [], provider: null, ttsProvider: null, loading: true })
      const [tasks, setTasks] = React.useState([])
      const [prompt, setPrompt] = React.useState('')
      const [imageName, setImageName] = React.useState('')
      const [speechText, setSpeechText] = React.useState('')
      const [speechName, setSpeechName] = React.useState('')
      const [voice, setVoice] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [message, setMessage] = React.useState(null)
      const seenSucceeded = React.useRef(new Set())

      const load = React.useCallback(async () => {
        try {
          const json = await api(`/projects/${project.id}/assets`)
          setState({ assets: json.assets ?? [], provider: json.provider ?? null, ttsProvider: json.ttsProvider ?? null, loading: false })
        } catch (error) {
          setState({ assets: [], provider: null, ttsProvider: null, loading: false })
          setMessage('资产加载失败：' + String(error?.message ?? error))
        }
      }, [project.id])

      const loadTasks = React.useCallback(async () => {
        try {
          const json = await api(`/projects/${project.id}/tasks`)
          setTasks(json.tasks ?? [])
        } catch { /* 任务接口失败不阻塞资产 */ }
      }, [project.id])

      React.useEffect(() => { void load(); void loadTasks() }, [load, loadTasks])
      React.useEffect(() => {
        const timer = setInterval(() => { void loadTasks() }, 2000)
        return () => clearInterval(timer)
      }, [loadTasks])
      React.useEffect(() => {
        const fresh = tasks.filter(task => task.status === 'succeeded' && !seenSucceeded.current.has(task.id))
        if (fresh.length === 0) return
        for (const task of fresh) seenSucceeded.current.add(task.id)
        void load()
        if (onChanged) void onChanged()
      }, [tasks, load, onChanged])

      async function startTask(body) {
        if (busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/tasks`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          setMessage(`已加入任务队列：${json.task.id}（${json.task.status}）`)
          await loadTasks()
        } catch (error) {
          setMessage('任务创建失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      async function generateImage() {
        if (!prompt.trim() || busy) return
        const assetName = (imageName.trim() || ('img-' + Date.now().toString(36))).toLowerCase().replace(/[^a-z0-9._-]/g, '-')
        await startTask({ kind: 'image', prompt: prompt.trim(), name: assetName })
        setPrompt(''); setImageName('')
      }

      async function generateSpeech() {
        if (!speechText.trim() || busy) return
        const assetName = (speechName.trim() || ('vo-' + Date.now().toString(36))).toLowerCase().replace(/[^a-z0-9._-]/g, '-')
        await startTask({ kind: 'tts', text: speechText.trim(), name: assetName, voice: voice.trim() || undefined })
        setSpeechText(''); setSpeechName(''); setVoice('')
      }

      async function taskAction(task, action) {
        try {
          await api(`/projects/${project.id}/tasks/${task.id}/${action}`, { method: 'POST' })
          await loadTasks()
        } catch (error) {
          setMessage('任务操作失败：' + String(error?.message ?? error))
        }
      }

      const provider = state.provider
      const ttsProvider = state.ttsProvider
      const images = state.assets.filter(asset => String(asset.mime ?? '').startsWith('image/') || asset.kind === 'image')
      const audios = state.assets.filter(asset => String(asset.mime ?? '').startsWith('audio/') || asset.kind === 'audio')
      const activeTasks = tasks.filter(task => task.status === 'queued' || task.status === 'running')
      const recentTasks = tasks.slice(0, 8)
      const inputStyle = { flex: '1 1 320px', fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text }
      const statusColor = status => status === 'succeeded' ? COLORS.success : status === 'failed' ? COLORS.danger : status === 'cancelled' ? COLORS.muted : COLORS.accent

      return h(Card, null,
        h(SectionTitle, { title: '资产 / 生成任务' }),
        h(Feedback, { message }),

        recentTasks.length > 0
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 } },
              recentTasks.map(task => h('div', {
                key: task.id,
                style: { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', border: '1px solid ' + COLORS.border, borderRadius: 8, padding: '8px 10px' },
              },
                h('div', null,
                  h('div', { style: { fontSize: 12, fontWeight: 600 } },
                    `${task.kind === 'image' ? '图像' : '配音'} · ${task.params?.name ?? ''} `,
                    h('span', { style: { color: statusColor(task.status) } }, task.status)
                  ),
                  h('div', { style: { fontSize: 11, color: COLORS.muted } },
                    task.error ? String(task.error).slice(0, 160) : (task.file ? `已产出 ${task.file}${task.costUsd != null ? ' · $' + task.costUsd : ''}` : task.id))
                ),
                h('div', { style: { display: 'flex', gap: 6 } },
                  (task.status === 'queued' || task.status === 'running')
                    ? h(Button, { danger: true, onClick: () => taskAction(task, 'cancel') }, '取消')
                    : null,
                  (task.status === 'failed' || task.status === 'cancelled')
                    ? h(Button, { onClick: () => taskAction(task, 'retry') }, '重试')
                    : null
                )
              ))
            )
          : null,
        activeTasks.length > 0 ? h(Muted, null, `进行中：${activeTasks.length} 个任务；完成后资产会自动刷新。`) : null,

        h('div', { style: { fontSize: 12, fontWeight: 600, margin: '4px 0 6px' } }, '图像'),
        provider && !provider.configured
          ? h(Muted, null, '未配置图像供应商。设置 ENT_IMAGE_BASE_URL / ENT_IMAGE_API_KEY 后重启实例；Agent 也可调用 ent_task_start。')
          : h(Muted, null, `图像供应商：${provider?.model ?? '?'}，单张约 $${provider?.costUsd ?? '?'}，项目预算 $${provider?.budgetUsd ?? '?'}。`),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8, marginBottom: 10 } },
          h('input', {
            value: prompt, onChange: event => setPrompt(event.target.value), placeholder: '图像提示词（如：雨夜霓虹街道，女主撑伞，电影感）',
            style: inputStyle,
          }),
          h('input', {
            value: imageName, onChange: event => setImageName(event.target.value), placeholder: '资产名（可选，如 cover-001）',
            style: { width: 190, fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text },
          }),
          h(Button, { primary: true, disabled: busy || !prompt.trim() || !provider?.configured, onClick: generateImage }, busy ? '提交中…' : '生成图像')
        ),
        images.length === 0
          ? h(Muted, null, '还没有图片资产。')
          : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 } },
              images.map(asset => h('div', { key: asset.id, style: { border: '1px solid ' + COLORS.border, borderRadius: 8, padding: 8 } },
                h('img', {
                  src: `/api/ent-studio/projects/${project.id}/assets/${asset.file}`,
                  alt: asset.prompt ?? asset.id,
                  style: { width: '100%', height: 110, objectFit: 'cover', borderRadius: 6, display: 'block', background: COLORS.codeBg },
                }),
                h('div', { style: { fontSize: 11, marginTop: 6, fontWeight: 600 } }, asset.id),
                h('div', { style: { fontSize: 10.5, color: COLORS.muted, marginTop: 2, maxHeight: 30, overflow: 'hidden' } }, asset.prompt ?? ''),
                h('div', { style: { fontSize: 10.5, color: COLORS.muted } }, `${asset.model ?? ''} · $${asset.costUsd ?? 0}`)
              ))
            ),

        h('div', { style: { height: 1, background: COLORS.border, margin: '14px 0' } }),
        h('div', { style: { fontSize: 12, fontWeight: 600, margin: '4px 0 6px' } }, '配音 / TTS'),
        ttsProvider && !ttsProvider.configured
          ? h(Muted, null, '未配置 TTS 供应商。设置 ENT_TTS_BASE_URL / ENT_TTS_API_KEY（或复用图像供应商环境变量）后重启实例。')
          : h(Muted, null, `TTS：${ttsProvider?.model ?? '?'} · 音色 ${ttsProvider?.voice ?? '?'} · 单次约 $${ttsProvider?.costUsd ?? '?'} · 预算 $${ttsProvider?.budgetUsd ?? '?'}。`),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8, marginBottom: 10, alignItems: 'flex-start' } },
          h('textarea', {
            value: speechText, onChange: event => setSpeechText(event.target.value),
            placeholder: '台词/旁白（≤5000 字）',
            style: { ...inputStyle, minHeight: 54, resize: 'vertical', fontFamily: 'inherit' },
          }),
          h('input', {
            value: voice, onChange: event => setVoice(event.target.value), placeholder: '音色（可选，如 alloy / 角色音色 id）',
            style: { width: 190, fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text },
          }),
          h('input', {
            value: speechName, onChange: event => setSpeechName(event.target.value), placeholder: '资产名（可选，如 vo-ep001-001）',
            style: { width: 190, fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text },
          }),
          h(Button, { primary: true, disabled: busy || !speechText.trim() || !ttsProvider?.configured, onClick: generateSpeech }, busy ? '提交中…' : '生成配音')
        ),
        audios.length === 0
          ? h(Muted, null, '还没有配音资产。')
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
              audios.map(asset => h('div', { key: asset.id, style: { border: '1px solid ' + COLORS.border, borderRadius: 8, padding: 8 } },
                h('div', { style: { fontSize: 11.5, fontWeight: 600, marginBottom: 4 } }, `${asset.id} · ${asset.model ?? ''} · ${asset.voice ?? ''}`),
                h('audio', {
                  controls: true,
                  src: `/api/ent-studio/projects/${project.id}/assets/${asset.file}`,
                  style: { width: '100%', height: 30 },
                }),
                h('div', { style: { fontSize: 10.5, color: COLORS.muted, marginTop: 4 } }, String(asset.text ?? '').slice(0, 120))
              ))
            )
      )
    }

    /* ------------------------------------------------------------ 小说 */

    function NovelWorkbench(props) {
      const { project } = props
      const [state, reload] = useOverview(project?.id)
      const [message, setMessage] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [selectedChapter, setSelectedChapter] = React.useState(null)
      const [chapterDraft, setChapterDraft] = React.useState('')
      const [diffs, setDiffs] = React.useState({})
      const [history, setHistory] = React.useState([])

      if (!project) return h(Muted, null, '先在「项目总览」选择一个项目（或新建一个）。')

      async function openChapter(name) {
        setSelectedChapter(name); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/chapters/${encodeURIComponent(name)}`)
          setChapterDraft(json.content ?? '')
          const historyJson = await api(`/projects/${project.id}/chapters/${encodeURIComponent(name)}/history`)
          setHistory(historyJson.history ?? [])
        } catch (error) {
          setHistory([])
          setMessage('章节读取失败：' + String(error?.message ?? error))
        }
      }

      async function saveChapter() {
        if (!selectedChapter || busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/chapters/${encodeURIComponent(selectedChapter)}`, {
            method: 'PUT', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ content: chapterDraft }),
          })
          setMessage(json.historyFile ? `已保存，旧版已存入 ${json.historyFile}` : '已保存')
          await reload()
        } catch (error) {
          setMessage('保存失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      async function runChecks() {
        if (busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/checks`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ scope: 'novel' }),
          })
          const summary = json.report?.summary ?? {}
          setMessage(`一致性检查完成：错误 ${summary.errors ?? 0} · 警告 ${summary.warnings ?? 0} · 共 ${summary.total ?? 0} 项（已写入 reviews/）`)
          await reload()
        } catch (error) {
          setMessage('检查失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      async function restoreHistory(file) {
        if (!selectedChapter || busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/chapters/${encodeURIComponent(selectedChapter)}/rollback`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ file }),
          })
          setMessage(`已恢复 ${json.restoredFrom}（当前版本已存入 ${json.historyFile ?? 'history/'}）`)
          await openChapter(selectedChapter)
          await reload()
        } catch (error) {
          setMessage('恢复失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      async function act(kind, candidateId) {
        if (busy) return
        setBusy(true); setMessage(null)
        try {
          if (kind === 'accept') await api(`/projects/${project.id}/candidates/${candidateId}/accept`, { method: 'POST' })
          if (kind === 'reject') await api(`/projects/${project.id}/candidates/${candidateId}/reject`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: '工作台手动拒绝' }) })
          if (kind === 'diff') {
            const json = await api(`/projects/${project.id}/candidates/${candidateId}`)
            let base = ''
            try {
              const chapter = await api(`/projects/${project.id}/chapters/${encodeURIComponent(json.chapter)}`)
              base = chapter.content ?? ''
            } catch { /* 章节不存在：全部视为新增 */ }
            setDiffs(prev => ({ ...prev, [candidateId]: lineDiff(base, json.content ?? '') }))
            return
          }
          await reload()
          setMessage(kind === 'accept' ? '已采纳并写入正式正文' : '已拒绝该候选稿')
        } catch (error) {
          setMessage('操作失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      async function exportNovel() {
        if (busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/export`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'novel' }) })
          setMessage(`已导出：${json.path}（${json.chapters} 章）`)
        } catch (error) {
          setMessage('导出失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      const data = state.data
      const pending = (data?.candidates ?? []).filter(candidate => candidate.status === 'pending')
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(ProjectHeader, { project }),
        h(Feedback, { message }),
        h(Card, null,
          h(SectionTitle, { title: '章节', actions: h('div', { style: { display: 'flex', gap: 6 } },
            h(Button, { onClick: runChecks, disabled: busy }, '一致性检查'),
            h(Button, { onClick: exportNovel, disabled: busy || (data?.chapters ?? []).length === 0 }, '导出小说 md')
          ) }),
          (data?.chapters ?? []).length === 0
            ? h(Muted, null, '还没有正式章节。让 Agent 用 ent_chapter_candidate_save 产出候选稿，采纳后才会出现在这里。')
            : h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 } },
                data.chapters.map(chapter => h('button', {
                  key: chapter.name, onClick: () => openChapter(chapter.name),
                  style: {
                    fontSize: 12, padding: '3px 10px', borderRadius: 999, cursor: 'pointer',
                    border: '1px solid ' + (selectedChapter === chapter.name ? COLORS.accent : COLORS.border),
                    background: selectedChapter === chapter.name ? COLORS.accentSoft : 'transparent',
                    color: COLORS.text,
                  },
                }, chapter.name))
              )
        ),
        selectedChapter
          ? h(Card, null,
              h(SectionTitle, { title: `编辑：${selectedChapter}`, actions: h(Button, { primary: true, disabled: busy, onClick: saveChapter }, busy ? '保存中…' : '保存') }),
              h('textarea', {
                value: chapterDraft, onChange: event => setChapterDraft(event.target.value),
                style: {
                  width: '100%', minHeight: 240, fontSize: 13, lineHeight: 1.7, padding: 12, borderRadius: 8,
                  border: '1px solid ' + COLORS.border, background: COLORS.codeBg, color: COLORS.text,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', resize: 'vertical',
                },
              }),
              h('div', { style: { marginTop: 10 } },
                h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 6 } }, `历史版本（${history.length}）`),
                history.length === 0
                  ? h(Muted, null, '暂无历史版本；再次保存后会出现。')
                  : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                      history.slice(0, 8).map(item => h('div', {
                        key: item.file,
                        style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 11.5, color: COLORS.muted, border: '1px solid ' + COLORS.border, borderRadius: 6, padding: '4px 8px' },
                      },
                        h('span', null, `${item.file} · ${item.updatedAt.replace('T', ' ').slice(0, 19)} · ${item.bytes} 字节`),
                        h(Button, { disabled: busy, onClick: () => restoreHistory(item.file) }, '恢复')
                      ))
                    )
              )
            )
          : null,
        h(Card, null,
          h(SectionTitle, { title: `待采纳候选稿（${pending.length}）` }),
          pending.length === 0
            ? h(Muted, null, '没有待处理候选稿。在会话里让 Agent 生成候选稿（不会直接覆盖正文）。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                pending.map(candidate => h('div', {
                  key: candidate.id, style: { border: '1px solid ' + COLORS.border, borderRadius: 8, padding: 12 },
                },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' } },
                    h('div', { style: { fontSize: 13, fontWeight: 600 } }, `${candidate.chapter} · ${candidate.id}`),
                    h('div', { style: { display: 'flex', gap: 8 } },
                      h(Button, { onClick: () => act('diff', candidate.id), disabled: busy }, diffs[candidate.id] ? '收起 diff' : '对比 diff'),
                      h(Button, { primary: true, disabled: busy, onClick: () => act('accept', candidate.id) }, '采纳'),
                      h(Button, { danger: true, disabled: busy, onClick: () => act('reject', candidate.id) }, '拒绝')
                    )
                  ),
                  candidate.note ? h('div', { style: { fontSize: 12, color: COLORS.muted, marginTop: 4 } }, candidate.note) : null,
                  diffs[candidate.id] ? h(DiffView, { lines: diffs[candidate.id] }) : null
                ))
              )
        ),
        (data?.reviews ?? []).length > 0
          ? h(Card, null,
              h(SectionTitle, { title: '审校结果' }),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                data.reviews.map(review => h('div', { key: review.name, style: { fontSize: 12, color: COLORS.muted } },
                  `${review.name} · ${review.updatedAt.replace('T', ' ').slice(0, 19)} · ` +
                  (review.content?.kind === 'consistency' && review.content.summary
                    ? `错误 ${review.content.summary.errors ?? 0} · 警告 ${review.content.summary.warnings ?? 0} · 共 ${review.content.summary.total ?? 0} 项`
                    : (review.content && review.content.summary ? String(review.content.summary).slice(0, 160) : '已记录'))
                ))
              )
            )
          : null,
        h(AssetsPanel, { project, onChanged: reload })
      )
    }

    /* ------------------------------------------------------------ 短剧 */

    function DramaWorkbench(props) {
      const { project } = props
      const [state, reload] = useOverview(project?.id)
      const [message, setMessage] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      if (!project) return h(Muted, null, '先在「项目总览」选择一个项目（或新建一个）。')

      async function exportCsv(name) {
        if (busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/export`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'storyboard', name }) })
          setMessage(`已导出：${json.path}（${json.shots} 镜）`)
        } catch (error) {
          setMessage('导出失败：' + String(error?.message ?? error))
        } finally { setBusy(false); void reload() }
      }

      async function runChecks() {
        if (busy) return
        setBusy(true); setMessage(null)
        try {
          const json = await api(`/projects/${project.id}/checks`, {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ scope: 'drama' }),
          })
          const summary = json.report?.summary ?? {}
          setMessage(`分镜检查完成：错误 ${summary.errors ?? 0} · 警告 ${summary.warnings ?? 0} · 共 ${summary.total ?? 0} 项（已写入 reviews/）`)
          await reload()
        } catch (error) {
          setMessage('检查失败：' + String(error?.message ?? error))
        } finally { setBusy(false) }
      }

      const storyboards = state.data?.storyboards ?? []
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(ProjectHeader, { project }),
        h(Feedback, { message }),
        h(Card, null,
          h(SectionTitle, { title: '分镜表', actions: h(Button, { onClick: runChecks, disabled: busy }, '一致性检查') }),
          storyboards.length === 0
            ? h(Muted, null, '还没有分镜表。让 Agent 用 ent_doc_save kind=storyboard name=ep-001 写入结构化镜头数组。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                storyboards.map(storyboard => h('div', {
                  key: storyboard.name,
                  style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, border: '1px solid ' + COLORS.border, borderRadius: 8, padding: 10 },
                },
                  h('div', null,
                    h('div', { style: { fontSize: 13, fontWeight: 600 } }, storyboard.name),
                    h('div', { style: { fontSize: 11, color: COLORS.muted } }, `${storyboard.shots} 镜 · ${storyboard.bytes} 字节`)
                  ),
                  h(Button, { onClick: () => exportCsv(storyboard.name), disabled: busy || storyboard.shots === 0 }, '导出 CSV')
                ))
              )
        ),
        h(Muted, null, '分镜字段：shot / durationSec / shotSize / camera / location / characters / action / dialogue / light / ambient / prompt / continuity。'),
        h(AssetsPanel, { project, onChanged: reload })
      )
    }

    /* ------------------------------------------------------------ 页面 */

    function Page() {
      const [state, reload] = useProjects()
      const [tab, setTab] = React.useState('projects')
      const [selectedId, setSelectedId] = React.useState(null)
      const selected = state.projects.find(project => project.id === selectedId) ?? null

      const tabs = [
        { id: 'projects', label: '项目总览' },
        { id: 'novel', label: '小说' },
        { id: 'drama', label: '短剧 / 漫剧' },
      ]

      return h('div', {
        style: {
          padding: '22px 26px 40px', maxWidth: 1000, color: COLORS.text,
          fontFamily: 'var(--dsh-font-family-base, system-ui, -apple-system, "Segoe UI", sans-serif)',
        },
      },
        h('div', { style: { marginBottom: 16 } },
          h('h1', { style: { fontSize: 22, margin: '0 0 4px', fontWeight: 600 } }, '文娱工作台 · Ent Studio'),
          h('div', { style: { fontSize: 12, color: COLORS.muted } }, '小说 / 短剧 / 漫剧的全链条生产工作台（P3：编辑、diff、审阅、资产）')
        ),
        h('div', { style: { display: 'flex', gap: 6, borderBottom: '1px solid ' + COLORS.border, marginBottom: 16 } },
          tabs.map(item => h('button', {
            key: item.id, onClick: () => setTab(item.id),
            style: {
              fontSize: 13, padding: '7px 12px', border: 'none', background: 'transparent',
              color: tab === item.id ? COLORS.text : COLORS.muted,
              borderBottom: '2px solid ' + (tab === item.id ? COLORS.accent : 'transparent'),
              cursor: 'pointer', marginBottom: -1,
            },
          }, item.label))
        ),
        tab === 'projects'
          ? h(ProjectOverview, { state, reload, selectedId, onSelect: id => setSelectedId(id) })
          : tab === 'novel'
            ? h(NovelWorkbench, { project: selected })
            : h(DramaWorkbench, { project: selected })
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: PANEL_LABEL,
        }, EntIcon))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Page))
      },
    }
  },
})
