/**
 * Refine 内置文字的中文翻译（侧栏“退出登录”、错误页、通知等）。
 * 后台只有中文；未覆盖的键退回 Refine 的英文默认值。
 */
import type { I18nProvider } from '@refinedev/core'

const ZH: Record<string, string> = {
  'buttons.logout': '退出登录',
  'buttons.save': '保存',
  'buttons.cancel': '取消',
  'buttons.clear': '清除',
  'buttons.filter': '筛选',
  'buttons.create': '新建',
  'buttons.edit': '编辑',
  'buttons.delete': '删除',
  'buttons.refresh': '刷新',
  'buttons.confirm': '确定',
  'pages.error.404': '页面不存在',
  'pages.error.backHome': '返回总览',
  'pages.error.resource404': '页面不存在',
  'pages.error.info': '你访问的页面不存在',
  'notifications.success': '操作成功',
  'notifications.error': '操作失败（{{statusCode}}）',
  'notifications.undoable': '{{seconds}} 秒内可撤销',
  'warnWhenUnsavedChanges': '有未保存的修改，确定离开吗？',
}

export const i18nProvider: I18nProvider = {
  translate: (key: string, options?: any, defaultMessage?: string) => {
    const text = ZH[key] ?? (typeof options === 'string' ? options : defaultMessage) ?? key
    return text.replace(/\{\{(\w+)\}\}/g, (_, name) => String((options as Record<string, unknown> | undefined)?.[name] ?? ''))
  },
  changeLocale: async () => {},
  getLocale: () => 'zh-CN',
}
