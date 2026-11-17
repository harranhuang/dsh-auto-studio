import { useLogin } from '@refinedev/core'
import { Button, Card, Form, Input, Typography } from 'antd'

export function LoginPage() {
  const { mutate: login, isPending } = useLogin<{ username: string; password: string }>()
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
      <Card style={{ width: 380 }}>
        <Typography.Title level={3} style={{ textAlign: 'center', marginBottom: 24 }}>
          <span style={{ color: '#F97316' }}>橙果AI</span> 管理后台
        </Typography.Title>
        <Form layout="vertical" onFinish={values => login(values)} requiredMark={false}>
          <Form.Item name="username" label="用户名" rules={[{ required: true, message: '请输入用户名' }]}><Input autoComplete="username" size="large" autoFocus /></Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}><Input.Password autoComplete="current-password" size="large" /></Form.Item>
          <Button type="primary" htmlType="submit" block size="large" loading={isPending}>登录</Button>
        </Form>
      </Card>
    </div>
  )
}
