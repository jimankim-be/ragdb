/**
 * LLM 호출 — Anthropic(Messages API) 과 OpenAI(Chat Completions). 사용자의 키로 부릅니다.
 *
 * 이 파일은 요청을 만들고 응답을 읽기만 합니다. 내보내도 되는지 보는 것과 기록은 부르는 쪽(service.ts)이
 * 전송 관문을 거쳐서 합니다 — 관문을 지난 글만 여기로 옵니다.
 *
 * Anthropic 요청의 모양은 공식 문서(Messages API, 2026-12 기준)를 따릅니다:
 *   POST <base>/v1/messages   머리글 x-api-key · anthropic-version: 2026-10-21
 *   본문 { model, max_tokens, system, messages, output_config: { effort, format: { type: 'json_schema', schema } } }
 *   - 요즘 모델은 생각하기(thinking)가 늘 켜져 있어 thinking 칸을 보내지 않습니다. 깊이는 output_config.effort 로 정합니다.
 *   - temperature · top_p · top_k 는 이 판(2026-10-21)에서 받지 않으므로 보내지 않습니다.
 *   - 답은 stop_reason 이 end_turn 일 때만, 마지막 text 블록의 JSON 을 읽습니다.
 *     refusal(답을 거절) · schema_enforcement_failed(모양을 맞추지 못함) · max_tokens(잘림)는 답으로 쓰지 않습니다.
 *   - 거절에 대비한 서버 쪽 대체(fallbacks: 'default', 베타 머리글)는 그것을 받는 모델에만 붙입니다.
 * 공식 SDK(@anthropic-ai/sdk) 대신 fetch 로 직접 부릅니다 — 무거운 의존성을 더하지 않으려는 것이고,
 * 쓰는 요청도 이 하나뿐입니다. SDK 로 바꾸려면 callAnthropic 하나만 바꾸면 됩니다.
 */
import type { v1 } from '@ragdb/contract'
import { RagdbError } from '@ragdb/core'

export const ANTHROPIC_VERSION = '2026-10-21'
export const ANTHROPIC_DEFAULT_URL = 'https://api.anthropic.com'
export const OPENAI_DEFAULT_URL = 'https://api.openai.com'
/** 시험 · 사내 관문용 주소 바꾸기(환경 변수). https 주소이거나 이 PC(127.0.0.1 · localhost)의 http 주소만 받습니다 */
export const ANTHROPIC_URL_ENV = 'RAGDB_LLM_ANTHROPIC_URL'
export const OPENAI_URL_ENV = 'RAGDB_LLM_OPENAI_URL'

/** 기본 모델: 지금의 최신 Claude(Opus 급). 설정에서 바꿉니다 */
export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-6'
export const ANTHROPIC_MODELS: readonly { id: string; label: string }[] = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 (기본)' },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (더 쌈)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (가장 쌈)' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (가장 뛰어남, 비쌈)' },
]
/** output_config.effort 를 받는 모델(목록에 없는 이름을 직접 적은 경우에는 보내지 않습니다) */
const ANTHROPIC_EFFORT_MODELS = new Set(ANTHROPIC_MODELS.map((model) => model.id))
/** 거절 때 서버 쪽 대체(fallbacks)를 받는 모델 */
const ANTHROPIC_FALLBACK_MODELS = new Set(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2'])
const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01'

/** OpenAI 의 기본 모델. 설정에서 바꿉니다(실제 API 로 확인하지 못한 이름입니다) */
export const OPENAI_DEFAULT_MODEL = 'gpt-5'
export const OPENAI_MODELS: readonly { id: string; label: string }[] = [
  { id: 'gpt-5', label: 'GPT-5 (기본)' },
  { id: 'gpt-5-mini', label: 'GPT-5 mini (더 쌈)' },
]

/** 한 번의 답에 주는 한도. 생각하기에 쓰는 토큰도 여기에 들어가므로 넉넉히 둡니다(답 자체는 몇 줄입니다) */
const MAX_OUTPUT_TOKENS = 16_000
const CALL_TIMEOUT_MS = 120_000

export interface LlmRequest {
  provider: v1.LlmProvider
  key: string
  model: string
  system: string
  user: string
  /** 답의 모양(JSON Schema). 표준 JSON Schema 의 낱말만 씁니다 */
  schema: Record<string, unknown>
}

export interface LlmReply {
  /** 답의 JSON(모양 검사는 부르는 쪽이 한 번 더 합니다) */
  value: unknown
  /** 실제로 답한 모델(대체가 돌면 요청한 모델과 다릅니다) */
  model: string
  inputTokens: number
  outputTokens: number
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>

export interface LlmCaller {
  host(provider: v1.LlmProvider): string
  call(request: LlmRequest): Promise<LlmReply>
}

function baseUrlOf(env: Record<string, string | undefined>, name: string, fallback: string): string {
  const raw = env[name]?.trim()
  if (raw === undefined || raw === '') return fallback
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new RagdbError('invalid_input', `${name} 의 값이 주소가 아닙니다`)
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]'
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && local))) throw new RagdbError('invalid_input', `${name} 은 https 주소이거나 이 PC(127.0.0.1)의 http 주소여야 합니다`)
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** 응답의 상태 번호를 사람이 읽는 문장으로. 키는 문장에 넣지 않습니다 */
function httpFailure(label: string, status: number, body: unknown): RagdbError {
  const apiMessage = (() => {
    const error = record(record(body)['error'])
    const message = error['message']
    return typeof message === 'string' ? message.slice(0, 300) : ''
  })()
  const tail = apiMessage === '' ? '' : ` (${label}의 말: ${apiMessage})`
  if (status === 401) return new RagdbError('conflict', `${label}가 키를 받아 주지 않았습니다. 키를 다시 확인해 주세요.${tail}`)
  if (status === 403) return new RagdbError('conflict', `이 키로는 할 수 없는 요청입니다(권한 없음).${tail}`)
  if (status === 404) return new RagdbError('conflict', `모델을 찾지 못했습니다. 설정의 모델 이름을 확인해 주세요.${tail}`)
  if (status === 429) return new RagdbError('conflict', `${label}의 사용 한도에 걸렸습니다. 잠시 뒤에 다시 해 주세요.${tail}`)
  if (status === 400 || status === 402 || status === 413 || status === 422) return new RagdbError('conflict', `${label}가 요청을 받아 주지 않았습니다.${tail}`)
  return new RagdbError('conflict', `${label}가 지금 답하지 못합니다(상태 ${status}). 잠시 뒤에 다시 해 주세요.${tail}`)
}

export function createLlmCaller(deps: { env?: Record<string, string | undefined>; fetch?: FetchLike } = {}): LlmCaller {
  const env = deps.env ?? process.env
  const doFetch: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init))

  async function post(label: string, url: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; json: unknown }> {
    let response: Awaited<ReturnType<FetchLike>>
    try {
      response = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(CALL_TIMEOUT_MS) })
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
      throw new RagdbError('conflict', timedOut ? `${label}의 답이 너무 오래 걸려 그만두었습니다.` : `${label}에 닿지 못했습니다. 인터넷 연결을 확인해 주세요.`)
    }
    return { status: response.status, json: parseJson(await response.text()) }
  }

  async function callAnthropic(request: LlmRequest): Promise<LlmReply> {
    const label = 'Anthropic'
    const base = baseUrlOf(env, ANTHROPIC_URL_ENV, ANTHROPIC_DEFAULT_URL)
    const withFallback = ANTHROPIC_FALLBACK_MODELS.has(request.model)
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: request.system,
      messages: [{ role: 'user', content: request.user }],
      output_config: {
        ...(ANTHROPIC_EFFORT_MODELS.has(request.model) ? { effort: 'low' } : {}),
        format: { type: 'json_schema', schema: request.schema },
      },
      ...(withFallback ? { fallbacks: 'default' } : {}),
    }
    const headers: Record<string, string> = { 'x-api-key': request.key, 'anthropic-version': ANTHROPIC_VERSION, ...(withFallback ? { 'anthropic-beta': ANTHROPIC_FALLBACK_BETA } : {}) }

    // 모양을 맞추지 못한 답(schema_enforcement_failed)은 버리고 한 번만 다시 보냅니다(다시 보내면 되는 일이 있습니다).
    for (let attempt = 0; ; attempt += 1) {
      const { status, json } = await post(label, `${base}/v1/messages`, headers, body)
      if (status !== 200) throw httpFailure(label, status, json)
      const message = record(json)
      const usage = record(message['usage'])
      const stop = message['stop_reason']
      if (stop === 'schema_enforcement_failed' && attempt === 0) continue
      if (stop === 'refusal') throw new RagdbError('conflict', '모델이 이 요청에 답하지 않았습니다(거절). 보낸 글은 전송 기록에 남아 있습니다.')
      if (stop === 'max_tokens') throw new RagdbError('conflict', '답이 길어 도중에 잘렸습니다. 다시 해 주세요.')
      if (stop !== 'end_turn') throw new RagdbError('conflict', `모델이 쓸 수 있는 답을 내지 못했습니다(${typeof stop === 'string' ? stop : '알 수 없는 까닭'}).`)
      const blocks = Array.isArray(message['content']) ? message['content'] : []
      const texts = blocks.map(record).filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
      const last = texts[texts.length - 1]
      const value = last === undefined ? undefined : parseJson(last['text'] as string)
      if (value === undefined) throw new RagdbError('conflict', '모델의 답을 읽지 못했습니다(JSON 이 아님). 다시 해 주세요.')
      return { value, model: typeof message['model'] === 'string' ? message['model'] : request.model, inputTokens: num(usage['input_tokens']), outputTokens: num(usage['output_tokens']) }
    }
  }

  async function callOpenAi(request: LlmRequest): Promise<LlmReply> {
    const label = 'OpenAI'
    const base = baseUrlOf(env, OPENAI_URL_ENV, OPENAI_DEFAULT_URL)
    const body = {
      model: request.model,
      messages: [
        { role: 'system', content: `${request.system}\n\n답은 아래 JSON Schema 에 맞는 JSON 객체 하나로만 냅니다.\n${JSON.stringify(request.schema)}` },
        { role: 'user', content: request.user },
      ],
      response_format: { type: 'json_object' },
    }
    const { status, json } = await post(label, `${base}/v1/chat/completions`, { authorization: `Bearer ${request.key}` }, body)
    if (status !== 200) throw httpFailure(label, status, json)
    const reply = record(json)
    const choice = record(Array.isArray(reply['choices']) ? reply['choices'][0] : undefined)
    const message = record(choice['message'])
    if (typeof message['refusal'] === 'string' && message['refusal'] !== '') throw new RagdbError('conflict', '모델이 이 요청에 답하지 않았습니다(거절). 보낸 글은 전송 기록에 남아 있습니다.')
    if (choice['finish_reason'] === 'length') throw new RagdbError('conflict', '답이 길어 도중에 잘렸습니다. 다시 해 주세요.')
    const value = typeof message['content'] === 'string' ? parseJson(message['content']) : undefined
    if (value === undefined) throw new RagdbError('conflict', '모델의 답을 읽지 못했습니다(JSON 이 아님). 다시 해 주세요.')
    const usage = record(reply['usage'])
    return { value, model: typeof reply['model'] === 'string' ? reply['model'] : request.model, inputTokens: num(usage['prompt_tokens']), outputTokens: num(usage['completion_tokens']) }
  }

  return {
    host(provider) {
      const base = provider === 'anthropic' ? baseUrlOf(env, ANTHROPIC_URL_ENV, ANTHROPIC_DEFAULT_URL) : baseUrlOf(env, OPENAI_URL_ENV, OPENAI_DEFAULT_URL)
      return new URL(base).host
    },
    call(request) {
      return request.provider === 'anthropic' ? callAnthropic(request) : callOpenAi(request)
    },
  }
}
