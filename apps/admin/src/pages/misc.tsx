import { useTable } from '@refinedev/antd'
import { useCustom } from '@refinedev/core'
import { Alert, App, Button, Card, Col, Descriptions, Form, Input, InputNumber, Modal, Row, Select, Space, Statistic, Switch, Table, Tag, Typography } from 'antd'
import { useState } from 'react'

import { relative, time, yuan } from '../format'
import { api } from '../providers'

/* ------------------------------------------------------------------ 设备 */

export function DevicesPage() {
  const { tableProps } = useTable({ resource: 'devices', pagination: { pageSize: 20 }, syncWithLocation: false })
  return (
    <Table {...tableProps} rowKey="id" size="middle" columns={[
      { title: '账户', dataIndex: 'username' }, { title: '设备名', dataIndex: 'name' }, { title: '平台', dataIndex: 'platform' },
      { title: '客户端版本', dataIndex: 'app_version' }, { title: '首次登录', dataIndex: 'created_at', render: time },
      { title: '最后在线', dataIndex: 'last_seen_at', render: relative },
    ]} />
  )
}

/* ------------------------------------------------------------------ 模型与价格 */

const KIND_LABEL: Record<string, string> = { text: '文本', image: '图像', video: '视频' }
/** 上游 Key 槽位：Key 绑定上游分组，所以按用途分开保存。 */
const SLOT_LABEL: Array<[string, string]> = [['steward', '管家'], ['text', '文本'], ['image', '图像'], ['video', '视频']]

export function ModelsPage() {
  const { message } = App.useApp()
  const { query } = useCustom<any>({ url: '/models', method: 'get' })
  const [editing, setEditing] = useState<any | null>(null)
  const [syncing, setSyncing] = useState(false)
  const models = query.data?.data?.data ?? []
  const toggle = async (row: any, enabled: boolean) => {
    await api('PATCH', `/models/${row.id}`, { enabled })
    message.success(enabled ? '已上架' : '已下架')
    void query.refetch()
  }
  return (
    <>
      <Space style={{ marginBottom: 16 }}>
        <Button type="primary" onClick={() => setEditing({ kind: 'text', enabled: false, context_window: 1000000, max_output_tokens: 32768, sort_order: 0 })}>新增模型</Button>
        <Button loading={syncing} onClick={async () => {
          setSyncing(true)
          try {
            const report = await api('POST', '/catalog/sync')
            message.success(`已同步：发现 ${report.seen} 个模型，新增 ${report.added.length} 个（默认下架），自动改价 ${report.repriced.length} 个，待填价格 ${report.needsPrice.length} 个`)
            void query.refetch()
          } catch (error) { message.error((error as { message: string }).message) } finally { setSyncing(false) }
        }}>同步上游模型目录</Button>
        <Typography.Text type="secondary">文本按每百万 Token 计价（缓存命中按普通输入计）；图像按张（目前只有文生图）；视频按秒，并按分辨率分档（P5，目前只有文生视频）。成本价选填，仅用于看毛利。</Typography.Text>
      </Space>
      <Table loading={query.isLoading} rowKey="id" dataSource={models} pagination={false} columns={[
        { title: '模型 ID', dataIndex: 'id', render: value => <Typography.Text code>{value}</Typography.Text> },
        { title: '显示名', dataIndex: 'display_name' },
        { title: '类型', dataIndex: 'kind', render: value => <Tag>{KIND_LABEL[value]}</Tag> },
        { title: '上游模型', dataIndex: 'upstream_model' },
        { title: 'Key 槽位', dataIndex: 'key_slot', render: (value: string | null, row: any) => SLOT_LABEL.find(([slot]) => slot === (value ?? row.kind))?.[1] ?? '—' },
        { title: '价格来源', dataIndex: 'price_synced', render: (value: boolean) => value ? <Tag color="blue">自动同步</Tag> : <Tag>手填</Tag> },
        {
          title: '售价', render: (_, row: any) => row.kind === 'text'
            ? <span>输入 {yuan(row.price_input_per_m_yuan)} / 输出 {yuan(row.price_output_per_m_yuan)} <Typography.Text type="secondary">每百万</Typography.Text></span>
            : row.kind === 'image' ? `${yuan(row.price_per_image_yuan)} / 张`
              : Object.keys(row.price_tiers_yuan ?? {}).length ? Object.entries(row.price_tiers_yuan as Record<string, string>).map(([resolution, value]) => `${resolution} ${yuan(value)}`).join(' / ') + ' 元每秒' : '未设分档价',
        },
        {
          title: '成本价', render: (_, row: any) => row.kind === 'text'
            ? `${yuan(row.cost_input_per_m_yuan)} / ${yuan(row.cost_output_per_m_yuan)}`
            : row.kind === 'image' ? yuan(row.cost_per_image_yuan) : yuan(row.cost_per_second_yuan),
        },
        { title: '上架', dataIndex: 'enabled', render: (value, row: any) => <Switch checked={value} onChange={checked => void toggle(row, checked)} /> },
        { title: '', render: (_, row: any) => <Button size="small" onClick={() => setEditing(row)}>编辑</Button> },
      ]} />
      <ModelModal model={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void query.refetch() }} />
    </>
  )
}

function ModelModal({ model, onClose, onSaved }: { model: any | null; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const creating = model && !model.id
  const kind = Form.useWatch('kind', form) ?? model?.kind
  return (
    <Modal title={creating ? '新增模型' : `编辑 ${model?.id ?? ''}`} open={Boolean(model)} onCancel={onClose} destroyOnClose width={640} okText="保存"
      onOk={async () => {
        const values = await form.validateFields()
        const payload: Record<string, unknown> = { ...values }
        if (!creating && values.key_slot === undefined) payload.key_slot = ''
        // 分档价：只提交填了价格的分辨率；整个对象为空时不提交，避免把已有分档清掉。
        if (values.kind === 'video' || model?.kind === 'video') {
          const tiers = Object.fromEntries(Object.entries((values.price_tiers_yuan ?? {}) as Record<string, unknown>)
            .filter(([, value]) => value !== null && value !== undefined && value !== '').map(([resolution, value]) => [resolution, String(value)]))
          if (Object.keys(tiers).length > 0 || creating) payload.price_tiers_yuan = tiers
          else delete payload.price_tiers_yuan
        } else delete payload.price_tiers_yuan
        for (const key of Object.keys(payload)) if (key.endsWith('_yuan') && key !== 'price_tiers_yuan') payload[key] = payload[key] === null || payload[key] === undefined ? '' : String(payload[key])
        try {
          if (creating) await api('POST', '/models', payload)
          else await api('PATCH', `/models/${model.id}`, payload)
          message.success('已保存，新价格对之后的调用立即生效')
          onSaved()
        } catch (error) { message.error((error as { message: string }).message) }
      }}>
      {model && (
        <Form form={form} layout="vertical" preserve={false} initialValues={{
          ...model,
          ...Object.fromEntries(Object.entries(model).filter(([key]) => key.endsWith('_yuan') && key !== 'price_tiers_yuan').map(([key, value]) => [key, value === null ? null : Number(value)])),
          price_tiers_yuan: Object.fromEntries(Object.entries((model.price_tiers_yuan ?? {}) as Record<string, string>).map(([resolution, value]) => [resolution, Number(value)])),
        }}>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="id" label="模型 ID（客户端使用）" rules={[{ required: true }]}><Input disabled={!creating} placeholder="gemini-3.8-flash" /></Form.Item></Col>
            <Col span={12}><Form.Item name="display_name" label="显示名" rules={[{ required: true }]}><Input placeholder="橙果写作模型" /></Form.Item></Col>
            <Col span={12}><Form.Item name="upstream_model" label="上游模型名" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="kind" label="类型"><Select options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))} /></Form.Item></Col>
            {kind === 'text' && <>
              <Col span={12}><Form.Item name="context_window" label="上下文窗口（Token）"><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
              <Col span={12}><Form.Item name="max_output_tokens" label="最大输出（Token）"><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
              <Col span={12}><Form.Item name="price_input_per_m_yuan" label="售价：输入（元 / 百万 Token）"><InputNumber min={0} precision={4} style={{ width: '100%' }} /></Form.Item></Col>
              <Col span={12}><Form.Item name="price_output_per_m_yuan" label="售价：输出（元 / 百万 Token）"><InputNumber min={0} precision={4} style={{ width: '100%' }} /></Form.Item></Col>
              <Col span={12}><Form.Item name="cost_input_per_m_yuan" label="成本：输入（选填）"><InputNumber min={0} precision={4} style={{ width: '100%' }} /></Form.Item></Col>
              <Col span={12}><Form.Item name="cost_output_per_m_yuan" label="成本：输出（选填）"><InputNumber min={0} precision={4} style={{ width: '100%' }} /></Form.Item></Col>
            </>}
            {kind === 'image' && <>
              <Col span={12}><Form.Item name="price_per_image_yuan" label={model?.price_synced ? '售价（元 / 张，上游自动同步，只读）' : '售价（元 / 张）'}><InputNumber min={0} precision={4} disabled={Boolean(model?.price_synced)} style={{ width: '100%' }} /></Form.Item></Col>
              <Col span={12}><Form.Item name="cost_per_image_yuan" label="成本（选填）"><InputNumber min={0} precision={4} style={{ width: '100%' }} /></Form.Item></Col>
            </>}
            {kind === 'video' && <>
              {['480P', '720P', '960P', '1080P'].map(resolution => (
                <Col span={12} key={resolution}><Form.Item name={['price_tiers_yuan', resolution]} label={`售价：${resolution}（元 / 秒，留空表示不提供）`}><InputNumber min={0} precision={6} style={{ width: '100%' }} /></Form.Item></Col>
              ))}
              <Col span={24}><Typography.Text type="secondary">没有填价格的分辨率不能提交。管家按这里的分档价预扣，成功后按成片秒数结算，失败全额退回。</Typography.Text></Col>
              <Col span={12}><Form.Item name="cost_per_second_yuan" label="成本（选填，元 / 秒）"><InputNumber min={0} precision={4} style={{ width: '100%' }} /></Form.Item></Col>
            </>}
            <Col span={12}><Form.Item name="key_slot" label="Key 槽位（留空按类型）"><Select allowClear options={SLOT_LABEL.map(([value, label]) => ({ value, label }))} /></Form.Item></Col>
            <Col span={24}><Form.Item name="usage_guide" label="给管家看的用法说明"><Input.TextArea rows={3} maxLength={2000} showCount placeholder="适合做什么、参数怎么传（例如图像尺寸 1024x1536）" /></Form.Item></Col>
            <Col span={12}><Form.Item name="sort_order" label="排序（小的在前）"><InputNumber style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="enabled" label="上架" valuePropName="checked"><Switch /></Form.Item></Col>
          </Row>
        </Form>
      )}
    </Modal>
  )
}

/* ------------------------------------------------------------------ 上游网关 */

export function UpstreamPage() {
  const { message } = App.useApp()
  const { query } = useCustom<any>({ url: '/upstream', method: 'get' })
  const [form] = Form.useForm()
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<any>(null)
  const data = query.data?.data
  return (
    <Row gutter={16}>
      <Col xs={24} lg={14}>
        <Card title="上游网关（Tokence）" loading={query.isLoading}>
          {data && (
            <>
              <Descriptions bordered size="small" column={1} style={{ marginBottom: 16 }}>
                <Descriptions.Item label="接口地址">{data.baseUrl}</Descriptions.Item>
                {SLOT_LABEL.map(([slot, label]) => (
                  <Descriptions.Item key={slot} label={`${label} Key`}>{data.slots?.[slot]?.configured ? <Tag color="green">已设置 {data.slots[slot].masked}</Tag> : <Tag color="red">未设置</Tag>}</Descriptions.Item>
                ))}
                {data.apiKeyMasked && <Descriptions.Item label="旧的通用 Key（兜底）"><Tag>{data.apiKeyMasked}</Tag></Descriptions.Item>}
              </Descriptions>
              <Alert type="info" showIcon style={{ marginBottom: 16 }} message="Key 只写不读" description="Key 加密保存在服务器数据库，任何页面和接口都不会返回明文；这里只显示末 4 位。留空表示不修改。" />
              <Form form={form} layout="vertical" initialValues={{ baseUrl: data.baseUrl }} onFinish={async (values) => {
                const payload: Record<string, any> = {}
                if (values.baseUrl && values.baseUrl !== data.baseUrl) payload.baseUrl = values.baseUrl
                const slotKeys: Record<string, string> = {}
                for (const [slot] of SLOT_LABEL) if (values[`slot_${slot}`]) slotKeys[slot] = values[`slot_${slot}`]
                if (Object.keys(slotKeys).length) payload.slotKeys = slotKeys
                if (!Object.keys(payload).length) return message.info('没有改动')
                try {
                  await api('PATCH', '/upstream', payload)
                  message.success('已保存')
                  form.setFieldsValue(Object.fromEntries(SLOT_LABEL.map(([slot]) => [`slot_${slot}`, ''])))
                  void query.refetch()
                } catch (error) { message.error((error as { message: string }).message) }
              }}>
                <Form.Item name="baseUrl" label="接口地址（OpenAI 兼容，含 /v1）" rules={[{ required: true, type: 'url' }]}><Input /></Form.Item>
                {SLOT_LABEL.map(([slot, label]) => <Form.Item key={slot} name={`slot_${slot}`} label={`新的${label} Key`}><Input.Password autoComplete="new-password" placeholder="留空则不修改" /></Form.Item>)}
                <Space>
                  <Button type="primary" htmlType="submit">保存</Button>
                  <Button loading={testing} onClick={async () => {
                    setTesting(true)
                    try { setTest(await api('POST', '/upstream/test')) } catch (error) { message.error((error as { message: string }).message) } finally { setTesting(false) }
                  }}>测试连接</Button>
                </Space>
              </Form>
            </>
          )}
        </Card>
      </Col>
      <Col xs={24} lg={10}>
        <Card title="连接测试">
          {!test && <Typography.Text type="secondary">点击“测试连接”会请求上游的模型列表（不产生费用）。</Typography.Text>}
          {test && (
            <Space direction="vertical" style={{ width: '100%' }}>
              {test.ok ? <Alert type="success" showIcon message={`连接正常（${test.latencyMs} ms）`} /> : <Alert type="error" showIcon message={`连接失败（HTTP ${test.status || '无响应'}）`} />}
              {test.models.length > 0 && <div>{test.models.map((id: string) => <Tag key={id} style={{ marginBottom: 4 }}>{id}</Tag>)}</div>}
            </Space>
          )}
        </Card>
      </Col>
    </Row>
  )
}

/* ------------------------------------------------------------------ 用量 */

export function UsagePage() {
  const daily = useCustom<any>({ url: '/usage/daily?days=30', method: 'get' })
  const { tableProps, filters, setFilters } = useTable({ resource: 'usage', pagination: { pageSize: 20 }, syncWithLocation: false })
  const rows = daily.query.data?.data?.data ?? []
  const totals = rows.reduce((sum: any, row: any) => ({
    calls: sum.calls + row.calls, ok: sum.ok + row.ok, input: sum.input + Number(row.input), output: sum.output + Number(row.output),
    charged: sum.charged + Number(row.charged), cost: sum.cost + Number(row.cost),
  }), { calls: 0, ok: 0, input: 0, output: 0, charged: 0, cost: 0 })
  const status = (filters.find(item => 'field' in item && item.field === 'status')?.value as string) ?? ''
  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Row gutter={16}>
        <Col xs={12} md={4}><Card><Statistic title="30 天调用" value={totals.calls} /></Card></Col>
        <Col xs={12} md={4}><Card><Statistic title="成功率" value={totals.calls ? `${(totals.ok / totals.calls * 100).toFixed(1)}%` : '—'} /></Card></Col>
        <Col xs={12} md={4}><Card><Statistic title="输入 Token" value={totals.input} /></Card></Col>
        <Col xs={12} md={4}><Card><Statistic title="输出 Token" value={totals.output} /></Card></Col>
        <Col xs={12} md={4}><Card><Statistic title="扣费" value={`¥${(totals.charged / 1e6).toFixed(4)}`} /></Card></Col>
        <Col xs={12} md={4}><Card><Statistic title="上游成本（估）" value={`¥${(totals.cost / 1e6).toFixed(4)}`} /></Card></Col>
      </Row>
      <Card title="按日按模型" size="small">
        <Table size="small" rowKey={(row: any) => `${row.day}-${row.model_id}`} loading={daily.query.isLoading} dataSource={rows} pagination={{ pageSize: 10 }} columns={[
          { title: '日期', dataIndex: 'day' }, { title: '模型', dataIndex: 'model_id' }, { title: '类型', dataIndex: 'kind', render: (value: string) => KIND_LABEL[value] ?? value }, { title: '调用', dataIndex: 'calls', align: 'right' },
          { title: '成功率', dataIndex: 'success_rate', align: 'right', render: value => value === null ? '—' : `${(value * 100).toFixed(1)}%` },
          { title: '输入', dataIndex: 'input', align: 'right' }, { title: '输出', dataIndex: 'output', align: 'right' },
          { title: '扣费', dataIndex: 'charged_yuan', align: 'right', render: yuan }, { title: '成本', dataIndex: 'cost_yuan', align: 'right', render: yuan },
          { title: '延迟中位数', dataIndex: 'p50', align: 'right', render: value => `${value} ms` },
        ]} />
      </Card>
      <Card title="调用明细（不含提示词与生成内容）" size="small" extra={
        <Select style={{ width: 140 }} value={status} onChange={value => setFilters([{ field: 'status', operator: 'eq', value }], 'replace')}
          options={[{ value: '', label: '全部' }, { value: 'succeeded', label: '成功' }, { value: 'failed', label: '失败' }]} />
      }>
        <Table {...tableProps} rowKey="id" size="small" scroll={{ x: 1100 }} columns={[
          { title: '时间', dataIndex: 'created_at', render: time }, { title: '账户', dataIndex: 'username' }, { title: '模型', dataIndex: 'model_id' },
          { title: '类型', dataIndex: 'kind', render: (value: string) => KIND_LABEL[value] ?? value },
          { title: '结果', dataIndex: 'status', render: (value, row: any) => value === 'succeeded' ? <Tag color="green">成功</Tag> : value === 'failed' ? <Tag color="red">{row.error_code}</Tag> : <Tag>进行中</Tag> },
          { title: '输入', dataIndex: 'input_tokens', align: 'right' }, { title: '输出', dataIndex: 'output_tokens', align: 'right' },
          { title: '扣费', dataIndex: 'charged_yuan', align: 'right', render: yuan }, { title: '延迟', dataIndex: 'latency_ms', align: 'right', render: value => value === null ? '—' : `${value} ms` },
          { title: '版本', dataIndex: 'app_version' },
        ]} />
      </Card>
    </Space>
  )
}

/* ------------------------------------------------------------------ 技能上下架 */

export function SkillsPage() {
  const { message } = App.useApp()
  const { query } = useCustom<any>({ url: '/skills', method: 'get' })
  return (
    <>
      <Typography.Paragraph type="secondary">下架后，该档位不再出现在桌面端官方技能市场；已绑定该档位的项目在下次刷新目录时会看到它不可用。</Typography.Paragraph>
      <Table loading={query.isLoading} rowKey="skillId" dataSource={query.data?.data?.data ?? []} pagination={false} columns={[
        { title: '品类', dataIndex: 'category', render: value => ({ novel: '小说', drama: 'AI 漫剧' } as Record<string, string>)[value] ?? value },
        { title: '家族', dataIndex: 'family' },
        { title: '档位', dataIndex: 'tier', render: value => ({ lite: '轻量版', standard: '通用版', full: '满血版' } as Record<string, string>)[value] },
        { title: '技能', dataIndex: 'name' }, { title: '发行版', dataIndex: 'release' },
        { title: '可用性', dataIndex: 'stage', render: value => value === 'available' ? <Tag color="green">可用</Tag> : <Tag>规划中</Tag> },
        { title: '分发', dataIndex: 'delivery', render: value => value === 'bundled' ? '随客户端' : '云端执行' },
        {
          title: '上架', dataIndex: 'listed', render: (value, row: any) => <Switch checked={value} onChange={async (checked) => {
            await api('PATCH', `/skills/${row.skillId}`, { listed: checked })
            message.success(checked ? '已上架' : '已下架')
            void query.refetch()
          }} />,
        },
      ]} />
    </>
  )
}

/* ------------------------------------------------------------------ 操作日志 */

const ACTION_LABEL: Record<string, string> = {
  'admin.login': '管理员登录', 'admin.password': '修改管理员密码', 'card.generate': '生成卡密', 'card.reveal': '查看卡密明文',
  'card.disable': '禁用卡密', 'card.enable': '恢复卡密', 'card.revoke': '撤销卡密', 'card.unbind': '解绑设备', 'card.delete': '删除卡密',
  'account.disable': '停用账户', 'account.enable': '恢复账户', 'account.gateway': '修改网关模式', 'account.reset_password': '重置用户密码',
  'balance.credit': '增加余额', 'balance.debit': '扣减余额', 'model.create': '新增模型', 'model.update': '修改模型',
  'upstream.update': '修改上游网关', 'recharge.generate': '生成算力码', 'recharge.disable': '禁用算力码', 'recharge.url_update': '修改充值链接', 'skill.list': '上架技能', 'skill.unlist': '下架技能',
}

export function AuditPage() {
  const { tableProps } = useTable({ resource: 'audit', pagination: { pageSize: 30 }, syncWithLocation: false })
  return (
    <Table {...tableProps} rowKey="id" size="small" columns={[
      { title: '时间', dataIndex: 'created_at', render: time, width: 160 },
      { title: '操作', dataIndex: 'action', render: value => ACTION_LABEL[value] ?? value, width: 140 },
      { title: '对象', dataIndex: 'target', width: 220, ellipsis: true },
      { title: '详情', dataIndex: 'detail', ellipsis: true },
      { title: 'IP', dataIndex: 'ip', width: 140 },
    ]} />
  )
}

/* ------------------------------------------------------------------ 管理员密码 */

function RechargeUrlCard() {
  const { message } = App.useApp()
  const { query } = useCustom<any>({ url: '/settings/recharge-url', method: 'get' })
  const current: string | undefined = query.data?.data?.rechargeUrl
  return (
    <Card title="充值链接（发卡网）" style={{ maxWidth: 520 }} loading={query.isLoading}>
      <Typography.Paragraph type="secondary">用户在桌面端点“充值”后会跳转到这里购买算力码，买到后回到桌面端输入兑换。留空表示暂未配置。</Typography.Paragraph>
      {current !== undefined && (
        <Form layout="vertical" initialValues={{ rechargeUrl: current }} onFinish={async (values) => {
          try {
            await api('PATCH', '/settings/recharge-url', { rechargeUrl: values.rechargeUrl ?? '' })
            message.success('已保存')
            void query.refetch()
          } catch (error) { message.error((error as { message: string }).message) }
        }}>
          <Form.Item name="rechargeUrl" label="发卡网链接" rules={[{ pattern: /^https?:\/\/.+/, message: '必须以 http:// 或 https:// 开头' }]}>
            <Input placeholder="https://" allowClear />
          </Form.Item>
          <Button type="primary" htmlType="submit">保存</Button>
        </Form>
      )}
    </Card>
  )
}

export function SettingsPage() {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
    <RechargeUrlCard />
    <Card title="修改管理员密码" style={{ maxWidth: 520 }}>
      <Form form={form} layout="vertical" onFinish={async (values) => {
        if (values.newPassword !== values.confirm) return message.error('两次输入的新密码不一致')
        try {
          await api('POST', '/password', { oldPassword: values.oldPassword, newPassword: values.newPassword })
          Modal.success({ title: '密码已修改', content: '所有已登录的后台会话已失效，请重新登录。', onOk: () => location.assign('/login') })
        } catch (error) { message.error((error as { message: string }).message) }
      }}>
        <Form.Item name="oldPassword" label="原密码" rules={[{ required: true }]}><Input.Password /></Form.Item>
        <Form.Item name="newPassword" label="新密码（至少 12 位）" rules={[{ required: true, min: 12 }]}><Input.Password autoComplete="new-password" /></Form.Item>
        <Form.Item name="confirm" label="确认新密码" rules={[{ required: true }]}><Input.Password autoComplete="new-password" /></Form.Item>
        <Button type="primary" htmlType="submit">修改</Button>
      </Form>
    </Card>
    </Space>
  )
}
