import '@refinedev/antd/dist/reset.css'

import { ApiOutlined, AppstoreOutlined, AuditOutlined, CreditCardOutlined, DashboardOutlined, DesktopOutlined, LineChartOutlined, RobotOutlined, SettingOutlined, TeamOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { ErrorComponent, ThemedLayout, ThemedTitle, useNotificationProvider } from '@refinedev/antd'
import { Authenticated, Refine } from '@refinedev/core'
import routerProvider, { CatchAllNavigate, NavigateToResource } from '@refinedev/react-router'
import { App as AntdApp, ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Outlet, Route, Routes } from 'react-router'

import { AccountsPage } from './pages/accounts'
import { CardsPage } from './pages/cards'
import { LoginPage } from './pages/login'
import { AuditPage, DevicesPage, ModelsPage, SettingsPage, SkillsPage, UpstreamPage, UsagePage } from './pages/misc'
import { OverviewPage } from './pages/overview'
import { RechargeCodesPage } from './pages/recharge'
import { i18nProvider } from './i18n'
import { authProvider, dataProvider } from './providers'

dayjs.locale('zh-cn')

const BRAND = '#F97316'
const Title = (props: { collapsed: boolean }) => <ThemedTitle {...props} text="橙果AI 管理后台" icon={<span style={{ color: BRAND, fontWeight: 700 }}>橙</span>} />

const resources = [
  { name: 'overview', list: '/', meta: { label: '总览', icon: <DashboardOutlined /> } },
  { name: 'accounts', list: '/accounts', meta: { label: '账户与余额', icon: <TeamOutlined /> } },
  { name: 'cards', list: '/cards', meta: { label: '卡密', icon: <CreditCardOutlined /> } },
  { name: 'recharge-codes', list: '/recharge-codes', meta: { label: '算力码', icon: <ThunderboltOutlined /> } },
  { name: 'devices', list: '/devices', meta: { label: '设备', icon: <DesktopOutlined /> } },
  { name: 'usage', list: '/usage', meta: { label: '用量与错误', icon: <LineChartOutlined /> } },
  { name: 'models', list: '/models', meta: { label: '模型与价格', icon: <RobotOutlined /> } },
  { name: 'upstream', list: '/upstream', meta: { label: '上游网关', icon: <ApiOutlined /> } },
  { name: 'skills', list: '/skills', meta: { label: '技能上下架', icon: <AppstoreOutlined /> } },
  { name: 'audit', list: '/audit', meta: { label: '操作日志', icon: <AuditOutlined /> } },
  { name: 'settings', list: '/settings', meta: { label: '设置', icon: <SettingOutlined /> } },
]

function Root() {
  return (
    <BrowserRouter>
      <ConfigProvider locale={zhCN} theme={{ token: { colorPrimary: BRAND, borderRadius: 6 } }}>
        <AntdApp>
          <Refine
            dataProvider={dataProvider}
            authProvider={authProvider}
            i18nProvider={i18nProvider}
            routerProvider={routerProvider}
            notificationProvider={useNotificationProvider}
            resources={resources}
            options={{ disableTelemetry: true, syncWithLocation: false, warnWhenUnsavedChanges: false, title: { text: '橙果AI 管理后台' } }}
          >
            <Routes>
              <Route element={<Authenticated key="app" fallback={<CatchAllNavigate to="/login" />}><ThemedLayout Title={Title}><Outlet /></ThemedLayout></Authenticated>}>
                <Route index element={<OverviewPage />} />
                <Route path="/accounts" element={<AccountsPage />} />
                <Route path="/cards" element={<CardsPage />} />
                <Route path="/recharge-codes" element={<RechargeCodesPage />} />
                <Route path="/devices" element={<DevicesPage />} />
                <Route path="/usage" element={<UsagePage />} />
                <Route path="/models" element={<ModelsPage />} />
                <Route path="/upstream" element={<UpstreamPage />} />
                <Route path="/skills" element={<SkillsPage />} />
                <Route path="/audit" element={<AuditPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<ErrorComponent />} />
              </Route>
              <Route element={<Authenticated key="auth" fallback={<Outlet />}><NavigateToResource resource="overview" /></Authenticated>}>
                <Route path="/login" element={<LoginPage />} />
              </Route>
            </Routes>
          </Refine>
        </AntdApp>
      </ConfigProvider>
    </BrowserRouter>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
