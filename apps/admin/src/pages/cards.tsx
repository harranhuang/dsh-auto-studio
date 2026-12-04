import { useTable } from '@refinedev/antd'
import { useInvalidate } from '@refinedev/core'
import { App, Button, Dropdown, Form, Input, InputNumber, Modal, Select, Space, Table, Typography } from 'antd'
import { useState } from 'react'

import { CARD_TYPE_LABEL, CardStatus, relative, time } from '../format'
import { api } from '../providers'

const STATUS_OPTIONS = [
  { value: '', label: '全部状态' }, { value: 'unused', label: '未激活' }, { value: 'active', label: '使用中' }, { value: 'expired', label: '已到期' },
  { value: 'disabled', label: '已禁用' }, { value: 'revoked', label: '已撤销' }, { value: 'superseded', label: '已被续费覆盖' },
]

export function CardsPage() {
  const { message, modal } = App.useApp()
  const invalidate = useInvalidate()
  const { tableProps, filters, setFilters } = useTable({ resource: 'cards', pagination: { pageSize: 20 }, syncWithLocation: false })
  const [createOpen, setCreateOpen] = useState(false)
  const [generated, setGenerated] = useState<{ codes: string[]; cardType: string } | null>(null)

  const filter = (field: string) => (filters.find(item => 'field' in item && item.field === field)?.value as string) ?? ''
  const setFilter = (field: string, value: string) => setFilters([...filters.filter(item => !('field' in item) || item.field !== field), { field, operator: 'eq', value }], 'replace')
  const refresh = () => invalidate({ resource: 'cards', invalidates: ['list'] })

  const act = (row: any, action: string, label: string, content: string, danger = false) => modal.confirm({
    title: `${label}卡密 ${row.code_hint}？`, content, okButtonProps: { danger },
    onOk: async () => {
      if (action === 'delete') await api('DELETE', `/cards/${row.id}`)
      else await api('POST', `/cards/${row.id}/${action}`)
      message.success(`已${label}`)
      refresh()
    },
  })

  const reveal = async (row: any) => {
    const { code } = await api('GET', `/cards/${row.id}/code`)
    modal.info({ title: '卡密明文', content: <Typography.Paragraph copyable style={{ fontFamily: 'monospace', fontSize: 16 }}>{code}</Typography.Paragraph> })
  }

  return (
    <>
      <Space style={{ marginBottom: 16 }} wrap>
        <Button type="primary" onClick={() => setCreateOpen(true)}>生成卡密</Button>
        <Select style={{ width: 160 }} value={filter('status')} options={STATUS_OPTIONS} onChange={value => setFilter('status', value)} />
        <Select style={{ width: 120 }} value={filter('type')} onChange={value => setFilter('type', value)}
          options={[{ value: '', label: '全部类型' }, ...Object.entries(CARD_TYPE_LABEL).map(([value, label]) => ({ value, label }))]} />
        <Input.Search placeholder="卡密末 4 位 / 用户名" allowClear style={{ width: 240 }} onSearch={value => setFilter('q', value)} />
      </Space>
      <Table {...tableProps} rowKey="id" size="middle"
        columns={[
          { title: '卡密', dataIndex: 'code_hint', width: 230, render: value => <span style={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{value}</span> },
          { title: '类型', dataIndex: 'card_type', render: value => CARD_TYPE_LABEL[value] },
          { title: '状态', dataIndex: 'display_status', render: value => <CardStatus status={value} /> },
          { title: '账户', dataIndex: 'username', render: value => value ?? '—' },
          { title: '设备 / 版本', render: (_, row: any) => row.device_name ? `${row.device_name} · ${row.app_version || '?'}` : '—' },
          { title: '激活', dataIndex: 'activated_at', render: time },
          { title: '到期', dataIndex: 'expires_at', render: time },
          { title: '设备最后在线', dataIndex: 'last_seen_at', render: (value, row: any) => row.device_name ? relative(value) : '—' },
          { title: '备注', dataIndex: 'note', ellipsis: true, width: 160 },
          {
            title: '操作', fixed: 'right', render: (_, row: any) => {
              const items = [
                row.status === 'unused' && !row.activated_at && { key: 'reveal', label: '查看明文' },
                ['unused', 'active'].includes(row.status) && { key: 'disable', label: '禁用' },
                row.status === 'disabled' && { key: 'enable', label: '恢复' },
                row.display_status === 'active' && { key: 'unbind', label: '解绑设备（换机）' },
                !['revoked'].includes(row.status) && row.activated_at && { key: 'revoke', label: '撤销', danger: true },
                !row.activated_at && !row.account_id && { key: 'delete', label: '删除', danger: true },
              ].filter(Boolean) as Array<{ key: string; label: string; danger?: boolean }>
              return (
                <Dropdown menu={{
                  items, onClick: ({ key }) => {
                    if (key === 'reveal') void reveal(row)
                    if (key === 'disable') act(row, 'disable', '禁用', '禁用后该卡立即不能使用；可随时恢复（禁用期间不补时）。', true)
                    if (key === 'enable') act(row, 'enable', '恢复', '恢复后回到禁用前的状态。')
                    if (key === 'unbind') act(row, 'unbind', '解绑', '解绑后原设备立即下线；用户在新设备登录同一账户并重新输入此卡即可使用，到期时间不变。')
                    if (key === 'revoke') act(row, 'revoke', '撤销', '撤销不可恢复，该卡永久失效，历史记录保留。', true)
                    if (key === 'delete') act(row, 'delete', '删除', '只能删除从未激活的卡，删除后不可恢复。', true)
                  },
                }} disabled={items.length === 0}>
                  <Button size="small">操作</Button>
                </Dropdown>
              )
            },
          },
        ]} scroll={{ x: 1500 }} />
      <CreateModal open={createOpen} onClose={() => setCreateOpen(false)} onDone={(result) => { setGenerated(result); refresh() }} />
      <Modal title={`已生成 ${generated?.codes.length ?? 0} 张${CARD_TYPE_LABEL[generated?.cardType ?? ''] ?? ''}`} open={Boolean(generated)} onCancel={() => setGenerated(null)} footer={[
        <Button key="csv" onClick={() => download(generated!, 'csv')}>下载 CSV</Button>,
        <Button key="download" onClick={() => download(generated!, 'txt')}>下载 TXT</Button>,
        <Button key="close" type="primary" onClick={() => setGenerated(null)}>完成</Button>,
      ]}>
        <Typography.Paragraph type="secondary">卡密明文请立即下载或复制交付给销售。之后也可以在列表里对未激活的卡“查看明文”。</Typography.Paragraph>
        <Typography.Paragraph copyable={{ text: generated?.codes.join('\n') }}>
          <pre style={{ maxHeight: 320, overflow: 'auto', background: '#fafafa', padding: 12 }}>{generated?.codes.join('\n')}</pre>
        </Typography.Paragraph>
      </Modal>
    </>
  )
}

function download(result: { codes: string[]; cardType: string }, format: 'txt' | 'csv') {
  const type = CARD_TYPE_LABEL[result.cardType]
  const rows = format === 'csv' ? ['卡密,卡类型', ...result.codes.map(code => `${code},${type}`)] : result.codes
  const blob = new Blob([format === 'csv' ? '\uFEFF' : '', rows.join('\r\n'), '\r\n'], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `橙果AI-${type}-${result.codes.length}张-${new Date().toISOString().slice(0, 10)}.${format}`
  link.click()
  URL.revokeObjectURL(link.href)
}

function CreateModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (result: { codes: string[]; cardType: string }) => void }) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const [busy, setBusy] = useState(false)
  return (
    <Modal title="生成卡密" open={open} onCancel={onClose} confirmLoading={busy} okText="生成" destroyOnClose
      onOk={async () => {
        const values = await form.validateFields()
        setBusy(true)
        try {
          const result = await api('POST', '/cards', values)
          onClose()
          onDone({ codes: result.codes, cardType: values.cardType })
        } catch (error) {
          message.error((error as { message: string }).message)
        } finally { setBusy(false) }
      }}>
      <Form form={form} layout="vertical" initialValues={{ cardType: 'month', quantity: 1 }} preserve={false}>
        <Form.Item name="cardType" label="卡类型（从用户首次激活时刻起计时）">
          <Select options={[
            { value: 'day', label: '日卡 · 24 小时' }, { value: 'day3', label: '3日卡 · 72 小时' },
            { value: 'month', label: '月卡 · 30 天' }, { value: 'year', label: '年卡 · 365 天' },
          ]} />
        </Form.Item>
        <Form.Item name="quantity" label="数量（每批最多 1000）" rules={[{ required: true }]}><InputNumber min={1} max={1000} precision={0} style={{ width: '100%' }} /></Form.Item>
        <Form.Item name="note" label="备注（例如销售渠道、客户）"><Input maxLength={200} /></Form.Item>
      </Form>
    </Modal>
  )
}
