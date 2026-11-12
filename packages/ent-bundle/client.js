/**
 * ent-bundle：Client 半（P2）。
 *
 * 侧栏入口 + 主面板工作台：
 *   - 项目总览：项目列表 / 新建 / 选择
 *   - 小说：章节、候选稿（预览 / 采纳 / 拒绝）、导出 md
 *   - 短剧·漫剧：分镜表列表、导出 CSV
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
          h(SectionTitle, {
            title: '全部项目',
            actions: h(Muted, null, state.status === 'loading' ? '加载中…' : `${state.projects.length} 个`),
          }),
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

    function EmptyProject() {
      return h(Muted, null, '先在「项目总览」选择一个项目（或新建一个）。')
    }

    function NovelWorkbench(props) {
      const { project } = props
      const [state, reload] = useOverview(project?.id)
      const [message, setMessage] = React.useState(null)
      const [busy, setBusy] = React.useState(false)

      if (!project) return h(EmptyProject)

      async function act(kind, candidateId) {
        if (busy) return
        setBusy(true); setMessage(null)
        try {
          if (kind === 'accept') await api(`/projects/${project.id}/candidates/${candidateId}/accept`, { method: 'POST' })
          if (kind === 'reject') await api(`/projects/${project.id}/candidates/${candidateId}/reject`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: '工作台手动拒绝' }) })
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
        message ? h('div', { style: { fontSize: 12, color: COLORS.muted } }, message) : null,
        h(Card, null,
          h(SectionTitle, { title: '章节', actions: h(Button, { onClick: exportNovel, disabled: busy || (data?.chapters ?? []).length === 0 }, '导出小说 md') }),
          (data?.chapters ?? []).length === 0
            ? h(Muted, null, '还没有正式章节。让 Agent 用 ent_chapter_candidate_save 产出候选稿，采纳后才会出现在这里。')
            : h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.9 } },
                data.chapters.map(chapter => h('li', { key: chapter.name }, `${chapter.name} · ${chapter.bytes} 字节`))
              )
        ),
        h(Card, null,
          h(SectionTitle, { title: `待采纳候选稿（${pending.length}）` }),
          pending.length === 0
            ? h(Muted, null, '没有待处理候选稿。在会话里让 Agent 生成候选稿（不会直接覆盖正文）。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                pending.map(candidate => h('div', {
                  key: candidate.id,
                  style: { border: '1px solid ' + COLORS.border, borderRadius: 8, padding: 12 },
                },
                  h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' } },
                    h('div', { style: { fontSize: 13, fontWeight: 600 } }, `${candidate.chapter} · ${candidate.id}`),
                    h('div', { style: { display: 'flex', gap: 8 } },
                      h(Button, { primary: true, disabled: busy, onClick: () => act('accept', candidate.id) }, '采纳'),
                      h(Button, { danger: true, disabled: busy, onClick: () => act('reject', candidate.id) }, '拒绝')
                    )
                  ),
                  candidate.note ? h('div', { style: { fontSize: 12, color: COLORS.muted, marginTop: 4 } }, candidate.note) : null,
                  h('pre', {
                    style: { margin: '8px 0 0', fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto', background: 'rgba(127,127,127,.06)', padding: 10, borderRadius: 6 },
                  }, candidate.preview + (candidate.preview.length >= 240 ? '…' : ''))
                ))
              )
        ),
        h(Muted, null, '审校/导出下一步：Agent 可调用 ent_doc_save kind=review 写审校结果；导出只从正式章节生成。')
      )
    }

    function DramaWorkbench(props) {
      const { project } = props
      const [state, reload] = useOverview(project?.id)
      const [message, setMessage] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      if (!project) return h(EmptyProject)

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

      const storyboards = state.data?.storyboards ?? []
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(ProjectHeader, { project }),
        message ? h('div', { style: { fontSize: 12, color: COLORS.muted } }, message) : null,
        h(Card, null,
          h(SectionTitle, { title: '分镜表' }),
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
        h(Muted, null, '分镜字段：shot / durationSec / shotSize / camera / location / characters / action / dialogue / light / ambient / prompt / continuity。')
      )
    }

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
          h('div', { style: { fontSize: 12, color: COLORS.muted } }, '小说 / 短剧 / 漫剧的全链条生产工作台（P2：候选稿与导出）')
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
