import { reactive } from 'vue'
import type { User } from './contract'
import type { components } from './generated/api'

type Csrf = components['schemas']['Csrf']
type Login = components['schemas']['Login']
type Envelope<T> = { code: string; data: T; message: string; requestId: string }

export const session = reactive({ user: null as User | null, checked: false })
let csrf = ''
let pendingToken: Promise<string> | null = null
let unauthorized: (() => void) | undefined
export const onUnauthorized = (action: () => void) => {
  unauthorized = action
}
export class ApiError extends Error {
  readonly fields: Record<string, string>
  constructor(
    public status: number,
    message: string,
    public requestId = '',
    details: {
      fieldErrors?: { field: string; message: string }[]
    } | null = null,
  ) {
    super(message)
    this.fields = Object.fromEntries(
      (details?.fieldErrors ?? []).map((v) => [v.field, v.message]),
    )
  }
}

const defaults: Record<number, string> = {
  400: '请检查输入字段。',
  401: '请重新登录。',
  403: '无权执行此操作。',
  404: '记录不存在或不可见。',
  409: '记录状态已变化，请核对后再试。',
  422: '该问题超出支持范围。',
  503: '服务暂不可用，请稍后重试。',
}
async function refreshToken() {
  if (!pendingToken)
    pendingToken = request<Csrf>('GET', '/auth/csrf')
      .then((response) => {
        csrf = response.data.token
        return csrf
      })
      .finally(() => {
        pendingToken = null
      })
  return pendingToken
}

export async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ data: T; requestId: string }> {
  const headers = new Headers({ Accept: 'application/json' })
  if (method !== 'GET')
    headers.set('X-CSRF-Token', csrf || (await refreshToken()))
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch('/api/v1' + path, {
      method,
      credentials: 'same-origin',
      headers,
      signal: AbortSignal.timeout(12000),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(
      0,
      '连接失败或请求超时。若是写入操作，请先刷新记录，核对结果后再试。',
    )
  }
  const id = response.headers.get('X-Request-Id') || ''
  if (response.status === 204) return { data: undefined as T, requestId: id }
  const payload = (await response
    .json()
    .catch(() => null)) as Envelope<T> | null
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login') {
      clearSession()
      unauthorized?.()
    }
    throw new ApiError(
      response.status,
      payload?.message || defaults[response.status] || '请求失败。',
      payload?.requestId || id,
      payload?.data as {
        fieldErrors?: { field: string; message: string }[]
      } | null,
    )
  }
  if (payload?.code !== 'OK')
    throw new ApiError(response.status, '服务器返回格式不符合接口约定。', id)
  return { data: payload.data, requestId: payload.requestId || id }
}

export function clearSession() {
  csrf = ''
  session.user = null
  session.checked = true
}
export async function restore() {
  if (session.checked) return
  try {
    session.user = (await request<User>('GET', '/auth/me')).data
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error
  } finally {
    session.checked = true
  }
}
export async function login(body: Login) {
  await refreshToken()
  await request<User>('POST', '/auth/login', body)
  csrf = ''
  await refreshToken()
  session.user = (await request<User>('GET', '/auth/me')).data
}
export async function logout() {
  await request('POST', '/auth/logout')
  clearSession()
}
