/**
 * /api/v1 — 임베딩(뜻으로 찾기). 뜻이 비슷한 글 찾기, 낱말+뜻 섞어 찾기, 비슷한 자료, 거의 같은 문서.
 *
 *   GET  /api/v1/embedding                    지금 상태: 어디서 계산하는지, 켜려면 무엇이 필요한지, 계산 진행
 *   POST /api/v1/embedding/config             어디서 계산할지 정하기(끔 · 이 PC의 Ollama · API 키의 임베딩 API)
 *   GET  /api/v1/embedding/approval           밖으로 글이 나가는 연결일 때: 무엇이 어디로 나가는지 미리 보기
 *   POST /api/v1/embedding/approve            그 내용을 승인(대상이 바뀌면 다시 승인받습니다). queries 는 찾는 말을 어디까지 승인하는가
 *   POST /api/v1/embedding/sync               벡터 계산 시작(작업 대기열). 멈춘 동안에는 started: false
 *   POST /api/v1/embedding/pause · resume     계산을 잠시 멈추기 · 이어 하기. 멈춰도 키와 벡터는 남고 찾기가 됩니다
 *   GET  /api/v1/embedding/failures           뜻으로 찾기에서 빠진 글과 까닭
 *   POST /api/v1/embedding/retry              못 만든 글과 일부가 빠진 글을 다시 해 보기
 *   POST /api/v1/embedding/refresh            옛 방식으로 만든 글을 다시 계산하기
 *   POST /api/v1/embedding/clear              벡터 지우기(다시 만들 수 있습니다)
 *   GET  /api/v1/search/semantic?q=&mode=     뜻으로 찾기(meaning) · 낱말+뜻 섞어 찾기(hybrid). 뜻이 안 되면 낱말로 찾고 까닭을 냅니다
 *   GET  /api/v1/items/:id/similar            이 자료와 뜻이 비슷한 자료
 *   GET  /api/v1/embedding/near-duplicates    거의 같은 문서 묶음(추정)
 *
 * 벡터는 장부 곁의 따로 둔 파일(vectors.db)에 있습니다. 판정에는 근거·확신 정도·정한 주체(decidedBy) 칸이 있어
 * 나중에 LLM 판정을 얹을 수 있습니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()

export const EMBEDDING_PROVIDERS = ['off', 'ollama', 'openai', 'fake'] as const
export type EmbeddingProvider = (typeof EMBEDDING_PROVIDERS)[number]

/** 켜지지 않은 까닭. ollama-down 은 주소가 이 PC인 API 갈래의 서버가 답하지 않을 때도 씁니다 */
export const EMBEDDING_BLOCKS = ['off', 'ollama-down', 'no-model', 'model-missing', 'no-key', 'needs-approval', 'cloud-model'] as const
export type EmbeddingBlock = (typeof EMBEDDING_BLOCKS)[number]

/** 계산이 안 된 까닭. unknown 은 까닭을 나눠 적지 않던 때의 기록입니다 */
export const EMBED_ERROR_CODES = ['unreachable', 'slow', 'quota', 'busy', 'unauthorized', 'forbidden', 'model-missing', 'cloud-model', 'input', 'bad-response', 'model-unfit', 'unknown'] as const
export type EmbedErrorCode = (typeof EMBED_ERROR_CODES)[number]

/** 뜻으로 찾지 못해 낱말로 찾은 까닭. needs-query-approval 은 승인이 화면에서 찾는 말까지라 내 Claude · 명령줄의 찾는 말을 보내지 않은 것 */
export const FALLBACK_REASONS = [
  'off',
  'no-model',
  'no-key',
  'needs-approval',
  'needs-query-approval',
  'no-vectors',
  'unreachable',
  'slow',
  'busy',
  'quota',
  'unauthorized',
  'forbidden',
  'model-missing',
  'cloud-model',
  'model-unfit',
  'model-changed',
  'finder',
] as const
export type FallbackReason = (typeof FALLBACK_REASONS)[number]

/**
 * 밖으로 나가는 연결에서, 사용자가 승인한 찾는 말의 범위.
 *   screen      화면에서 찾는 말까지
 *   everywhere  화면 · 내 Claude · 명령줄에서 찾는 말
 */
export const QUERY_APPROVALS = ['screen', 'everywhere'] as const
export type QueryApproval = (typeof QUERY_APPROVALS)[number]

/** 글 하나를 못 만든 까닭: 읽어 둔 글이 없음 · 글자가 없음 · 모델이 받지 않음 · 계산하다 거듭 멈춤 */
export const EMBEDDING_FAIL_REASONS = ['unreadable', 'empty', 'rejected', 'stuck'] as const
export type EmbeddingFailReason = (typeof EMBEDDING_FAIL_REASONS)[number]

export const EmbeddingStateResponse = z.object({
  provider: z.enum(EMBEDDING_PROVIDERS),
  model: z.string().nullable(),
  /** API 키 연결의 주소 */
  baseUrl: z.string().nullable(),
  /** API 키가 이 PC에 저장돼 있는가(값은 내주지 않습니다) */
  hasKey: z.boolean(),
  /** 글이 이 PC 밖으로 나가는 연결인가 */
  external: z.boolean(),
  /** 밖으로 나가는 연결이면: 지금 대상을 사용자가 승인했는가 */
  approved: z.boolean(),
  /** 그 승인에 든 찾는 말의 범위. 승인하지 않았거나 밖으로 나가는 연결이 아니면 null. screen 이면 다시 승인하는 단추를 둡니다 */
  queryApproval: z.enum(QUERY_APPROVALS).nullable(),
  /** 글이 가는 곳(화면에 보일 이름). 끔이면 null */
  destination: z.string().nullable(),
  /** 지금 고른 곳에서 계산할 수 있는가 */
  ready: z.boolean(),
  /** 뜻으로 찾기를 켜 두었는가. 찾기 화면은 ready 가 아니라 이것을 봅니다. 안 될 때 낱말로 물러나는 판단은 서버가 합니다 */
  canSearch: z.boolean(),
  /** 이 PC의 프로그램으로 보내지만, 그 프로그램이 다시 밖으로 보내는지는 알 수 없음 */
  relay: z.boolean(),
  /** 사용자가 계산을 잠시 멈춰 둠 */
  paused: z.boolean(),
  blockedBy: z.enum(EMBEDDING_BLOCKS).nullable(),
  /** 무엇을 하면 켜지는지 한 줄 */
  hint: z.string().nullable(),
  ollama: z.object({
    url: z.string(),
    running: z.boolean(),
    models: z.array(
      z.object({
        name: z.string(),
        looksEmbedding: z.boolean(),
        /** 글이 밖으로 나가는 모델이라 고를 수 없음 */
        cloud: z.boolean(),
        /** 받아 둔 크기. 알 수 없으면 null */
        bytes: count.nullable(),
        /** 고를 때 도움이 되는 것. 모르는 모델이면 null */
        help: z.object({ korean: z.enum(['good', 'fair', 'unknown']) }).nullable(),
      }),
    ),
  }),
  /** 시험용 가짜 임베딩을 고를 수 있는가(환경 변수 RAGDB_EMBEDDER=fake 로 띄웠을 때만) */
  fakeAvailable: z.boolean(),
  /** 늘 작업 공간 전체의 셈. 세지 못했으면 null(0 이 아닙니다) */
  progress: z
    .object({
      /** 벡터를 만들 글(같은 내용은 한 번만 셉니다) = embeddedDocs + pendingDocs + failedDocs */
      targetDocs: count,
      embeddedDocs: count,
      pendingDocs: count,
      /** 못 만든 글(GET …/failures) */
      failedDocs: count,
      /** 아주 길어 앞부분만 만든 글 */
      truncatedDocs: count,
      /** 몇 대목이 빠진 글 */
      skippedDocs: count,
      /** 다시 계산하면 더 잘 찾을 글(POST …/refresh) */
      improvableDocs: count,
      chunks: count,
      /** 계산 작업이 지금 돌고 있는가. 다시 해 볼 때를 기다리는 중이면 false 이고 retryAt 이 있습니다 */
      running: z.boolean(),
      /** 못 만든 글을 뺀 것 가운데 만든 것 */
      percent: z.number().int().min(0).max(100),
      /** 저절로 다시 해 볼 시각 */
      retryAt: z.string().nullable(),
      /** 남은 시간의 어림. 아직 어림할 수 없으면 null */
      etaSeconds: count.nullable(),
    })
    .nullable(),
  /** 모두 만들었을 때의 어림. 세지 못했으면 null */
  estimate: z.object({ docs: count, chunks: count, bytes: count }).nullable(),
  /** 모델을 바꾸는 중(새 벡터가 다 되기 전). 아니면 null */
  switching: z
    .object({
      fromModel: z.string(),
      /** 그동안 무엇으로 찾는가: 앞의 모델 · 새 모델로 만들어진 만큼 */
      searchingWith: z.enum(['old', 'new']),
      canGoBack: z.boolean(),
    })
    .nullable(),
  lastError: z.object({ code: z.enum(EMBED_ERROR_CODES), message: z.string(), at: z.string() }).nullable(),
  /** vectors.db 의 크기(빈자리는 뺀 것) */
  vectorBytes: count,
})
export type EmbeddingStateResponse = z.infer<typeof EmbeddingStateResponse>

export const EmbeddingConfigBody = z
  .object({
    provider: z.enum(EMBEDDING_PROVIDERS),
    model: z.string().trim().min(1).max(200).optional(),
    /** provider 가 openai 일 때의 주소. 주지 않으면 https://api.openai.com/v1 */
    baseUrl: z.string().trim().min(1).max(500).optional(),
    /** 주면 이 PC의 파일에 저장합니다. 주지 않으면 저장해 둔 키를 쓰되, 주소의 호스트가 달라졌으면 그 키를 지웁니다 */
    apiKey: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
export type EmbeddingConfigBody = z.infer<typeof EmbeddingConfigBody>

/** queries 를 주지 않으면 화면에서 찾는 말까지입니다. everywhere 는 '화면 · 내 Claude · 명령줄에서 찾는 말'이 나간다고 밝힌 뒤에만 보냅니다 */
export const EmbeddingApproveBody = z.object({ queries: z.enum(QUERY_APPROVALS).default('screen') }).strict()
export type EmbeddingApproveBody = z.infer<typeof EmbeddingApproveBody>

export const EmbeddingApprovalResponse = z.object({
  /** 승인이 필요한 연결인가(이 PC 안에서 도는 연결이면 false) */
  needed: z.boolean(),
  approved: z.boolean(),
  /** EmbeddingStateResponse 의 것과 같습니다 */
  queryApproval: z.enum(QUERY_APPROVALS).nullable(),
  destination: z.string().nullable(),
  model: z.string().nullable(),
  /** 나갈 글 */
  docs: count,
  chars: count,
  chunksEstimate: count,
  /** 나가지 않는 것 */
  leftOut: z.array(z.object({ label: z.string(), count })),
  /** 나갈 글의 본보기(첫 조각) */
  sample: z.object({ title: z.string(), text: z.string() }).nullable(),
})
export type EmbeddingApprovalResponse = z.infer<typeof EmbeddingApprovalResponse>

export const EmbeddingSyncResponse = z.object({ started: z.boolean(), pendingDocs: count })
export type EmbeddingSyncResponse = z.infer<typeof EmbeddingSyncResponse>

export const EmbeddingClearResponse = z.object({ removedDocs: count })
export type EmbeddingClearResponse = z.infer<typeof EmbeddingClearResponse>

/** pause · resume · retry · refresh 의 본문. 답은 모두 EmbeddingStateResponse */
export const EmbeddingActionBody = z.object({}).strict()

export const EmbeddingFailuresQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()
export type EmbeddingFailuresQuery = z.infer<typeof EmbeddingFailuresQuery>

export const EmbeddingFailuresResponse = z.object({
  /** 작업 공간 전체에서 못 만든 글의 수(progress.failedDocs 와 같은 셈) */
  total: count,
  limit: z.number().int().positive(),
  offset: count,
  /** 글 하나가 한 줄. 본문을 볼 수 있는 자료만 나옵니다 */
  rows: z.array(
    z.object({
      itemId: z.string(),
      sourceId: z.string(),
      title: z.string(),
      path: z.string(),
      kind: z.string(),
      /** 같은 내용의 다른 자료 수 */
      copies: count,
      reason: z.enum(EMBEDDING_FAIL_REASONS),
      code: z.enum(EMBED_ERROR_CODES).nullable(),
      at: z.string(),
      /** 저절로 다시 해 볼 시각. 저절로 하지 않으면 null */
      retryAt: z.string().nullable(),
    }),
  ),
})
export type EmbeddingFailuresResponse = z.infer<typeof EmbeddingFailuresResponse>

// ───────────────────────────── 찾기 ─────────────────────────────

export const SEMANTIC_MODES = ['meaning', 'hybrid'] as const
export type SemanticMode = (typeof SEMANTIC_MODES)[number]

export const SemanticSearchQuery = z
  .object({
    q: z.string().trim().min(1).max(200),
    mode: z.enum(SEMANTIC_MODES).default('hybrid'),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()

const Snippet = z.object({
  text: z.string(),
  matches: z.array(z.tuple([count, count])),
  start: count,
  line: z.number().int().positive(),
})

export const SemanticSearchRow = z.object({
  itemId: z.string(),
  revisionId: z.string(),
  sourceId: z.string(),
  title: z.string(),
  path: z.string(),
  kind: z.string(),
  /** 순위를 정한 값(섞어서: 두 순위를 합친 값, 뜻: 가까운 정도) */
  score: z.number(),
  snippets: z.array(Snippet),
  /** 무엇으로 맞았나 — 근거 */
  matched: z.array(z.enum(['words', 'meaning'])),
  /** 뜻이 가까운 정도(0~1). 뜻으로 맞지 않았으면 null */
  similarity: z.number().nullable(),
  /** 낱말 순위 · 뜻 순위(1부터). 없으면 null */
  wordRank: z.number().int().positive().nullable(),
  meaningRank: z.number().int().positive().nullable(),
  /** 같은 내용의 다른 자료 수(이 줄에 합쳤습니다) */
  copies: count,
})
export type SemanticSearchRow = z.infer<typeof SemanticSearchRow>

export const SemanticSearchResponse = z.object({
  q: z.string(),
  /** 부른 방식. 실제로 쓴 것은 used 에 있습니다 */
  mode: z.enum(SEMANTIC_MODES),
  /** 찾는 말을 계산한 모델. 뜻을 쓰지 못했으면 null */
  model: z.string().nullable(),
  used: z.array(z.enum(['words', 'meaning'])),
  /** 뜻으로 찾지 못한 까닭. 이때 rows 는 낱말로 찾은 것입니다 */
  fallback: z.enum(FALLBACK_REASONS).nullable(),
  /** 부른 범위의 글 total 개 가운데 ready 개를 뜻으로 견줌. 뜻으로 견주지 못했으면 null */
  coverage: z.object({ ready: count, total: count, failed: count }).nullable(),
  total: count,
  limit: z.number().int().positive(),
  offset: count,
  rows: z.array(SemanticSearchRow),
  /** 부른 범위에서 아직 벡터를 만들지 않은 글의 수(coverage 의 total − ready − failed). coverage 가 null 이면 0 */
  pendingDocs: count,
})
export type SemanticSearchResponse = z.infer<typeof SemanticSearchResponse>

// ───────────────────────────── 비슷한 자료 · 거의 같은 문서 ─────────────────────────────

const ItemRef = z.object({
  itemId: z.string(),
  sourceId: z.string(),
  title: z.string(),
  path: z.string(),
  kind: z.string(),
})

/** ready: 결과 있음(빈 목록 포함) · off: 임베딩이 꺼져 있음 · not-embedded: 이 자료의 벡터를 만들 차례를 기다림 · no-text: 글이 없거나, 못 만든 글이거나, 본문을 내보일 수 없는 자료 */
export const SIMILAR_STATES = ['ready', 'off', 'not-embedded', 'no-text'] as const

export const SimilarItemsResponse = z.object({
  state: z.enum(SIMILAR_STATES),
  model: z.string().nullable(),
  rows: z.array(ItemRef.extend({ similarity: z.number(), decidedBy: z.literal('embedding') })),
  /** 내용이 완전히 같은 다른 자료의 수(목록에는 넣지 않습니다 — 중복 화면에 있습니다) */
  identical: count,
})
export type SimilarItemsResponse = z.infer<typeof SimilarItemsResponse>

export const NearDuplicatesQuery = z.object({ threshold: z.coerce.number().min(0.5).max(0.999).default(0.9) }).strict()

export const NearDuplicateGroup = z.object({
  id: z.string(),
  /** 묶음 안에서 가장 먼 쌍과 가장 가까운 쌍의 가까운 정도(0~1) */
  similarity: z.object({ min: z.number(), max: z.number() }),
  confidence: z.enum(['high', 'medium', 'low']),
  /** 정한 주체. embedding 은 벡터 계산, text 는 글의 겹침(v1/embedding-more.ts 의 near-text). LLM 판정이 얹히면 'llm' */
  decidedBy: z.enum(['embedding', 'text', 'llm', 'person']),
  evidence: z.string(),
  members: z.array(ItemRef.extend({ chars: count })),
})
export type NearDuplicateGroup = z.infer<typeof NearDuplicateGroup>

export const NearDuplicatesResponse = z.object({
  state: z.enum(['ready', 'off']),
  model: z.string().nullable(),
  threshold: z.number(),
  /** 견준 글의 수 */
  docs: count,
  /** 가까운 쌍의 후보가 너무 많아 멈췄으면 true(기준을 올리면 줄어듭니다) */
  capped: z.boolean(),
  pendingDocs: count,
  groups: z.array(NearDuplicateGroup),
})
export type NearDuplicatesResponse = z.infer<typeof NearDuplicatesResponse>
