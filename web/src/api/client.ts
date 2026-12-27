/**
 * fetch 기반 API 클라이언트.
 * 화면은 이 파일의 함수(와 src/api/<영역>.ts 의 훅)만 부른다.
 */

const API_PREFIX = '/api'

export class ApiError extends Error {
  readonly status: number
  readonly url: string
  /** 서버가 응답 본문({ message })에 적어 보낸 까닭. 없으면 null */
  readonly detail: string | null

  constructor(status: number, url: string, message: string, detail: string | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.url = url
    this.detail = detail
  }
}

/**
 * 실패한 요청을 화면에 한 줄로 적을 때 쓰는 말.
 * 서버가 까닭을 적어 보냈으면 그 말을, 아니면 오류의 기본 문장을 돌려준다.
 */
export function errorText(error: unknown): string {
  if (error instanceof ApiError && error.detail) return error.detail
  return error instanceof Error ? error.message : '요청을 처리하지 못했습니다.'
}

/** 실패 응답의 본문에서 까닭({ message })을 읽는다. JSON 이 아니거나 없으면 null */
async function detailOf(response: Response): Promise<string | null> {
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) return null
  const body: unknown = await response.json().catch(() => null)
  if (body !== null && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
    return body.message
  }
  return null
}

function apiRoot(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  // 시험(Node)에서는 상대 주소로 fetch 할 수 없으므로 항상 완전한 주소를 만든다.
  return window.location.origin
}

/** '/summary' 같은 경로를 실제로 부를 주소로 바꾼다. */
export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${apiRoot()}${API_PREFIX}${normalized}`
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const url = apiUrl(path)
  const response = await fetch(url, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) {
    throw new ApiError(
      response.status,
      url,
      `요청이 실패했습니다 (${response.status} ${method} ${path})`,
      await detailOf(response),
    )
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    // 프록시 없이 떴으면 개발 서버가 index.html 을 돌려준다.
    throw new ApiError(
      response.status,
      url,
      `JSON 이 아닌 응답을 받았습니다 (${method} ${path}). 가짜 서버(VITE_USE_MOCKS)가 꺼져 있는지 확인하세요.`,
    )
  }

  return (await response.json()) as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
}
