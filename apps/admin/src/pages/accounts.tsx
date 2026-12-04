import { useTable } from '@refinedev/antd'
import { useInvalidate } from '@refinedev/core'
import { App, Button, Descriptions, Drawer, Form, Input, InputNumber, Modal, Select, Space, Table, Tabs, Tag, Typography } from 'antd'
import { useState } from 'react'

import { CARD_TYPE_LABEL, CardStatus, GatewayTag, relative, time, yuan } from '../format'
import { api } from '../providers'

export function AccountsPage() {
  const { tableProps, setFilters, setCurrentPage } = useTable({ resource: 'accounts', pagination: { pageSize: 20 }, syncWithLocation: false })
  const setFilter = (field: string, value: string) => {
    setFilters([{ field, operator: 'eq', value }], 'merge')
    setCurrentPage(1)
  }
  const [openId, setOpenId] = useState<string | null>(null)
  return (
    <>
      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search placeholder="用户名或账户 ID" allowClear style={{ width: 240 }} onSearch={value => setFilter('q', value.trim())} />
        <Select aria-label="余额筛选" defaultValue="" onChange={value => setFilter('balance', value)} options={[
          { value: '', label: '全部余额' }, { value: 'positive', label: '有余额' }, { value: 'empty', label: '零或负余额' },
        ]} />
        <Select aria-label="授权期限筛选" defaultValue="" onChange={value => setFilter('expiry', value)} options={[
          { value: '', label: '全部期限' }, { value: 'soon', label: '7 天内到期' }, { value: 'expired', label: '已到期' }, { value: 'none', label: '无当前授权卡' },
        ]} />
      </Space>
      <Table {...tableProps} rowKey="id" size="middle" onRow={row => ({ onClick: () => setOpenId(String(row.id)), style: { cursor: 'pointer' } })}
        columns={[
          { title: '用户名', dataIndex: 'username', render: (value, row: any) => <Space>{value}{row.status === 'disabled' && <Tag color="red">已停用</Tag>}</Space> },
          { title: '余额', dataIndex: 'balance_yuan', align: 'right', render: yuan },
          { title: '当前卡', render: (_, row: any) => row.card_type ? <Space size={4}><Tag>{CARD_TYPE_LABEL[row.card_type]}</Tag><span>至 {time(row.expires_at)}</span></Space> : <Typography.Text type="secondary">无</Typography.Text> },
          { title: '网关', dataIndex: 'gateway_mode', render: value => <GatewayTag mode={value} /> },
          { title: '设备数', dataIndex: 'devices', align: 'right' },
          { title: '最后在线', dataIndex: 'last_seen_at', render: relative },
          { title: '注册时间', dataIndex: 'created_at', render: time },
        ]} />
      <AccountDrawer id={openId} onClose={() => setOpenId(null)} />
    </>
  )
}

function AccountDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { message, modal } = App.useApp()
  const invalidate = useInvalidate()
  const [detail, setDetail] = useState<any>(null)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [balanceOpen, setBalanceOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)

  const load = async (target = id) => {
    if (!target) return
    setDetail(await api('GET', `/accounts/${target}`))
    setLoadedId(target)
  }
  if (id && loadedId !== id) void load(id)

  const refresh = async () => { await load(); invalidate({ resource: 'accounts', invalidates: ['list'] }) }
  const patch = async (body: object, done: string) => {
    await api('PATCH', `/accounts/${id}`, body)
    message.success(done)
    await refresh()
  }

  return (
    <Drawer width={760} open={Boolean(id)} onClose={() => { onClose(); setLoadedId(null); setDetail(null) }} title={detail ? `账户：${detail.username}` : '账户'} destroyOnClose>
      {detail && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="账户 ID">{detail.id}</Descriptions.Item>
            <Descriptions.Item label="状态">{detail.status === 'active' ? <Tag color="green">正常</Tag> : <Tag color="red">已停用</Tag>}</Descriptions.Item>
            <Descriptions.Item label="余额">{yuan(detail.balance_yuan)}</Descriptions.Item>
            <Descriptions.Item label="网关模式"><GatewayTag mode={detail.gateway_mode} /></Descriptions.Item>
            <Descriptions.Item label="注册时间">{time(detail.created_at)}</Descriptions.Item>
            <Descriptions.Item label="最后在线">{relative(detail.last_seen_at)}</Descriptions.Item>
            <Descriptions.Item label="备注" span={2}>
              <Typography.Paragraph style={{ margin: 0 }} editable={{ onChange: value => void patch({ note: value }, '备注已保存') }}>{detail.note || ''}</Typography.Paragraph>
            </Descriptions.Item>
          </Descriptions>
          <Space wrap>
            <Button type="primary" onClick={() => setBalanceOpen(true)}>调整余额</Button>
            <Select style={{ width: 200 }} value={detail.gateway_mode} onChange={value => modal.confirm({
              title: value === 'customer' ? '开启企业自有网关？' : '切回托管模式？',
              content: value === 'customer'
                ? '开启后，该账户在客户端可自行填写 Base URL 与 Key，调用不经过我们，也不扣余额。'
                : '切回后，该账户的自有网关设置立即隐藏并停用，调用改走托管并扣余额。',
              onOk: () => patch({ gatewayMode: value }, '网关模式已更新'),
            })} options={[{ value: 'managed', label: '托管（默认）' }, { value: 'customer', label: '企业自有网关' }]} />
            {detail.status === 'active'
              ? <Button danger onClick={() => modal.confirm({ title: '停用该账户？', content: '停用后该账户立即下线，不能登录和使用。', okButtonProps: { danger: true }, onOk: () => patch({ status: 'disabled' }, '账户已停用') })}>停用账户</Button>
              : <Button onClick={() => patch({ status: 'active' }, '账户已恢复')}>恢复账户</Button>}
            <Button onClick={() => setPasswordOpen(true)}>重置密码</Button>
          </Space>
          <Tabs items={[
            {
              key: 'cards', label: `卡密（${detail.cards.length}）`,
              children: <Table size="small" rowKey="id" pagination={false} dataSource={detail.cards} columns={[
                { title: '卡密', dataIndex: 'code_hint' },
                { title: '类型', dataIndex: 'card_type', render: value => CARD_TYPE_LABEL[value] },
                { title: '状态', render: (_, row: any) => <CardStatus status={row.status === 'active' && row.expires_at && new Date(row.expires_at) <= new Date() ? 'expired' : row.status === 'active' && !row.device_bound ? 'unbound' : row.status} /> },
                { title: '激活', dataIndex: 'activated_at', render: time },
                { title: '到期', dataIndex: 'expires_at', render: time },
              ]} />,
            },
            {
              key: 'devices', label: `设备（${detail.devices.length}）`,
              children: <Table size="small" rowKey="id" pagination={false} dataSource={detail.devices} columns={[
                { title: '名称', dataIndex: 'name' }, { title: '平台', dataIndex: 'platform' }, { title: '版本', dataIndex: 'app_version' },
                { title: '首次', dataIndex: 'created_at', render: time }, { title: '最后在线', dataIndex: 'last_seen_at', render: relative },
              ]} />,
            },
            {
              key: 'ledger', label: '余额流水',
              children: <Table size="small" rowKey="id" pagination={{ pageSize: 10 }} dataSource={detail.ledger} columns={[
                { title: '时间', dataIndex: 'created_at', render: time },
                { title: '类型', dataIndex: 'kind', render: kind => ({ admin_credit: <Tag color="green">充值</Tag>, admin_debit: <Tag color="red">扣减</Tag>, hold: <Tag>预扣</Tag>, settle: <Tag>结算</Tag>, release: <Tag>退回</Tag> } as Record<string, any>)[kind] ?? kind },
                { title: '金额', dataIndex: 'amount_yuan', align: 'right', render: yuan },
                { title: '余额', dataIndex: 'balance_after_yuan', align: 'right', render: yuan },
                { title: '原因', dataIndex: 'reason' },
              ]} />,
            },
          ]} />
        </Space>
      )}
      <BalanceModal open={balanceOpen} accountId={id} onClose={() => setBalanceOpen(false)} onDone={refresh} />
      <PasswordModal open={passwordOpen} accountId={id} onClose={() => setPasswordOpen(false)} />
    </Drawer>
  )
}

function BalanceModal({ open, accountId, onClose, onDone }: { open: boolean; accountId: string | null; onClose: () => void; onDone: () => Promise<void> }) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const [busy, setBusy] = useState(false)
  return (
    <Modal title="调整余额" open={open} onCancel={onClose} confirmLoading={busy} destroyOnClose okText="确认调整"
      onOk={async () => {
        const values = await form.validateFields()
        setBusy(true)
        try {
          const amount = values.direction === 'debit' ? `-${values.amount}` : String(values.amount)
          const result = await api('POST', `/accounts/${accountId}/balance`, { amountYuan: amount, reason: values.reason })
          message.success(`已调整，当前余额 ¥${result.balanceYuan}`)
          form.resetFields()
          onClose()
          await onDone()
        } catch (error) {
          message.error((error as { message: string }).message)
        } finally { setBusy(false) }
      }}>
      <Form form={form} layout="vertical" initialValues={{ direction: 'credit' }} preserve={false}>
        <Form.Item name="direction" label="方向"><Select options={[{ value: 'credit', label: '增加（线下收款充值）' }, { value: 'debit', label: '扣减（退款或更正）' }]} /></Form.Item>
        <Form.Item name="amount" label="金额（元）" rules={[{ required: true, message: '请输入金额' }]}><InputNumber min={0.01} precision={2} style={{ width: '100%' }} /></Form.Item>
        <Form.Item name="reason" label="原因（会记入流水与操作日志）" rules={[{ required: true, message: '请填写原因' }]}><Input placeholder="例如：微信收款 2026-11-17 张三" maxLength={200} /></Form.Item>
      </Form>
    </Modal>
  )
}

function PasswordModal({ open, accountId, onClose }: { open: boolean; accountId: string | null; onClose: () => void }) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  return (
    <Modal title="重置用户密码" open={open} onCancel={onClose} destroyOnClose okText="重置"
      onOk={async () => {
        const values = await form.validateFields()
        await api('PATCH', `/accounts/${accountId}`, { password: values.password })
        message.success('密码已重置，该账户所有设备需重新登录')
        onClose()
      }}>
      <Form form={form} layout="vertical" preserve={false}>
        <Form.Item name="password" label="新密码（至少 8 位）" rules={[{ required: true, min: 8, message: '至少 8 位' }]}><Input.Password /></Form.Item>
      </Form>
    </Modal>
  )
}
