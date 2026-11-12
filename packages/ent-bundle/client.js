/**
 * ent-bundle：Client 半（P0 骨架）。
 *
 * 注册两样东西：
 *   1. 侧栏入口图标（sidebar.panellist，list slot）；
 *   2. 主面板页面（main，keyed slot，key 与入口 id 相同）。
 *
 * 约束（来自 DSH 文档）：
 *   - 不导入其他功能插件的运行时值；React 由宿主模块表提供；
 *   - 不在组件外写 DOM，不替换 app root；
 *   - 颜色用宿主主题 token，缺失时回退。
 */
window.__ModuleLoader__.load({
  id: '@dsh-auto-studio/ent-bundle',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'ent-studio'
    const PANEL_LABEL = '文娱工作台'

    function EntIcon() {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }),
        h('path', { d: 'M3 9h18' }),
        h('path', { d: 'M8 9v11' }),
        h('path', { d: 'M12 13h5' }),
        h('path', { d: 'M12 16h4' })
      )
    }

    function Card(props) {
      return h('div', {
        style: {
          border: '1px solid var(--dsw-alias-border, rgba(127,127,127,.25))',
          borderRadius: 10,
          padding: 16,
          background: 'var(--dsw-alias-bg-elevated, transparent)',
        },
      }, props.children)
    }

    function Page() {
      const [state, setState] = React.useState({ status: 'loading' })

      React.useEffect(() => {
        let alive = true
        fetch('/api/ent-studio/ping')
          .then(response => response.json())
          .then(json => { if (alive) setState({ status: 'ok', json }) })
          .catch(error => { if (alive) setState({ status: 'error', message: String(error) }) })
        return () => { alive = false }
      }, [])

      const text = state.status === 'loading'
        ? '正在请求 Host 路由…'
        : state.status === 'ok'
          ? JSON.stringify(state.json, null, 2)
          : `Host 路由不可用：${state.message}`

      return h('div', {
        style: {
          padding: '24px 28px',
          maxWidth: 880,
          color: 'var(--dsw-alias-text-primary, #1f2328)',
          fontFamily: 'var(--dsh-font-family-base, system-ui, -apple-system, "Segoe UI", sans-serif)',
        },
      },
        h('h1', { style: { fontSize: 22, margin: '0 0 6px', fontWeight: 600 } }, '文娱工作台 · Ent Studio'),
        h('p', { style: { margin: '0 0 18px', opacity: 0.7, fontSize: 13 } },
          'P0 骨架：Host 路由 + 侧栏入口 + 主面板双半验证。小说 / 短剧 / 漫剧全链条随后接入。'),
        h(Card, null,
          h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 8 } }, 'Host API 连通性'),
          h('pre', {
            style: {
              margin: 0,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              fontSize: 12,
              lineHeight: 1.6,
              opacity: 0.85,
            },
          }, text)
        ),
        h('h2', { style: { fontSize: 15, margin: '24px 0 8px', fontWeight: 600 } }, '下一步（P0 → P1）'),
        h('ul', { style: { margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 2, opacity: 0.85 } },
          h('li', null, '项目数据模型：project.json + characters/ + outline/ + chapters/ + storyboard/'),
          h('li', null, '项目工具：创建 / 读取 / 保存 / 章纲 / 草稿 / 候选 / 导出'),
          h('li', null, '文娱 preset 与随包技能（小说章节 / 短剧分镜 / 一致性检查）'),
          h('li', null, 'WorkBuddy / Windows 双端冒烟清单')
        )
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
