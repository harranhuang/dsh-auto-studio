import { useCustom } from '@refinedev/core'
import { Alert, Card, Col, Row, Space, Statistic, Table, Tag, Typography } from 'antd'
import { Link } from 'react-router'

export function OverviewPage() {
  const { query } = useCustom<any>({ url: '/overview', method: 'get', queryOptions: { refetchInterval: 30_000 } })
  const data = query.data?.data
  if (!data) return <Card loading={query.isLoading} />
  const usage = data.usage24h
  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {!data.upstream.apiKeyConfigured && (
        <Alert type="warning" showIcon message="尚未设置上游 Tokence Key" description={<>托管用户目前无法调用模型。请到 <Link to="/upstream">上游网关</Link> 填写。</>} />
      )}
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="账户总数" value={data.accounts} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="有效授权账户" value={data.activeLicenses} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="15 分钟内在线" value={data.online15m} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="日 / 周 / 月活跃" value={`${data.dau} / ${data.wau} / ${data.mau}`} /></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="24 小时文本调用（已结束）" value={usage.calls} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时云端技能调用（含进行中）" value={usage.skillCalls ?? '—'} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时成功率" value={usage.successRate === null ? '—' : `${(usage.successRate * 100).toFixed(1)}%`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时扣费" value={`¥${usage.chargedYuan}`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时上游成本（估）" value={`¥${usage.costYuan}`} /></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="24 小时输入 Token" value={usage.inputTokens} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时输出 Token" value={usage.outputTokens} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="用户余额合计" value={`¥${data.balanceTotalYuan}`} /></Card></Col>
        <Col xs={12} md={6}>
          <Card>
            <Typography.Text type="secondary">卡密</Typography.Text>
            <div style={{ marginTop: 8 }}>
              <Tag>未激活 {data.cards.unused}</Tag><Tag color="green">使用中 {data.cards.active}</Tag><Tag color="orange">已到期 {data.cards.expired}</Tag>
            </div>
          </Card>
        </Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="24 小时图片（张 / 调用）" value={`${data.images24h.images} / ${data.images24h.calls}`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时图片成功率" value={data.images24h.successRate === null ? '—' : `${(data.images24h.successRate * 100).toFixed(1)}%`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时图片扣费" value={`¥${data.images24h.chargedYuan}`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时图片成本（估）" value={`¥${data.images24h.costYuan}`} /></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="24 小时视频（秒 / 调用）" value={`${data.videos24h.seconds} / ${data.videos24h.calls}`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="视频成功率 · 进行中" value={`${data.videos24h.successRate === null ? '—' : `${(data.videos24h.successRate * 100).toFixed(1)}%`} · ${data.videos24h.running}`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时视频扣费" value={`¥${data.videos24h.chargedYuan}`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="24 小时视频成本（估）" value={`¥${data.videos24h.costYuan}`} /></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={24} md={12}>
          <Card title="客户端版本分布（30 天内活跃设备）">
            <Table size="small" pagination={false} rowKey="version" dataSource={data.versions}
              columns={[{ title: '版本', dataIndex: 'version' }, { title: '设备数', dataIndex: 'devices', align: 'right' }]} />
          </Card>
        </Col>
        <Col xs={24} md={12}>
          <Card title="主要错误（7 天）">
            <Table size="small" pagination={false} rowKey="error_code" dataSource={data.topErrors7d} locale={{ emptyText: '没有失败调用' }}
              columns={[{ title: '错误码', dataIndex: 'error_code' }, { title: '次数', dataIndex: 'n', align: 'right' }]} />
          </Card>
        </Col>
      </Row>
    </Space>
  )
}
