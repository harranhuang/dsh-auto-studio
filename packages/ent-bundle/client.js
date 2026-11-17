/**
 * ent-bundle：橙果AI Client 半（P1 小说生产线工作台）。
 *
 * 三栏：左侧导航与小说项目；中央驾驶舱 / 设定与大纲 / 正文与审阅 / 官方技能；右侧运行状态与项目上下文。
 * 门禁批准、候选稿采纳/拒绝、正式正文编辑只在这里由用户操作；Agent 通过会话完成写作。
 * 小说模式不显示图片、视频和媒体任务界面。
 */
window.__ModuleLoader__.load({
  id: '@dsh-auto-studio/ent-bundle',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'ent-studio'
    const PANEL_LABEL = '橙果AI'
    const APPROVER = '作者'
    const STAGES = ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6']
    const GATES = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5']
    /** 门禁在哪个阶段由用户审阅批准（与 lib/novel.js 的 ENTRY_GATES 对应）。 */
    const GATE_AT_STAGE = { G0: 'S0', G1: 'S1', G2: 'S3', G3: 'S4', G4: 'S5', G5: 'S6' }
    const GATE_REVIEW = { G0: 'brief', G1: 'concepts', G2: 'outline', G3: null, G4: null, G5: 'submission' }
    const ARTIFACT_LABELS = {
      brief: '01 立项单', concepts: '02 概念方案', characters: '03 人物卡', outline: '04 大纲',
      submission: '07 投稿包', selfcheck: '08 阶段自检', coldread: '09 冷读单',
    }
    const LENGTHS = [{ id: 'short', label: '短篇 0.8–1.5 万字' }, { id: 'medium', label: '中短篇 3–5 万字' }]
    const STYLES = [{ id: 'zhihu', label: '知乎风' }, { id: 'miniprogram', label: '小程序风' }, { id: 'dushi', label: '下沉世情风' }]

    const C = {
      text: 'var(--dsw-alias-text-primary, #2a211b)',
      muted: 'var(--dsw-alias-text-secondary, rgba(68,53,43,.62))',
      border: 'var(--dsw-alias-border, rgba(119,91,68,.22))',
      surface: 'var(--dsw-alias-bg-elevated, #fffdf9)',
      warm: 'color-mix(in srgb, var(--dsw-alias-bg-elevated, #fffdf9) 92%, #f4b066 8%)',
      accent: '#e86f24', accentStrong: '#bd4811', accentSoft: 'rgba(232,111,36,.11)',
      ink: '#3c2b21', danger: '#c0392b', success: '#1e8449', warn: '#b7791f', code: 'rgba(127,127,127,.07)',
    }
    const SERIF = 'Georgia, "Noto Serif SC", "Songti SC", serif'

    async function api(path, options) {
      const init = options?.body !== undefined && typeof options.body !== 'string'
        ? { ...options, headers: { 'content-type': 'application/json' }, body: JSON.stringify(options.body) }
        : options
      const response = await fetch('/api/ent-studio' + path, init)
      let json = null
      try { json = await response.json() } catch { json = null }
      if (!response.ok || !json || json.ok === false) throw new Error((json && json.error) || ('HTTP ' + response.status))
      return json
    }
    const errText = error => String(error?.message ?? error)
    const time = value => String(value ?? '').replace('T', ' ').slice(0, 16)

    /* ------------------------------------------------------------ 基础组件 */

    function EntIcon() {
      return h('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('path', { d: 'M3 9h18' }), h('path', { d: 'M8 9v11' }), h('path', { d: 'M12 13h5' }), h('path', { d: 'M12 16h4' }))
    }
    function ProductBrandMark(props) {
      const size = Number(props?.size) || 24
      return h('div', { 'aria-label': '橙果AI', style: { width: size, height: size, borderRadius: Math.max(6, Math.round(size * 0.28)), display: 'grid', placeItems: 'center', color: '#fff', background: C.accent, fontSize: Math.max(11, Math.round(size * 0.5)), fontWeight: 800, lineHeight: 1 } }, '橙')
    }
    function ProductBrandName() {
      return h('div', { style: { color: C.ink, fontSize: 16, fontWeight: 760, letterSpacing: '-.02em', whiteSpace: 'nowrap' } }, '橙果AI')
    }
    function Button(props) {
      const tone = props.danger ? C.danger : props.primary ? C.accent : C.border
      return h('button', {
        onClick: props.onClick, disabled: props.disabled, title: props.title,
        style: { fontSize: 12, lineHeight: '18px', padding: '4px 12px', borderRadius: 6, border: '1px solid ' + tone, background: props.primary ? C.accent : 'transparent', color: props.danger ? C.danger : props.primary ? '#fff' : C.text, cursor: props.disabled ? 'default' : 'pointer', opacity: props.disabled ? 0.5 : 1, whiteSpace: 'nowrap' },
      }, props.children)
    }
    function Card(props) {
      return h('section', { style: { border: '1px solid ' + C.border, borderRadius: 12, padding: 16, background: C.surface, ...props.style } }, props.children)
    }
    function Muted(props) { return h('div', { style: { fontSize: 12, color: C.muted, lineHeight: 1.7, ...props.style } }, props.children) }
    function Title(props) {
      return h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 } },
        h('div', { style: { fontSize: 13.5, fontWeight: 700, color: C.ink } }, props.title), props.actions ?? null)
    }
    function Notice(props) {
      if (!props.message) return null
      return h('div', { style: { fontSize: 12, color: props.error ? C.danger : C.success, background: props.error ? 'rgba(192,57,43,.07)' : 'rgba(30,132,73,.07)', borderRadius: 8, padding: '7px 10px' } }, props.message)
    }
    function Pill(props) {
      const colors = { ok: [C.success, 'rgba(30,132,73,.1)'], warn: [C.warn, 'rgba(183,121,31,.11)'], accent: [C.accentStrong, C.accentSoft], muted: [C.muted, C.code], danger: [C.danger, 'rgba(192,57,43,.09)'] }
      const [color, background] = colors[props.tone ?? 'muted']
      return h('span', { style: { fontSize: 10.5, padding: '2px 8px', borderRadius: 99, color, background, fontWeight: 650, whiteSpace: 'nowrap' } }, props.children)
    }
    function PageHead(props) {
      return h('div', { style: { marginBottom: 18 } },
        h('div', { style: { fontSize: 10.5, color: C.accentStrong, letterSpacing: '.15em', fontWeight: 750, marginBottom: 6 } }, props.kicker),
        h('h1', { style: { margin: 0, fontFamily: SERIF, color: C.ink, fontWeight: 580, fontSize: 27 } }, props.title),
        props.sub ? h('div', { style: { marginTop: 6, fontSize: 12, color: C.muted, lineHeight: 1.7 } }, props.sub) : null)
    }
    function Prose(props) {
      return h('div', { style: { whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.85, color: C.text, fontFamily: '"Noto Serif SC", "Songti SC", serif', maxHeight: props.maxHeight ?? 520, overflowY: 'auto', padding: '4px 2px' } }, props.text)
    }
    function TextArea(props) {
      return h('textarea', { value: props.value, onChange: event => props.onChange(event.target.value), style: { width: '100%', boxSizing: 'border-box', minHeight: props.minHeight ?? 360, fontSize: 13, lineHeight: 1.75, padding: 12, borderRadius: 8, border: '1px solid ' + C.border, background: C.code, color: C.text, fontFamily: 'ui-monospace, Menlo, monospace', resize: 'vertical' } })
    }
    function Select(props) {
      return h('select', { value: props.value, onChange: event => props.onChange(event.target.value), style: { width: '100%', fontSize: 12, padding: '6px 8px', borderRadius: 7, border: '1px solid ' + C.border, background: C.surface, color: C.text } },
        props.options.map(option => h('option', { key: option.id, value: option.id }, option.label)))
    }

    function lineDiff(oldText, newText) {
      const a = String(oldText ?? '').split('\n')
      const b = String(newText ?? '').split('\n')
      if (a.length > 1200 || b.length > 1200) return b.map(text => ({ type: 'add', text }))
      const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
      for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
      const out = []
      let i = 0, j = 0
      while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { out.push({ type: 'same', text: a[i] }); i++; j++ } else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: a[i] }); i++ } else { out.push({ type: 'add', text: b[j] }); j++ }
      }
      while (i < a.length) out.push({ type: 'del', text: a[i++] })
      while (j < b.length) out.push({ type: 'add', text: b[j++] })
      return out
    }
    function DiffView(props) {
      return h('div', { style: { marginTop: 10, border: '1px solid ' + C.border, borderRadius: 8, overflow: 'auto', maxHeight: 420, background: C.code } },
        props.lines.map((line, index) => h('div', { key: index, style: { fontSize: 12.5, lineHeight: 1.75, padding: '0 10px', whiteSpace: 'pre-wrap', fontFamily: '"Noto Serif SC", serif', background: line.type === 'add' ? 'rgba(46,160,67,.13)' : line.type === 'del' ? 'rgba(248,81,73,.13)' : 'transparent', color: line.type === 'del' ? C.danger : C.text } }, (line.type === 'add' ? '+ ' : line.type === 'del' ? '− ' : '  ') + line.text)))
    }

    /* ------------------------------------------------------------ 数据 hooks */

    function useLoader(loader, deps) {
      const [state, setState] = React.useState({ status: 'loading', data: null, error: null })
      const load = React.useCallback(async () => {
        try { setState({ status: 'ready', data: await loader(), error: null }) } catch (error) { setState(current => ({ status: 'error', data: current.data, error: errText(error) })) }
      }, deps)
      React.useEffect(() => { void load() }, [load])
      return [state, load]
    }

    /** 从 DSH 宿主 Controller 解析主会话与 Workspace，并写回项目。未知时只等待，不写占位值。 */
    function useHostProjectBinding(project, sessions, workspaces, onPersisted) {
      const [state, setState] = React.useState({ status: 'idle', binding: null, error: null })
      const lastPersisted = React.useRef(null)
      React.useEffect(() => {
        if (!project?.id || !sessions?.list || !workspaces?.list) { setState({ status: 'idle', binding: null, error: null }); return undefined }
        let disposed = false
        let writing = false
        const reconcile = () => {
          if (disposed) return
          const sessionState = sessions.list.getSnapshot()
          const workspaceState = workspaces.list.getSnapshot()
          if (sessionState?.phase !== 'ready' || workspaceState?.phase !== 'ready') { setState({ status: 'loading', binding: null, error: null }); return }
          const sessionId = sessionState.ids.find(id => Number(sessionState.byId[id]?.retainedBy?.mainView ?? 0) > 0)
          const workspace = sessionId ? workspaceState.items.find(item => item.sessionIds.includes(sessionId)) : undefined
          if (!sessionId || !workspace) { setState({ status: 'waiting', binding: null, error: null }); return }
          const binding = { workspaceId: workspace.workspaceId, workspacePath: workspace.path, sessionId }
          const signature = `${project.id}\n${binding.workspaceId}\n${binding.workspacePath}\n${binding.sessionId}`
          const current = project.binding
          const already = current?.workspaceId === binding.workspaceId && current?.workspacePath === binding.workspacePath && current?.sessionId === binding.sessionId
          setState({ status: already ? 'bound' : 'binding', binding, error: null })
          if (already || writing || lastPersisted.current === signature) return
          writing = true
          void api(`/projects/${project.id}/binding`, { method: 'PUT', body: binding }).then(async () => {
            if (disposed) return
            lastPersisted.current = signature
            setState({ status: 'bound', binding, error: null })
            await onPersisted?.()
          }).catch(error => { if (!disposed) setState({ status: 'error', binding, error: errText(error) }) }).finally(() => { writing = false })
        }
        const stopSessions = sessions.list.subscribe(reconcile)
        const stopWorkspaces = workspaces.list.subscribe(reconcile)
        reconcile()
        return () => { disposed = true; stopWorkspaces(); stopSessions() }
      }, [project?.id, project?.binding?.workspaceId, project?.binding?.workspacePath, project?.binding?.sessionId, sessions, workspaces, onPersisted])
      return state
    }

    /** 项目状态：Agent 在会话里写入后，工作台每 4 秒刷新一次。 */
    function useStatus(projectId) {
      const [state, setState] = React.useState({ status: 'idle', data: null, error: null })
      const load = React.useCallback(async () => {
        if (!projectId) { setState({ status: 'idle', data: null, error: null }); return }
        try { setState({ status: 'ready', data: await api(`/projects/${projectId}/status`), error: null }) } catch (error) { setState(current => ({ status: 'error', data: current.data, error: errText(error) })) }
      }, [projectId])
      React.useEffect(() => {
        void load()
        if (!projectId) return undefined
        const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 4000)
        return () => clearInterval(timer)
      }, [load, projectId])
      return [state, load]
    }

    /** 包装一次用户操作：忙碌态、成功/失败提示、完成后刷新。 */
    function useAction(reload) {
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const run = React.useCallback(async (fn, success) => {
        if (busy) return undefined
        setBusy(true); setNotice(null)
        try {
          const result = await fn()
          if (success) setNotice({ message: typeof success === 'function' ? success(result) : success })
          await reload?.()
          return result
        } catch (error) {
          setNotice({ error: true, message: errText(error) })
          return undefined
        } finally { setBusy(false) }
      }, [busy, reload])
      return { busy, notice, run, setNotice }
    }

    /* ------------------------------------------------------------ 门禁 */

    function gateBlocker(gate, status) {
      const state = status.state
      const previous = GATES[GATES.indexOf(gate) - 1]
      if (previous && !state.gates?.[previous]?.approved) return `先批准 ${previous}`
      if (STAGES.indexOf(state.stage) < STAGES.indexOf(GATE_AT_STAGE[gate])) return `到 ${GATE_AT_STAGE[gate]} 后审阅`
      const artifacts = status.gateArtifacts?.[gate] ?? []
      const open = artifacts.filter(key => !status.artifacts?.[key]?.exists || status.artifacts[key].placeholders > 0)
      if (open.length) return `${open.map(key => ARTIFACT_LABELS[key]).join('、')} 还有未填项`
      if ((gate === 'G3' || gate === 'G4') && (status.scenes ?? []).length === 0) return '还没有已采纳正文'
      return null
    }

    function GateRow(props) {
      const { gate, status, action, onOpenArtifact } = props
      const info = status.state.gates?.[gate] ?? {}
      const label = status.gateLabels?.[gate] ?? gate
      const blocker = info.approved ? null : gateBlocker(gate, status)
      const [option, setOption] = React.useState(status.state.selected_option_id || 'A')
      const review = GATE_REVIEW[gate]
      const approve = () => action.run(() => api(`/projects/${status.project.id}/gates/${gate}/approve`, { method: 'POST', body: { approvedBy: APPROVER, selectedOptionId: gate === 'G1' ? option : undefined } }), `${gate} 已批准`)
      const revoke = () => action.run(() => api(`/projects/${status.project.id}/gates/${gate}/revoke`, { method: 'POST', body: {} }), `${gate} 及之后的门禁已撤回`)
      return h('div', { style: { display: 'grid', gridTemplateColumns: '46px minmax(0,1fr) auto', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid ' + C.border } },
        h('span', { style: { fontWeight: 750, fontSize: 12, color: info.approved ? C.success : C.ink } }, gate),
        h('div', { style: { minWidth: 0 } },
          h('div', { style: { fontSize: 12.5, fontWeight: 620 } }, label),
          h('div', { style: { fontSize: 11, color: C.muted, marginTop: 2 } },
            info.approved ? `已由${info.approved_by}于 ${info.approved_at} 批准${gate === 'G1' && status.state.selected_option_id ? ` · 选定概念 ${status.state.selected_option_id}` : ''}` : (blocker ?? '可以批准'))),
        h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
          review ? h(Button, { onClick: () => onOpenArtifact(review) }, '审阅') : null,
          !info.approved && gate === 'G1' ? h('select', { value: option, onChange: event => setOption(event.target.value), style: { fontSize: 12, padding: '3px 6px', borderRadius: 6, border: '1px solid ' + C.border } }, ['A', 'B', 'C'].map(item => h('option', { key: item, value: item }, `选 ${item}`))) : null,
          info.approved
            ? h(Button, { onClick: revoke, disabled: action.busy }, '撤回')
            : h(Button, { primary: true, onClick: approve, disabled: action.busy || Boolean(blocker) }, '批准')))
    }

    /* ------------------------------------------------------------ 驾驶舱 */

    function Metric(props) {
      return h('div', { style: { minWidth: 0, padding: '13px 14px', borderRadius: 12, border: '1px solid ' + C.border, background: C.surface } },
        h('div', { style: { fontSize: 22, fontFamily: SERIF, color: C.ink, lineHeight: 1 } }, props.value),
        h('div', { style: { fontSize: 10.5, color: C.muted, marginTop: 7 } }, props.label))
    }

    function StageTrack(props) {
      const current = STAGES.indexOf(props.status.state.stage)
      return h('div', { style: { display: 'grid', gridTemplateColumns: `repeat(${STAGES.length}, minmax(0,1fr))`, gap: 6 } },
        STAGES.map((stage, index) => h('div', { key: stage, style: { borderTop: '3px solid ' + (index < current ? C.accent : index === current ? C.accentStrong : C.border), paddingTop: 7 } },
          h('div', { style: { fontSize: 10.5, fontWeight: 700, color: index <= current ? C.accentStrong : C.muted } }, stage),
          h('div', { style: { fontSize: 11.5, color: index <= current ? C.text : C.muted, marginTop: 2 } }, props.status.stageLabels?.[stage] ?? stage))))
    }

    function nextStep(status) {
      const { state, next, progress, incompleteArtifacts } = status
      if (progress.pendingCandidates > 0) return { text: `有 ${progress.pendingCandidates} 份场景候选稿等你审阅。`, tab: 'scenes', cta: '去审阅候选' }
      const gate = next.gate
      if (gate && !next.gateApproved) {
        const blocker = gateBlocker(gate, status)
        if (!blocker) return { text: `${gate}（${next.gateLabel}）可以批准；批准后 Agent 才能进入 ${next.stage} ${next.stageLabel}。`, tab: 'dashboard', cta: null }
        if (incompleteArtifacts.length) return { text: `在右侧会话里让 Agent 完成「${incompleteArtifacts.map(key => ARTIFACT_LABELS[key]).join('、')}」，完成后回来批准 ${gate}。`, tab: 'artifacts', cta: '查看产物' }
        return { text: `${gate}（${next.gateLabel}）：${blocker}。`, tab: state.stage === 'S4' ? 'scenes' : 'artifacts', cta: null }
      }
      if (next.stage) return { text: `${gate ?? '前置条件'} 已就绪；在会话里让 Agent 进入 ${next.stage} ${next.stageLabel}。`, tab: 'dashboard', cta: null }
      return { text: state.gates?.G5?.approved ? '投稿包已确认，可以导出交付包。' : '在会话里让 Agent 完成投稿包，审阅后批准 G5。', tab: 'deliver', cta: state.gates?.G5?.approved ? '导出交付包' : null }
    }

    function Dashboard(props) {
      const { status, action, go } = props
      const step = nextStep(status)
      const t = status.targets
      return h('div', null,
        h(PageHead, { kicker: 'NOVEL PROJECT', title: status.project.title, sub: `${status.labels.type} · ${status.labels.style} · ${status.labels.perspective} · 目标 ${t.charsTarget[0]}–${t.charsTarget[1]} 汉字 / ${t.sceneMin}–${t.sceneMax} 场` }),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 10 } },
          h(Metric, { value: `${status.state.stage}`, label: `当前阶段 · ${status.labels.stage}` }),
          h(Metric, { value: status.progress.scenes, label: `已采纳场次 / 目标 ${t.sceneMin}–${t.sceneMax}` }),
          h(Metric, { value: status.progress.totalChars, label: `正文汉字 / 合格 ${t.charsMin}–${t.charsMax}` }),
          h(Metric, { value: status.progress.pendingCandidates, label: '待审候选稿' })),
        h(Card, { style: { marginTop: 16 } },
          h(Title, { title: '生产进度' }),
          h(StageTrack, { status }),
          h('div', { style: { marginTop: 16, padding: '11px 13px', borderRadius: 10, background: C.accentSoft, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
            h('div', { style: { fontSize: 12.5, color: C.ink, lineHeight: 1.6 } }, h('b', null, '下一步：'), step.text),
            step.cta ? h(Button, { primary: true, onClick: () => go(step.tab) }, step.cta) : null)),
        h(Card, { style: { marginTop: 14 } },
          h(Title, { title: '门禁（只能由你批准）', actions: h(Muted, null, 'Agent 修改已批准的产物后，对应门禁会自动失效') }),
          h(Notice, action.notice ?? {}),
          GATES.map(gate => h(GateRow, { key: gate, gate, status, action, onOpenArtifact: key => go('artifacts', key) }))),
        h(Card, { style: { marginTop: 14 } },
          h(Title, { title: '怎么和 Agent 协作' }),
          h(Muted, null, '在本页右侧的会话里用一句话说目标，例如：「按立项单写 3 个概念候选」「继续写第 4–6 场」「审一下前 3 场」。Agent 会读取本项目的状态、调用官方技能并把产物写回这里；正文先进入候选区，你采纳后才成为正式稿。')))
    }

    /* ------------------------------------------------------------ 设定与大纲 */

    function Artifacts(props) {
      const { status, initial, reload } = props
      const keys = Object.keys(ARTIFACT_LABELS)
      const [selected, setSelected] = React.useState(initial && ARTIFACT_LABELS[initial] ? initial : 'brief')
      const [doc, setDoc] = React.useState({ status: 'loading', content: '', error: null })
      const [editing, setEditing] = React.useState(false)
      const [draft, setDraft] = React.useState('')
      const action = useAction(reload)
      const meta = status.artifacts?.[selected]
      const fingerprint = `${meta?.chars ?? 0}:${meta?.placeholders ?? 0}:${status.state.updated_at}`

      React.useEffect(() => { if (initial && ARTIFACT_LABELS[initial]) setSelected(initial) }, [initial])
      React.useEffect(() => {
        if (editing) return undefined
        let cancelled = false
        if (!meta?.exists) { setDoc({ status: 'missing', content: '', error: null }); return undefined }
        api(`/projects/${status.project.id}/artifacts?artifact=${selected}`)
          .then(json => { if (!cancelled) setDoc({ status: 'ready', content: json.content, error: null }) })
          .catch(error => { if (!cancelled) setDoc({ status: 'error', content: '', error: errText(error) }) })
        return () => { cancelled = true }
      }, [status.project.id, selected, fingerprint, editing])

      async function save() {
        const result = await action.run(() => api(`/projects/${status.project.id}/artifacts`, { method: 'PUT', body: { artifact: selected, content: draft } }),
          json => json.unchanged ? '内容未变化' : json.revokedGates?.length ? `已保存；${json.revokedGates.join('、')} 已失效，需要重新批准` : '已保存（旧版已存入历史）')
        if (result) setEditing(false)
      }

      return h('div', null,
        h(PageHead, { kicker: 'PLANNING', title: '设定与大纲', sub: '这些文件由 Agent 按官方技能模板写入，你也可以直接修改。修改已批准的文件会让对应门禁失效。' }),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 } },
          keys.map(key => {
            const info = status.artifacts?.[key]
            const tone = !info?.exists ? 'muted' : info.placeholders > 0 ? 'warn' : 'ok'
            return h('button', { key, onClick: () => { setSelected(key); setEditing(false) }, style: { display: 'flex', gap: 7, alignItems: 'center', fontSize: 12, padding: '5px 10px', borderRadius: 999, cursor: 'pointer', border: '1px solid ' + (selected === key ? C.accent : C.border), background: selected === key ? C.accentSoft : 'transparent', color: C.text } },
              ARTIFACT_LABELS[key], h(Pill, { tone }, !info?.exists ? '未创建' : info.placeholders > 0 ? `${info.placeholders} 处待填` : '已完成'))
          })),
        h(Card, null,
          h(Title, {
            title: `${ARTIFACT_LABELS[selected]}${meta?.exists ? ` · ${meta.chars} 汉字` : ''}`,
            actions: editing
              ? h('div', { style: { display: 'flex', gap: 6 } }, h(Button, { onClick: () => setEditing(false), disabled: action.busy }, '取消'), h(Button, { primary: true, onClick: save, disabled: action.busy || !draft.trim() }, action.busy ? '保存中…' : '保存'))
              : h(Button, { onClick: () => { setDraft(doc.content); setEditing(true) }, disabled: doc.status !== 'ready' }, '编辑'),
          }),
          h(Notice, action.notice ?? {}),
          doc.status === 'missing' ? h(Muted, null, '该文件尚未创建。') : null,
          doc.status === 'error' ? h(Notice, { error: true, message: doc.error }) : null,
          editing ? h(TextArea, { value: draft, onChange: setDraft, minHeight: 460 }) : doc.status === 'ready' ? h(Prose, { text: doc.content, maxHeight: 640 }) : null))
    }

    /* ------------------------------------------------------------ 正文与审阅 */

    function CandidateCard(props) {
      const { status, candidate, action } = props
      const [open, setOpen] = React.useState(false)
      const [data, setData] = React.useState(null)
      const [reason, setReason] = React.useState('')
      const toggle = async () => {
        if (open) { setOpen(false); return }
        try {
          const json = await api(`/projects/${status.project.id}/candidates/${candidate.id}`)
          const formal = await api(`/projects/${status.project.id}/scenes/${candidate.scene}`)
          setData({ content: json.candidate.content, base: formal.scene?.content ?? null })
          setOpen(true)
        } catch (error) { action.setNotice({ error: true, message: errText(error) }) }
      }
      const accept = () => action.run(() => api(`/projects/${status.project.id}/candidates/${candidate.id}/accept`, { method: 'POST', body: {} }), json => `已采纳为 ${json.file}${json.historyFile ? '（旧版已存入历史）' : ''}`)
      const reject = () => action.run(() => api(`/projects/${status.project.id}/candidates/${candidate.id}/reject`, { method: 'POST', body: { reason } }), '已拒绝；Agent 可以读取拒绝原因后重写')
      return h('div', { style: { border: '1px solid ' + C.border, borderRadius: 10, padding: 12 } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 } },
          h('div', null,
            h('div', { style: { fontSize: 13, fontWeight: 680 } }, `第${String(candidate.scene).padStart(2, '0')}场 · ${candidate.chars} 汉字`),
            h('div', { style: { fontSize: 11, color: C.muted, marginTop: 2 } }, `${candidate.note || '无说明'} · ${time(candidate.createdAt)}`)),
          h('div', { style: { display: 'flex', gap: 6 } },
            h(Button, { onClick: toggle }, open ? '收起' : '阅读 / 对比'),
            h(Button, { primary: true, onClick: accept, disabled: action.busy }, '采纳'))),
        open && data ? h('div', null,
          data.base === null ? h(Prose, { text: data.content }) : h(DiffView, { lines: lineDiff(data.base, data.content) }),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
            h('input', { value: reason, onChange: event => setReason(event.target.value), placeholder: '拒绝原因（会告诉 Agent 怎么改）', style: { flex: 1, fontSize: 12, padding: '6px 9px', borderRadius: 7, border: '1px solid ' + C.border, background: 'transparent', color: C.text } }),
            h(Button, { danger: true, onClick: reject, disabled: action.busy }, '拒绝'))) : null)
    }

    function SceneEditor(props) {
      const { status, scene, action, onClose } = props
      const [content, setContent] = React.useState(null)
      const [editing, setEditing] = React.useState(false)
      const [draft, setDraft] = React.useState('')
      React.useEffect(() => {
        let cancelled = false
        api(`/projects/${status.project.id}/scenes/${scene}`).then(json => { if (!cancelled) setContent(json.scene?.content ?? '') }).catch(error => action.setNotice({ error: true, message: errText(error) }))
        return () => { cancelled = true }
      }, [status.project.id, scene, status.state.updated_at])
      const save = async () => {
        const result = await action.run(() => api(`/projects/${status.project.id}/scenes/${scene}`, { method: 'PUT', body: { content: draft } }), '已保存（旧版已存入历史；正文抽检及之后的门禁需重新批准）')
        if (result) setEditing(false)
      }
      return h(Card, { style: { marginBottom: 14 } },
        h(Title, {
          title: `正式正文 · 第${String(scene).padStart(2, '0')}场`,
          actions: h('div', { style: { display: 'flex', gap: 6 } },
            editing ? h(Button, { primary: true, onClick: save, disabled: action.busy || !draft.trim() }, '保存') : h(Button, { onClick: () => { setDraft(content ?? ''); setEditing(true) }, disabled: content === null }, '编辑'),
            h(Button, { onClick: editing ? () => setEditing(false) : onClose }, editing ? '取消' : '关闭')),
        }),
        content === null ? h(Muted, null, '读取中…') : editing ? h(TextArea, { value: draft, onChange: setDraft }) : h(Prose, { text: content }))
    }

    function Scenes(props) {
      const { status, reload } = props
      const action = useAction(reload)
      const [opened, setOpened] = React.useState(null)
      const [report, setReport] = React.useState(null)
      const runCheck = () => action.run(async () => { const json = await api(`/projects/${status.project.id}/check`, { method: 'POST', body: {} }); setReport(json.report); return json }, json => `检查完成：错误 ${json.report.summary.errors} · 警告 ${json.report.summary.warnings}`)
      const t = status.targets
      const pending = status.pendingCandidates ?? []
      return h('div', null,
        h(PageHead, { kicker: 'MANUSCRIPT', title: '正文与审阅', sub: `一场一份候选稿，采纳后才写入正式正文。当前 ${status.progress.scenes} 场 / ${status.progress.totalChars} 汉字；合格区间 ${t.charsMin}–${t.charsMax} 汉字，${t.sceneMin}–${t.sceneMax} 场，每场 ${t.charsPerScene[0]}–${t.charsPerScene[1]} 汉字。` }),
        h(Notice, action.notice ?? {}),
        h(Card, { style: { marginTop: 10 } },
          h(Title, { title: `待审候选稿（${pending.length}）` }),
          pending.length === 0
            ? h(Muted, null, STAGES.indexOf(status.state.stage) < 4 ? `正文从 S4 开始。当前 ${status.state.stage}，先完成设定、大纲并批准 G2。` : '没有待审候选稿。在会话里让 Agent 写下一批场次。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, pending.map(candidate => h(CandidateCard, { key: candidate.id, status, candidate, action })))),
        h('div', { style: { marginTop: 14 } }, opened ? h(SceneEditor, { status, scene: opened, action, onClose: () => setOpened(null) }) : null),
        h(Card, null,
          h(Title, { title: '已采纳场次', actions: h(Button, { onClick: runCheck, disabled: action.busy }, '运行确定性检查') }),
          status.scenes.length === 0 ? h(Muted, null, '还没有已采纳的场次。') : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 } },
            status.scenes.map(scene => {
              const [low, high] = t.charsPerScene
              const tone = scene.chars < low || scene.chars > high ? 'warn' : 'ok'
              return h('button', { key: scene.scene, onClick: () => setOpened(scene.scene), style: { textAlign: 'left', border: '1px solid ' + (opened === scene.scene ? C.accent : C.border), borderRadius: 9, padding: '9px 10px', background: opened === scene.scene ? C.accentSoft : 'transparent', cursor: 'pointer', color: C.text } },
                h('div', { style: { fontSize: 12.5, fontWeight: 650 } }, `第${String(scene.scene).padStart(2, '0')}场`),
                h('div', { style: { marginTop: 4 } }, h(Pill, { tone }, `${scene.chars} 汉字`)))
            }))),
        report ? h(Card, { style: { marginTop: 14 } },
          h(Title, { title: `检查结果（${report.stage}）`, actions: h(Muted, null, '脚本只查结构与字数，通过不等于写得好') }),
          report.findings.length === 0 ? h(Muted, null, '没有发现问题。') : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
            report.findings.map((finding, index) => h('div', { key: index, style: { display: 'grid', gridTemplateColumns: '58px minmax(0,1fr)', gap: 8, fontSize: 12, lineHeight: 1.6 } },
              h(Pill, { tone: finding.severity === 'ERROR' ? 'danger' : finding.severity === 'WARN' ? 'warn' : 'muted' }, finding.severity),
              h('span', null, finding.message, finding.location ? h('span', { style: { color: C.muted } }, ` · ${finding.location}`) : null))))) : null)
    }

    /* ------------------------------------------------------------ 交付 */

    function Deliver(props) {
      const { status, reload } = props
      const action = useAction(reload)
      const ready = STAGES.indexOf(status.state.stage) >= 4 && status.scenes.length > 0
      const final = status.state.stage === 'S6' && status.state.gates?.G5?.approved
      const doExport = () => action.run(() => api(`/projects/${status.project.id}/export`, { method: 'POST', body: {} }), json => `已导出到 ${json.dir}/：${json.files.join('、')}（${json.scenes} 场 / ${json.chars} 汉字${json.draft ? '，阶段稿' : ''}）`)
      return h('div', null,
        h(PageHead, { kicker: 'DELIVERY', title: '导出交付包', sub: '合并已采纳正文为 全文.md，复制投稿包与项目说明，生成带 SHA-256 校验的 manifest.json。' }),
        h(Card, null,
          h(Title, { title: final ? '最终交付包' : '阶段稿导出' }),
          h(Muted, null, final ? 'G5 已批准，导出的是最终投稿包。' : ready ? '还没有完成 S6 与 G5，导出的是阶段稿（manifest 标记 draft）。' : '需要到 S4 并至少采纳一场正文。'),
          h(Notice, action.notice ?? {}),
          h('div', { style: { marginTop: 12 } }, h(Button, { primary: true, onClick: doExport, disabled: action.busy || !ready }, action.busy ? '导出中…' : '导出'))))
    }

    /* ------------------------------------------------------------ 官方技能 */

    function SkillMarket(props) {
      const { catalog, project, reloadProjects } = props
      const [category, setCategory] = React.useState('all')
      const [query, setQuery] = React.useState('')
      const action = useAction(reloadProjects)
      if (!catalog) return h(Muted, null, '技能目录加载中…')
      const projectCategories = catalog.categories.filter(item => item.projectTypes.includes(project?.type ?? 'novel')).map(item => item.id)
      const q = query.trim().toLowerCase()
      const families = catalog.families.filter(family => (category === 'all' || family.category === category)
        && (!q || [family.name, family.description, ...family.tiers.map(tier => `${tier.name} ${tier.description}`)].join(' ').toLowerCase().includes(q)))
      const choose = (family, tier) => action.run(() => api(`/projects/${project.id}/skills`, { method: 'PUT', body: { familyId: family.id, tier: tier.tier } }), `「${family.name}」已切换为${catalog.tiers[tier.tier].label}`)
      return h('div', null,
        h(PageHead, { kicker: 'OFFICIAL SKILLS', title: '橙果AI官方技能', sub: '所有技能由橙果AI官方维护并更新。每个技能家族在一个项目里只启用一个档位；只有当前项目启用的技能会进入 Agent 上下文，且正文按需加载。' }),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 } },
          [{ id: 'all', label: '全部' }, ...catalog.categories].map(item => h('button', { key: item.id, onClick: () => setCategory(item.id), style: { fontSize: 12, padding: '5px 12px', borderRadius: 999, cursor: 'pointer', border: '1px solid ' + (category === item.id ? C.accent : C.border), background: category === item.id ? C.accentSoft : 'transparent', color: C.text } }, item.label)),
          h('input', { value: query, onChange: event => setQuery(event.target.value), placeholder: '搜索技能', style: { marginLeft: 'auto', width: 200, fontSize: 12, padding: '6px 10px', borderRadius: 7, border: '1px solid ' + C.border, background: 'transparent', color: C.text } })),
        h(Notice, action.notice ?? {}),
        families.length === 0 ? h(Muted, null, '没有匹配的技能。') : null,
        families.map(family => {
          const applicable = projectCategories.includes(family.category)
          const bound = project?.skills?.[family.id]
          const categoryLabel = catalog.categories.find(item => item.id === family.category)?.label ?? family.category
          return h(Card, { key: family.id, style: { marginTop: 12 } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' } },
              h('div', null,
                h('span', { style: { fontSize: 10.5, color: C.accentStrong, fontWeight: 720, letterSpacing: '.06em', marginRight: 8 } }, categoryLabel),
                h('span', { style: { fontSize: 15, fontWeight: 720, color: C.ink } }, family.name)),
              applicable ? (bound ? h(Pill, { tone: 'ok' }, `本项目已启用 · ${catalog.tiers[bound.tier]?.label ?? bound.tier}`) : h(Pill, null, '本项目未启用')) : h(Pill, null, '用于其他项目类型')),
            h(Muted, { style: { marginTop: 4 } }, family.description),
            h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 10, marginTop: 12 } },
              ['lite', 'standard', 'full'].map(tierId => {
                const tier = family.tiers.find(item => item.tier === tierId)
                const meta = catalog.tiers[tierId]
                if (!tier) return h('div', { key: tierId, style: { border: '1px dashed ' + C.border, borderRadius: 10, padding: 12, color: C.muted, fontSize: 11.5 } }, `${meta.label} · 暂无`)
                const active = bound?.tier === tierId
                const available = tier.stage === 'available'
                return h('div', { key: tierId, style: { border: '1px solid ' + (active ? C.accent : C.border), background: active ? C.accentSoft : 'transparent', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 6 } },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                    h('span', { style: { fontSize: 12, fontWeight: 720 } }, meta.label),
                    h(Pill, { tone: tierId === 'full' ? 'warn' : 'muted' }, `消耗 ${meta.cost}`)),
                  h('div', { style: { fontSize: 13, fontWeight: 650, color: C.ink } }, tier.name, h('span', { style: { fontSize: 10.5, color: C.muted, fontWeight: 400 } }, ` v${tier.release}`)),
                  h('div', { style: { fontSize: 11.5, color: C.muted, lineHeight: 1.6, flex: 1 } }, tier.description),
                  tierId === 'full' ? h('div', { style: { fontSize: 10.5, color: C.warn } }, meta.note) : null,
                  !available ? h(Pill, null, family.category === 'drama' ? '小说验收后开放' : '后续开放')
                    : active ? h(Pill, { tone: 'ok' }, '使用中')
                      : applicable && project ? h(Button, { onClick: () => choose(family, tier), disabled: action.busy }, '切换到此档位') : null)
              })))
        }))
    }

    /* ------------------------------------------------------------ 左栏 / 右栏 / 页面 */

    function NavButton(props) {
      return h('button', { onClick: props.onClick, disabled: props.disabled, style: { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, textAlign: 'left', border: 'none', borderRadius: 9, padding: '9px 11px', cursor: props.disabled ? 'default' : 'pointer', opacity: props.disabled ? 0.45 : 1, background: props.active ? C.accentSoft : 'transparent', color: props.active ? C.accentStrong : C.text, fontSize: 12.5, fontWeight: props.active ? 650 : 500 } },
        h('span', { style: { display: 'flex', alignItems: 'center', gap: 10 } }, h('span', { style: { width: 7, height: 7, borderRadius: 99, background: props.active ? C.accent : C.border } }), props.label),
        props.badge ? h(Pill, { tone: 'accent' }, props.badge) : null)
    }

    function NewNovel(props) {
      const [title, setTitle] = React.useState('')
      const [length, setLength] = React.useState('short')
      const [style, setStyle] = React.useState('zhihu')
      const action = useAction(props.reload)
      const create = async () => {
        const json = await action.run(() => api('/projects', { method: 'POST', body: { title: title.trim(), length, style } }))
        if (json?.project) { setTitle(''); await props.onCreated(json.project.id) }
      }
      return h('div', { style: { marginTop: 14, padding: 10, borderRadius: 11, border: '1px solid ' + C.border, background: 'rgba(255,255,255,.54)', display: 'flex', flexDirection: 'column', gap: 7 } },
        h('div', { style: { fontSize: 11, fontWeight: 650 } }, '新建小说'),
        h('input', { value: title, onChange: event => setTitle(event.target.value), onKeyDown: event => { if (event.key === 'Enter' && title.trim()) void create() }, placeholder: '作品名', style: { width: '100%', boxSizing: 'border-box', border: '1px solid ' + C.border, background: C.surface, color: C.text, borderRadius: 7, padding: '7px 9px', fontSize: 12 } }),
        h(Select, { value: length, onChange: setLength, options: LENGTHS }),
        h(Select, { value: style, onChange: setStyle, options: STYLES }),
        h('button', { onClick: create, disabled: action.busy || !title.trim(), style: { border: 'none', borderRadius: 7, padding: '7px 9px', background: C.accent, color: '#fff', fontSize: 11.5, fontWeight: 650, cursor: action.busy || !title.trim() ? 'default' : 'pointer', opacity: action.busy || !title.trim() ? 0.5 : 1 } }, action.busy ? '创建中…' : '创建小说项目'),
        action.notice?.error ? h('div', { style: { color: C.danger, fontSize: 10.5 } }, action.notice.message) : null)
    }

    function ProjectRail(props) {
      const { projects, selectedId, tab, onTab, onSelect, status } = props
      const pending = status?.progress?.pendingCandidates ?? 0
      const nav = [
        { id: 'dashboard', label: '项目驾驶舱' },
        { id: 'artifacts', label: '设定与大纲' },
        { id: 'scenes', label: '正文与审阅', badge: pending > 0 ? String(pending) : null },
        { id: 'deliver', label: '导出交付' },
        { id: 'skills', label: '官方技能', always: true },
      ]
      return h('aside', { style: { minWidth: 0, borderRight: '1px solid ' + C.border, padding: '18px 14px', background: C.warm, overflowY: 'auto' } },
        h('div', { style: { fontSize: 10, letterSpacing: '.14em', color: C.muted, margin: '2px 9px 8px', fontWeight: 700 } }, '工作区'),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          nav.map(item => h(NavButton, { key: item.id, label: item.label, badge: item.badge, active: tab === item.id, disabled: !item.always && !selectedId, onClick: () => onTab(item.id) }))),
        h('div', { style: { height: 1, background: C.border, margin: '16px 8px' } }),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', margin: '0 8px 9px', fontSize: 10, color: C.muted } },
          h('span', { style: { letterSpacing: '.14em', fontWeight: 700 } }, '小说项目'), h('span', null, projects.data?.projects?.length ?? 0)),
        projects.status === 'error' ? h('div', { style: { fontSize: 11, color: C.danger, padding: 8 } }, projects.error) : null,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          (projects.data?.projects ?? []).map(project => h('button', { key: project.id, onClick: () => onSelect(project.id), style: { border: '1px solid ' + (selectedId === project.id ? 'rgba(232,111,36,.35)' : 'transparent'), background: selectedId === project.id ? 'rgba(255,255,255,.72)' : 'transparent', color: C.text, borderRadius: 9, padding: '9px 10px', textAlign: 'left', cursor: 'pointer' } },
            h('div', { style: { fontSize: 12.5, fontWeight: 620, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, project.title),
            h('div', { style: { fontSize: 10.5, color: C.muted, marginTop: 3 } }, time(project.updatedAt)))),
          projects.status === 'ready' && (projects.data?.projects ?? []).length === 0 ? h('div', { style: { padding: '8px 9px', fontSize: 11, lineHeight: 1.6, color: C.muted } }, '还没有项目。先在下方创建第一部小说。') : null),
        h(NewNovel, { reload: props.reloadProjects, onCreated: props.onCreated }))
    }

    function ContextRail(props) {
      const { bootstrap, project, status, hostBinding, catalog } = props
      const gateway = bootstrap?.gateway
      const binding = hostBinding?.binding ?? project?.binding
      const row = (label, value) => h('div', { style: { display: 'grid', gridTemplateColumns: '74px minmax(0,1fr)', gap: 8, fontSize: 10.5, lineHeight: 1.55 } },
        h('span', { style: { color: C.muted } }, label), h('span', { style: { color: C.text, wordBreak: 'break-all' } }, value || '未绑定'))
      const section = text => h('div', { style: { fontSize: 10, letterSpacing: '.14em', color: C.muted, fontWeight: 750, margin: '22px 0 10px' } }, text)
      const skillNames = Object.entries(project?.skills ?? {}).map(([familyId, entry]) => {
        const family = catalog?.families?.find(item => item.id === familyId)
        const tier = family?.tiers?.find(item => item.tier === entry.tier)
        return tier ? `${tier.name}（${catalog.tiers[entry.tier].label}）` : entry.skillId
      })
      return h('aside', { style: { borderLeft: '1px solid ' + C.border, padding: '20px 16px', background: C.surface, overflowY: 'auto' } },
        h('div', { style: { fontSize: 10, letterSpacing: '.14em', color: C.muted, fontWeight: 750, marginBottom: 10 } }, '运行状态'),
        h('div', { style: { border: '1px solid ' + C.border, borderRadius: 12, padding: 13 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, fontWeight: 650 } },
            h('span', { style: { width: 8, height: 8, borderRadius: 99, background: gateway?.configured ? C.success : '#d28b36' } }), gateway?.label ?? '正在检查服务'),
          h('div', { style: { fontSize: 10.5, color: C.muted, marginTop: 7, lineHeight: 1.55 } }, gateway?.configured ? `写作模型：${gateway.model} · 托管模式，普通用户不可修改服务地址。` : '未连接时 Agent 无法生成内容；工作台不会伪造结果。')),
        section('当前项目'),
        project ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          row('项目', project.title),
          status ? row('阶段', `${status.state.stage} ${status.labels.stage}`) : null,
          status ? row('规格', `${status.labels.type} · ${status.labels.style}`) : null,
          row('技能', skillNames.join('、')),
          row('网关', project.gatewayMode === 'customer' ? '企业自有网关' : '橙果AI托管'),
          row('Workspace', binding?.workspacePath || binding?.workspaceId),
          row('Session', binding?.sessionId),
          hostBinding?.status === 'waiting' ? row('宿主绑定', '等待主会话') : null,
          hostBinding?.status === 'error' ? row('宿主绑定', '失败：' + hostBinding.error) : null) : h(Muted, null, '尚未选择项目。'),
        section('本阶段边界'),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7, color: C.muted, fontSize: 10.5, lineHeight: 1.5 } },
          h('div', null, '• 只开放小说生产线'), h('div', null, '• 门禁与采纳只由你操作'), h('div', null, '• Agent 产出的正文先进入候选区'), h('div', null, '• 不显示生图、视频与媒体任务')),
        h('div', { style: { marginTop: 25, paddingTop: 14, borderTop: '1px solid ' + C.border, fontSize: 9.5, color: C.muted, lineHeight: 1.6 } },
          h('div', { style: { color: C.text, fontWeight: 650 } }, bootstrap?.product?.name ?? '橙果AI'),
          h('div', null, bootstrap?.product?.attribution ?? '基于 DeepSeek Harness 构建'),
          h('div', null, bootstrap?.upstream?.ref ?? '')))
    }

    function Welcome() {
      return h('div', { style: { maxWidth: 680, margin: '9vh auto 0' } },
        h('div', { style: { fontSize: 11, color: C.accentStrong, letterSpacing: '.18em', fontWeight: 750, marginBottom: 14 } }, 'FIRST STORY'),
        h('h1', { style: { margin: 0, fontFamily: SERIF, fontSize: 34, lineHeight: 1.25, fontWeight: 580, color: C.ink } }, '从一部真正完成的小说开始'),
        h('p', { style: { fontSize: 14, lineHeight: 1.85, color: C.muted, margin: '16px 0 0' } }, '在左侧创建小说项目，选择体量与文风。之后在会话里用一句话告诉 Agent 你想写什么：它会按官方技能完成立项、概念、人物、大纲和逐场正文；每个关键节点都等你在这里确认。'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 28 } },
          ['立项与概念', '人物与大纲', '逐场正文与交付'].map((text, index) => h('div', { key: text, style: { borderTop: '2px solid ' + (index === 0 ? C.accent : C.border), paddingTop: 10, fontSize: 11.5, color: C.muted } }, h('span', { style: { color: C.accentStrong, marginRight: 7, fontWeight: 700 } }, `0${index + 1}`), text))))
    }

    function Page(props) {
      const [bootstrap, reloadBootstrap] = useLoader(() => api('/bootstrap'), [])
      const [projects, reloadProjects] = useLoader(() => api('/projects'), [])
      const [selectedId, setSelectedId] = React.useState(null)
      const [tab, setTab] = React.useState('dashboard')
      const [artifactFocus, setArtifactFocus] = React.useState(null)

      React.useEffect(() => {
        const activeId = bootstrap.data?.activeProject?.projectId
        if (!selectedId && activeId && (projects.data?.projects ?? []).some(project => project.id === activeId)) setSelectedId(activeId)
      }, [bootstrap.data, projects.data, selectedId])

      const project = (projects.data?.projects ?? []).find(item => item.id === selectedId) ?? null
      const [status, reloadStatus] = useStatus(project?.id)
      const hostBinding = useHostProjectBinding(project, props.sessions, props.workspaces, reloadProjects)
      const reloadAll = React.useCallback(async () => { await Promise.all([reloadStatus(), reloadProjects()]) }, [reloadStatus, reloadProjects])
      const go = (next, artifact) => { setArtifactFocus(artifact ?? null); setTab(next) }
      const dashboardAction = useAction(reloadAll)

      async function select(id) {
        setSelectedId(id)
        if (tab === 'skills') setTab('dashboard')
        try { await api('/active-project', { method: 'PUT', body: { projectId: id } }); await reloadBootstrap() } catch { /* 当前视图仍生效；右栏保持真实服务结果 */ }
      }

      const statusData = status.data?.initialised ? status.data : null
      const catalog = bootstrap.data?.skills ?? null
      let main
      if (tab === 'skills') main = h(SkillMarket, { catalog, project, reloadProjects: reloadAll })
      else if (!project) main = h(Welcome)
      else if (status.status === 'error' && !status.data) main = h(Notice, { error: true, message: '项目读取失败：' + status.error })
      else if (!status.data) main = h(Muted, null, '读取项目…')
      else if (!statusData) main = h(Notice, { error: true, message: '该项目缺少小说生产结构（可能来自旧版本）。请新建一个小说项目。' })
      else if (tab === 'artifacts') main = h(Artifacts, { status: statusData, initial: artifactFocus, reload: reloadAll })
      else if (tab === 'scenes') main = h(Scenes, { status: statusData, reload: reloadAll })
      else if (tab === 'deliver') main = h(Deliver, { status: statusData, reload: reloadAll })
      else main = h(Dashboard, { status: statusData, action: dashboardAction, go })

      const gateway = bootstrap.data?.gateway
      return h('div', { style: { height: '100%', minHeight: 'calc(100vh - 44px)', display: 'flex', flexDirection: 'column', color: C.text, background: 'linear-gradient(135deg, #fffdf9 0%, #fffaf3 46%, #f7f2eb 100%)', fontFamily: '"Microsoft YaHei UI", "Noto Sans SC", sans-serif', overflow: 'hidden' } },
        h('header', { style: { height: 54, flex: '0 0 54px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20, padding: '0 17px', borderBottom: '1px solid ' + C.border, background: 'rgba(255,253,249,.88)' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
            h('div', { style: { width: 29, height: 29, borderRadius: 10, background: 'linear-gradient(145deg,#ff9b40,#df5b19)', display: 'grid', placeItems: 'center', color: '#fff8ef', fontFamily: SERIF, fontWeight: 800 } }, '橙'),
            h('div', null, h('div', { style: { fontSize: 14, color: C.ink, fontWeight: 750 } }, '橙果AI'), h('div', { style: { fontSize: 9, color: C.muted, letterSpacing: '.06em' } }, 'AGENTIC STORY STUDIO'))),
          h('div', { style: { minWidth: 0, fontSize: 11.5, color: project ? C.text : C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, project ? `${project.title}${statusData ? ` · ${statusData.state.stage} ${statusData.labels.stage}` : ''}` : '选择或创建一个小说项目'),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, color: gateway?.configured ? C.success : C.muted, fontSize: 10.5 } },
            h('span', { style: { width: 7, height: 7, borderRadius: 99, background: gateway?.configured ? C.success : '#d28b36' } }), gateway?.label ?? '检查中')),
        h('div', { style: { minHeight: 0, flex: 1, display: 'grid', gridTemplateColumns: 'minmax(220px, 250px) minmax(520px, 1fr) minmax(240px, 284px)' } },
          h(ProjectRail, { projects, selectedId, tab, onTab: next => go(next), onSelect: select, onCreated: async id => { await reloadProjects(); await select(id); setTab('dashboard') }, reloadProjects, status: statusData }),
          h('main', { style: { minWidth: 0, overflowY: 'auto', background: 'rgba(255,255,255,.28)' } }, h('div', { style: { maxWidth: 980, margin: '0 auto', padding: '26px 28px 56px' } }, main)),
          h(ContextRail, { bootstrap: bootstrap.data, project, status: statusData, hostBinding, catalog })))
    }

    return {
      inject: ['slots', 'sessions', 'workspaces'],
      apply(ctx) {
        const sessions = ctx.get('sessions')
        const workspaces = ctx.get('workspaces')
        const ProductPage = () => h(Page, { sessions, workspaces })
        ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark', id: 'chengguo-brand-mark' }, ProductBrandMark))
        ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', id: 'chengguo-brand-name' }, ProductBrandName))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: PANEL_LABEL }, EntIcon))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, ProductPage))
      },
    }
  },
})
