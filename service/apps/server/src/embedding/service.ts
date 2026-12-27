/**
 * 임베딩 — 뜻이 비슷한 글 찾기.
 *
 *   설정     어디서 계산할지(끔 · 이 PC의 Ollama · API 키의 임베딩 API)를 장부(embedding_config)에, API 키는 데이터 폴더의
 *            `embedding-key` 파일에 둡니다(장부에 넣지 않고, 화면에 다시 내주지 않습니다). 기본은 끔입니다.
 *   계산     읽어 낸 글을 데이터세트의 조각 나누기(export/chunking.ts)로 잘라 조각마다 벡터를 만들고 vectors.db 에 둡니다.
 *            같은 내용(같은 해시)은 한 번만 계산합니다. 대상은 targets.ts 가, 한 차례의 셈은 compute.ts 가, 까닭 가르기는 errors.ts 가 맡습니다.
 *            작업 대기열의 embed_sync 가 돌리고(step.ts), 안 되면 다시 해 볼 때를 적어 두어 서버가 저절로 이어 합니다(resume.ts).
 *   세트     모델을 바꾸면 새 벡터 한 벌을 따로 만들고, 다 될 때까지 앞의 것으로 찾습니다(vector-store.ts). 앞의 것이 바깥 API 였으면
 *            찾는 말을 떠난 곳으로 보내지 않고 새것에 만들어진 만큼으로 찾습니다.
 *   전송     글이 이 PC 밖으로 나가는 연결(API 키)은 사용자가 대상을 승인한 뒤에만 쓰고, 나가는 글은 요청마다 전송 관문(egress.ts)을
 *            거쳐 전송 기록에 남습니다. 찾는 말도 같은 길로 나갑니다. Ollama 와 이 PC 자신의 주소는 밖으로 나가지 않습니다 —
 *            다만 글을 다시 밖으로 보내는 모델(cloud)은 막고, 알 수 없는 프로그램이면 그렇다고 알립니다(relay).
 *   찾기     찾는 말의 벡터만 여기서 구합니다(queryVector). 견주고 세는 것은 모두 seek.ts 를 거쳐 일꾼 스레드가 하고, 낱말과 섞는 것은
 *            blend.ts 가 합니다. 비슷한 자료와 거의 같은 문서는 글마다의 평균 벡터로 견줍니다.
 *
 * 판정(거의 같은 문서)에는 근거·확신 정도·decidedBy('embedding')를 실어, 나중에 LLM 판정을 얹을 수 있게 합니다.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ItemId, v1 } from '@ragdb/contract'
import { RagdbError, withProject, type Clock, type DataHome, type EmbedderInfo, type Extractor, type Scope } from '@ragdb/core'
import { bodyVisibleItems, type Store } from '@ragdb/store'
import type { EgressGate } from '../egress.ts'
import { chunkText } from '../export/chunking.ts'
import { loadExportRows } from '../export/rows.ts'
import { CHECK_SENTENCE, computeDocs, createSender, Halt, type HaltReason, type Turn } from './compute.ts'
import { decodeLastError, encodeLastError, errorText, HOLD_CODES, retryAtOf, SEEN_BY_QUERY, type EmbedErrorCode, type ErrorPlace } from './errors.ts'
import { dot } from './finder-core.ts'
import { prefixesFor } from './prefix.ts'
import {
  createFakeProvider,
  createOllamaProvider,
  createOpenAiProvider,
  EmbedError,
  FAKE_MODEL,
  findModel,
  isCloudName,
  normalizeApiBase,
  OLLAMA_URL,
  OPENAI_DEFAULT_MODEL,
  OPENAI_DEFAULT_URL,
  PROBE_GLANCE_MS,
  PROBE_TIMEOUT_MS,
  probeOllama,
  REQUEST_TIMEOUT_MS,
  type EmbedProvider,
  type FetchLike,
  type OllamaProbe,
} from './providers.ts'
import { createSigner, type Signer } from './sign.ts'
import { createSeek, itemsBySha, type QueryFrom, type QueryVectorResult, type Seek } from './seek.ts'
import { countTargets, goneShas, sortTargets, targetDocs, workspaceScope, type SetState, type TargetDoc } from './targets.ts'
import { decodeBatch, decodeRetry, EMBED_CHUNK, encodeBatch, encodeRetry, isLocalSet, metaKey, modelKeyOf, type ModelIdentity, type SetInfo, type SetPair } from './vector-schema.ts'
import { openVectorStore, vectorDbPath, vectorFileBytes, type VectorStore } from './vector-store.ts'

export const EMBEDDING_KEY_FILE = 'embedding-key'
export const FAKE_ENV = 'RAGDB_EMBEDDER'
const PROBE_TTL_MS = 3_000
/** 찾는 말은 사람이 기다리므로 짧게 */
const QUERY_TIMEOUT_MS = 20_000
/** 찾는 말이 한 번 늦었으면 이만큼은 기다리지 않고 바로 물러납니다 */
const SLOW_REST_MS = 60_000
/** 확인 문장이 잇달아 이만큼의 차례에 안 되면 이 모델로는 안 되는 것으로 봅니다 */
const UNFIT_TURNS = 3
/** 이름은 같은데 내용이 바뀐 모델: 확인 문장의 벡터가 이만큼 가까우면 같은 모델로 봅니다 */
const SAME_MODEL_COSINE = 0.999
/** 줄인 묶음으로 이만큼의 차례가 잘되면 두 배로 늘려 봅니다. 할 일을 다 마쳤을 때도 늘립니다 */
const GROW_TURNS = 30
/** 내용을 알 수 없는 모델이 바뀐 것을 벡터의 길이로만 알았을 때 세트에 적는 표시 */
const DIMS_MARK = 'dims-'
const RECENT_MS = 5 * 60_000
const ETA_MIN_MS = 60_000
/** 차원을 모를 때 예상 크기에 쓰는 값과, 조각 하나에 벡터 말고 드는 바이트 */
const GUESS_DIMS = 1_024
const CHUNK_OVERHEAD_BYTES = 900

/** 한국어로 찾을 때의 자리(인용한 순위이고 이 제품에서 잰 것이 아닙니다). 모르는 모델이면 없음 */
const KOREAN: ReadonlyArray<readonly [string, 'good' | 'fair']> = [
  ['bge-m3', 'good'],
  ['snowflake-arctic-embed2', 'good'],
  ['embeddinggemma', 'good'],
  ['qwen3-embedding', 'fair'],
]

interface Config {
  provider: v1.EmbeddingProvider
  baseUrl: string | null
  model: string | null
  dims: number | null
  approvedTarget: string | null
  lastError: string | null
  lastErrorAt: number | null
  /** 사용자가 설정이나 승인을 바꾼 때. 늦게 끝난 일이 새 설정에 적지 않게 합니다 */
  updatedAt: number
}

const OFF: Config = { provider: 'off', baseUrl: null, model: null, dims: null, approvedTarget: null, lastError: null, lastErrorAt: null, updatedAt: 0 }

/** embedding_config.approved_target 의 꼬리. 있으면 화면 밖(내 Claude · 명령줄)에서 찾는 말까지 승인한 것입니다 */
const EVERYWHERE_MARK = '|queries:everywhere'

/** 전송 기록에 적는, 찾은 곳 */
const FROM_TEXT: Record<QueryFrom, string> = { screen: '', mcp: '내 Claude 에서 ', cli: '명령줄에서 ' }

/** 찾는 말이나 글을 보낼 연결 */
interface Link {
  provider: EmbedProvider
  external: boolean
  digest: string | null
  /** 밖으로 나가는 연결일 때 승인한 찾는 말의 범위 */
  queryApproval: v1.QueryApproval | null
}

type Resolved =
  | { ok: true; provider: EmbedProvider; identity: ModelIdentity; external: boolean; relay: boolean; digest: string | null; queryApproval: v1.QueryApproval | null; config: Config }
  | { ok: false; blockedBy: v1.EmbeddingBlock; hint: string; config: Config; external: boolean; destination: string | null; probe: OllamaProbe | null }

export interface SyncResult {
  embedded: number
  /** 아직 만들지 않은 글 */
  pending: number
  /** 멈춘 까닭(다 했거나 시간이 다 돼 멈춘 것이면 null) */
  stopped: string | null
  /** 다음 차례를 바로 잇는가. 나중에 할 일은 작업으로 넣지 않고 다시 해 볼 때를 적어 둡니다 */
  next: 'now' | 'none'
}

export interface EmbeddingDeps {
  store: Store
  home: DataHome
  extractor: Extractor
  clock: Clock
  /** 밖으로 나가는 글이 지나는 관문. 없으면 밖으로 나가는 연결을 쓰지 못합니다 */
  gate?: EgressGate
  fetch?: FetchLike
  env?: Record<string, string | undefined>
  ollamaUrl?: string
  /** 요청 하나의 시간 한도(시험용). 기본은 묶음 120초, 찾는 말 20초 */
  timeouts?: { batchMs?: number; queryMs?: number }
}

export interface Embedding {
  state(scope: Scope): Promise<v1.EmbeddingStateResponse>
  configure(scope: Scope, body: v1.EmbeddingConfigBody): Promise<void>
  approval(scope: Scope): Promise<v1.EmbeddingApprovalResponse>
  /** queries 는 사용자에게 밝힌 찾는 말의 범위입니다. 밝히지 않은 것까지 넣지 않습니다 */
  approve(scope: Scope, queries: v1.QueryApproval): Promise<void>
  clear(scope: Scope): Promise<{ removedDocs: number }>
  /** 벡터가 없는 글을 계산합니다. 정해진 시간만 돌고 남은 수와 이어 할지를 답합니다 */
  sync(scope: Scope, options: { budgetMs: number; signal?: AbortSignal; heartbeat?: () => void }): Promise<SyncResult>
  pendingDocs(scope: Scope): Promise<number>
  /**
   * 지금 계산 작업을 넣을 까닭이 있는가: 켜져 있고, 멈추지 않았고, 고칠 것이 없고, 다시 해 볼 때가 됐고, 남은 글(다시 만들 글 포함)이 있음.
   * waiting 은 때를 기다리거나 사용자를 기다리는 것, done 은 할 일이 없는 것입니다. 세지 못했으면 waiting
   */
  work(scope: Scope): Promise<'now' | 'waiting' | 'done'>
  /** 없어지거나 가려진 글과 지우다 만 줄을 벡터 파일에서 지웁니다. 꺼져 있거나 멈췄어도 합니다. 파일이 없으면 만들지 않습니다. 보지 못했으면 null */
  sweep(scope: Scope): Promise<{ removed: number } | null>
  /** 켜 두었는가(끔이 아닌가). 지금 쓸 수 있는지와는 다릅니다 */
  isOn(scope: Scope): Promise<boolean>
  /** 견주지 못했으면(일꾼이 죽었거나 늦음) 빈 결과 대신 오류를 던집니다. nearDuplicates 도 같습니다 */
  similar(scope: Scope, itemId: string, limit?: number): Promise<v1.SimilarItemsResponse>
  nearDuplicates(scope: Scope, threshold: number): Promise<v1.NearDuplicatesResponse>
  /** 찾기와 셈의 손잡이. close() 가 함께 닫습니다 */
  readonly seek: Seek
  /** 글이 거의 같은 문서를 찾으려는 서명. 꺼져 있어도 됩니다 */
  readonly signer: Signer
  /** 찾는 말의 벡터와 그것을 계산한 세트. 안 되면 까닭을 냅니다(던지지 않습니다). 밖으로 나가는 연결이면 관문을 거칩니다 */
  queryVector(scope: Scope, q: string, from: QueryFrom): Promise<QueryVectorResult>
  /** 계산하는 곳을 글 안에서 부르는 이름(fallback-text.ts 의 place). 네트워크에 묻지 않습니다 */
  place(scope: Scope): Promise<string>
  /** 계산을 잠시 멈춥니다. 키와 벡터는 남고 찾기가 됩니다 */
  pause(scope: Scope): Promise<void>
  resume(scope: Scope): Promise<void>
  /** 못 만든 글의 기록을 비우고, 일부가 빠진 글에 다시 만들라는 표시를 합니다. 작업을 넣는 것은 부른 쪽입니다 */
  retry(scope: Scope): Promise<void>
  /** 다시 계산하면 더 잘 찾을 글에 다시 만들라는 표시를 합니다. 작업을 넣는 것은 부른 쪽입니다 */
  refresh(scope: Scope): Promise<void>
  failures(scope: Scope, page: v1.EmbeddingFailuresQuery): Promise<v1.EmbeddingFailuresResponse>
  /** 글 여럿의 벡터(Embedder 포트용). 밖으로 나가는 연결이면 관문을 거칩니다 */
  embedTexts(scope: Scope, texts: string[]): Promise<Float32Array[]>
  /** 마지막으로 확인한 상태(동기). 쓸 수 있는 모델이 없으면 null */
  info(): EmbedderInfo | null
  refreshInfo(): Promise<void>
  close(): Promise<void>
}

function confidenceOf(min: number): 'high' | 'medium' | 'low' {
  return min >= 0.97 ? 'high' : min >= 0.93 ? 'medium' : 'low'
}

export function createEmbedding(deps: EmbeddingDeps): Embedding {
  const { store, home, extractor, clock } = deps
  const fetcher: FetchLike = deps.fetch ?? ((input, init) => fetch(input, init))
  const env = deps.env ?? process.env
  const ollamaUrl = deps.ollamaUrl ?? OLLAMA_URL
  const keyPath = join(home.root, EMBEDDING_KEY_FILE)
  const fakeAvailable = (): boolean => env[FAKE_ENV] === 'fake'

  const timeouts = { batchMs: deps.timeouts?.batchMs ?? REQUEST_TIMEOUT_MS, queryMs: deps.timeouts?.queryMs ?? QUERY_TIMEOUT_MS }

  let opened: Promise<VectorStore> | null = null
  const vectorStore = (): Promise<VectorStore> => {
    if (opened !== null) return opened
    const opening = (async () => openVectorStore(home, { current: await currentKeys() }))()
    opened = opening
    // 열지 못했으면(모르는 판 등) 다음에 다시 열어 봅니다.
    opening.catch(() => {
      if (opened === opening) opened = null
    })
    return opening
  }
  const fileExists = (): boolean => opened !== null || existsSync(vectorDbPath(home))
  const seek = createSeek({
    home,
    store,
    clock,
    sets: async (scope) => (fileExists() ? searchable(await (await vectorStore()).sets(scope.workspaceId), await readConfig(scope.workspaceId)) : { search: null, build: null }),
  })
  const signer = createSigner({ store, extractor, clock, opened: async () => (fileExists() ? vectorStore() : null), open: vectorStore })
  const probes = new Map<string, { at: number; value: OllamaProbe; waitMs: number }>()
  /** 이때까지는 찾는 말을 계산하지 않고 바로 물러납니다 */
  let slowUntil = 0
  /** 찾는 말이 안 돼서 적은 마지막 오류의 시각. 다시 되면 그것만 지웁니다 */
  let notedByQuery: number | null = null
  let lastInfo: EmbedderInfo | null = null

  // ───────────────────────────── 설정 ─────────────────────────────

  async function readConfig(workspaceId: string): Promise<Config> {
    const row = await store.db.selectFrom('embedding_config').selectAll().where('workspace_id', '=', workspaceId as never).executeTakeFirst()
    if (row === undefined) return OFF
    const provider = (['off', 'ollama', 'openai', 'fake'] as const).find((one) => one === row.provider) ?? 'off'
    return {
      provider,
      baseUrl: row.base_url,
      model: row.model,
      dims: row.dims === null ? null : Number(row.dims),
      approvedTarget: row.approved_target,
      lastError: row.last_error,
      lastErrorAt: row.last_error_at === null ? null : Number(row.last_error_at),
      updatedAt: Number(row.updated_at),
    }
  }

  const isOnConfig = (config: Config): boolean => config.provider !== 'off' && !(config.provider === 'fake' && !fakeAvailable())

  /** 설정이 가리키는 모델. 꺼져 있거나 고르지 않았으면 null */
  function identityOf(config: Config): ModelIdentity | null {
    if (config.provider === 'fake') return { provider: 'fake', host: null, model: FAKE_MODEL }
    if (config.provider === 'ollama') return config.model === null ? null : { provider: 'ollama', host: null, model: config.model }
    if (config.provider === 'openai') return { provider: 'openai', host: normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL).host, model: config.model ?? OPENAI_DEFAULT_MODEL }
    return null
  }

  const isLocalConfig = (config: Config): boolean => config.provider !== 'openai' || normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL).local

  /** 옛 벡터 파일을 올릴 때 이어 쓸 세트의 열쇠(작업 공간마다) */
  async function currentKeys(): Promise<Map<string, string>> {
    const keys = new Map<string, string>()
    for (const row of await store.db.selectFrom('embedding_config').select('workspace_id').execute()) {
      const identity = identityOf(await readConfig(row.workspace_id))
      if (identity !== null) keys.set(row.workspace_id, modelKeyOf(identity))
    }
    return keys
  }

  function placeOf(config: Config): ErrorPlace {
    const base = config.provider === 'openai' ? normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL) : null
    const where = base === null ? `이 PC의 Ollama(${ollamaUrl})` : base.local ? `이 PC의 임베딩 서버(${base.host})` : base.host
    return { where, model: identityOf(config)?.model ?? null, ollama: config.provider === 'ollama' }
  }

  const clearLastError = (workspaceId: string): Promise<void> => patchConfig(workspaceId, { last_error: null, last_error_at: null })

  async function patchConfig(workspaceId: string, patch: Record<string, string | number | null>): Promise<void> {
    await store.write(async (trx) => {
      await trx.updateTable('embedding_config').set(patch as never).where('workspace_id', '=', workspaceId as never).execute()
    })
  }

  /** config 를 읽은 뒤로 사용자가 설정을 바꾸지 않았을 때만 적습니다 */
  async function patchSame(workspaceId: string, config: Config, patch: Record<string, string | number | null>): Promise<void> {
    await store.write(async (trx) => {
      await trx
        .updateTable('embedding_config')
        .set(patch as never)
        .where('workspace_id', '=', workspaceId as never)
        .where('updated_at', '=', config.updatedAt as never)
        .execute()
    })
  }

  function readKey(): string | null {
    if (!existsSync(keyPath)) return null
    const key = readFileSync(keyPath, 'utf8').trim()
    return key === '' ? null : key
  }

  /** 이 PC의 프로그램이 Ollama 처럼 답하는지와 그 모델 목록. 잠깐 동안은 다시 묻지 않습니다 */
  async function probe(url = ollamaUrl, waitMs = PROBE_TIMEOUT_MS): Promise<OllamaProbe> {
    const have = probes.get(url)
    // 짧게 기다려 못 받은 답은 길게 기다릴 때 다시 묻습니다.
    if (have !== undefined && performance.now() - have.at < PROBE_TTL_MS && (have.value.answer !== 'lost' || have.waitMs >= waitMs)) return have.value
    const value = await probeOllama(fetcher, url, waitMs)
    probes.set(url, { at: performance.now(), value, waitMs })
    return value
  }

  /**
   * 이 PC의 주소로 보내도 되는 모델인가. Ollama 갈래와 주소가 이 PC인 'API 키' 갈래가 함께 씁니다.
   *   cloud    글을 다시 밖으로 보내는 모델
   *   lost     목록을 받지 못해 cloud 인지 모름. 보내지 않습니다
   *   missing  목록에 없음. 이름을 달리 적은 cloud 모델일 수 있어 보내지 않습니다
   *   relay    모델 목록이 없는 다른 프로그램. 보내되 밖으로 나가는지 알 수 없다고 알립니다
   */
  function vetLocal(model: string, seen: OllamaProbe): { verdict: 'ok' | 'cloud' | 'lost' | 'missing' | 'relay'; digest: string | null } {
    const found = findModel(seen, model)
    if (isCloudName(model) || found?.cloud === true) return { verdict: 'cloud', digest: null }
    if (found !== null) return { verdict: 'ok', digest: found.digest }
    return { verdict: seen.answer === 'lost' ? 'lost' : seen.answer === 'list' ? 'missing' : 'relay', digest: null }
  }

  const targetOf = (baseUrl: string, model: string): string => `${baseUrl}|${model}`

  /** 이 대상을 승인했으면 그 승인에 든 찾는 말의 범위, 승인하지 않았으면 null */
  function approvalFor(config: Config, target: string): v1.QueryApproval | null {
    return config.approvedTarget === target ? 'screen' : config.approvedTarget === `${target}${EVERYWHERE_MARK}` ? 'everywhere' : null
  }

  async function resolve(scope: Pick<Scope, 'workspaceId'>): Promise<Resolved> {
    const config = await readConfig(scope.workspaceId)
    const no = (blockedBy: v1.EmbeddingBlock, hint: string, extra: { external?: boolean; destination?: string | null; probe?: OllamaProbe | null } = {}): Resolved => ({
      ok: false,
      blockedBy,
      hint,
      config,
      external: extra.external ?? false,
      destination: extra.destination ?? null,
      probe: extra.probe ?? null,
    })

    if (config.provider === 'off' || (config.provider === 'fake' && !fakeAvailable())) {
      return no('off', '뜻으로 찾기가 꺼져 있습니다. 이 PC의 Ollama 나 API 키의 임베딩 API 가운데 하나를 고르면 켜집니다.')
    }
    const identity = identityOf(config)
    if (config.provider === 'fake' && identity !== null) return { ok: true, provider: createFakeProvider(), identity, external: false, relay: false, digest: null, queryApproval: null, config }
    const cloudHint = errorText('cloud-model', placeOf(config))
    if (config.provider === 'ollama') {
      const destination = `이 PC의 Ollama(${ollamaUrl})`
      if (config.model === null || identity === null) return no('no-model', 'Ollama 의 임베딩 모델을 골라 주세요.', { destination })
      const model = config.model
      const seen = await probe()
      const vet = vetLocal(model, seen)
      if (vet.verdict === 'cloud') return no('cloud-model', cloudHint, { destination, probe: seen })
      if (!seen.running) return no('ollama-down', `이 PC에서 Ollama 가 돌고 있지 않습니다(${ollamaUrl}). Ollama 를 켜면 이어서 됩니다.`, { destination, probe: seen })
      if (vet.verdict === 'missing') {
        return no('model-missing', `Ollama 에 모델 '${model}' 이(가) 없습니다. 터미널에서 'ollama pull ${model}' 로 내려받거나 다른 모델을 골라 주세요.`, { destination, probe: seen })
      }
      return { ok: true, provider: createOllamaProvider({ model, fetch: fetcher, baseUrl: ollamaUrl }), identity, external: false, relay: false, digest: vet.digest, queryApproval: null, config }
    }
    // openai 호환
    const base = normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL)
    const model = config.model ?? OPENAI_DEFAULT_MODEL
    const key = readKey()
    const external = !base.local
    const destination = placeOf(config).where
    let relay = false
    let digest: string | null = null
    if (base.local) {
      const vet = vetLocal(model, await probe(new URL(base.baseUrl).origin))
      if (vet.verdict === 'cloud') return no('cloud-model', cloudHint, { destination })
      if (vet.verdict === 'lost') return no('ollama-down', `${destination}에 연결되지 않습니다. 서버를 켜면 이어서 됩니다.`, { destination })
      if (vet.verdict === 'missing') return no('model-missing', errorText('model-missing', placeOf(config)), { destination })
      relay = vet.verdict === 'relay'
      digest = vet.digest
    }
    if (key === null && external) return no('no-key', 'API 키를 넣어 주세요.', { external, destination })
    if (external && deps.gate === undefined) return no('off', '전송 관문이 없어 밖으로 나가는 연결을 쓸 수 없습니다.', { external, destination })
    const queryApproval = external ? approvalFor(config, targetOf(base.baseUrl, model)) : null
    if (external && queryApproval === null) {
      return no('needs-approval', `자료의 글이 ${base.host} 로 나갑니다. 무엇이 나가는지 보고 승인하면 켜집니다.`, { external, destination })
    }
    return { ok: true, provider: createOpenAiProvider({ baseUrl: base.baseUrl, model, apiKey: key ?? '', fetch: fetcher }), identity: { provider: 'openai', host: base.host, model }, external, relay, digest, queryApproval, config }
  }

  // ───────────────────────────── 대상 ─────────────────────────────

  /** 승인 화면에 보일 '나가지 않는 것' */
  async function leftOutOf(scope: Scope): Promise<Array<{ label: string; count: number }>> {
    const { rows } = await loadExportRows(store.db, workspaceScope(scope))
    const left = new Map<string, number>()
    for (const row of rows) {
      if (row.state === 'text') continue
      const label = row.state === 'secret' ? '비밀 값 의심' : row.state === 'quarantine' ? '격리 구역' : row.state === 'excluded' ? '정리에서 뺀 자료' : '글이 없는 자료(읽기 실패 · 파일 정보만 · 아직 읽지 않음)'
      left.set(label, (left.get(label) ?? 0) + 1)
    }
    return [...left].map(([label, count]) => ({ label, count }))
  }

  // ───────────────────────────── 세트 ─────────────────────────────

  /** 만드는 세트를 지금 설정에 맞춥니다. 꺼져 있거나 모델을 고르지 않았으면 그대로 둡니다 */
  async function alignedSets(workspaceId: string, config: Config): Promise<SetPair> {
    const vectors = await vectorStore()
    const identity = isOnConfig(config) ? identityOf(config) : null
    if (identity === null) return vectors.sets(workspaceId)
    return vectors.align(workspaceId, { identity, local: isLocalConfig(config), now: clock.now() })
  }

  /**
   * 모델을 바꾸는 동안 앞의 세트로 찾을 수 있으면 그 연결(못 찾으면 null). 지금 꺼져 있거나 답이 없으면 'down' — 앞의 세트는 두고
   * 찾는 말은 보내지 않습니다(밖으로 보내는 모델이 됐는지 확인하지 못했습니다). 바깥 API 였던 것은 쓰지 않습니다 — 찾는 말이 떠난 곳으로 나갑니다.
   * 같은 모델을 다시 만드는 중이면(앞말이 붙음, 모델의 내용이 바뀜) 지금 연결을 그대로 씁니다.
   */
  async function oldProvider(old: SetInfo, build: SetInfo, config: Config): Promise<Link | 'down' | null> {
    const now = identityOf(config)
    const same = now !== null && now.provider === old.provider && now.host === old.host && now.model === old.model
    if (same) {
      // 벡터의 길이가 달라져 새로 만드는 중이면, 앞의 벡터를 만든 모델은 이제 없습니다.
      if (build.digest?.startsWith(DIMS_MARK) === true) return null
      const resolved = await resolve(old as Pick<Scope, 'workspaceId'>)
      if (!resolved.ok && resolved.blockedBy === 'ollama-down') return 'down'
      // 모델의 내용이 바뀌어 새로 만드는 중이면, 앞의 벡터를 만든 모델은 이제 없습니다.
      if (!resolved.ok || (resolved.digest !== null && old.digest !== null && resolved.digest !== old.digest && resolved.digest === build.digest)) return null
      return { provider: resolved.provider, external: resolved.external, digest: resolved.digest, queryApproval: resolved.queryApproval }
    }
    if (!isLocalSet(old)) return null
    if (old.provider === 'fake') return fakeAvailable() ? { provider: createFakeProvider(), external: false, digest: null, queryApproval: null } : null
    if (old.provider === 'ollama') {
      const vet = vetLocal(old.model, await probe())
      if (vet.verdict === 'lost') return config.provider === 'ollama' ? 'down' : null
      if (vet.verdict !== 'ok') return null
      return { provider: createOllamaProvider({ model: old.model, fetch: fetcher, baseUrl: ollamaUrl }), external: false, digest: vet.digest, queryApproval: null }
    }
    // 이 PC의 다른 임베딩 서버: 주소의 뒷부분은 세트에 없어서, 같은 서버에서 모델만 바꾼 때에만 앞의 모델로 찾습니다.
    const base = config.provider === 'openai' ? normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL) : null
    if (base === null || !base.local || base.host !== old.host) return null
    const vet = vetLocal(old.model, await probe(new URL(base.baseUrl).origin))
    if (vet.verdict === 'lost') return 'down'
    if (vet.verdict === 'cloud' || vet.verdict === 'missing') return null
    return { provider: createOpenAiProvider({ baseUrl: base.baseUrl, model: old.model, apiKey: readKey() ?? '', fetch: fetcher }), external: false, digest: vet.digest, queryApproval: null }
  }

  /** 지금 찾을 때 쓸 세트로 바꾼 짝. 장부와 벡터 파일은 바꾸지 않습니다 */
  async function searchable(pair: SetPair, config: Config): Promise<SetPair> {
    const { search, build } = pair
    if (search === null || build === null || search.id === build.id || !isOnConfig(config)) return pair
    return (await oldProvider(search, build, config)) === null ? { search: build, build } : pair
  }

  const cosineOf = (a: Float32Array, b: Float32Array): number => (a.length === b.length ? dot(a, 0, b, 0, a.length) : 0)

  /**
   * 이름은 같은데 모델이 바뀌었는지 봅니다. probe 는 지금 모델로 계산한 확인 문장의 벡터입니다.
   * 처음이면 적어 두고, 벡터가 같으면 digest 만 고칩니다. 달라졌으면 false
   */
  async function sameModel(vectors: VectorStore, set: SetInfo, digest: string, made: Float32Array): Promise<boolean> {
    const before = await vectors.probeOf(set)
    if (set.dims !== null && set.dims !== made.length) return false
    if (set.digest !== null && (before === null || cosineOf(before, made) < SAME_MODEL_COSINE)) return false
    await vectors.setDigest(set, digest, before === null ? made : null)
    return true
  }

  // ───────────────────────────── 남은 일 ─────────────────────────────

  const isPaused = async (vectors: VectorStore, workspaceId: string): Promise<boolean> => (await vectors.meta(metaKey.paused(workspaceId))) !== null

  /** 다시 해 볼 때를 적습니다. 나아간 차례면 처음 간격부터 */
  async function later(vectors: VectorStore, workspaceId: string, code: EmbedErrorCode, retryAfter: string | null, restart: boolean): Promise<void> {
    const before = decodeRetry(await vectors.meta(metaKey.retry(workspaceId)))
    const times = restart ? 1 : (before?.times ?? 0) + 1
    await vectors.setMeta(metaKey.retry(workspaceId), encodeRetry({ at: retryAtOf(times, retryAfter, clock.now()), times, code }))
  }

  const noteError = async (workspaceId: string, code: EmbedErrorCode, status: number | null, config: Config): Promise<void> =>
    patchSame(workspaceId, config, { last_error: encodeLastError(code, status, placeOf(config)), last_error_at: clock.now() })

  const heldBy = (config: Config): EmbedErrorCode | null => (config.lastError === null ? null : decodeLastError(config.lastError).code)

  /** 만들 차례: 남은 글(안 돼서 미뤄 둔 것은 그 가운데 맨 뒤) → 다시 만들라고 표시한 글 → (이 PC의 모델이면) 다시 만들면 더 좋아질 글 */
  function todoOf(docs: ReadonlyMap<string, TargetDoc>, state: SetState, local: boolean): { pending: number; todo: TargetDoc[] } {
    const sorted = sortTargets(docs.keys(), state, clock.now())
    const [fresh, put] = [sorted.pending.filter((sha) => !state.fails.has(sha)), sorted.pending.filter((sha) => state.fails.has(sha))]
    const shas = [...fresh, ...put, ...sorted.redo, ...(local ? sorted.improvable : [])]
    return { pending: sorted.pending.length, todo: shas.map((sha) => docs.get(sha) as TargetDoc) }
  }

  async function sweepWith(vectors: VectorStore, workspaceId: string, gone: readonly string[]): Promise<{ removed: number }> {
    const { removed } = gone.length === 0 ? { removed: 0 } : await vectors.removeShas(workspaceId, gone)
    return { removed: removed + (await vectors.purge()).removed }
  }

  // ───────────────────────────── 찾는 말 ─────────────────────────────

  const BLOCK_REASON: Record<v1.EmbeddingBlock, v1.FallbackReason> = {
    off: 'off',
    'ollama-down': 'unreachable',
    'no-model': 'no-model',
    'model-missing': 'model-missing',
    'no-key': 'no-key',
    'needs-approval': 'needs-approval',
    'cloud-model': 'cloud-model',
  }

  /** 찾는 말이 안 된 까닭 가운데 사용자가 고쳐야 하는 것을 상태에 남깁니다. 같은 까닭이 이미 있으면 그대로 둡니다 */
  async function noteQuery(workspaceId: string, config: Config, code: EmbedErrorCode, status: number | null): Promise<void> {
    if (!SEEN_BY_QUERY.has(code) || heldBy(config) === code) return
    const at = clock.now()
    await patchSame(workspaceId, config, { last_error: encodeLastError(code, status, placeOf(config)), last_error_at: at })
    notedByQuery = at
  }

  /** 이름은 같은데 벡터의 길이가 달라진 모델의 새 세트. 내용(digest)을 알 수 없는 곳이라 길이로 가릅니다 */
  const startResized = (vectors: VectorStore, set: SetInfo, made: Float32Array): Promise<SetInfo | null> =>
    vectors.startSet(set.workspaceId, { identity: { provider: set.provider, host: set.host, model: set.model }, now: clock.now(), digest: `${DIMS_MARK}${made.length}`, probe: made })

  async function askVector(scope: Scope, q: string, from: QueryFrom): Promise<QueryVectorResult> {
    const no = (reason: v1.FallbackReason): QueryVectorResult => ({ ok: false, reason })
    const { workspaceId } = scope
    const config = await readConfig(workspaceId)
    if (!isOnConfig(config)) return no('off')
    if (identityOf(config) === null) return no('no-model')
    const vectors = await vectorStore()
    const { search, build } = await alignedSets(workspaceId, config)
    if (search === null || build === null) return no('no-vectors')

    const old = search.id === build.id ? null : await oldProvider(search, build, config)
    if (old === 'down') return no('unreachable')
    let set = search
    let use: Link
    if (old !== null) use = old
    else {
      const resolved = await resolve(scope)
      if (!resolved.ok) return no(BLOCK_REASON[resolved.blockedBy])
      set = build
      use = resolved
    }
    // 견줄 벡터가 없으면 찾는 말을 보내지 않습니다.
    if (!(await vectors.hasDocs(set))) return no('no-vectors')
    if (clock.now() < slowUntil) return no('slow')

    const query = `${set.queryPrefix}${q}`
    if (use.external) {
      if (deps.gate === undefined) return no('off')
      if (from !== 'screen' && use.queryApproval !== 'everywhere') return no('needs-query-approval')
      const released = await deps.gate.release(scope, {
        channel: 'embedding',
        destination: use.provider.destination,
        action: 'embed-query',
        summary: `${FROM_TEXT[from]}뜻으로 찾기: 찾는 말(${q.length}자)`,
        itemIds: [],
        text: query,
        request: { model: use.provider.model, texts: 1 },
        decidedBy: 'member',
      })
      if (!released.ok) return no('needs-approval')
    }
    // 이 PC의 모델이 그새 바뀌었는지는 찾는 말과 함께 확인 문장을 계산해 봅니다.
    const digest = use.digest !== null && use.digest !== set.digest ? use.digest : null
    // 지금 고른 모델로 찾은 것만 상태에 적습니다. 앞의 모델이 안 되는 것은 사용자가 고칠 일이 아닙니다.
    const mine = set.provider === build.provider && set.host === build.host && set.model === build.model
    let made: Float32Array[]
    try {
      made = await use.provider.embed(digest === null ? [query] : [query, `${set.docPrefix}${CHECK_SENTENCE}`], { timeoutMs: timeouts.queryMs })
    } catch (error) {
      if (mine && error instanceof EmbedError) await noteQuery(workspaceId, config, error.code, error.status)
      throw error
    }
    const vector = made[0] as Float32Array
    if (digest !== null && !(await sameModel(vectors, set, digest, made[1] as Float32Array))) {
      if (set.id === build.id) await vectors.startSet(workspaceId, { identity: { provider: set.provider, host: set.host, model: set.model }, now: clock.now(), digest, probe: made[1] as Float32Array })
      else await vectors.searchWithBuild(workspaceId)
      return no('model-changed')
    }
    if (set.dims !== null && set.dims !== vector.length) {
      if (set.id !== build.id) await vectors.searchWithBuild(workspaceId)
      // 바깥 API 는 묻지 않고 처음부터 다시 보내지 않습니다. 고쳐야 한다고 적고 사용자가 정합니다.
      else if (use.external) await noteQuery(workspaceId, config, 'model-unfit', null)
      else if (use.digest === null) {
        const [again] = await use.provider.embed([`${set.docPrefix}${CHECK_SENTENCE}`], { timeoutMs: timeouts.queryMs })
        if (again !== undefined && again.length !== set.dims) await startResized(vectors, set, again)
      }
      return no('model-changed')
    }
    if (mine && notedByQuery !== null && config.lastErrorAt === notedByQuery) {
      notedByQuery = null
      await patchSame(workspaceId, config, { last_error: null, last_error_at: null })
    }
    return { ok: true, vector, setId: set.id }
  }

  async function ready(scope: Scope): Promise<Extract<Resolved, { ok: true }>> {
    const resolved = await resolve(scope)
    if (!resolved.ok) throw new RagdbError('conflict', `지금은 뜻으로 찾을 수 없습니다: ${resolved.hint}`)
    return resolved
  }

  /** 밖으로 나가는 연결이면 관문을 거친 뒤 계산합니다 */
  async function embedThrough(scope: Scope, resolved: Extract<Resolved, { ok: true }>, envelope: { action: string; summary: string; itemIds: readonly string[] }, texts: readonly string[]): Promise<Float32Array[] | null> {
    const out: Float32Array[] = []
    for (let at = 0; at < texts.length; at += resolved.provider.batchSize) {
      const some = texts.slice(at, at + resolved.provider.batchSize)
      if (resolved.external) {
        if (deps.gate === undefined) return null
        const released = await deps.gate.release(scope, {
          channel: 'embedding',
          destination: resolved.provider.destination,
          action: envelope.action,
          summary: envelope.summary,
          itemIds: envelope.itemIds,
          text: some.join(''),
          request: { model: resolved.provider.model, texts: some.length },
          decidedBy: 'member',
        })
        if (!released.ok) return null
      }
      out.push(...(await resolved.provider.embed(some)))
    }
    return out
  }

  async function queryVector(scope: Scope, q: string, from: QueryFrom): Promise<QueryVectorResult> {
    try {
      return await askVector(scope, q, from)
    } catch (error) {
      // 벡터 파일을 열지 못한 것(모르는 판 등)도 여기로 옵니다.
      if (!(error instanceof EmbedError)) return { ok: false, reason: 'finder' }
      if (error.code === 'slow') slowUntil = clock.now() + SLOW_REST_MS
      if (error.code === 'input' || error.code === 'bad-response' || error.code === 'unknown') return { ok: false, reason: 'model-unfit' }
      return { ok: false, reason: error.code }
    }
  }

  /** 켜져 있을 때의 벡터 파일. 꺼져 있으면 conflict */
  async function onStore(scope: Scope): Promise<VectorStore> {
    if (!isOnConfig(await readConfig(scope.workspaceId))) throw new RagdbError('conflict', '뜻으로 찾기가 꺼져 있습니다.')
    return vectorStore()
  }

  /** 지금 찾을 때 쓰는 세트의 모델. 꺼져 있거나 모델을 고르지 않았으면 null */
  async function searchingModel(scope: Scope): Promise<string | null> {
    const config = await readConfig(scope.workspaceId)
    if (!isOnConfig(config)) return null
    return (await searchable(await alignedSets(scope.workspaceId, config), config)).search?.model ?? null
  }

  const notCounted = (): RagdbError => new RagdbError('internal', '글을 세지 못했습니다. 잠시 뒤에 다시 해 주세요.')
  const notCompared = (): RagdbError => new RagdbError('internal', '글을 견주지 못했습니다. 잠시 뒤에 다시 해 주세요.')

  async function setInfo(scope: Scope): Promise<void> {
    const resolved = await resolve(scope)
    lastInfo = resolved.ok ? { model: resolved.provider.model, dimensions: resolved.config.dims ?? 0 } : null
  }

  const helpOf = (name: string): { korean: 'good' | 'fair' } | null => {
    const plain = (name.split('/').at(-1) ?? '').toLowerCase()
    const found = KOREAN.find(([head]) => plain.startsWith(head))
    return found === undefined ? null : { korean: found[1] }
  }

  /** 남은 글이 없으면 만들던 세트로 갈아타고 나머지를 버립니다. 하나도 만들지 못했으면 앞의 세트를 버리지 않습니다 */
  async function finishSet(vectors: VectorStore, workspace: Scope, set: SetInfo): Promise<void> {
    const pair = await vectors.sets(workspace.workspaceId)
    if (pair.build?.id !== set.id || (pair.search?.id === set.id && pair.build.completedAt !== null)) return
    if (pair.search?.id !== set.id && !(await vectors.hasDocs(set))) return
    if (await vectors.completeSwitch(set, clock.now())) await vectors.purge()
  }

  return {
    async state(scope) {
      const resolved = await resolve(scope)
      const config = resolved.config
      const seen = config.provider === 'ollama' && !resolved.ok && resolved.probe !== null ? resolved.probe : await probe(ollamaUrl, PROBE_GLANCE_MS)
      const on = isOnConfig(config)
      const { workspaceId } = scope
      // 꺼져 있는 동안에는 벡터 파일을 만들지 않습니다. 열지 못해도(모르는 판 등) 나머지는 답합니다.
      const seenVectors = await (async () => {
        if (!on && !fileExists()) return null
        try {
          const vectors = await vectorStore()
          const pair = await alignedSets(workspaceId, config)
          return {
            pair,
            search: (await searchable(pair, config)).search,
            paused: on && (await isPaused(vectors, workspaceId)),
            retry: on ? decodeRetry(await vectors.meta(metaKey.retry(workspaceId))) : null,
            recent: pair.build === null ? null : await vectors.recent(pair.build, clock.now() - RECENT_MS),
            bytes: await vectors.usedBytes(),
          }
        } catch {
          return null
        }
      })()
      const counts = await seek.counts(scope)
      const running =
        (await store.db
          .selectFrom('job')
          .select('id')
          .where('workspace_id', '=', workspaceId)
          .where('kind', '=', 'embed_sync')
          .where((eb) => eb.or([eb('status', '=', 'leased'), eb.and([eb('status', '=', 'queued'), eb('run_after', '<=', clock.now())])]))
          .limit(1)
          .executeTakeFirst()) !== undefined
      const build = seenVectors?.pair.build ?? null
      const switching = build !== null && seenVectors?.pair.search != null && on && seenVectors.pair.search.id !== build.id ? seenVectors.pair.search : null
      const reachable = switching !== null && seenVectors?.search?.id === switching.id
      const etaSeconds = ((): number | null => {
        if (!running || counts === null || seenVectors?.recent == null || seenVectors.recent.first === null) return null
        const span = clock.now() - seenVectors.recent.first
        const left = counts.pending + counts.redo + (isLocalConfig(config) ? counts.improvable : 0)
        return span < ETA_MIN_MS ? null : Math.round((left * span) / seenVectors.recent.docs / 1_000)
      })()
      // 바깥 API 로 앞말 없이 만든 옛 세트는 모두 다시 계산하면 나아집니다. 묻지 않고 다시 보내지는 않습니다.
      const improvable = counts === null ? 0 : build !== null && build.docPrefix !== prefixesFor(build.model).doc ? counts.embedded : counts.improvable
      const waiting = seenVectors?.retry ?? null
      const lastError = config.lastError === null ? null : decodeLastError(config.lastError)
      lastInfo = resolved.ok ? { model: resolved.provider.model, dimensions: config.dims ?? 0 } : null
      const external = resolved.ok ? resolved.external : resolved.external
      const base = config.provider === 'openai' ? normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL) : null
      const approval = base === null ? null : approvalFor(config, targetOf(base.baseUrl, config.model ?? OPENAI_DEFAULT_MODEL))
      return {
        provider: config.provider === 'fake' && !fakeAvailable() ? 'off' : config.provider,
        model: config.provider === 'openai' ? (config.model ?? OPENAI_DEFAULT_MODEL) : config.provider === 'fake' ? FAKE_MODEL : config.model,
        baseUrl: base?.baseUrl ?? null,
        hasKey: readKey() !== null,
        external,
        approved: approval !== null,
        queryApproval: external ? approval : null,
        destination: resolved.ok ? resolved.provider.destination : resolved.destination,
        ready: resolved.ok,
        blockedBy: resolved.ok ? null : resolved.blockedBy,
        hint: resolved.ok ? null : resolved.hint,
        canSearch: on,
        relay: resolved.ok && resolved.relay,
        paused: seenVectors?.paused ?? false,
        ollama: { url: ollamaUrl, running: seen.running, models: seen.models.map(({ name, looksEmbedding, cloud, bytes }) => ({ name, looksEmbedding, cloud, bytes, help: helpOf(name) })) },
        fakeAvailable: fakeAvailable(),
        progress:
          counts === null
            ? null
            : {
                targetDocs: counts.target,
                embeddedDocs: counts.embedded,
                pendingDocs: counts.pending,
                failedDocs: counts.failed,
                truncatedDocs: counts.truncated,
                skippedDocs: counts.skipped,
                improvableDocs: improvable,
                chunks: counts.chunks,
                running,
                percent: counts.target === counts.failed ? (resolved.ok ? 100 : 0) : Math.floor((counts.embedded / (counts.target - counts.failed)) * 100),
                retryAt: running || waiting === null || seenVectors?.paused === true ? null : new Date(waiting.at).toISOString(),
                etaSeconds,
              },
        estimate: counts === null ? null : { docs: counts.target, chunks: counts.chunksEstimate, bytes: counts.chunksEstimate * (4 * (build?.dims ?? GUESS_DIMS) + CHUNK_OVERHEAD_BYTES) },
        switching:
          switching === null
            ? null
            : { fromModel: switching.model, searchingWith: reachable ? 'old' : 'new', canGoBack: reachable && switching.provider === 'ollama' && switching.model !== build?.model },
        lastError: lastError === null ? null : { code: lastError.code, message: errorText(lastError.code, placeOf(config), lastError.status), at: new Date(config.lastErrorAt ?? 0).toISOString() },
        vectorBytes: seenVectors?.bytes ?? vectorFileBytes(home),
      }
    },

    async configure(scope, body) {
      if (body.provider === 'fake' && !fakeAvailable()) throw new RagdbError('invalid_input', `시험용 가짜 임베딩은 환경 변수 ${FAKE_ENV}=fake 로 서버를 띄웠을 때만 고를 수 있습니다.`)
      const before = await readConfig(scope.workspaceId)
      let baseUrl: string | null = null
      let model: string | null = body.model ?? null
      if (body.provider === 'openai') {
        try {
          baseUrl = normalizeApiBase(body.baseUrl ?? OPENAI_DEFAULT_URL).baseUrl
        } catch (error) {
          throw new RagdbError('invalid_input', error instanceof Error ? error.message : '주소가 올바르지 않습니다.')
        }
        model = model ?? OPENAI_DEFAULT_MODEL
        if (body.apiKey !== undefined) {
          if (!/^[\x21-\x7e]+$/.test(body.apiKey)) throw new RagdbError('invalid_input', 'API 키에는 영문·숫자·기호만 쓸 수 있습니다(빈칸이나 한글이 섞여 있습니다).')
          writeFileSync(keyPath, `${body.apiKey}\n`, { encoding: 'utf8', mode: 0o600 })
        } else if (existsSync(keyPath)) {
          // 저장해 둔 키는 그 키를 받은 곳에만 보냅니다. 주소가 달라졌으면 지우고 새로 받습니다.
          const hostOf = (url: string): string => normalizeApiBase(url).host
          if (before.provider !== 'openai' || hostOf(before.baseUrl ?? OPENAI_DEFAULT_URL) !== hostOf(baseUrl)) rmSync(keyPath, { force: true })
        }
      } else if (body.provider === 'ollama') {
        if (model === null) throw new RagdbError('invalid_input', 'Ollama 의 임베딩 모델을 골라 주세요.')
      } else if (body.provider === 'fake') {
        model = FAKE_MODEL
      } else {
        model = null
        // 끄면 저장해 둔 키도 지웁니다(다시 켤 때 다시 넣습니다).
        if (existsSync(keyPath)) rmSync(keyPath, { force: true })
      }
      const sameTarget = before.provider === body.provider && before.baseUrl === baseUrl && before.model === model
      await store.write(async (trx) => {
        const values = {
          provider: body.provider,
          base_url: baseUrl,
          model,
          // 대상이 바뀌면 벡터 길이와 승인을 처음으로 돌립니다.
          dims: sameTarget ? before.dims : null,
          approved_target: sameTarget ? before.approvedTarget : null,
          last_error: null,
          last_error_at: null,
          updated_at: clock.now(),
        }
        const updated = await trx.updateTable('embedding_config').set(values).where('workspace_id', '=', scope.workspaceId).executeTakeFirst()
        if (Number(updated.numUpdatedRows) === 0) await trx.insertInto('embedding_config').values({ workspace_id: scope.workspaceId, approved_at: null, approved_by: null, ...values }).execute()
      })
      probes.clear()
      slowUntil = 0
      if (body.provider !== 'off') {
        try {
          const vectors = await vectorStore()
          // 고쳤으니 기다리지 않고 바로 다시 합니다. 꺼 두었다가 켠 것이면 멈춤도 풉니다.
          await vectors.setMeta(metaKey.retry(scope.workspaceId), null)
          if (before.provider === 'off') await vectors.setMeta(metaKey.paused(scope.workspaceId), null)
          await alignedSets(scope.workspaceId, await readConfig(scope.workspaceId))
        } catch (error) {
          // 벡터 파일을 열지 못해도 설정은 저장됩니다. 상태에서 셈이 비고, 다음에 다시 맞춥니다.
          if (!(error instanceof RagdbError)) throw error
        }
      }
      await setInfo(scope)
    },

    async approval(scope) {
      const config = await readConfig(scope.workspaceId)
      const docs = await targetDocs(store.db, workspaceScope(scope))
      const { chars, chunksEstimate } = countTargets(docs, null, clock.now())
      const base = config.provider === 'openai' ? normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL) : null
      const model = config.provider === 'openai' ? (config.model ?? OPENAI_DEFAULT_MODEL) : config.model
      const approval = base === null ? null : approvalFor(config, targetOf(base.baseUrl, model ?? ''))
      let sample: { title: string; text: string } | null = null
      const first = [...docs.values()][0]
      if (first !== undefined && base !== null && !base.local) {
        const read = await extractor.readText(withProject(scope, null), first.sha256)
        if (read.status === 'ok') {
          const chunk = chunkText(read.value.text, EMBED_CHUNK)[0]
          if (chunk !== undefined) sample = { title: first.title, text: chunk.text.slice(0, 400) }
        }
      }
      return {
        needed: base !== null && !base.local,
        approved: approval !== null,
        queryApproval: base !== null && !base.local ? approval : null,
        destination: base?.host ?? null,
        model,
        docs: docs.size,
        chars,
        chunksEstimate,
        leftOut: await leftOutOf(scope),
        sample,
      }
    },

    async approve(scope, queries) {
      const config = await readConfig(scope.workspaceId)
      if (config.provider !== 'openai') throw new RagdbError('conflict', '승인이 필요한 연결이 아닙니다.')
      const base = normalizeApiBase(config.baseUrl ?? OPENAI_DEFAULT_URL)
      if (base.local) throw new RagdbError('conflict', '이 PC 안에서 도는 연결이라 승인이 필요하지 않습니다.')
      if (readKey() === null) throw new RagdbError('conflict', 'API 키를 먼저 넣어 주세요.')
      await patchConfig(scope.workspaceId, { approved_target: `${targetOf(base.baseUrl, config.model ?? OPENAI_DEFAULT_MODEL)}${queries === 'everywhere' ? EVERYWHERE_MARK : ''}`, approved_at: clock.now(), approved_by: scope.memberId, last_error: null, last_error_at: null, updated_at: clock.now() })
      await setInfo(scope)
    },

    async clear(scope) {
      const removed = await (await vectorStore()).clear(scope.workspaceId)
      // 처음부터 다시 만드는 것이니 앞의 벡터와 맞지 않아 멈춘 것도 풉니다.
      await clearLastError(scope.workspaceId)
      return { removedDocs: removed.removed }
    },

    async isOn(scope) {
      const config = await readConfig(scope.workspaceId)
      return isOnConfig(config)
    },

    async pendingDocs(scope) {
      return (await seek.counts(scope))?.pending ?? 0
    },

    async work(scope) {
      const { workspaceId } = scope
      const config = await readConfig(workspaceId)
      if (!isOnConfig(config) || identityOf(config) === null) return 'waiting'
      const held = heldBy(config)
      // Ollama 의 모델이 없거나 cloud 인 것은 아래의 확인(resolve)이 지금의 목록으로 다시 봅니다.
      if (held !== null && HOLD_CODES.has(held) && !(config.provider === 'ollama' && (held === 'model-missing' || held === 'cloud-model'))) return 'waiting'
      const vectors = await vectorStore()
      if (await isPaused(vectors, workspaceId)) return 'waiting'
      const mark = decodeRetry(await vectors.meta(metaKey.retry(workspaceId)))
      if (mark !== null && mark.at > clock.now()) return 'waiting'
      const resolved = await resolve(scope)
      if (!resolved.ok && resolved.blockedBy !== 'ollama-down') return 'waiting'
      const { search, build } = await alignedSets(workspaceId, config)
      const counts = await seek.counts(scope, { quiet: true })
      if (counts === null) return 'waiting'
      if (counts.pending + counts.redo + (isLocalConfig(config) ? counts.improvable : 0) > 0) return 'now'
      // 만들 글은 없지만 마무리가 남은 것: 남은 글이 지워지거나 가려져, 갈아타기와 표시 지우기를 하는 차례가 오지 않았습니다.
      const switching = build !== null && search !== null && search.id !== build.id && (await vectors.hasDocs(build))
      return switching || mark !== null || (held !== null && !HOLD_CODES.has(held)) ? 'now' : 'done'
    },

    async sweep(scope) {
      if (!fileExists()) return { removed: 0 }
      const gone = await seek.gone(scope)
      return gone === null ? null : sweepWith(await vectorStore(), scope.workspaceId, gone)
    },

    async sync(scope, options) {
      const { workspaceId } = scope
      const workspace = workspaceScope(scope)
      const config = await readConfig(workspaceId)
      const tally = { embedded: 0, recorded: 0, slow: false }
      const vectors = isOnConfig(config) ? await vectorStore() : null
      if (vectors === null) return { embedded: 0, pending: 0, stopped: '뜻으로 찾기가 꺼져 있습니다.', next: 'none' }

      await sweepWith(vectors, workspaceId, await goneShas(store.db, workspace, await vectors.knownShas(workspaceId)))
      const local = isLocalConfig(config)
      let set = (await alignedSets(workspaceId, config)).build
      const load = async (): Promise<{ pending: number; todo: TargetDoc[] }> => {
        const docs = await targetDocs(store.db, workspace)
        return todoOf(docs, set === null ? { docs: new Map(), fails: new Map() } : await vectors.stateOf(set), local)
      }
      const before = await load()
      const done = (stopped: string | null, next: SyncResult['next'], pending: number): SyncResult => ({ embedded: tally.embedded, pending, stopped, next })

      // 고쳐야 하는 까닭이 남아 있으면 자료가 들어올 때마다 밖으로 보내 보지 않습니다. 고치거나 다시 해 보라고 하면 풀립니다.
      const held = heldBy(config)
      if (!local && held !== null && HOLD_CODES.has(held) && before.todo.length > 0) return done(errorText(held, placeOf(config)), 'none', before.pending)

      const guard = async (): Promise<Extract<Resolved, { ok: true }>> => {
        const now = await resolve(workspace)
        if (!now.ok) throw new Halt(now.blockedBy === 'ollama-down' ? { kind: 'error', code: 'unreachable', status: null, retryAfter: null, check: false } : { kind: 'stopped', why: now.hint })
        if (await isPaused(vectors, workspaceId)) throw new Halt({ kind: 'stopped', why: '계산을 잠시 멈춰 두었습니다.' })
        const build = (await vectors.sets(workspaceId)).build
        if (set === null || build?.id !== set.id || now.identity.provider !== set.provider || now.identity.host !== set.host || now.identity.model !== set.model) throw new Halt({ kind: 'changed' })
        return now
      }

      let reason: HaltReason | null = null
      /** 줄이지 않은 묶음 크기 */
      let fullBatch: number | null = null
      try {
        const mark = decodeRetry(await vectors.meta(metaKey.retry(workspaceId)))
        // 상대가 언제 다시 오라고 했으면 그때까지 보내지 않습니다.
        if (mark?.code === 'busy' && mark.at > clock.now() && before.todo.length > 0) return done(errorText('busy', placeOf(config)), 'none', before.pending)
        if (set !== null && before.todo.length > 0) {
          const now = await guard()
          fullBatch = now.provider.batchSize
          const turnOf = (one: SetInfo, todo: readonly TargetDoc[], batch: number | null): Turn => ({
            scope: workspace,
            set: one,
            todo,
            guard: async () => {
              const fresh = await guard()
              // 도는 중에 모델의 내용이 바뀌었으면 다음 차례가 확인부터 합니다.
              if (fresh.digest !== null && one.digest !== null && fresh.digest !== one.digest) throw new Halt({ kind: 'changed' })
              return fresh
            },
            batch,
            place: placeOf(config),
            budgetMs: options.budgetMs,
            timeoutMs: timeouts.batchMs,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            ...(options.heartbeat === undefined ? {} : { heartbeat: options.heartbeat }),
          })
          const compute = { vectors, extractor, clock, gate: deps.gate }
          if (now.digest !== null && now.digest !== set.digest) {
            const first = turnOf({ ...set, digest: null, dims: null }, [], null)
            const made = (await createSender(compute, first).check()) as Float32Array
            if (await sameModel(vectors, set, now.digest, made)) set = (await vectors.sets(workspaceId)).build
            else set = await vectors.startSet(workspaceId, { identity: now.identity, now: clock.now(), digest: now.digest, probe: made })
          }
          if (set === null) throw new Halt({ kind: 'changed' })
          // 아직 벡터가 없는 세트면 확인 문장의 길이로 맞춰 봅니다.
          if (set.dims === null) set = { ...set, dims: (await vectors.probeOf(set))?.length ?? null }
          const batch = decodeBatch(await vectors.meta(metaKey.batch(workspaceId)))?.size ?? null
          const run = async (one: SetInfo): Promise<void> => {
            const turn = turnOf(one, (await load()).todo, batch)
            await computeDocs(compute, turn, createSender(compute, turn), tally)
          }
          try {
            await run(set)
          } catch (error) {
            if (!(error instanceof Halt) || error.reason.kind !== 'resized') throw error
            // 바깥 API 는 묻지 않고 처음부터 다시 보내지 않습니다.
            if (!local) throw new Halt({ kind: 'error', code: 'model-unfit', status: null, retryAfter: null, check: false })
            set = await startResized(vectors, set, error.reason.probe)
            if (set === null) throw new Halt({ kind: 'changed' })
            await run({ ...set, dims: error.reason.probe.length })
          }
        }
      } catch (error) {
        // 새로 만든 세트에서도 길이가 또 다르면 벡터를 믿을 수 없는 곳입니다.
        if (error instanceof Halt) reason = error.reason.kind === 'resized' ? { kind: 'error', code: 'bad-response', status: null, retryAfter: null, check: true } : error.reason
        else if (error instanceof EmbedError) reason = { kind: 'error', code: error.code, status: error.status, retryAfter: error.retryAfter, check: false }
        else {
          // 오류의 글에는 자료의 글이 섞일 수 있어 이름만 남깁니다.
          console.error(`벡터 계산이 멈췄습니다(${error instanceof Error ? error.name : typeof error})`)
          reason = { kind: 'error', code: 'unknown', status: null, retryAfter: null, check: false }
        }
      }

      if (tally.recorded > 0) {
        const dims = (await vectors.sets(workspaceId)).build?.dims ?? null
        if (dims !== null && dims !== config.dims) await patchSame(workspaceId, config, { dims })
      }
      const progressed = tally.recorded > 0
      const retryKey = metaKey.retry(workspaceId)
      if (reason?.kind === 'error') {
        const mark = decodeRetry(await vectors.meta(retryKey))
        // 확인 문장까지 받지 않는 차례가 잇달으면 이 모델로는 안 되는 것입니다. 5xx 는 계산하는 곳이 고장 난 것이라(메모리 부족 등) 간격을 두고 계속 봅니다.
        const sameTurn = reason.check && !progressed && (reason.status ?? 0) < 500
        const unfit = sameTurn && ((mark !== null && (mark.code === 'input' || mark.code === 'bad-response') && mark.times + 1 >= UNFIT_TURNS) || held === 'model-unfit')
        const code = unfit ? 'model-unfit' : reason.code
        await noteError(workspaceId, code, unfit ? null : reason.status, config)
        // Ollama 의 모델이 없다는 것은 받으면 풀리므로 저절로 다시 봅니다. 그것도 간격을 둡니다.
        if (HOLD_CODES.has(code) && !(config.provider === 'ollama' && code === 'model-missing')) await vectors.setMeta(retryKey, null)
        else await later(vectors, workspaceId, code, reason.retryAfter, progressed || (reason.check && mark?.code !== 'input' && mark?.code !== 'bad-response'))
        return done(errorText(code, placeOf(config), unfit ? null : reason.status), 'none', (await load()).pending)
      }

      const left = await load()
      if (reason?.kind === 'stopped') return done(reason.why, 'none', left.pending)
      if (reason?.kind === 'shrink') {
        await vectors.setMeta(metaKey.batch(workspaceId), encodeBatch({ size: reason.batch, good: 0 }))
        return done(null, 'now', left.pending)
      }
      if (reason?.kind === 'abort') return done('멈춤 요청을 받았습니다.', left.todo.length > 0 ? 'now' : 'none', left.pending)
      if (reason?.kind === 'changed') return done(null, 'now', left.pending)

      if (progressed || left.todo.length === 0) {
        await vectors.setMeta(retryKey, null)
        // 찾는 말이 안 돼서 적은 것은 할 일이 없었다고 풀리지 않습니다.
        if (held !== null && (progressed || !HOLD_CODES.has(held))) await patchSame(workspaceId, config, { last_error: null, last_error_at: null })
      }
      if (progressed && fullBatch !== null && !tally.slow) {
        const shrunk = decodeBatch(await vectors.meta(metaKey.batch(workspaceId)))
        if (shrunk !== null) {
          const grow = left.todo.length === 0 || shrunk.good + 1 >= GROW_TURNS
          const next = grow ? { size: shrunk.size * 2, good: 0 } : { size: shrunk.size, good: shrunk.good + 1 }
          await vectors.setMeta(metaKey.batch(workspaceId), next.size >= fullBatch ? null : encodeBatch(next))
        }
      }
      if (set !== null && left.pending === 0) await finishSet(vectors, workspace, set)
      if (left.todo.length === 0) return done(null, 'none', 0)
      // 남은 글이 있다는데 아무것도 적지 못했으면 간격을 늘려 가며 봅니다. 셈이 어긋나도 끝없이 돌지 않습니다.
      if (!progressed) await later(vectors, workspaceId, 'unknown', null, false)
      return done(null, progressed ? 'now' : 'none', left.pending)
    },

    async similar(scope, itemId, limit = 8) {
      const none = (state: v1.SimilarItemsResponse['state'], model: string | null, identical = 0): v1.SimilarItemsResponse => ({ state, model, rows: [], identical })
      const model = await searchingModel(scope)
      if (model === null) return none('off', null)
      const self = await bodyVisibleItems(store.db, scope).innerJoin('item_revision as r', 'r.id', 'i.current_revision_id').select(['r.sha256']).where('i.id', '=', itemId as ItemId).executeTakeFirst()
      if (self === undefined) return none('no-text', model)
      const identical = Math.max(0, ((await itemsBySha(store.db, scope, [self.sha256])).get(self.sha256) ?? []).length - 1)
      const found = await seek.similar(scope, self.sha256, limit)
      if (found.ok) {
        const rows = found.hits.map((hit) => ({ itemId: hit.itemId, sourceId: hit.sourceId, title: hit.title, path: hit.path, kind: hit.kind, similarity: hit.similarity, decidedBy: 'embedding' as const }))
        return { state: 'ready', model: found.model, rows, identical }
      }
      if (found.code !== 'no-doc' && found.code !== 'no-set') throw notCompared()
      // 벡터가 없는 까닭: 만들 차례를 기다리는 글이면 not-embedded, 대상이 아니거나 못 만든 글이면 no-text
      const seen = await seek.coverage(scope, { sha256s: [self.sha256] })
      if (seen === null) throw notCompared()
      return none(seen.total - seen.failed > 0 ? 'not-embedded' : 'no-text', model, identical)
    },

    async nearDuplicates(scope, threshold) {
      if ((await searchingModel(scope)) === null) return { state: 'off', model: null, threshold, docs: 0, capped: false, pendingDocs: 0, groups: [] }
      const [found, coverage] = await Promise.all([seek.near(scope, threshold), seek.coverage(scope)])
      if (!found.ok) throw notCompared()
      const percent = (value: number): string => `${Math.round(Math.min(1, value) * 100)}%`
      const groups = found.groups.map(
        ({ min, max, members }): v1.NearDuplicateGroup => ({
          id: `nd_${(members[0] as { sha256: string }).sha256.slice(0, 16)}`,
          similarity: { min: Math.min(1, min), max: Math.min(1, max) },
          confidence: confidenceOf(min),
          decidedBy: 'embedding',
          evidence: `글의 뜻 벡터가 ${min === max ? percent(min) : `${percent(min)}~${percent(max)}`} 가깝습니다(모델 ${found.model}, 글마다 조각 벡터의 평균을 견줌). 내용이 완전히 같은 것은 '같은 내용' 탭에 있습니다.`,
          members: members.map(({ itemId, sourceId, title, path, kind, chars }) => ({ itemId, sourceId, title, path, kind, chars })),
        }),
      )
      groups.sort((a, b) => b.similarity.max - a.similarity.max || (a.id < b.id ? -1 : 1))
      return { state: 'ready', model: found.model, threshold, docs: found.docs, capped: found.capped, pendingDocs: coverage === null ? 0 : coverage.total - coverage.ready - coverage.failed, groups }
    },

    async embedTexts(scope, texts) {
      const resolved = await ready(scope)
      const vectors = await embedThrough(scope, resolved, { action: 'embed-texts', summary: `임베딩 계산: 글 ${texts.length}개`, itemIds: [] }, texts)
      if (vectors === null) throw new RagdbError('conflict', '글을 밖으로 내보낼 수 없어 계산하지 못했습니다.')
      return vectors
    },

    seek,
    signer,
    queryVector,

    async place(scope) {
      const config = await readConfig(scope.workspaceId)
      return config.provider === 'openai' ? placeOf(config).where : config.provider === 'ollama' ? 'Ollama' : '계산하는 곳'
    },

    async pause(scope) {
      const vectors = await onStore(scope)
      await vectors.setMeta(metaKey.paused(scope.workspaceId), String(clock.now()))
    },

    async resume(scope) {
      const vectors = await onStore(scope)
      await vectors.setMeta(metaKey.paused(scope.workspaceId), null)
      // 사람이 이어 하라고 했으니 기다리지 않고 바로 해 봅니다.
      await vectors.setMeta(metaKey.retry(scope.workspaceId), null)
    },

    async retry(scope) {
      const vectors = await onStore(scope)
      const { build } = await alignedSets(scope.workspaceId, await readConfig(scope.workspaceId))
      if (build !== null) {
        await vectors.dropFails(build)
        await vectors.markRedo(build, 'skipped')
      }
      await vectors.setMeta(metaKey.retry(scope.workspaceId), null)
      await vectors.setMeta(metaKey.trying(scope.workspaceId), null)
      await vectors.setMeta(metaKey.stall(scope.workspaceId), null)
      await vectors.setMeta(metaKey.batch(scope.workspaceId), null)
      await clearLastError(scope.workspaceId)
    },

    async refresh(scope) {
      const vectors = await onStore(scope)
      const { build } = await alignedSets(scope.workspaceId, await readConfig(scope.workspaceId))
      if (build !== null) {
        if (build.docPrefix !== prefixesFor(build.model).doc) {
          await vectors.startSet(scope.workspaceId, { identity: { provider: build.provider, host: build.host, model: build.model }, now: clock.now() })
        } else {
          const shas = await seek.pick(scope, build.id, 'improvable')
          if (shas === null) throw notCounted()
          await vectors.markRedo(build, shas)
        }
      }
      await vectors.setMeta(metaKey.retry(scope.workspaceId), null)
      await clearLastError(scope.workspaceId)
    },

    async failures(scope, page) {
      const workspace = workspaceScope(scope)
      const config = await readConfig(scope.workspaceId)
      const vectors = isOnConfig(config) || fileExists() ? await vectorStore() : null
      const build = vectors === null ? null : (await alignedSets(scope.workspaceId, config)).build
      if (vectors === null || build === null) return { total: 0, limit: page.limit, offset: page.offset, rows: [] }
      const failed = await seek.pick(scope, build.id, 'failed')
      if (failed === null) throw notCounted()
      const shas = failed.slice(page.offset, page.offset + page.limit)
      const fails = await vectors.failsOf(build, shas)
      // 이름은 내보내기 직전에 다시 봅니다.
      const items = await itemsBySha(store.db, workspace, shas)
      const rows: v1.EmbeddingFailuresResponse['rows'] = []
      for (const sha of shas) {
        const list = items.get(sha) ?? []
        const [item] = list
        const fail = fails.get(sha)
        if (item === undefined || fail === undefined) continue
        rows.push({
          itemId: item.itemId,
          sourceId: item.sourceId,
          title: item.title,
          path: item.path,
          kind: item.kind,
          copies: list.length - 1,
          reason: fail.reason,
          code: fail.code as EmbedErrorCode | null,
          at: new Date(fail.at).toISOString(),
          retryAt: fail.retryAt === null ? null : new Date(fail.retryAt).toISOString(),
        })
      }
      return { total: failed.length, limit: page.limit, offset: page.offset, rows }
    },

    info: () => lastInfo,

    async refreshInfo() {
      const row = await store.db.selectFrom('embedding_config').select('workspace_id').limit(1).executeTakeFirst()
      if (row === undefined) {
        lastInfo = null
        return
      }
      await setInfo({ workspaceId: row.workspace_id, projectId: null, memberId: '' as never, role: 'owner' as never })
    },

    async close() {
      // 읽는 연결(찾기 일꾼)을 먼저 닫습니다. 나중에 닫으면 -wal 과 -shm 이 남습니다.
      await seek.close()
      if (opened === null) return
      const handle = opened
      opened = null
      // 열지 못한 파일이면 닫을 것이 없습니다. 여기서 던지면 부른 쪽이 장부를 닫지 못합니다.
      await (await handle.catch(() => null))?.close()
    },
  }
}
