/**
 * ent-bundle：橙果AI Client 半（P3：小说与 AI 漫剧工作台 + 账户与授权锁屏）。
 *
 * 三栏：左侧导航与小说项目；中央驾驶舱 / 设定与大纲 / 正文与审阅 / 官方技能；右侧运行状态与项目上下文。
 * 门禁批准、候选稿采纳/拒绝、正式正文编辑只在这里由用户操作；Agent 通过会话完成写作。
 * 小说模式不显示图片、视频和媒体任务界面；漫剧模式的右侧媒体画廊在 P3 只是空骨架，P4 起接入图像。
 *
 * P2：未登录、无有效卡或连不上云端时，整个应用被 shell.overlay 锁屏覆盖（不设离线宽限）。
 */
window.__ModuleLoader__.load({
  id: '@dsh-auto-studio/ent-bundle',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'ent-studio'
    const PANEL_LABEL = '橙果AI'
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
    const ERR_MAP = {
      'Unauthorized': '未登录或登录已过期，请重新激活。',
      'Forbidden': '无操作权限。',
      'card not found': '卡密不存在，请检查后重试。',
      'card already activated': '卡密已被其他账户激活。',
      'insufficient balance': '账户余额不足，请充值后重试。',
      'account disabled': '账户已停用，请联系客服。',
      'device mismatch': '卡密已绑定其他设备，如需换机请联系客服解绑。',
      'skill not found': '技能不存在或尚未开放。',
      'upstream error': '上游服务暂时不可用，稍后重试。',
      'network error': '网络请求失败，请检查网络后重试。',
    }
    const errText = error => {
      const msg = String(error?.message ?? error)
      for (const [en, zh] of Object.entries(ERR_MAP)) {
        if (msg.toLowerCase().includes(en.toLowerCase())) return zh
      }
      if (/^HTTP [45]\d\d$/.test(msg)) return `请求失败（${msg.slice(5)}），请稍后重试。`
      return msg
    }
    const time = value => String(value ?? '').replace('T', ' ').slice(0, 16)

    /* ------------------------------------------------------------ 账户与授权（P2） */

    const CARD_LABEL = { day: '日卡', day3: '3日卡', month: '月卡', year: '年卡' }
    const LOCK_TEXT = {
      starting: ['正在连接橙果AI云端…', ''],
      offline: ['连不上橙果AI云端', '橙果AI需要联网使用。请检查网络后点「重新连接」；本地项目文件不受影响。'],
      'no-card': ['请激活卡密', '输入你购买的卡密即可开始使用。卡密从首次激活起计时，一张卡只能在一台电脑上使用。'],
      expired: ['卡密已到期', '请输入新的卡密续费。新卡从激活时刻起重新计时。'],
      'device-mismatch': ['卡密已绑定其他电脑', '一张卡只能在一台电脑上使用。如需换机，请联系客服在后台解绑，然后在这里重新输入卡密。'],
      'needs-rebind': ['请在本机重新输入卡密', '客服已为你解绑，请输入原卡密完成换机，到期时间保持不变。'],
      'account-disabled': ['账户已停用', '请联系客服。'],
    }

    /** 共享的云端状态：每 10 秒向本机 Host 读取一次（Host 每 60 秒与云端心跳）；锁屏和右栏都读它。 */
    const cloudStore = { value: null, listeners: new Set(), timer: null }
    async function refreshCloud() {
      try {
        const response = await fetch('/api/ent-studio/cloud/status')
        const json = await response.json()
        if (!response.ok || !json.cloud) throw new Error('读取授权状态失败')
        cloudStore.value = json
      } catch {
        cloudStore.value = { ok: false, cloud: { locked: true, lockReason: 'offline', error: '本机服务未响应' } }
      }
      for (const fn of cloudStore.listeners) fn(cloudStore.value)
      return cloudStore.value
    }
    function useCloud() {
      const [value, setValue] = React.useState(cloudStore.value)
      React.useEffect(() => {
        cloudStore.listeners.add(setValue)
        if (!cloudStore.timer) { void refreshCloud(); cloudStore.timer = setInterval(refreshCloud, 10000) }
        return () => { cloudStore.listeners.delete(setValue) }
      }, [])
      return value
    }
    async function cloudPost(path, body) {
      const response = await fetch('/api/ent-studio/cloud/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
      const json = await response.json().catch(() => ({}))
      await refreshCloud()
      if (!response.ok || json.ok === false) throw new Error(json.error || ('HTTP ' + response.status))
      return json
    }

    function LockField(props) {
      return h('label', { style: { display: 'block', marginBottom: 12 } },
        h('div', { style: { fontSize: 12, color: C.muted, marginBottom: 5 } }, props.label),
        h('input', {
          type: props.type ?? 'text', value: props.value, autoFocus: props.autoFocus, autoComplete: props.autoComplete,
          onChange: event => props.onChange(event.target.value),
          onKeyDown: event => { if (event.key === 'Enter') props.onEnter?.() },
          placeholder: props.placeholder,
          style: { width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 14, borderRadius: 8, border: '1px solid ' + C.border, background: '#fff', color: C.text, fontFamily: props.mono ? 'Consolas, monospace' : 'inherit', letterSpacing: props.mono ? '.06em' : 'normal' },
        }))
    }

    function LockButton(props) {
      return h('button', {
        onClick: props.onClick, disabled: props.disabled,
        style: { width: '100%', padding: '11px 0', fontSize: 14, fontWeight: 650, borderRadius: 8, border: props.secondary ? '1px solid ' + C.border : 'none', background: props.secondary ? 'transparent' : C.accent, color: props.secondary ? C.text : '#fff', cursor: props.disabled ? 'default' : 'pointer', opacity: props.disabled ? 0.6 : 1, marginTop: props.secondary ? 8 : 4 },
      }, props.children)
    }

    function SignIn({ cardCode, onCardCode }) {
      const [mode, setMode] = React.useState('register')
      const [username, setUsername] = React.useState('')
      const [password, setPassword] = React.useState('')
      const [confirm, setConfirm] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const submit = async () => {
        if (busy) return
        setError('')
        if (mode === 'register' && !cardCode.trim()) return setError('请输入购买的卡密')
        if (!username.trim() || !password) return setError('请输入用户名和密码')
        if (mode === 'register' && password !== confirm) return setError('两次输入的密码不一致')
        setBusy(true)
        try {
          await cloudPost(mode, mode === 'login' ? { username, password } : { username, password, passwordConfirm: confirm })
        } catch (err) { setError(errText(err)) } finally { setBusy(false) }
      }
      return h('div', null,
        h('div', { style: { display: 'flex', gap: 4, marginBottom: 20, background: C.code, borderRadius: 9, padding: 3 } },
          ['login', 'register'].map(item => h('button', {
            key: item, onClick: () => { setMode(item); setError(''); if (item === 'login') onCardCode('') },
            style: { flex: 1, padding: '7px 0', fontSize: 13, borderRadius: 7, border: 'none', cursor: 'pointer', background: mode === item ? '#fff' : 'transparent', color: mode === item ? C.ink : C.muted, fontWeight: mode === item ? 650 : 400, boxShadow: mode === item ? '0 1px 3px rgba(0,0,0,.08)' : 'none' },
          }, item === 'login' ? '已有账户登录' : '首次使用 · 卡密注册'))),
        mode === 'register' ? h(LockField, { label: '卡密', value: cardCode, onChange: onCardCode, mono: true, autoFocus: true, placeholder: '输入购买的卡密' }) : null,
        h(LockField, { label: '用户名', value: username, onChange: setUsername, autoFocus: mode === 'login', autoComplete: 'username', onEnter: submit, placeholder: mode === 'register' ? '3–32 位，中英文、数字、下划线' : '' }),
        h(LockField, { label: '密码', type: 'password', value: password, onChange: setPassword, autoComplete: mode === 'login' ? 'current-password' : 'new-password', onEnter: submit, placeholder: mode === 'register' ? '至少 8 位' : '' }),
        mode === 'register' ? h(LockField, { label: '确认密码', type: 'password', value: confirm, onChange: setConfirm, autoComplete: 'new-password', onEnter: submit }) : null,
        error ? h('div', { style: { color: C.danger, fontSize: 12.5, margin: '2px 0 10px' } }, error) : null,
        h(LockButton, { onClick: submit, disabled: busy }, busy ? '请稍候…' : mode === 'login' ? '登录' : '注册并继续激活'))
    }

    function Activate(props) {
      const [code, setCode] = React.useState(props.initialCode || '')
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const submit = async () => {
        if (busy || !code.trim()) return
        setBusy(true); setError('')
        try {
          await cloudPost('activate', { code })
          props.onActivated()
        } catch (err) { setError(errText(err)) } finally { setBusy(false) }
      }
      return h('div', null,
        h(LockField, { label: '卡密', value: code, onChange: setCode, autoFocus: true, mono: true, onEnter: submit, placeholder: 'CG-XXXX-XXXX-XXXX-XXXX' }),
        error ? h('div', { style: { color: C.danger, fontSize: 12.5, margin: '2px 0 10px' } }, error) : null,
        h(LockButton, { onClick: submit, disabled: busy || !code.trim() }, busy ? '正在激活…' : '激活'),
        h(LockButton, { secondary: true, onClick: () => { props.clearCode(); void cloudPost('logout').catch(() => {}) } }, '退出登录（' + (props.username ?? '') + '）'))
    }

    function Offline() {
      const [busy, setBusy] = React.useState(false)
      return h('div', null,
        h(LockButton, { disabled: busy, onClick: async () => { setBusy(true); try { await cloudPost('retry') } catch { /* 状态已刷新 */ } finally { setBusy(false) } } }, busy ? '正在连接…' : '重新连接'))
    }

    /** 全窗口锁屏：盖住会话、侧栏和工作台。解锁后自动消失。 */
    function LockOverlay({ onActivated }) {
      const state = useCloud()
      const cloud = state?.cloud
      const [cardCode, setCardCode] = React.useState('')
      React.useEffect(() => { if (cloud?.locked === false) setCardCode('') }, [cloud?.locked])
      if (cloud?.locked === false) return null
      const reason = cloud ? cloud.lockReason ?? 'offline' : 'starting'
      const [title, hint] = reason === 'signed-out' ? ['欢迎使用橙果AI', '首次使用请填写卡密并注册账户，下一步确认绑定本机。'] : (LOCK_TEXT[reason] ?? LOCK_TEXT.offline)
      const body = reason === 'starting' ? h(Muted, null, '请稍候…')
        : reason === 'signed-out' ? h(SignIn, { cardCode, onCardCode: setCardCode })
        : reason === 'offline' ? h(Offline)
        : reason === 'account-disabled' ? h(LockButton, { secondary: true, onClick: () => cloudPost('logout').catch(() => {}) }, '退出登录')
        : h(Activate, { username: cloud.account?.username, initialCode: cardCode, clearCode: () => setCardCode(''), onActivated })
      return h('div', { role: 'dialog', 'aria-modal': true, 'aria-label': title, style: { position: 'fixed', inset: 0, zIndex: 2147483000, display: 'grid', placeItems: 'center', background: 'linear-gradient(135deg, #fff7ed 0%, #fffaf3 50%, #ffedd5 100%)', fontFamily: '"Microsoft YaHei UI", "Noto Sans SC", sans-serif' } },
        h('div', { style: { width: 380, maxWidth: 'calc(100vw - 40px)', background: '#fff', borderRadius: 16, padding: '30px 30px 26px', boxShadow: '0 18px 50px rgba(150,80,20,.14)' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 22 } },
            h(ProductBrandMark, { size: 34 }),
            h('div', null, h('div', { style: { fontSize: 18, fontWeight: 760, color: C.ink } }, '橙果AI'), h('div', { style: { fontSize: 11, color: C.muted } }, '文娱创作 Agent 工作台'))),
          h('div', { style: { fontSize: 17, fontWeight: 700, color: C.ink, marginBottom: 6 } }, title),
          hint ? h('div', { style: { fontSize: 12.5, color: C.muted, lineHeight: 1.65, marginBottom: 18 } }, hint) : null,
          cloud?.entitlement?.card ? h('div', { style: { fontSize: 12, color: C.muted, marginBottom: 14 } }, '当前卡：' + (cloud.entitlement.card.label ?? '') + ' · 到期 ' + time(cloud.entitlement.card.expiresAt)) : null,
          body,
          reason === 'offline' && cloud.error ? h('div', { style: { fontSize: 11, color: C.muted, marginTop: 12 } }, cloud.error) : null))
    }

    /** 右栏账户卡片：用户名、卡类型与到期时间、余额、退出登录。 */
    function AccountCard() {
      const state = useCloud()
      const cloud = state?.cloud
      const [panel, setPanel] = React.useState(false)
      const [code, setCode] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState(null)
      if (!cloud?.account) return null
      const card = cloud.entitlement?.card
      const managed = cloud.gatewayMode !== 'customer'
      const openRecharge = () => {
        const url = cloud.rechargeUrl
        if (!url) { setNote({ error: true, message: '暂未配置充值入口，请联系客服获取算力码。' }); return }
        window.open(url, '_blank', 'noopener')
        setNote({ message: '已打开充值页：' + url + '。买到算力码后回到这里，点「兑换算力码」输入即可。' })
        setPanel(true)
      }
      const redeem = async () => {
        if (busy || !code.trim()) return
        setBusy(true); setNote(null)
        try {
          const json = await cloudPost('redeem', { code })
          const result = json.redeem ?? {}
          setCode(''); setPanel(false)
          setNote({ message: '兑换成功：到账 ¥' + result.amountYuan + '，当前余额 ¥' + result.balanceYuan })
        } catch (err) { setNote({ error: true, message: errText(err) }) } finally { setBusy(false) }
      }
      const row = (label, value) => h('div', { style: { display: 'grid', gridTemplateColumns: '58px minmax(0,1fr)', gap: 8, fontSize: 10.5, lineHeight: 1.6 } },
        h('span', { style: { color: C.muted } }, label), h('span', { style: { color: C.text } }, value))
      return h('div', { style: { border: '1px solid ' + C.border, borderRadius: 12, padding: 13, marginTop: 12 } },
        row('账户', cloud.account.username),
        row('卡密', card ? (CARD_LABEL[card.type] ?? card.label) + ' · 到期 ' + time(card.expiresAt) : '未激活'),
        cloud.gatewayMode === 'customer' ? row('网关', '企业自有（不扣余额）') : row('余额', '¥' + (cloud.balance?.yuan ?? '—')),
        managed && panel ? h('div', { style: { marginTop: 9, display: 'flex', gap: 6 } },
          h('input', { value: code, onChange: event => setCode(event.target.value), onKeyDown: event => { if (event.key === 'Enter') void redeem() }, placeholder: '粘贴算力码', autoFocus: true, style: { flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '4px 8px', fontSize: 12, borderRadius: 6, border: '1px solid ' + C.border, background: '#fff', color: C.text, fontFamily: 'Consolas, monospace' } }),
          h(Button, { primary: true, disabled: busy || !code.trim(), onClick: () => { void redeem() } }, busy ? '兑换中…' : '兑换')) : null,
        note ? h('div', { style: { marginTop: 8 } }, h(Notice, { message: note.message, error: note.error })) : null,
        h('div', { style: { marginTop: 9, display: 'flex', flexWrap: 'wrap', gap: 8 } },
          managed ? h(Button, { primary: true, onClick: openRecharge }, '充值') : null,
          managed ? h(Button, { onClick: () => { setPanel(!panel); setNote(null) } }, '兑换算力码') : null,
          h(Button, { onClick: () => { void refreshCloud() } }, '刷新'),
          h(Button, { onClick: () => { if (confirm('退出登录后需要重新登录才能使用，确定吗？')) void cloudPost('logout').catch(() => {}) } }, '退出登录')))
    }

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
      const approve = () => action.run(() => api(`/projects/${status.project.id}/gates/${gate}/approve`, { method: 'POST', body: { selectedOptionId: gate === 'G1' ? option : undefined } }), `${gate} 已批准`)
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
        h('div', { style: { fontSize: 22, fontWeight: 650, color: C.ink, lineHeight: 1, fontVariantNumeric: 'lining-nums tabular-nums' } }, props.value),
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
                  !available ? h(Pill, null, '后续开放')
                    : active ? h(Pill, { tone: 'ok' }, '使用中')
                      : applicable && project ? h(Button, { onClick: () => choose(family, tier), disabled: action.busy }, '切换到此档位') : null)
              })))
        }))
    }

    /* ------------------------------------------------------------ 漫剧工作台（P3） */

    const DRAMA_STAGES = ['D0', 'D1', 'D2', 'D3', 'D4']
    const DRAMA_STAGE_LABELS = { D0: '故事方案', D1: '剧本', D2: '分镜', D3: '提示词', D4: '交付' }
    const DRAMA_GATES = ['G0', 'G1', 'G2', 'G3']
    /** 门禁在哪个阶段由用户审阅批准（与 lib/drama.js 的 ENTRY_GATES 对应：批准 G0 后才能进入 D1，依此类推）。 */
    const DRAMA_GATE_AT_STAGE = { G0: 'D0', G1: 'D1', G2: 'D2', G3: 'D3' }
    const DRAMA_GATE_TAB = { G0: 'artifacts', G1: 'artifacts', G2: 'storyboard', G3: 'storyboard' }
    const DRAMA_GATE_ARTIFACT = { G0: 'story', G1: 'script' }
    const DRAMA_ARTIFACT_LABELS = { story: '01 故事方案', script: '02 剧本' }

    function dramaGateBlocker(gate, status) {
      const state = status.state
      const previous = DRAMA_GATES[DRAMA_GATES.indexOf(gate) - 1]
      if (previous && !state.gates?.[previous]?.approved) return `先批准 ${previous}`
      if (DRAMA_STAGES.indexOf(state.stage) < DRAMA_STAGES.indexOf(DRAMA_GATE_AT_STAGE[gate])) return `到 ${DRAMA_GATE_AT_STAGE[gate]} 后审阅`
      const artifact = DRAMA_GATE_ARTIFACT[gate]
      if (artifact) {
        const info = status.artifacts?.[artifact]
        return !info?.exists || info.unfilledLines > 0 ? `${DRAMA_ARTIFACT_LABELS[artifact]} 还有未填项` : null
      }
      const board = status.storyboard
      if (!board.shots) return '还没有分镜'
      if (board.errors > 0) return `分镜检查有 ${board.errors} 个错误`
      if (gate === 'G3' && (board.prompts.image < board.shots || board.prompts.video < board.shots)) return '还有镜头缺图像或视频提示词'
      return null
    }

    function DramaGateRow(props) {
      const { gate, status, action, onReview } = props
      const info = status.state.gates?.[gate] ?? {}
      const blocker = info.approved ? null : dramaGateBlocker(gate, status)
      const approve = () => action.run(() => api(`/projects/${status.project.id}/gates/${gate}/approve`, { method: 'POST', body: {} }), `${gate} 已批准`)
      const revoke = () => action.run(() => api(`/projects/${status.project.id}/gates/${gate}/revoke`, { method: 'POST', body: {} }), `${gate} 及之后的门禁已撤回`)
      return h('div', { style: { display: 'grid', gridTemplateColumns: '46px minmax(0,1fr) auto', gap: 10, alignItems: 'center', padding: '9px 0', borderBottom: '1px solid ' + C.border } },
        h('span', { style: { fontWeight: 750, fontSize: 12, color: info.approved ? C.success : C.ink } }, gate),
        h('div', { style: { minWidth: 0 } },
          h('div', { style: { fontSize: 12.5, fontWeight: 620 } }, status.labels.gates?.[gate] ?? gate),
          h('div', { style: { fontSize: 11, color: C.muted, marginTop: 2 } }, info.approved ? `已由${info.approved_by}于 ${info.approved_at} 批准` : (blocker ?? '可以批准'))),
        h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
          h(Button, { onClick: () => onReview(DRAMA_GATE_TAB[gate], DRAMA_GATE_ARTIFACT[gate]) }, '审阅'),
          info.approved
            ? h(Button, { onClick: revoke, disabled: action.busy }, '撤回')
            : h(Button, { primary: true, onClick: approve, disabled: action.busy || Boolean(blocker) }, '批准')))
    }

    function dramaNextStep(status) {
      const { next } = status
      const gate = next.gate
      if (gate && !next.gateApproved) {
        const blocker = dramaGateBlocker(gate, status)
        const label = status.labels.gates?.[gate] ?? gate
        if (!blocker) return { text: `${gate}（${label}）可以批准；批准后 Agent 才能进入 ${next.stage} ${DRAMA_STAGE_LABELS[next.stage]}。`, tab: 'dashboard', cta: null }
        return { text: `${gate}（${label}）：${blocker}。在右侧会话里让 Agent 处理，完成后回来批准。`, tab: DRAMA_GATE_TAB[gate], cta: '去查看' }
      }
      if (next.stage) return { text: `${gate} 已批准；在会话里让 Agent 进入 ${next.stage} ${DRAMA_STAGE_LABELS[next.stage]}。`, tab: 'dashboard', cta: null }
      return { text: '提示词已确认，可以在分镜表导出 CSV 留存。', tab: 'storyboard', cta: '去分镜表' }
    }

    function DramaDashboard(props) {
      const { status, action, go } = props
      const board = status.storyboard
      const step = dramaNextStep(status)
      const current = DRAMA_STAGES.indexOf(status.state.stage)
      const finished = Math.min(board.prompts.image, board.prompts.video)
      return h('div', null,
        h(PageHead, { kicker: 'DRAMA PROJECT', title: status.project.title, sub: `${board.episode.id} · 目标 ${board.episode.target_seconds} 秒 · ${board.characters} 位人物 / ${board.scenes} 场 / ${board.shots} 镜` }),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 10 } },
          h(Metric, { value: status.state.stage, label: `当前阶段 · ${status.labels.stage}` }),
          h(Metric, { value: board.shots, label: '镜头数' }),
          h(Metric, { value: `${board.totalSeconds}s`, label: `总时长 / 目标 ${board.episode.target_seconds}s，上限 120s` }),
          h(Metric, { value: `${finished}/${board.shots}`, label: '图像与视频提示词齐全的镜头' })),
        h(Card, { style: { marginTop: 16 } },
          h(Title, { title: '生产进度' }),
          h('div', { style: { display: 'grid', gridTemplateColumns: `repeat(${DRAMA_STAGES.length}, minmax(0,1fr))`, gap: 6 } },
            DRAMA_STAGES.map((stage, index) => h('div', { key: stage, style: { borderTop: '3px solid ' + (index < current ? C.accent : index === current ? C.accentStrong : C.border), paddingTop: 7 } },
              h('div', { style: { fontSize: 10.5, fontWeight: 700, color: index <= current ? C.accentStrong : C.muted } }, stage),
              h('div', { style: { fontSize: 11.5, color: index <= current ? C.text : C.muted, marginTop: 2 } }, DRAMA_STAGE_LABELS[stage])))),
          h('div', { style: { marginTop: 16, padding: '11px 13px', borderRadius: 10, background: C.accentSoft, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
            h('div', { style: { fontSize: 12.5, color: C.ink, lineHeight: 1.6 } }, h('b', null, '下一步：'), step.text),
            step.cta ? h(Button, { primary: true, onClick: () => go(step.tab) }, step.cta) : null)),
        h(Card, { style: { marginTop: 14 } },
          h(Title, { title: '门禁（只能由你批准）', actions: h(Muted, null, 'Agent 修改已批准的内容后，对应门禁会自动失效') }),
          h(Notice, action.notice ?? {}),
          DRAMA_GATES.map(gate => h(DramaGateRow, { key: gate, gate, status, action, onReview: (tab, artifact) => go(tab, artifact) }))),
        h(Card, { style: { marginTop: 14 } },
          h(Title, { title: '怎么和 Agent 协作' }),
          h(Muted, null, '在本页右侧的会话里用一句话说目标，例如：「根据素材写故事方案」「把剧本拆成分镜」「给第 5 镜写提示词」「第 3 镜的运镜改成缓推」。官方技能的完整规则只在橙果云端，不会下发到你的电脑；生成结果直接写进项目，Agent 只收到摘要，调用按用量从余额扣费。')))
    }

    const SHOT_TEXT_FIELDS = [['framing', '景别'], ['camera', '运镜'], ['action', '动作'], ['dialogue', '对白'], ['notes', '备注']]
    const SHOT_PROMPT_FIELDS = [['image_prompt', '图像提示词'], ['negative_prompt', '负向提示词'], ['video_prompt', '视频提示词']]
    const FIELD_STYLE = { width: '100%', boxSizing: 'border-box', fontSize: 12.5, lineHeight: 1.6, padding: '6px 9px', borderRadius: 7, border: '1px solid ' + C.border, background: C.code, color: C.text, fontFamily: 'inherit', resize: 'vertical' }

    function PromptDots(props) {
      const dot = (on, label) => h('span', { title: label + (on ? '提示词：已写' : '提示词：缺失'), style: { width: 8, height: 8, borderRadius: 99, display: 'inline-block', background: on ? C.success : C.border } })
      return h('span', { style: { display: 'inline-flex', gap: 4, alignItems: 'center' } }, dot(props.row.has_image_prompt, '图像'), dot(props.row.has_negative_prompt, '负向'), dot(props.row.has_video_prompt, '视频'))
    }

    /** 图片画廊（P4）：选中镜头时只显示该镜关键帧、镜内人物图和所在场次的场景图；没有选中镜头时显示全部资产。采纳与拒绝只在这里由用户操作。 */
    const GALLERY_KINDS = [['', '全部'], ['character', '人物'], ['scene', '场景'], ['keyframe', '关键帧'], ['cover', '封面']]
    const ASSET_STATUS = { generating: ['生成中', 'warn'], succeeded: ['已生成', 'muted'], adopted: ['已采纳', 'ok'], rejected: ['已拒绝', 'danger'], failed: ['失败', 'danger'] }
    const assetUrl = (projectId, asset) => `/api/ent-studio/projects/${projectId}/assets/${asset.id}/file?v=${encodeURIComponent(asset.updated_at)}`

    function AssetGallery(props) {
      const { projectId, shotId, status } = props
      const [list, reloadList] = useLoader(() => api(`/projects/${projectId}/assets`), [projectId])
      const [kind, setKind] = React.useState('')
      const [previewId, setPreviewId] = React.useState(null)
      const action = useAction(reloadList)
      const review = useAction(reloadList)
      React.useEffect(() => {
        const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void reloadList() }, 4000)
        return () => clearInterval(timer)
      }, [reloadList])
      const shot = shotId ? status.scenes.flatMap(scene => scene.shots.map(row => ({ ...row, scene_id: scene.id }))).find(row => row.id === shotId) : null
      const related = item => !shot ? true : item.kind === 'keyframe' ? item.links.shot === shot.id : item.kind === 'character' ? shot.characters.includes(item.links.character) : item.kind === 'scene' ? item.links.scene === shot.scene_id : false
      const all = list.data?.assets ?? []
      const items = all.filter(related).filter(item => !kind || item.kind === kind)
      const shown = all.find(item => item.id === previewId) ?? null
      const targets = [...(shot ? [...shot.characters.map(id => ['character', id, `人物 ${id}`]), ['scene', shot.scene_id, `场景 ${shot.scene_id.slice(-3)}`], ['keyframe', shot.id, '本镜关键帧']] : []), ['cover', undefined, '封面']]
      // P4.5：不再由工作台代码拼提示词、直接调云端。按钮把一句指令复制到剪贴板，用户粘贴到对话框发送，由管家选模型、写提示词并生成。
      const askText = (kindName, target) => ({
        character: `请为人物 ${target} 生成一张人物参考图。`,
        scene: `请为场景 ${target} 生成一张场景参考图。`,
        keyframe: `请为镜头 ${target} 生成关键帧图片。`,
        cover: '请为当前项目生成一张封面图。',
      })[kindName]
      const askSteward = (kindName, target) => action.run(async () => {
        const text = askText(kindName, target)
        await navigator.clipboard.writeText(text)
        return text
      }, text => `已复制指令「${text}」，请粘贴到对话框发送。管家会选模型并生成，按所选模型计费`)
      const setStatus = next => review.run(() => api(`/projects/${projectId}/assets/${shown.id}`, { method: 'PUT', body: { status: next } }), '已更新')
      const chip = ([id, label]) => h('button', { key: id, onClick: () => setKind(id), style: { fontSize: 10.5, padding: '2px 8px', borderRadius: 99, border: '1px solid ' + (kind === id ? C.accent : C.border), background: kind === id ? C.accentSoft : 'transparent', color: C.text, cursor: 'pointer' } }, label)
      const thumb = item => h('button', { key: item.id, onClick: () => setPreviewId(item.id), title: item.name, style: { position: 'relative', padding: 0, border: '1px solid ' + C.border, borderRadius: 7, overflow: 'hidden', background: C.code, aspectRatio: '9 / 16', cursor: 'pointer', opacity: item.status === 'rejected' ? 0.45 : 1 } },
        item.file ? h('img', { src: assetUrl(projectId, item), alt: item.name, loading: 'lazy', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } })
          : h('div', { style: { padding: 6, fontSize: 10.5, color: item.status === 'failed' ? C.danger : C.muted, lineHeight: 1.5, textAlign: 'left' } }, item.status === 'generating' ? '生成中…' : (item.error ? errText(item.error) : '失败')),
        h('span', { style: { position: 'absolute', left: 4, bottom: 4 } }, h(Pill, { tone: ASSET_STATUS[item.status]?.[1] }, ASSET_STATUS[item.status]?.[0] ?? item.status)))
      const overlay = shown ? h('div', { onClick: () => setPreviewId(null), style: { position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(20,14,8,.72)', display: 'grid', placeItems: 'center', padding: 24 } },
        h('div', { onClick: event => event.stopPropagation(), style: { maxWidth: 'min(560px, 92vw)', maxHeight: '92vh', overflowY: 'auto', background: C.surface, borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
          shown.file ? h('img', { src: assetUrl(projectId, shown), alt: shown.name, style: { maxWidth: '100%', maxHeight: '64vh', objectFit: 'contain', borderRadius: 8 } }) : null,
          h('div', { style: { fontSize: 12, fontWeight: 650, color: C.ink } }, shown.name, ' ', h(Pill, { tone: ASSET_STATUS[shown.status]?.[1] }, ASSET_STATUS[shown.status]?.[0] ?? shown.status)),
          h(Muted, null, shown.prompt_excerpt),
          h(Notice, review.notice ?? {}),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            shown.file && shown.status !== 'adopted' ? h(Button, { primary: true, disabled: action.busy, onClick: () => setStatus('adopted') }, '采纳') : null,
            shown.file && shown.status !== 'rejected' ? h(Button, { danger: true, disabled: action.busy, onClick: () => setStatus('rejected') }, '拒绝') : null,
            shown.file && (shown.status === 'adopted' || shown.status === 'rejected') ? h(Button, { disabled: action.busy, onClick: () => setStatus('succeeded') }, '恢复') : null,
            h(Button, { onClick: () => setPreviewId(null) }, '关闭')))) : null
      return h('div', { style: { border: '1px solid ' + C.border, borderRadius: 12, padding: 12, background: C.surface } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } }, h('span', { style: { fontSize: 12, fontWeight: 700, color: C.ink } }, '图片画廊'), h(Pill, { tone: 'accent' }, shot ? shot.id.split('-').pop() : '全部')),
        h('div', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 } }, GALLERY_KINDS.map(chip)),
        items.length ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: 6 } }, items.map(thumb))
          : h(Muted, { style: { fontSize: 11 } }, list.status === 'error' ? '读取失败：' + errText(list.error) : shot ? `${shot.id} 还没有关联的图片。可以在下面让管家生成本镜关键帧，或先为人物和场景生成参考图。` : '还没有图片。分镜完成后，可以在这里为人物、场景、镜头和封面生成。'),
        h('div', { style: { fontSize: 11, color: C.muted, margin: '10px 0 5px' } }, '让管家生成（点击复制指令，粘贴到对话框发送；按所选模型扣账户余额）'),
        h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap' } }, targets.map(([kindName, target, label]) => h(Button, { key: kindName + (target ?? ''), disabled: action.busy, onClick: () => askSteward(kindName, target) }, action.busy ? '处理中…' : label))),
        !shown && action.notice ? h('div', { style: { marginTop: 8 } }, h(Notice, action.notice)) : null,
        overlay)
    }

    /** 视频画廊与任务中心（P5）：每个任务一行，显示状态、扣费和失败原因；成片可在应用内预览。选中镜头时只显示该镜的视频。任务记录在项目目录里，关闭重开后仍在，列表刷新时会继续向云端推进并取回成片。 */
    const VIDEO_STATUS = { submitting: ['提交中', 'warn'], running: ['生成中', 'warn'], ready: ['取回中', 'warn'], succeeded: ['已生成', 'ok'], failed: ['失败', 'danger'] }
    const videoUrl = (projectId, video) => `/api/ent-studio/projects/${projectId}/videos/${video.id}/file?v=${encodeURIComponent(video.updated_at)}`

    function VideoGallery(props) {
      const { projectId, shotId } = props
      const [list, reloadList] = useLoader(() => api(`/projects/${projectId}/videos`), [projectId])
      const [previewId, setPreviewId] = React.useState(null)
      const action = useAction(reloadList)
      const all = list.data?.videos ?? []
      const busy = all.some(item => ['submitting', 'running', 'ready'].includes(item.status))
      React.useEffect(() => {
        const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void reloadList() }, busy ? 8000 : 30000)
        return () => clearInterval(timer)
      }, [reloadList, busy])
      const items = shotId ? all.filter(item => item.shot === shotId) : all
      const shown = all.find(item => item.id === previewId && item.file) ?? null
      const ask = () => action.run(async () => {
        const text = `请为镜头 ${shotId} 生成视频。`
        await navigator.clipboard.writeText(text)
        return text
      }, text => `已复制指令「${text}」，请粘贴到对话框发送。管家会选视频模型并提交，按分辨率和秒数从余额扣费，失败全额退回`)
      const money = item => item.status === 'succeeded' ? `扣费 ${item.charged_yuan} 元` : item.status === 'failed' ? (item.charged_yuan === '0' ? '未扣费' : null) : item.hold_yuan ? `预扣 ${item.hold_yuan} 元` : null
      const row = item => h('div', { key: item.id, style: { display: 'grid', gridTemplateColumns: '54px minmax(0,1fr)', gap: 8, alignItems: 'center', border: '1px solid ' + C.border, borderRadius: 8, padding: 6 } },
        item.file ? h('button', { onClick: () => setPreviewId(item.id), title: '预览', style: { padding: 0, border: 'none', background: C.code, borderRadius: 6, overflow: 'hidden', aspectRatio: '9 / 16', cursor: 'pointer' } },
          h('video', { src: videoUrl(projectId, item) + '#t=0.1', preload: 'metadata', muted: true, style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block', pointerEvents: 'none' } }))
          : h('div', { style: { aspectRatio: '9 / 16', background: C.code, borderRadius: 6 } }),
        h('div', { style: { minWidth: 0, fontSize: 11, lineHeight: 1.6, color: C.muted } },
          h('div', { title: item.name, style: { color: C.ink, fontWeight: 650, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, item.name),
          h('div', null, h(Pill, { tone: VIDEO_STATUS[item.status]?.[1] }, VIDEO_STATUS[item.status]?.[0] ?? item.status), ' ', `${item.duration_s}s · ${item.resolution} · ${item.ratio}`),
          money(item) ? h('div', null, money(item)) : null,
          item.error ? h('div', { style: { color: item.status === 'failed' ? C.danger : C.muted } }, errText(item.error)) : null))
      const overlay = shown ? h('div', { onClick: () => setPreviewId(null), style: { position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(20,14,8,.72)', display: 'grid', placeItems: 'center', padding: 24 } },
        h('div', { onClick: event => event.stopPropagation(), style: { maxWidth: 'min(420px, 92vw)', maxHeight: '92vh', overflowY: 'auto', background: C.surface, borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } },
          h('video', { src: videoUrl(projectId, shown), controls: true, autoPlay: true, style: { maxWidth: '100%', maxHeight: '68vh', borderRadius: 8, background: '#000' } }),
          h('div', { style: { fontSize: 12, fontWeight: 650, color: C.ink } }, shown.name),
          h(Muted, null, `${shown.shot} · ${shown.duration_s}s · ${shown.resolution} · ${shown.ratio}`),
          h(Muted, null, shown.prompt_excerpt),
          h('div', { style: { display: 'flex', gap: 6 } }, h(Button, { onClick: () => setPreviewId(null) }, '关闭')))) : null
      return h('div', { style: { border: '1px solid ' + C.border, borderRadius: 12, padding: 12, background: C.surface } },
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 } }, h('span', { style: { fontSize: 12, fontWeight: 700, color: C.ink } }, '视频画廊'), h(Pill, { tone: 'accent' }, shotId ? shotId.split('-').pop() : '全部')),
        items.length ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } }, items.map(row))
          : h(Muted, { style: { fontSize: 11 } }, list.status === 'error' ? '读取失败：' + errText(list.error) : shotId ? `${shotId} 还没有视频。` : '还没有视频任务。分镜提示词写好后，可以让管家为镜头生成视频。'),
        h('div', { style: { fontSize: 10.5, color: C.muted, margin: '10px 0 5px', lineHeight: 1.5 } }, '视频在云端生成，通常要几分钟；关闭应用后任务仍保留，重新打开会继续取回成片。目前只支持文生视频。'),
        shotId ? h(Button, { disabled: action.busy, onClick: ask }, action.busy ? '处理中…' : '让管家生成本镜视频') : null,
        action.notice ? h('div', { style: { marginTop: 8 } }, h(Notice, action.notice)) : null,
        overlay)
    }

    /** 交付中心（P6）：逐镜状态、构建预览成片、预览与交付文件清单。构建只在本机进行，不调用云端、不扣费；缺成片的镜头逐条列出，不补画面。 */
    const DELIVER_STATUS = { ready: ['就绪', 'ok'], missing_keyframe: ['缺关键帧', 'warn'], missing_video: ['缺视频', 'danger'] }
    const DELIVER_ROLE = { preview: '预览成片', storyboard: '分镜表 CSV', dialogue: '台词清单 CSV', subtitles: '字幕 SRT', 'asset-list': '素材清单', 'cut-list': '剪辑清单' }
    function DeliverCenter(props) {
      const { projectId, reload } = props
      const [check, reloadCheck] = useLoader(() => api(`/projects/${projectId}/deliver/check`), [projectId])
      const [made, reloadMade] = useLoader(() => api(`/projects/${projectId}/deliver/manifest`), [projectId])
      const action = useAction(async () => { await Promise.all([reloadCheck(), reloadMade()]); await reload?.() })
      const report = check.data?.report
      const manifest = made.data?.manifest ?? null
      const preview = manifest?.files?.find(file => file.role === 'preview') ?? null
      const build = () => action.run(() => api(`/projects/${projectId}/deliver/build`, { method: 'POST', body: {} }), result => {
        const b = result.build
        return `已生成${b.draft ? '部分' : '完整'}预览：${b.shotsInPreview}/${b.shots} 镜，${b.previewSeconds} 秒${b.draft ? `，缺 ${b.missing.length} 镜，见下方清单` : ''}`
      })
      if (!report) return h(Muted, null, check.status === 'error' ? '读取失败：' + errText(check.error) : '检查交付状态…')
      const totals = report.totals
      const row = item => h('div', { key: item.id, style: { display: 'grid', gridTemplateColumns: '132px 78px minmax(0,1fr)', gap: 8, alignItems: 'center', padding: '5px 0', borderBottom: '1px solid ' + C.border, fontSize: 11.5 } },
        h('span', { style: { color: C.ink, fontWeight: 650 } }, item.id),
        h(Pill, { tone: DELIVER_STATUS[item.status]?.[1] }, DELIVER_STATUS[item.status]?.[0] ?? item.status),
        h('span', { style: { color: C.muted } }, item.video ? `成片 ${item.video.seconds ?? '?'} 秒（分镜写 ${item.planned_seconds} 秒）${item.keyframe ? '' : '，没有关键帧'}` : (item.problem ?? `分镜 ${item.planned_seconds} 秒，还没有成片，预览里不会出现这一镜`)))
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        h(Card, null,
          h(Title, { title: '交付中心', actions: h(Button, { primary: true, onClick: build, disabled: action.busy || !report.canBuild }, action.busy ? '构建中…' : manifest ? '重新构建预览' : '构建预览') }),
          !report.ffmpeg ? h(Notice, { error: true, message: '没有找到 ffmpeg，暂时不能构建预览成片（逐镜检查和交付清单不受影响）。请安装 ffmpeg 并加入系统 PATH，或设置环境变量 CHENGGUO_FFMPEG 指向 ffmpeg 的完整路径，然后重启橙果AI。' }) : null,
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: 10, margin: '12px 0' } },
            h(Metric, { value: `${totals.withVideo}/${totals.shots}`, label: '有成片的镜头' }),
            h(Metric, { value: totals.missingVideo, label: '缺视频的镜头' }),
            h(Metric, { value: `${totals.clipSeconds} 秒`, label: '成片实际总时长' }),
            h(Metric, { value: `${totals.plannedSeconds} 秒`, label: '分镜计划总时长' })),
          h(Muted, null, report.complete ? '每个镜头都有成片，可以构建完整预览。' : `有 ${totals.missingVideo} 个镜头还没有成片。构建出的预览只含已有的镜头，不补黑屏、不用关键帧冒充，文件名带 partial。`),
          action.notice ? h('div', { style: { marginTop: 8 } }, h(Notice, action.notice)) : null),
        h(Card, null, h(Title, { title: '逐镜状态' }), report.shots.length ? report.shots.map(row) : h(Muted, null, '分镜还没有镜头。')),
        h(Card, null,
          h(Title, { title: '交付文件' }),
          manifest ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
            h(Muted, null, `${manifest.draft ? '部分预览（草稿）' : '完整预览'} · 生成于 ${new Date(manifest.generated_at).toLocaleString()} · 预览 ${manifest.stats.preview_seconds} 秒，含 ${manifest.stats.shots_in_preview}/${manifest.stats.shots} 镜`),
            manifest.missing.length ? h(Muted, { style: { color: C.warn } }, `缺失镜头：${manifest.missing.map(item => item.shot).join('、')}`) : null,
            preview ? h('video', { src: `/api/ent-studio/projects/${projectId}/deliver/preview?v=${encodeURIComponent(manifest.generated_at)}`, controls: true, style: { maxWidth: 260, maxHeight: '60vh', borderRadius: 8, background: '#000' } }) : null,
            h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap' } }, manifest.files.filter(file => DELIVER_ROLE[file.role]).map(file => h(Pill, { key: file.path, tone: 'muted' }, `${DELIVER_ROLE[file.role]} · ${file.path}`))),
            h(Muted, { style: { fontSize: 11 } }, '文件都在项目目录的 deliver 文件夹里；manifest.json 记录每个文件的 SHA-256，用到的成片和图片已复制进 deliver/assets。'))
            : h(Muted, null, '还没有构建过。点右上角「构建预览」，在本机生成预览成片、分镜与台词表、字幕和 manifest；不调用云端，不扣费。')))
    }

    function ShotDetail(props) {
      const { projectId, shotId, reload } = props
      const [shot, reloadShot] = useLoader(() => api(`/projects/${projectId}/shots/${shotId}`), [projectId, shotId])
      const [draft, setDraft] = React.useState({})
      const action = useAction(async () => { setDraft({}); await reloadShot(); await reload?.() })
      const data = shot.data
      if (!data) return h(Muted, null, shot.status === 'error' ? '读取失败：' + errText(shot.error) : '读取镜头…')
      const value = key => (key in draft ? draft[key] : data.shot[key])
      const edit = key => text => setDraft(current => ({ ...current, [key]: text }))
      const save = () => action.run(() => api(`/projects/${projectId}/shots/${shotId}`, { method: 'PUT', body: { fields: draft } }), result => (result.unchanged ? '没有改动' : `${shotId} 已保存${result.revokedGates?.length ? `，门禁 ${result.revokedGates.join('、')} 已失效` : ''}`))
      const area = ([key, label], rows) => h('label', { key, style: { display: 'block', marginTop: 9 } }, h('div', { style: { fontSize: 11, color: C.muted, marginBottom: 3 } }, label), h('textarea', { value: value(key), rows, onChange: event => edit(key)(event.target.value), style: FIELD_STYLE }))
      return h(Card, null,
        h(Title, { title: `${data.shot.id}${data.scene ? ' · ' + data.scene.title : ''}`, actions: h(Button, { primary: true, onClick: save, disabled: action.busy || Object.keys(draft).length === 0 }, '保存') }),
        h(Notice, action.notice ?? {}),
        data.issues.length ? h('div', { style: { margin: '0 0 8px', display: 'flex', flexDirection: 'column', gap: 4 } }, data.issues.map((text, index) => h('div', { key: index, style: { fontSize: 11.5, color: text.startsWith('error') ? C.danger : C.warn } }, text))) : null,
        h('label', { style: { display: 'block' } }, h('div', { style: { fontSize: 11, color: C.muted, marginBottom: 3 } }, '时长（秒，1–15）'), h('input', { type: 'number', min: 1, max: 15, value: value('duration_seconds'), onChange: event => edit('duration_seconds')(Number(event.target.value)), style: { ...FIELD_STYLE, width: 100 } })),
        SHOT_TEXT_FIELDS.map(item => area(item, item[0] === 'action' || item[0] === 'dialogue' ? 3 : 2)),
        h('div', { style: { fontSize: 12, fontWeight: 700, color: C.ink, margin: '16px 0 0' } }, '提示词'),
        SHOT_PROMPT_FIELDS.map(item => area(item, 4)),
        h('div', { style: { marginTop: 12 } },
          h('div', { style: { fontSize: 11, color: C.muted, marginBottom: 5 } }, '人物与参考资产位'),
          h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap' } },
            data.shot.characters.map(id => h(Pill, { key: 'c' + id, tone: 'accent' }, id)),
            data.shot.reference_slots.length ? data.shot.reference_slots.map((slot, index) => h(Pill, { key: 's' + index, tone: slot.asset_id ? 'ok' : 'muted' }, `${slot.kind}:${slot.ref}${slot.asset_id ? ' ✓' : ''}`)) : h(Muted, null, '参考位尚未设置（图片与镜头的关联见右侧画廊；参考图暂不会传给模型）'))))
    }

    function DramaStoryboard(props) {
      const { status, focusShot, reload } = props
      const rows = status.scenes.flatMap(scene => scene.shots)
      const [selected, setSelected] = React.useState(focusShot ?? null)
      const shotId = rows.some(row => row.id === selected) ? selected : (rows[0]?.id ?? null)
      // 把当前镜头报告给 Page，右栏画廊据此只显示这一镜相关的资产；离开分镜页时清空。
      React.useEffect(() => { props.onShot?.(shotId) }, [shotId])
      React.useEffect(() => () => props.onShot?.(null), [])
      const board = status.storyboard
      if (rows.length === 0) {
        return h('div', null,
          h(PageHead, { kicker: 'STORYBOARD', title: '分镜表', sub: '剧本通过审阅后，在右侧会话里让 Agent 生成分镜。' }),
          h(Card, null, h(Muted, null, '还没有分镜。批准 G1 并进入 D2 后，让 Agent 把剧本拆成分镜；镜头会按场次列在这里，可以逐镜查看和修改。')))
      }
      return h('div', null,
        h(PageHead, { kicker: 'STORYBOARD', title: '分镜表', sub: `${board.shots} 镜 · ${board.totalSeconds} 秒 · 检查：${board.errors} 个错误 / ${board.warnings} 个提醒。圆点依次表示图像、负向、视频提示词是否已写。` }),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(230px, 280px) minmax(0, 1fr)', gap: 14, alignItems: 'start' } },
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            status.scenes.map(scene => h('div', { key: scene.id, style: { border: '1px solid ' + C.border, borderRadius: 12, background: C.surface, overflow: 'hidden' } },
              h('div', { style: { padding: '8px 11px', background: C.warm, fontSize: 12, fontWeight: 700, color: C.ink } }, `${scene.id.slice(-3)} ${scene.title}`, scene.location ? h('span', { style: { fontWeight: 400, color: C.muted } }, ` · ${scene.location}`) : null),
              scene.shots.length === 0 ? h(Muted, { style: { padding: '8px 11px' } }, '这一场还没有镜头') : scene.shots.map(row => h('button', { key: row.id, onClick: () => setSelected(row.id), style: { width: '100%', display: 'grid', gridTemplateColumns: '30px minmax(0,1fr) auto', gap: 8, alignItems: 'center', textAlign: 'left', border: 'none', borderTop: '1px solid ' + C.border, padding: '7px 11px', cursor: 'pointer', background: row.id === shotId ? C.accentSoft : 'transparent', color: C.text, fontSize: 12 } },
                h('span', { style: { fontWeight: 700, color: C.accentStrong } }, String(row.order).padStart(2, '0')),
                h('span', { style: { color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, `${row.duration_seconds}s · ${row.characters.join('、') || '无人物'}`),
                h(PromptDots, { row }))))),
            status.unassignedShots.length ? h(Notice, { error: true, message: `${status.unassignedShots.length} 个镜头引用了不存在的场次，请让 Agent 修复。` }) : null),
          h(ShotDetail, { key: shotId, projectId: status.project.id, shotId, reload })))
    }

    const CSV_FIELD_LABELS = { framing: '景别', camera: '运镜', action: '动作', dialogue: '对白', notes: '备注', duration_seconds: '时长', characters: '人物', image_prompt: '图像提示词', negative_prompt: '负向提示词', video_prompt: '视频提示词', reference_slots: '参考位' }

    /** CSV 往返：预览 → 校验 → 应用。storyboard.json 仍是唯一事实源，CSV 只是表格视图；只更新已有镜头。 */
    function DramaCsv(props) {
      const { status, reload } = props
      const projectId = status.project.id
      const [text, setText] = React.useState('')
      const [preview, setPreview] = React.useState(null)
      const action = useAction(reload)
      const edit = value => { setText(value); setPreview(null) }
      const load = () => action.run(async () => { const json = await api(`/projects/${projectId}/csv`); edit(json.csv) }, '已载入当前分镜表')
      const exportFile = () => action.run(() => api(`/projects/${projectId}/csv/export`, { method: 'POST', body: {} }), result => `已导出到项目 ${result.file}（${result.shots} 镜）`)
      const download = () => { const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); link.download = 'storyboard.csv'; link.click(); URL.revokeObjectURL(link.href) }
      const check = () => action.run(async () => { const json = await api(`/projects/${projectId}/csv/preview`, { method: 'POST', body: { csv: text } }); setPreview({ ...json.preview, csv: text }) }, '预览完成：还没有写入项目')
      const apply = () => action.run(async () => { const json = await api(`/projects/${projectId}/csv/apply`, { method: 'POST', body: { csv: preview.csv, hash: preview.hash } }); setPreview(null); return json }, result => (result.unchanged ? '没有改动' : `已应用 ${result.applied} 处改动（${result.changedShots} 镜）${result.revokedGates?.length ? `，门禁 ${result.revokedGates.join('、')} 已失效` : ''}`))
      const errors = preview ? [...preview.errors, ...(preview.check?.issues ?? []).filter(item => item.severity === 'error').map(item => `${item.shot ? item.shot + '：' : ''}${item.message}`)] : []
      return h('div', null,
        h(PageHead, { kicker: 'CSV', title: '表格导入导出', sub: 'storyboard.json 是唯一事实源，CSV 只是表格视图。导入分三步：预览 → 校验 → 应用；只更新已有镜头，不能改镜号和场次，也不能新增或删除镜头。' }),
        h(Card, null,
          h(Title, { title: 'CSV 内容', actions: h('div', { style: { display: 'flex', gap: 6 } }, h(Button, { onClick: load, disabled: action.busy }, '载入当前分镜表'), h(Button, { onClick: exportFile, disabled: action.busy }, '导出到项目'), h(Button, { onClick: download, disabled: !text }, '下载 CSV')) }),
          h(Notice, action.notice ?? {}),
          h(TextArea, { value: text, onChange: edit, minHeight: 220 }),
          h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
            h(Button, { primary: true, onClick: check, disabled: action.busy || !text.trim() }, '预览并校验'),
            h(Button, { onClick: apply, disabled: action.busy || !preview?.ok }, '应用到分镜'))),
        preview ? h(Card, { style: { marginTop: 14 } },
          h(Title, { title: preview.ok ? '校验通过，可以应用' : '校验未通过，不能应用', actions: h('div', { style: { display: 'flex', gap: 6 } }, h(Pill, { tone: preview.ok ? 'ok' : 'danger' }, `${preview.rows} 行`), h(Pill, { tone: 'accent' }, `${preview.changedShots} 镜有改动`), h(Pill, null, `${preview.untouched} 镜未涉及`), h(Pill, { tone: 'warn' }, `${preview.check?.warnings ?? 0} 个提醒`)) }),
          errors.map((message, index) => h('div', { key: 'e' + index, style: { fontSize: 12, color: C.danger, lineHeight: 1.7 } }, message)),
          preview.changes.length === 0 && errors.length === 0 ? h(Muted, null, '这份 CSV 与当前分镜表一致，没有改动。') : null,
          preview.changes.slice(0, 40).map((change, index) => h('div', { key: 'c' + index, style: { fontSize: 12, lineHeight: 1.7, padding: '4px 0', borderTop: '1px solid ' + C.border, wordBreak: 'break-all' } },
            h('b', null, `${change.shot} · ${CSV_FIELD_LABELS[change.field] ?? change.field}`), h('span', { style: { color: C.danger } }, `  ${change.before || '（空）'}`), h('span', { style: { color: C.muted } }, '  →  '), h('span', { style: { color: C.success } }, change.after || '（空）'))),
          preview.changes.length > 40 ? h(Muted, null, `另有 ${preview.changes.length - 40} 处改动未列出，应用时会全部写入。`) : null) : null)
    }

    const DRAMA_DOC_TABS = [['source', '素材'], ['story', '01 故事方案'], ['script', '02 剧本']]

    /** 素材与阶段产物：用户在这里导入素材、审阅和手改故事方案与剧本；改动已批准的产物会让对应门禁失效。 */
    function DramaArtifacts(props) {
      const { status, initial, reload } = props
      const projectId = status.project.id
      const [tab, setTab] = React.useState(initial && DRAMA_ARTIFACT_LABELS[initial] ? initial : 'story')
      const [draft, setDraft] = React.useState(null)
      const version = tab === 'source' ? status.source?.chars : status.artifacts?.[tab]?.chars
      const [doc, reloadDoc] = useLoader(() => api(tab === 'source' ? `/projects/${projectId}/source` : `/projects/${projectId}/artifacts?artifact=${tab}`), [projectId, tab, version])
      const action = useAction(async () => { setDraft(null); await reloadDoc(); await reload?.() })
      React.useEffect(() => { setDraft(null) }, [tab, projectId])
      const loaded = Boolean(doc.data) && (tab === 'source' ? 'exists' in doc.data : doc.data.artifact === tab)
      const content = loaded ? doc.data.content ?? '' : ''
      const editing = draft !== null
      const label = (DRAMA_DOC_TABS.find(item => item[0] === tab) ?? [])[1]
      const info = tab === 'source' ? null : status.artifacts?.[tab]
      const save = () => action.run(
        () => api(tab === 'source' ? `/projects/${projectId}/source` : `/projects/${projectId}/artifacts`, { method: 'PUT', body: tab === 'source' ? { content: draft } : { artifact: tab, content: draft } }),
        result => (result.unchanged ? '没有改动' : tab === 'source' ? `素材已保存（${result.chars} 字）` : `${label} 已保存${result.revokedGates?.length ? `，门禁 ${result.revokedGates.join('、')} 已失效` : ''}`))
      const meta = tab === 'source'
        ? `${status.source?.chars ?? 0} 字 · 云端技能生成故事方案时会读取这份素材（上限 15 万字符）`
        : info ? `${info.chars} 字 · ${info.unfilledLines > 0 ? `${info.unfilledLines} 行待填写` : '没有未填项'}` : ''
      return h('div', null,
        h(PageHead, { kicker: 'SOURCE AND DRAFTS', title: '素材与剧本', sub: '素材只能由你导入，Agent 读取但不能改写。故事方案和剧本由 Agent 通过官方技能生成，你可以在这里审阅和手改；改动已批准的内容后，对应门禁会自动失效。' }),
        h('div', { style: { display: 'flex', gap: 8, marginBottom: 12 } }, DRAMA_DOC_TABS.map(([id, text]) => h('button', { key: id, onClick: () => setTab(id), style: { fontSize: 12, padding: '5px 12px', borderRadius: 999, cursor: 'pointer', border: '1px solid ' + (tab === id ? C.accent : C.border), background: tab === id ? C.accentSoft : 'transparent', color: C.text } }, text))),
        h(Card, null,
          h(Title, { title: label, actions: editing
            ? h('div', { style: { display: 'flex', gap: 6 } }, h(Button, { onClick: () => setDraft(null), disabled: action.busy }, '取消'), h(Button, { primary: true, onClick: save, disabled: action.busy || !draft.trim() }, '保存'))
            : h(Button, { onClick: () => setDraft(content), disabled: !loaded }, tab === 'source' && !content ? '导入素材' : '编辑') }),
          h(Notice, action.notice ?? {}),
          meta && !editing ? h(Muted, { style: { marginBottom: 8 } }, meta) : null,
          editing ? h(TextArea, { value: draft, onChange: setDraft, minHeight: 420 })
            : !loaded ? h(Muted, null, doc.status === 'error' ? '读取失败：' + errText(doc.error) : '读取中…')
              : content ? h(Prose, { text: content, maxHeight: 620 })
                : h(Muted, null, '还没有素材。点右上角「导入素材」，粘贴你要改编的故事或小说；没有素材时，Agent 会按你在会话里的描述原创。'))
        )
    }

    const DRAMA_LENGTHS = [{ id: '60', label: '目标 60 秒' }, { id: '90', label: '目标 90 秒（默认）' }, { id: '120', label: '目标 120 秒（上限）' }]
    /** 漫剧项目的左栏导航：与小说项目不同，没有候选稿与正文审阅，多了分镜表和表格导入导出。 */
    const DRAMA_NAV = [
      { id: 'dashboard', label: '项目驾驶舱' },
      { id: 'artifacts', label: '素材与剧本' },
      { id: 'storyboard', label: '分镜与提示词' },
      { id: 'csv', label: '表格导入导出' },
      { id: 'deliver', label: '交付中心' },
      { id: 'skills', label: '官方技能', always: true },
    ]

    function NewDrama(props) {
      const [title, setTitle] = React.useState('')
      const [seconds, setSeconds] = React.useState('90')
      const action = useAction(props.reload)
      const create = async () => {
        const json = await action.run(() => api('/projects', { method: 'POST', body: { type: 'drama', title: title.trim(), targetSeconds: Number(seconds) } }))
        if (json?.project) { setTitle(''); await props.onCreated(json.project.id) }
      }
      const disabled = action.busy || !title.trim()
      return h('div', { style: { marginTop: 10, padding: 10, borderRadius: 11, border: '1px solid ' + C.border, background: 'rgba(255,255,255,.54)', display: 'flex', flexDirection: 'column', gap: 7 } },
        h('div', { style: { fontSize: 11, fontWeight: 650 } }, '新建 AI 漫剧'),
        h('input', { value: title, onChange: event => setTitle(event.target.value), onKeyDown: event => { if (event.key === 'Enter' && title.trim()) void create() }, placeholder: '漫剧名', style: { width: '100%', boxSizing: 'border-box', border: '1px solid ' + C.border, background: C.surface, color: C.text, borderRadius: 7, padding: '7px 9px', fontSize: 12 } }),
        h(Select, { value: seconds, onChange: setSeconds, options: DRAMA_LENGTHS }),
        h('button', { onClick: create, disabled, style: { border: 'none', borderRadius: 7, padding: '7px 9px', background: C.accent, color: '#fff', fontSize: 11.5, fontWeight: 650, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1 } }, action.busy ? '创建中…' : '创建漫剧项目'),
        action.notice?.error ? h('div', { style: { color: C.danger, fontSize: 10.5 } }, action.notice.message) : null)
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
      const selectedType = (projects.data?.projects ?? []).find(project => project.id === selectedId)?.type ?? 'novel'
      const nav = selectedType === 'drama' ? DRAMA_NAV : [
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
          h('span', { style: { letterSpacing: '.14em', fontWeight: 700 } }, '我的项目'), h('span', null, projects.data?.projects?.length ?? 0)),
        projects.status === 'error' ? h('div', { style: { fontSize: 11, color: C.danger, padding: 8 } }, projects.error) : null,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          (projects.data?.projects ?? []).map(project => h('button', { key: project.id, onClick: () => onSelect(project.id), style: { border: '1px solid ' + (selectedId === project.id ? 'rgba(232,111,36,.35)' : 'transparent'), background: selectedId === project.id ? 'rgba(255,255,255,.72)' : 'transparent', color: C.text, borderRadius: 9, padding: '9px 10px', textAlign: 'left', cursor: 'pointer' } },
            h('div', { style: { fontSize: 12.5, fontWeight: 620, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, project.title),
            h('div', { style: { fontSize: 10.5, color: C.muted, marginTop: 3 } }, `${project.type === 'drama' ? '漫剧' : '小说'} · ${time(project.updatedAt)}`))),
          projects.status === 'ready' && (projects.data?.projects ?? []).length === 0 ? h('div', { style: { padding: '8px 9px', fontSize: 11, lineHeight: 1.6, color: C.muted } }, '还没有项目。先在下方创建第一部小说或第一部 AI 漫剧。') : null),
        h(NewNovel, { reload: props.reloadProjects, onCreated: props.onCreated }),
        h(NewDrama, { reload: props.reloadProjects, onCreated: props.onCreated }))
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
          h('div', { style: { fontSize: 10.5, color: C.muted, marginTop: 7, lineHeight: 1.55 } }, !gateway?.configured ? '未连接时 Agent 无法生成内容；工作台不会伪造结果。' : gateway.mode === 'customer' ? `写作模型：${gateway.model} · 企业自有网关，可在设置的「模型」页管理供应商。` : `写作模型：${gateway.model} · 托管模式，按用量从余额扣费。`)),
        h(AccountCard),
        // 漫剧项目：右栏是图片画廊。在分镜页选中镜头时只显示该镜相关的资产，其他页显示全部。
        project && status?.storyboard ? h('div', { style: { marginTop: 16 } }, h(AssetGallery, { key: project.id + ':' + (props.shotId ?? ''), projectId: project.id, shotId: props.shotId, status })) : null,
        project && status?.storyboard ? h('div', { style: { marginTop: 16 } }, h(VideoGallery, { key: 'v:' + project.id + ':' + (props.shotId ?? ''), projectId: project.id, shotId: props.shotId })) : null,
        section('当前项目'),
        project ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          row('项目', project.title),
          status ? row('阶段', `${status.state.stage} ${status.labels.stage}`) : null,
          status ? (status.storyboard ? row('规格', `${status.storyboard.episode.id} · 目标 ${status.storyboard.episode.target_seconds} 秒 · ${status.storyboard.shots} 镜`) : row('规格', `${status.labels.type} · ${status.labels.style}`)) : null,
          row('技能', skillNames.join('、')),
          row('网关', project.gatewayMode === 'customer' ? '企业自有网关' : '橙果AI托管'),
          row('Workspace', binding?.workspacePath || binding?.workspaceId),
          row('Session', binding?.sessionId),
          hostBinding?.status === 'waiting' ? row('宿主绑定', '等待主会话') : null,
          hostBinding?.status === 'error' ? row('宿主绑定', '失败：' + hostBinding.error) : null) : h(Muted, null, '尚未选择项目。'),
        section('本阶段边界'),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7, color: C.muted, fontSize: 10.5, lineHeight: 1.5 } },
          (status?.storyboard
            ? ['• AI 漫剧：故事方案 → 剧本 → 分镜 → 提示词', '• 门禁只由你批准，批准人记为当前账户', '• 官方技能在云端执行，结果直接写入项目，Agent 只收到摘要', '• 图片与视频由管家选模型生成（按所选模型计费），结果进资产库与视频画廊；目前只支持用文字生成图片和视频，暂不支持用参考图生成', '• 交付中心在本机把已有成片拼成预览并输出分镜表、台词表、字幕和 manifest，不扣费；缺成片的镜头逐条列出，不会补画面']
            : ['• 小说生产线', '• 门禁与采纳只由你操作，批准人记为当前账户', '• Agent 产出的正文先进入候选区', '• 不显示生图、视频与媒体任务']
          ).map(text => h('div', { key: text }, text))),
        h('div', { style: { marginTop: 25, paddingTop: 14, borderTop: '1px solid ' + C.border, fontSize: 9.5, color: C.muted, lineHeight: 1.6 } },
          h('div', { style: { color: C.text, fontWeight: 650 } }, bootstrap?.product?.name ?? '橙果AI'),
          h('div', null, bootstrap?.product?.attribution ?? '基于 DeepSeek Harness 构建'),
          h('div', null, bootstrap?.upstream?.ref ?? '')))
    }

    function Welcome() {
      return h('div', { style: { maxWidth: 680, margin: '9vh auto 0' } },
        h('div', { style: { fontSize: 11, color: C.accentStrong, letterSpacing: '.18em', fontWeight: 750, marginBottom: 14 } }, 'FIRST STORY'),
        h('h1', { style: { margin: 0, fontFamily: SERIF, fontSize: 34, lineHeight: 1.25, fontWeight: 580, color: C.ink } }, '从一部真正完成的作品开始'),
        h('p', { style: { fontSize: 14, lineHeight: 1.85, color: C.muted, margin: '16px 0 0' } }, '在左侧创建小说或 AI 漫剧项目。之后在会话里用一句话告诉 Agent 你想做什么：小说按官方技能完成立项、概念、人物、大纲和逐场正文；漫剧完成故事方案、剧本、分镜和每镜提示词。每个关键节点都等你在这里确认。'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 28 } },
          ['立项与概念', '人物与大纲', '逐场正文与交付'].map((text, index) => h('div', { key: text, style: { borderTop: '2px solid ' + (index === 0 ? C.accent : C.border), paddingTop: 10, fontSize: 11.5, color: C.muted } }, h('span', { style: { color: C.accentStrong, marginRight: 7, fontWeight: 700 } }, `0${index + 1}`), text))))
    }

    function Page(props) {
      const [bootstrap, reloadBootstrap] = useLoader(() => api('/bootstrap'), [])
      const [projects, reloadProjects] = useLoader(() => api('/projects'), [])
      const [selectedId, setSelectedId] = React.useState(null)
      const [tab, setTab] = React.useState('dashboard')
      const [artifactFocus, setArtifactFocus] = React.useState(null)
      const [galleryShot, setGalleryShot] = React.useState(null)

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
      else if (!statusData) main = h(Notice, { error: true, message: '该项目缺少生产结构（可能来自旧版本）。请新建一个项目。' })
      else if ((project.type === 'drama') !== Boolean(statusData.storyboard)) main = h(Muted, null, '读取项目…')
      else if (project.type === 'drama') {
        main = tab === 'artifacts' ? h(DramaArtifacts, { status: statusData, initial: artifactFocus, reload: reloadAll })
          : tab === 'storyboard' ? h(DramaStoryboard, { status: statusData, focusShot: artifactFocus, reload: reloadAll, onShot: setGalleryShot })
            : tab === 'csv' ? h(DramaCsv, { status: statusData, reload: reloadAll })
              : tab === 'deliver' ? h(DeliverCenter, { key: project.id, projectId: project.id, reload: reloadAll })
                : h(DramaDashboard, { status: statusData, action: dashboardAction, go })
      }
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
          h('div', { style: { minWidth: 0, fontSize: 11.5, color: project ? C.text : C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, project ? `${project.title}${statusData ? ` · ${statusData.state.stage} ${statusData.labels.stage}` : ''}` : '选择或创建一个项目'),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, color: gateway?.configured ? C.success : C.muted, fontSize: 10.5 } },
            h('span', { style: { width: 7, height: 7, borderRadius: 99, background: gateway?.configured ? C.success : '#d28b36' } }), gateway?.label ?? '检查中')),
        h('div', { style: { minHeight: 0, flex: 1, display: 'grid', gridTemplateColumns: 'minmax(220px, 250px) minmax(520px, 1fr) minmax(240px, 284px)' } },
          h(ProjectRail, { projects, selectedId, tab, onTab: next => go(next), onSelect: select, onCreated: async id => { await reloadProjects(); await select(id); setTab('dashboard') }, reloadProjects, status: statusData }),
          h('main', { style: { minWidth: 0, overflowY: 'auto', background: 'rgba(255,255,255,.28)' } }, h('div', { style: { maxWidth: 980, margin: '0 auto', padding: '26px 28px 56px' } }, main)),
          h(ContextRail, { bootstrap: bootstrap.data, project, status: statusData, hostBinding, catalog, shotId: tab === 'storyboard' ? galleryShot : null })))
    }

    return {
      inject: ['slots', 'sessions', 'workspaces', 'layout'],
      apply(ctx) {
        const sessions = ctx.get('sessions')
        const workspaces = ctx.get('workspaces')
        const ProductPage = () => h(Page, { sessions, workspaces })
        const ProductLock = () => h(LockOverlay, { onActivated: () => ctx.get('layout').selectPanel(PANEL_ID) })
        ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark', id: 'chengguo-brand-mark' }, ProductBrandMark))
        ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name', id: 'chengguo-brand-name' }, ProductBrandName))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 30, label: PANEL_LABEL }, EntIcon))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, ProductPage))
        // 授权锁屏覆盖整个窗口（会话、侧栏、工作台），未授权时什么都不能用。
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'chengguo-lock' }, ProductLock))
      },
    }
  },
})
