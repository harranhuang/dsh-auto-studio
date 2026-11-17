/**
 * 后台与云端 API 的唯一通道：带管理员令牌请求 /v1/admin/*，并把错误转成 Refine 的 HttpError。
 */
import type { AuthProvider, DataProvider, HttpError } from '@refinedev/core'

const TOKEN_KEY = 'chengguo-admin-token'
const USER_KEY = 'chengguo-admin-user'
export const API = '/v1/admin'

export function token(): string | null {
  return sessionStorage.getItem(TOKEN_KEY)
}

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token() ? { authorization: `Bearer ${token()}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error: HttpError = { message: json?.error?.message ?? `请求失败（${response.status}）`, statusCode: response.status }
    if (response.status === 401) {
      sessionStorage.removeItem(TOKEN_KEY)
      if (!location.pathname.startsWith('/login')) location.assign('/login')
    }
    throw error
  }
  return json as T
}

/** 列表资源：后端统一返回 { total, data }，分页用 limit/offset，筛选拼进查询串。 */
export const dataProvider: DataProvider = {
  getApiUrl: () => API,
  async getList({ resource, pagination, filters }) {
    const params = new URLSearchParams()
    const pageSize = pagination?.pageSize ?? 20
    const current = pagination?.currentPage ?? 1
    if (pagination?.mode !== 'off') {
      params.set('limit', String(pageSize))
      params.set('offset', String((current - 1) * pageSize))
    }
    for (const filter of filters ?? []) {
      if ('field' in filter && filter.value !== undefined && filter.value !== null && filter.value !== '') params.set(filter.field, String(filter.value))
    }
    const result = await api<{ total?: number; data: any[] }>('GET', `/${resource}?${params}`)
    return { data: result.data, total: result.total ?? result.data.length }
  },
  async getOne({ resource, id }) {
    return { data: await api('GET', `/${resource}/${encodeURIComponent(String(id))}`) }
  },
  async create({ resource, variables }) {
    return { data: await api('POST', `/${resource}`, variables) }
  },
  async update({ resource, id, variables }) {
    return { data: await api('PATCH', `/${resource}/${encodeURIComponent(String(id))}`, variables) }
  },
  async deleteOne({ resource, id }) {
    return { data: await api('DELETE', `/${resource}/${encodeURIComponent(String(id))}`) }
  },
  async custom({ url, method, payload }) {
    return { data: await api(method.toUpperCase(), url, payload) }
  },
}

export const authProvider: AuthProvider = {
  async login({ username, password }) {
    try {
      const result = await api<{ token: string; username: string }>('POST', '/login', { username, password })
      sessionStorage.setItem(TOKEN_KEY, result.token)
      sessionStorage.setItem(USER_KEY, result.username)
      return { success: true, redirectTo: '/' }
    } catch (error) {
      return { success: false, error: { name: '登录失败', message: (error as HttpError).message } }
    }
  },
  async logout() {
    sessionStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(USER_KEY)
    return { success: true, redirectTo: '/login' }
  },
  async check() {
    if (!token()) return { authenticated: false, redirectTo: '/login' }
    try {
      await api('GET', '/me')
      return { authenticated: true }
    } catch {
      return { authenticated: false, redirectTo: '/login' }
    }
  },
  async getIdentity() {
    const name = sessionStorage.getItem(USER_KEY)
    return name ? { id: name, name } : null
  },
  async onError(error) {
    if ((error as HttpError)?.statusCode === 401) return { logout: true, redirectTo: '/login' }
    return {}
  },
}
