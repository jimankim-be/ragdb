/**
 * 계산이 안 된 까닭 가르기.
 *
 * 상대 서버가 보낸 글은 어디에도 남기지 않습니다. 오류의 본문에는 보낸 글의 조각이나 키가 섞여 있을 수 있습니다.
 * 남기는 것은 여기서 정한 코드와 상태 번호뿐이고, 화면에 낼 글은 늘 errorText 가 새로 짓습니다.
 */
import { v1 } from '@ragdb/contract'

export type EmbedErrorCode = v1.EmbedErrorCode

const MAX_RETRY_AFTER_MS = 60 * 60_000
/** 잇달아 안 될 때 쉬는 시간. 끝까지 가면 마지막 것을 되풀이합니다 */
const RETRY_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000]

export interface EmbedErrorFacts {
  status?: number
  /** 글이 길어서 거절된 것으로 보임 */
  tooLong?: boolean
  /** Retry-After 머리글 그대로(남기지 않습니다) */
  retryAfter?: string | null
  /** 벡터로는 멀쩡한데 길이가 그 세트의 것과 다름 */
  otherLength?: boolean
}

export class EmbedError extends Error {
  readonly code: EmbedErrorCode
  readonly status: number | null
  readonly tooLong: boolean
  readonly retryAfter: string | null
  readonly otherLength: boolean
  constructor(code: EmbedErrorCode, message: string, facts: EmbedErrorFacts = {}) {
    super(message)
    this.name = 'EmbedError'
    this.code = code
    this.status = facts.status ?? null
    this.tooLong = facts.tooLong ?? false
    this.retryAfter = facts.retryAfter ?? null
    this.otherLength = facts.otherLength ?? false
  }
}

/** 상대 서버의 code · type 가운데 뜻을 아는 것. 이 목록에 없는 값은 보지 않은 것으로 합니다 */
const KNOWN: Readonly<Record<string, EmbedErrorCode>> = {
  insufficient_quota: 'quota',
  credit_balance_exhausted: 'quota',
  rate_limit_exceeded: 'busy',
  invalid_api_key: 'unauthorized',
  model_not_found: 'model-missing',
}

function knownCodeOf(body: string): EmbedErrorCode | null {
  try {
    const data = JSON.parse(body) as { code?: unknown; error?: { code?: unknown; type?: unknown } } | null
    for (const value of [data?.error?.code, data?.error?.type, data?.code]) {
      if (typeof value === 'string' && Object.hasOwn(KNOWN, value)) return KNOWN[value] as EmbedErrorCode
    }
  } catch {
    // JSON 이 아니면 상태 번호만 봅니다.
  }
  return null
}

/** 성공이 아닌 답을 가릅니다. local 은 이 PC의 프로그램인가 */
export function classifyResponse(status: number, body: string, local: boolean): EmbedErrorCode {
  const known = knownCodeOf(body)
  // 틀린 키나 다 쓴 한도에 400 으로 답하는 곳이 있습니다. 상태 번호만 보면 글 탓이 되어 같은 글을 나눠 여러 번 보냅니다.
  if (status >= 400 && status < 500 && (known === 'unauthorized' || known === 'quota')) return known
  if (status === 429) return 'busy'
  if (status === 402) return 'quota'
  if (status === 503 || status === 408) return 'busy'
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 404 || known === 'model-missing') return 'model-missing'
  // 이 PC의 모델은 글 하나 때문에 묶음 전체를 500 으로 답하기도 합니다. 바깥 API 의 500 은 대개 잠깐의 탓이라 나눠 보내지 않습니다.
  if (status === 400 || status === 413 || status === 422 || (status === 500 && local)) return 'input'
  return status >= 500 ? 'busy' : 'bad-response'
}

/** 거절한 까닭이 글의 길이로 보이는가. 조각을 반으로 나눠 볼지 정하는 데만 쓰고, 글은 남기지 않습니다 */
export function looksTooLong(status: number, body: string): boolean {
  return status === 413 || /context.?length|input length|too long|too many tokens|maximum.{0,20}(tokens|length)|token limit/i.test(body)
}

export interface ErrorPlace {
  /** 글이 가는 곳의 이름 */
  where: string
  model: string | null
  ollama: boolean
}

export function errorText(code: EmbedErrorCode, place: ErrorPlace, status: number | null = null): string {
  const { where, model } = place
  const number = status === null ? '' : `(${status})`
  switch (code) {
    case 'unreachable':
      return `${where}에 연결되지 않습니다.`
    case 'slow':
      return `${where}의 답이 제때 오지 않았습니다.`
    case 'quota':
      return `${where}의 사용 한도를 다 썼습니다${number}. 한도나 잔액을 확인한 뒤 다시 해 주세요.`
    case 'busy':
      return `${where} 쪽이 바쁘거나 잠깐 안 됩니다${number}. 조금 뒤에 다시 해 봅니다.`
    case 'unauthorized':
      return `API 키가 맞지 않습니다${number}. 새 키를 넣으면 이어서 합니다.`
    case 'forbidden':
      return `${where}에서 요청을 거절했습니다${number}. 키의 권한과 쓸 수 있는 지역을 확인해 주세요.`
    case 'model-missing':
      return place.ollama
        ? `Ollama 에 모델 '${model ?? ''}' 이(가) 없습니다. 터미널에서 'ollama pull ${model ?? ''}' 로 내려받은 뒤 다시 해 주세요.`
        : `${where}에서 모델 '${model ?? ''}' 을(를) 찾지 못했습니다${number}. 모델 이름과 주소를 확인해 주세요.`
    case 'cloud-model':
      return '글이 이 PC 밖으로 나가는 모델이라 쓰지 않습니다. 다른 모델을 골라 주세요.'
    case 'input':
      return `${where}에서 글을 받지 않았습니다${number}.`
    case 'bad-response':
      return `${where}의 답이 쓸 수 있는 벡터가 아닙니다.`
    case 'model-unfit':
      return '이 모델로는 계산되지 않습니다. 다른 모델을 골라 주세요.'
    case 'unknown':
      return '계산이 멈췄습니다. 다시 해 보기를 누르면 이어서 합니다.'
  }
}

/** 사용자가 고치거나 다시 해 보라고 할 때까지 잇지 않는 까닭 */
export const HOLD_CODES: ReadonlySet<EmbedErrorCode> = new Set(['quota', 'unauthorized', 'forbidden', 'model-missing', 'cloud-model', 'model-unfit'])

/** 찾는 말을 계산하다가도 알 수 있는 것. 다 만든 뒤에는 계산이 없어 찾기만이 알아챕니다 */
export const SEEN_BY_QUERY: ReadonlySet<EmbedErrorCode> = new Set(['quota', 'unauthorized', 'forbidden', 'model-missing', 'model-unfit'])

// ───────────────────────────── 장부의 last_error ─────────────────────────────

/** 장부에 적는 꼴: '<우리가 지은 글> [코드 상태번호]'. 옛 판으로 열어도 읽을 수 있는 글이 앞에 옵니다 */
export function encodeLastError(code: EmbedErrorCode, status: number | null, place: ErrorPlace): string {
  return `${errorText(code, place, status)} [${status === null ? code : `${code} ${status}`}]`
}

/** 코드와 상태 번호만 읽습니다. 코드가 없던 때의 글에는 상대 서버의 원문이 있을 수 있어 unknown 으로 두고 내지 않습니다 */
export function decodeLastError(value: string): { code: EmbedErrorCode; status: number | null } {
  const found = / \[([a-z-]+)(?: (\d{3}))?\]$/.exec(value)
  const code = v1.EMBED_ERROR_CODES.find((one) => one === found?.[1])
  return code === undefined ? { code: 'unknown', status: null } : { code, status: found?.[2] === undefined ? null : Number(found[2]) }
}

// ───────────────────────────── 다시 해 볼 때 ─────────────────────────────

/** times 번 잇달아 안 됐을 때(1부터) 다시 해 볼 시각. Retry-After(초 또는 날짜)가 있으면 그때, 많아야 한 시간 뒤 */
export function retryAtOf(times: number, retryAfter: string | null, now: number): number {
  const text = retryAfter?.trim() ?? ''
  const asked = /^\d+$/.test(text) ? Number(text) * 1_000 : text === '' ? Number.NaN : Date.parse(text) - now
  if (Number.isFinite(asked)) return now + Math.min(MAX_RETRY_AFTER_MS, Math.max(1_000, asked))
  return now + (RETRY_MS[Math.min(Math.max(1, times), RETRY_MS.length) - 1] as number)
}
