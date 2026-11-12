/**
 * ent-bundle：Client 半（P1）。
 *
 * 侧栏入口 + 主面板工作台（3 个页签：项目总览 / 小说 / 短剧）。
 * 数据通过 Host 路由 /api/ent-studio/* 读取，不在浏览器直接碰文件。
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
        onClick: props.onClick,
        disabled: props.disabled,
        style: {
          fontSize: 13, lineHeight: '20px', padding: '5px 14px', borderRadius: 6,
          border: '1px solid ' + (props.primary ? COLORS.accent : COLORS.border),
          background: props.primary ? COLORS.accent : 'transparent',
          color: props.primary ? '#fff' : COLORS.text,
          cursor: props.disabled ? 'default' : 'pointer',
          opacity: props.disabled ? 0.5 : 1,
        },
      }, props.children)
    }

    function Card(props) {
      return h('div', {
        style: {
          border: '1px solid ' + COLORS.border,
          borderRadius: 10,
          padding: 14,
          background: COLORS.surface,
        },
      }, props.children)
    }

    function Field(props) {
      return h('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: COLORS.muted } },
        props.label,
        props.children
      )
    }

    function useProjects() {
      const [state, setState] = React.useState({ status: 'loading', projects: [], error: null })
      const load = React.useCallback(async () => {
        try {
          const response = await fetch('/api/ent-studio/projects')
          const json = await response.json()
          if (!json.ok) throw new Error(json.error || 'load failed')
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
        setBusy(true)
        setMessage(null)
        try {
          const response = await fetch('/api/ent-studio/projects', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: title.trim(), type }),
          })
          const json = await response.json()
          if (!json.ok) throw new Error(json.error || 'create failed')
          setTitle('')
          setMessage('已创建：' + json.project.title)
          await reload()
          props.onSelect(json.project.id)
        } catch (error) {
          setMessage('创建失败：' + String(error?.message ?? error))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 18 } },
        h(Card, null,
          h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 10 } }, '新建项目'),
          h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
            h(Field, { label: '项目名' },
              h('input', {
                value: title,
                onChange: event => setTitle(event.target.value),
                placeholder: '例如：都市悬疑短剧 / 长篇小说',
                style: { width: 260, fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text },
              })
            ),
            h(Field, { label: '类型' },
              h('select', {
                value: type,
                onChange: event => setType(event.target.value),
                style: { fontSize: 13, padding: '6px 10px', borderRadius: 6, border: '1px solid ' + COLORS.border, background: 'transparent', color: COLORS.text },
              }, TYPES.map(item => h('option', { key: item.id, value: item.id }, item.label)))
            ),
            h(Button, { primary: true, disabled: busy || !title.trim(), onClick: create }, busy ? '创建中…' : '创建项目')
          ),
          message ? h('div', { style: { marginTop: 8, fontSize: 12, color: COLORS.muted } }, message) : null
        ),
        h('div', null,
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 } },
            h('div', { style: { fontSize: 13, fontWeight: 600 } }, '全部项目'),
            h('div', { style: { fontSize: 12, color: COLORS.muted } }, state.status === 'loading' ? '加载中…' : `${state.projects.length} 个`)
          ),
          state.status === 'error'
            ? h('div', { style: { fontSize: 12, color: '#c0392b' } }, '加载失败：' + state.error)
            : state.projects.length === 0
              ? h('div', { style: { fontSize: 12, color: COLORS.muted } }, '还没有项目。先创建一个，或在会话里让 Agent 调用 ent_project_create。')
              : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 } },
                  state.projects.map(project => h('button', {
                    key: project.id,
                    onClick: () => props.onSelect(project.id),
                    style: {
                      textAlign: 'left', cursor: 'pointer', padding: 12, borderRadius: 10,
                      border: '1px solid ' + (props.selectedId === project.id ? COLORS.accent : COLORS.border),
                      background: props.selectedId === project.id ? COLORS.accentSoft : COLORS.surface,
                      color: COLORS.text,
                    },
                  },
                    h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 4 } }, project.title),
                    h('div', { style: { fontSize: 11, color: COLORS.muted } },
                      `${TYPE_LABEL[project.type] ?? project.type} · ${project.id}`),
                    h('div', { style: { fontSize: 11, color: COLORS.muted, marginTop: 4 } },
                      '更新于 ' + String(project.updatedAt).replace('T', ' ').slice(0, 19))
                  ))
                )
        )
      )
    }

    function LineWorkbench(props) {
      const { project, line } = props
      if (!project) {
        return h('div', { style: { fontSize: 13, color: COLORS.muted } }, '先在「项目总览」选择一个项目（或新建一个）。')
      }
      const sections = line === 'novel'
        ? ['世界观 / 人物圣经', '卷纲 / 章纲', '章节草稿与候选稿', '审校与定稿', '导出']
        : ['剧集契约 / 分集大纲', '人物 / 场景资产', '剧本（分场/台词）', '分镜表（镜号/景别/时长/光影）', '提示词与成片导出']
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(Card, null,
          h('div', { style: { fontSize: 14, fontWeight: 600, marginBottom: 4 } }, project.title),
          h('div', { style: { fontSize: 12, color: COLORS.muted } },
            `${TYPE_LABEL[project.type] ?? project.type} · ${project.id} · 更新于 ${String(project.updatedAt).replace('T', ' ').slice(0, 19)}`)
        ),
        h(Card, null,
          h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 8 } }, line === 'novel' ? '小说线（P2 接入）' : '短剧/漫剧线（P2 接入）'),
          h('ul', { style: { margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 2, color: COLORS.muted } },
            sections.map(section => h('li', { key: section }, section))
          )
        ),
        h('div', { style: { fontSize: 12, color: COLORS.muted } },
          '当前 P1 已具备：项目数据模型 + 4 个工具（project_create/project_list/doc_read/doc_save）+ 工作台页签。' +
          '下一步将把章节/分镜编辑器和候选稿流程接进来。')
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
          h('div', { style: { fontSize: 12, color: COLORS.muted } }, '小说 / 短剧 / 漫剧的全链条生产工作台（P1：项目与文档基础）')
        ),
        h('div', { style: { display: 'flex', gap: 6, borderBottom: '1px solid ' + COLORS.border, marginBottom: 16 } },
          tabs.map(item => h('button', {
            key: item.id,
            onClick: () => setTab(item.id),
            style: {
              fontSize: 13, padding: '7px 12px', border: 'none', background: 'transparent',
              color: tab === item.id ? COLORS.text : COLORS.muted,
              borderBottom: '2px solid ' + (tab === item.id ? COLORS.accent : 'transparent'),
              cursor: 'pointer', marginBottom: -1,
            },
          }, item.label))
        ),
        tab === 'projects'
          ? h(ProjectOverview, { state, reload, selectedId, onSelect: id => { setSelectedId(id); setTab('projects') } })
          : h(LineWorkbench, { project: selected, line: tab })
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          label: PANEL_LABEL,
        }, EntIcon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
        }, Page))
      },
    }
  },
})
