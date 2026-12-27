/**
 * 임베딩을 계산하는 곳 — 갈아 끼우는 세 가지.
 *
 *   ollama   이 PC의 Ollama(http://127.0.0.1:11434). 글이 밖으로 나가지 않습니다.
 *   openai   사용자가 넣은 API 키의 임베딩 API(OpenAI 호환 주소: POST <주소>/embeddings). 글이 밖으로 나갑니다
 *            (주소가 이 PC 자신이면 나가지 않습니다 — 예: 이 PC에서 도는 호환 서버).
 *   fake     결정적인 가짜 임베딩(글자 2·3-gram 해시). 개발·시험용이고 모델을 내려받지 않습니다.
 *
 * 모든 제공자는 길이 1 로 맞춘 Float32Array 를 냅니다(코사인 = 내적).
 * 오류에는 상대 서버의 글을 싣지 않습니다(errors.ts). 넘겨받은 주소로만 요청하고 다른 곳으로 넘기는 응답(redirect)은 따르지 않습니다.
 * 앞말(prefix.ts)은 부르는 쪽이 붙여서 줍니다 — 벡터 한 벌에 적힌 앞말을 써야 하기 때문입니다.
 */
import { classifyResponse, EmbedError, errorText, looksTooLong, type EmbedErrorCode, type ErrorPlace } from './errors.ts'

export { EmbedError } from './errors.ts'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const OLLAMA_URL = 'http://127.0.0.1:11434'
export const OPENAI_DEFAULT_URL = 'https://api.openai.com/v1'
export const OPENAI_DEFAULT_MODEL = 'text-embedding-3-small'
export const FAKE_MODEL = 'hash-ngram-v1'
export const FAKE_DIMS = 256

export const REQUEST_TIMEOUT_MS = 120_000
/** 모델 목록을 기다리는 시간. 화면에 곁들여 보일 때는 짧게, 글을 보내도 되는지 정할 때는 길게 */
export const PROBE_GLANCE_MS = 800
export const PROBE_TIMEOUT_MS = 5_000

export interface EmbedOptions {
  signal?: AbortSignal
  /** 기본 REQUEST_TIMEOUT_MS */
  timeoutMs?: number
}

export interface EmbedProvider {
  kind: 'ollama' | 'openai' | 'fake'
  model: string
  /** 이 PC 안에서만 도는가(밖으로 글이 나가지 않는가) */
  local: boolean
  /** 글이 가는 곳(화면과 전송 기록에 보일 이름) */
  destination: string
  /** 한 번에 보내는 글의 수 */
  batchSize: number
  /** 안 되면 EmbedError. signal 이 멈추면 그 까닭을 그대로 던집니다 */
  embed(texts: readonly string[], options?: EmbedOptions): Promise<Float32Array[]>
}

export function normalize(vector: Float32Array): Float32Array {
  let sum = 0
  for (let i = 0; i < vector.length; i += 1) sum += (vector[i] as number) * (vector[i] as number)
  const norm = Math.sqrt(sum)
  if (norm > 0) for (let i = 0; i < vector.length; i += 1) vector[i] = (vector[i] as number) / norm
  return vector
}

// ───────────────────────────── 가짜(시험용) ─────────────────────────────

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 글자 2·3-gram 을 해시해 칸에 더하고(부호도 해시로 정함) 길이 1 로 맞춥니다. 같은 글이면 늘 같은 벡터입니다 */
export function hashEmbed(text: string, dims: number = FAKE_DIMS): Float32Array {
  const vector = new Float32Array(dims)
  const clean = text.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim()
  for (const n of [2, 3]) {
    for (let at = 0; at + n <= clean.length; at += 1) {
      const gram = clean.slice(at, at + n)
      if (gram.trim().length < n) continue
      const hash = fnv1a(gram)
      const slot = hash % dims
      vector[slot] = (vector[slot] as number) + ((hash >>> 16) & 1 ? 1 : -1)
    }
  }
  return normalize(vector)
}

export function createFakeProvider(): EmbedProvider {
  return {
    kind: 'fake',
    model: FAKE_MODEL,
    local: true,
    destination: '이 PC(시험용 가짜 임베딩)',
    batchSize: 64,
    embed: async (texts) => texts.map((text) => hashEmbed(text)),
  }
}

// ───────────────────────────── 공통 ─────────────────────────────

interface Answer {
  ok: boolean
  status: number
  /** 성공이면 JSON, 아니면 null */
  data: unknown
  /** 실패면 본문의 앞부분. 가르는 데만 씁니다 */
  detail: string
  retryAfter: string | null
}

/** 요청 하나. 본문을 다 받을 때까지가 시간 한도 안이어야 합니다 */
async function post(fetcher: FetchLike, url: string, body: unknown, headers: Record<string, string>, options: EmbedOptions, place: ErrorPlace): Promise<Answer> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? REQUEST_TIMEOUT_MS)
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]),
      redirect: 'error',
    })
    const text = await response.text()
    const answer: Answer = { ok: response.ok, status: response.status, data: null, detail: response.ok ? '' : text.slice(0, 20_000), retryAfter: response.headers.get('retry-after') }
    if (response.ok) {
      try {
        answer.data = JSON.parse(text)
      } catch {
        // data 가 null 이면 부른 쪽이 '벡터가 아님'으로 봅니다.
      }
    }
    return answer
  } catch (error) {
    if (options.signal?.aborted === true) throw error
    const code: EmbedErrorCode = timeout.aborted ? 'slow' : 'unreachable'
    throw new EmbedError(code, errorText(code, place))
  }
}

function refused(answer: Answer, place: ErrorPlace, local: boolean): EmbedError {
  const code = classifyResponse(answer.status, answer.detail, local)
  return new EmbedError(code, errorText(code, place, answer.status), { status: answer.status, tooLong: code === 'input' && looksTooLong(answer.status, answer.detail), retryAfter: answer.retryAfter })
}

function toVectors(rows: unknown, expected: number, place: ErrorPlace): Float32Array[] {
  const bad = (): EmbedError => new EmbedError('bad-response', errorText('bad-response', place))
  if (!Array.isArray(rows) || rows.length !== expected) throw bad()
  return rows.map((row) => {
    if (!Array.isArray(row) || row.length === 0 || row.length !== (rows[0] as unknown[]).length) throw bad()
    if (row.some((value) => typeof value !== 'number' || !Number.isFinite(value))) throw bad()
    return normalize(Float32Array.from(row as number[]))
  })
}

/** 이 PC 자신을 가리키는 이름인가 */
export function isLoopbackHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return name === 'localhost' || name === '::1' || /^127(\.\d{1,3}){3}$/.test(name)
}

// ───────────────────────────── Ollama ─────────────────────────────

export interface OllamaProbe {
  /**
   * list 목록을 답함 · none 그런 주소가 없는 다른 프로그램 · lost 답을 받지 못함(꺼짐, 늦음, 오류).
   * lost 를 none 으로 보지 않습니다 — 목록이 한 번 늦었다고 밖으로 보내는 모델인지 모르는 채 글을 보내게 됩니다.
   */
  answer: 'list' | 'none' | 'lost'
  /** answer 가 list 인가 */
  running: boolean
  models: OllamaModel[]
}

export interface OllamaModel {
  name: string
  looksEmbedding: boolean
  /** 글을 다시 밖으로 보내는 모델 */
  cloud: boolean
  bytes: number | null
  digest: string | null
}

/** 이름만으로 아는 cloud 모델: 꼬리가 ':cloud' 이거나 '-cloud' */
export function isCloudName(model: string): boolean {
  return /[:-]cloud$/i.test(model.trim().replace(/:latest$/i, ''))
}

/** Ollama 가 같은 모델로 볼 수 있는 이름은 같은 글이 되게: 대소문자, 기본 자리(registry.ollama.ai/library/), 빠진 태그 */
function plainName(model: string): string {
  const name = model
    .trim()
    .toLowerCase()
    .replace(/^registry\.ollama\.ai\//, '')
    .replace(/^library\//, '')
  return /:[^/]*$/.test(name) ? name : `${name}:latest`
}

/** 목록에서 그 모델. 똑같이 적은 것이 먼저이고, 없으면 달리 적은 같은 이름을 찾습니다 */
export function findModel(seen: OllamaProbe, model: string): OllamaModel | null {
  return seen.models.find((one) => one.name === model) ?? seen.models.find((one) => plainName(one.name) === plainName(model)) ?? null
}

const EMBEDDING_NAME = /embed|bge|e5|minilm|gte|arctic|paraphrase/i

interface TagRow {
  name?: unknown
  size?: unknown
  digest?: unknown
  remote_host?: unknown
  remote_model?: unknown
  details?: { family?: unknown; families?: unknown }
}

const LOST: OllamaProbe = { answer: 'lost', running: false, models: [] }
const NONE: OllamaProbe = { answer: 'none', running: false, models: [] }

function tagsOf(text: string): { models?: unknown } | null {
  try {
    const data = JSON.parse(text) as unknown
    return typeof data === 'object' && data !== null && 'models' in data ? data : null
  } catch {
    return null
  }
}

/** Ollama 가 떠 있는지와 내려받아 둔 모델(GET /api/tags) */
export async function probeOllama(fetcher: FetchLike, baseUrl: string = OLLAMA_URL, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<OllamaProbe> {
  try {
    // 다른 곳으로 넘기는 답은 따라가지 않고, 그런 주소가 없는 것으로 봅니다.
    const response = await fetcher(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' })
    if (response.status >= 500 || response.status === 408 || response.status === 429) return LOST
    if (!response.ok) return NONE
    const data = tagsOf(await response.text())
    if (data === null) return NONE
    const models = (Array.isArray(data.models) ? (data.models as TagRow[]) : [])
      .filter((model): model is TagRow & { name: string } => typeof model?.name === 'string')
      .map((model) => {
        const families = [model.details?.family, ...(Array.isArray(model.details?.families) ? (model.details.families as unknown[]) : [])].filter((one): one is string => typeof one === 'string')
        const filled = (value: unknown): boolean => typeof value === 'string' && value !== ''
        return {
          name: model.name,
          looksEmbedding: EMBEDDING_NAME.test(model.name) || families.some((family) => /bert/i.test(family)),
          cloud: isCloudName(model.name) || filled(model.remote_host) || filled(model.remote_model),
          bytes: typeof model.size === 'number' && Number.isSafeInteger(model.size) && model.size >= 0 ? model.size : null,
          digest: typeof model.digest === 'string' && model.digest !== '' ? model.digest : null,
        }
      })
      .sort((a, b) => Number(b.looksEmbedding) - Number(a.looksEmbedding) || (a.name < b.name ? -1 : 1))
    return { answer: 'list', running: true, models }
  } catch {
    return LOST
  }
}

export function createOllamaProvider(options: { model: string; fetch: FetchLike; baseUrl?: string }): EmbedProvider {
  const baseUrl = options.baseUrl ?? OLLAMA_URL
  const where = `이 PC의 Ollama(${baseUrl})`
  const place: ErrorPlace = { where, model: options.model, ollama: true }
  // truncate: false — 긴 조각을 말없이 자르지 않고 거절하게 합니다(거절하면 반으로 나눠 봅니다).
  const common = { model: options.model, truncate: false, keep_alive: '15m' }
  return {
    kind: 'ollama',
    model: options.model,
    local: true,
    destination: where,
    batchSize: 16,
    async embed(texts, call = {}) {
      if (texts.length === 0) return []
      const answer = await post(options.fetch, `${baseUrl}/api/embed`, { ...common, input: texts }, {}, call, place)
      if (answer.ok) return toVectors((answer.data as { embeddings?: unknown } | null)?.embeddings, texts.length, place)
      if (answer.status !== 404 || /model/i.test(answer.detail)) throw refused(answer, place, true)
      // 옛 판의 Ollama: 글 하나씩 받는 주소만 있습니다.
      const vectors: unknown[] = []
      for (const text of texts) {
        const one = await post(options.fetch, `${baseUrl}/api/embeddings`, { ...common, prompt: text }, {}, call, place)
        if (!one.ok) throw refused(one, place, true)
        vectors.push((one.data as { embedding?: unknown } | null)?.embedding)
      }
      return toVectors(vectors, texts.length, place)
    },
  }
}

// ───────────────────────────── OpenAI 호환 ─────────────────────────────

/** 주소를 검사해 고른 모양으로 돌려줍니다. 받을 수 없으면 까닭(문장)을 던집니다 */
export function normalizeApiBase(value: string): { baseUrl: string; host: string; local: boolean } {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new EmbedError('bad-response', '주소의 모양이 맞지 않습니다. 예: https://api.openai.com/v1')
  }
  if (url.username !== '' || url.password !== '') throw new EmbedError('bad-response', '주소에 사용자 이름이나 암호를 넣지 않습니다. API 키는 키 칸에 넣어 주세요.')
  if (url.search !== '' || url.hash !== '') throw new EmbedError('bad-response', "주소에 '?' 나 '#' 뒤의 값을 넣지 않습니다.")
  const local = isLoopbackHost(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new EmbedError('bad-response', '주소는 https:// 로 시작해야 합니다(이 PC 자신을 가리킬 때만 http:// 를 받습니다).')
  return { baseUrl: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, host: url.host, local }
}

export function createOpenAiProvider(options: { baseUrl: string; model: string; apiKey: string; fetch: FetchLike }): EmbedProvider {
  const base = normalizeApiBase(options.baseUrl)
  const where = base.local ? `이 PC의 임베딩 서버(${base.host})` : base.host
  const place: ErrorPlace = { where, model: options.model, ollama: false }
  return {
    kind: 'openai',
    model: options.model,
    local: base.local,
    destination: where,
    batchSize: 32,
    async embed(texts, call = {}) {
      if (texts.length === 0) return []
      const answer = await post(options.fetch, `${base.baseUrl}/embeddings`, { model: options.model, input: texts }, options.apiKey === '' ? {} : { authorization: `Bearer ${options.apiKey}` }, call, place)
      if (!answer.ok) throw refused(answer, place, base.local)
      const data = (answer.data as { data?: unknown } | null)?.data
      const rows = Array.isArray(data) ? [...(data as Array<{ index?: unknown; embedding?: unknown } | null>)].sort((a, b) => Number(a?.index ?? 0) - Number(b?.index ?? 0)) : null
      return toVectors(rows?.map((row) => row?.embedding), texts.length, place)
    },
  }
}
