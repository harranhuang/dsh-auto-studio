import { useCustom, useCustomMutation } from '@refinedev/core'
import { App, Button, Dropdown, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography } from 'antd'
import { useState } from 'react'

import { yuan, time } from '../format'
import { api } from '../providers'

const TIER_OPTIONS = [
  { value: 20, label: '20 元' },
  { value: 50, label: '50 元' },
  { value: 100, label: '100 元' },
  { value: 200, label: '200 元' },
  { value: 500, label: '500 元' },
]

const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  { value: 'unused', label: '未使用' },
  { value: 'redeemed', label: '已兑换' },
  { value: 'disabled', label: '已禁用' },
]

function StatusTag({ status }: { status: string }) {
  if (status === 'unused') return <Tag color="blue">未使用</Tag>
  if (status === 'redeemed') return <Tag color="green">已兑换</Tag>
  if (status === 'disabled') return <Tag>已禁用</Tag>
  return <Tag>{status}</Tag>
}

export function RechargeCodesPage() {
  const { message, modal } = App.useApp()
  const [createOpen, setCreateOpen] = useState(false)
  const [generated, setGenerated] = useState<{ codes: string[]; tier: number } | null>(null)
  const [status, setStatus] = useState('')
  const { query } = useCustom<{ total: number; data: any[] }>({
    url: '/recharge-codes',
    method: 'get',
    config: { query: { status } },
  })
  const refetch = query.refetch
  const rows = query.data?.data?.data ?? []
  const total = query.data?.data?.total ?? 0

  const disable = (id: string, hint: string) => modal.confirm({
    title: `禁用兑换码 ${hint}？`,
    content: '禁用后该码永久不可使用，不可恢复。',
    okButtonProps: { danger: true },
    onOk: async () => {
      await api('POST', `/recharge-codes/${id}/disable`)
      message.success('已禁用')
      void refetch()
    },
  })

  return (
    <>
      <Space style={{ marginBottom: 16 }} wrap>
        <Button type="primary" onClick={() => setCreateOpen(true)}>生成算力码</Button>
        <Select style={{ width: 140 }} value={status} options={STATUS_OPTIONS} onChange={value => setStatus(value)} />
        <Typography.Text type="secondary">共 {total} 条</Typography.Text>
      </Space>
      <Table
        rowKey="id"
        size="middle"
        dataSource={rows}
        pagination={false}
        scroll={{ x: 900 }}
        columns={[
          { title: '兑换码', dataIndex: 'code_hint', width: 230, render: (value: string) => <span style={{ fontFamily: 'monospace' }}>{value}</span> },
          { title: '面额', dataIndex: 'amount_yuan', align: 'right', render: (v: string) => yuan(v) },
          { title: '状态', dataIndex: 'status', render: (v: string) => <StatusTag status={v} /> },
          { title: '兑换账户', dataIndex: 'redeemed_username', render: (v?: string) => v ?? '—' },
          { title: '兑换时间', dataIndex: 'redeemed_at', render: time },
          { title: '批次', dataIndex: 'batch_id', ellipsis: true },
          { title: '备注', dataIndex: 'note', ellipsis: true },
          { title: '生成时间', dataIndex: 'created_at', render: time },
          {
            title: '操作', fixed: 'right', width: 80,
            render: (_: unknown, row: any) => row.status === 'unused' ? (
              <Button size="small" danger onClick={() => disable(row.id, row.code_hint)}>禁用</Button>
            ) : null,
          },
        ]}
      />
      <CreateModal open={createOpen} onClose={() => setCreateOpen(false)} onDone={result => { setGenerated(result); void refetch() }} />
      <Modal
        title={`已生成 ${generated?.codes.length ?? 0} 张 ${generated?.tier ?? 0} 元算力码`}
        open={Boolean(generated)}
        onCancel={() => setGenerated(null)}
        footer={[
          <Button key="csv" onClick={() => generated && downloadCsv(generated)}>下载 CSV</Button>,
          <Button key="close" type="primary" onClick={() => setGenerated(null)}>完成</Button>,
        ]}
      >
        <Typography.Paragraph type="secondary">算力码明文请立即下载，导入发卡网后即可上架销售。</Typography.Paragraph>
        <Typography.Paragraph copyable={{ text: generated?.codes.join('\n') }}>
          <pre style={{ maxHeight: 320, overflow: 'auto', background: '#fafafa', padding: 12, fontSize: 13 }}>
            {generated?.codes.join('\n')}
          </pre>
        </Typography.Paragraph>
      </Modal>
    </>
  )
}

function downloadCsv(result: { codes: string[]; tier: number }) {
  const rows = [`兑换码,面额（元）`, ...result.codes.map(code => `${code},${result.tier}`)]
  const blob = new Blob(['﻿', rows.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `橙果AI-算力码-${result.tier}元-${result.codes.length}张-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  URL.revokeObjectURL(link.href)
}

function CreateModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (result: { codes: string[]; tier: number }) => void }) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const [busy, setBusy] = useState(false)
  return (
    <Modal title="生成算力码" open={open} onCancel={onClose} confirmLoading={busy} okText="生成" destroyOnClose
      onOk={async () => {
        const values = await form.validateFields()
        setBusy(true)
        try {
          const result = await api('POST', '/recharge-codes', values)
          onClose()
          onDone({ codes: result.codes, tier: values.tier })
        } catch (error) {
          message.error((error as { message: string }).message)
        } finally { setBusy(false) }
      }}>
      <Form form={form} layout="vertical" initialValues={{ tier: 20, quantity: 10 }} preserve={false}>
        <Form.Item name="tier" label="面额">
          <Select options={TIER_OPTIONS} />
        </Form.Item>
        <Form.Item name="quantity" label="数量（每批最多 1000）" rules={[{ required: true }]}>
          <InputNumber min={1} max={1000} precision={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="note" label="备注（例如渠道、客户）">
          <Input maxLength={200} />
        </Form.Item>
      </Form>
    </Modal>
  )
}
