/**
 * /api/v1 — 서버가 먼저 정하는 요청. 여기의 zod 스키마가 원본입니다.
 *
 *   POST /api/v1/sources               수집 경로 추가(폴더 경로, 또는 파일 하나의 경로)
 *   POST /api/v1/sources/:id/preview   범위 미리보기(훑기만)
 *   POST /api/v1/sources/:id/receive   받기 시작
 *   GET  /api/v1/search?q=             본문 낱말 검색
 *   GET  /api/v1/status                돌고 있는 작업, 읽기 처리기, 임베딩·LLM 상태
 *
 * 단계 이름은 화면의 것을 빌렸습니다(던져 넣기의 scanning·receiving·reading·done).
 */
import { z } from 'zod'
import { ENTRY_OUTCOMES, SCAN_MODES, SOURCE_KIND_CHOICES, STORAGE_CHOICES } from '../ingest-terms.ts'

const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}[0-9a-z_]+$`), `${prefix} 로 시작하는 ID 여야 합니다`)

export const SourceIdParam = z.object({ id: idOf('src_') }).strict()

// ───────────────────────────── POST /api/v1/sources ─────────────────────────────

export const CreateSourceBody = z
  .object({
    /**
     * 이 PC 의 절대 경로. 폴더면 그 폴더가 수집 경로가 됩니다.
     * 파일이면 '부모 폴더 수집 경로 + 그 파일만의 범위'로 받습니다(응답의 scope 에 그 파일의 상대 경로).
     */
    path: z.string().min(1).max(4096),
    /** 화면에 보일 이름. 주지 않으면 폴더 이름 */
    name: z.string().trim().min(1).max(200).optional(),
    /** 수집 경로의 종류. 기본 auto(뿌리에 .git 이 있으면 git, 아니면 folder). 동기화 폴더는 sync 로 알립니다 */
    kind: z.enum(SOURCE_KIND_CHOICES).optional(),
    /** 보관 방식의 기본값을 바꿉니다. 주지 않으면 종류에 따른 기본값(folder 는 copy, git·sync 는 reference) */
    storage: z.enum(STORAGE_CHOICES).optional(),
  })
  .strict()
export type CreateSourceBody = z.infer<typeof CreateSourceBody>

export const CreateSourceResponse = z.object({
  sourceId: idOf('src_'),
  /** false 면 같은 뿌리 경로의 수집 경로가 이미 있어 그것을 돌려준 것 */
  created: z.boolean(),
  name: z.string(),
  /** 보여 줄 뿌리 경로(원래 모양) */
  location: z.string(),
  /** 화면의 SourceKind('folder' | 'code' | 'drive' …)와 SourceMethod */
  kind: z.string(),
  method: z.string(),
  /** 이 수집 경로의 보관 방식 기본값(StorageMode) */
  storage: z.enum(['copied', 'referenced']),
  /** 훑기 방식의 예상. 뿌리가 git 저장소면 'git' */
  scanMode: z.enum(SCAN_MODES),
  /** 받은 경로가 파일이었으면 그 파일의 상대 경로(이 값을 preview·receive 의 scope 로 넘깁니다). 폴더면 null */
  scope: z.string().nullable(),
})
export type CreateSourceResponse = z.infer<typeof CreateSourceResponse>

// ───────────────────────────── POST /api/v1/sources/:id/preview ─────────────────────────────

/** 수집 경로 안의 범위(상대 경로, 구분자 /). 폴더나 파일 하나. 주지 않으면 수집 경로 전체 */
const ScopePath = z.string().min(1).max(4096)

export const PreviewSourceBody = z
  .object({
    storage: z.enum(STORAGE_CHOICES).optional(),
    scope: ScopePath.optional(),
  })
  .strict()
export type PreviewSourceBody = z.infer<typeof PreviewSourceBody>

export const ReasonCount = z.object({
  /** 사유(ExcludeReason 또는 NotReceivedReason) */
  key: z.string(),
  label: z.string(),
  count: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative().nullable(),
})

export const PreviewSourceResponse = z.object({
  sourceId: idOf('src_'),
  scanMode: z.enum(SCAN_MODES),
  /** 이 범위에서 찾은 git 저장소 수 */
  repos: z.number().int().nonnegative(),
  /** 그 자리에 있는 전체 */
  total: z.object({ count: z.number().int().nonnegative(), bytes: z.number().int().nonnegative() }),
  /** 받을 것 */
  receive: z.object({ count: z.number().int().nonnegative(), bytes: z.number().int().nonnegative() }),
  /** 빼는 것(제외 + 받지 않음)의 사유별 건수 */
  skipped: z.array(ReasonCount),
  /** 받으면 보관소가 늘어나는 용량(복사할 것의 합) */
  extraBytes: z.number().int().nonnegative(),
})
export type PreviewSourceResponse = z.infer<typeof PreviewSourceResponse>

// ───────────────────────────── POST /api/v1/sources/:id/receive ─────────────────────────────

export const ReceiveSourceBody = z
  .object({
    /** 이 묶음의 보관 방식. 주지 않으면 수집 경로의 기본값(복사 방식에서도 상한을 넘는 파일은 위치만 기억) */
    storage: z.enum(STORAGE_CHOICES).optional(),
    /** 범위. '이번 훑기에 안 나온 자료는 사라짐' 판정은 이 범위 안에서만 합니다 */
    scope: ScopePath.optional(),
    /** true 면 크기와 고친 시각이 같아도 해시를 다시 계산 */
    rehash: z.boolean().optional(),
  })
  .strict()
export type ReceiveSourceBody = z.infer<typeof ReceiveSourceBody>

export const IngestStage = z.enum(['scanning', 'receiving', 'reading', 'done'])
export type IngestStage = z.infer<typeof IngestStage>

export const ReceiveSourceResponse = z.object({
  sourceId: idOf('src_'),
  batchId: idOf('bat_'),
  /** 화면의 '묶음 #31' */
  batchNo: z.number().int().positive(),
  stage: IngestStage,
})
export type ReceiveSourceResponse = z.infer<typeof ReceiveSourceResponse>

// ───────────────────────────── GET /api/v1/search ─────────────────────────────

export const SearchQuery = z
  .object({
    q: z.string().trim().min(1).max(200),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()
export type SearchQuery = z.infer<typeof SearchQuery>

export const SearchSnippet = z.object({
  /** 원문 발췌(읽어 낸 글의 일부) */
  text: z.string(),
  /** 발췌 안에서 맞은 자리 [시작, 끝) — text 의 글자 위치 */
  matches: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])),
  /** 읽어 낸 글 전체에서 이 발췌가 시작하는 글자 위치(0부터, UTF-16 단위) */
  start: z.number().int().nonnegative(),
  /** 발췌가 시작하는 줄 번호(1부터) */
  line: z.number().int().positive(),
})

export const SearchRow = z.object({
  itemId: idOf('itm_'),
  revisionId: idOf('rev_'),
  sourceId: idOf('src_'),
  title: z.string(),
  /** 수집 경로 안에서의 길(원래 모양) */
  path: z.string(),
  /** 자료 종류(ItemKind). 예: 'document/pdf' */
  kind: z.string(),
  score: z.number(),
  /** 맞은 곳. 제목·경로만 맞았으면 비어 있을 수 있습니다. '비밀 의심' 자료는 결과에 나오지 않습니다 */
  snippets: z.array(SearchSnippet),
})

export const SearchResponse = z.object({
  q: z.string(),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  rows: z.array(SearchRow),
})
export type SearchResponse = z.infer<typeof SearchResponse>

// ───────────────────────────── GET /api/v1/status ─────────────────────────────

const StepCount = z.object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative() })

export const StatusResponse = z.object({
  /** 돌고 있는 묶음. 없으면 빈 배열 */
  batches: z.array(
    z.object({
      batchId: idOf('bat_'),
      batchNo: z.number().int().positive(),
      sourceId: idOf('src_'),
      stage: IngestStage,
      /** batch_entry 를 센 값 */
      entries: z.record(z.enum(ENTRY_OUTCOMES), z.number().int().nonnegative()),
      /**
       * 대기열을 센 값. total·done 은 진행으로 쓰지 않습니다(묶음 닫기 작업이 되풀이해 들어가 둘 다 불어납니다).
       * active 는 기다리거나 돌고 있는 작업 수(queued + leased)입니다. 0 이면 이 묶음은 멈춰 있습니다.
       */
      jobs: z.object({
        total: z.number().int().nonnegative(),
        done: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
        blocked: z.number().int().nonnegative(),
        active: z.number().int().nonnegative(),
      }),
      /**
       * 지금 걸음의 진행. 받는 중: 판정이 끝난 줄 / 훑은 줄. 읽는 중: 읽기 결과가 난 자료 / 이 묶음이 새로 들여온 자료.
       * 훑는 중이거나 셀 것이 없으면 total 0
       */
      progress: z.object({ done: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
      /** 묶음의 이름표(넣은 위치의 이름) — 어느 화면에서나 보이는 진행 표시가 씁니다 */
      label: z.string(),
      /**
       * 걸음별 진행: 받기(판정이 끝난 줄 / 훑은 줄) · 읽기(읽기 결과가 난 자료 / 새로 들여온 자료) ·
       * 색인(색인 줄이 생긴 자료 / 색인할 자료와 아직 읽지 않은 자료). 뒤 걸음의 total 은 앞 걸음이 나아가며 바뀝니다.
       */
      steps: z.object({ receive: StepCount, read: StepCount, index: StepCount }),
      /** 세 걸음을 합친 진행(0~99). 아직 받지 않은 줄은 읽기·색인도 남은 것으로 칩니다 */
      percent: z.number().int().min(0).max(100),
    }),
  ),
  /** 읽기 처리기와 판 */
  extractors: z.array(
    z.object({ name: z.string(), version: z.string(), formats: z.array(z.string()), grade: z.enum(['none', 'local', 'llm']) }),
  ),
  /** 임베딩. 지금은 'none' */
  embedding: z.object({ state: z.enum(['none', 'ready']), model: z.string().nullable() }),
  /** LLM 연결. 지금은 'off' */
  llm: z.object({ state: z.enum(['off', 'on']) }),
  /** 구현되지 않아 '막힘'을 내는 부품 이름 */
  blockedParts: z.array(z.string()),
  /** 가장 최근에 끝난 묶음. 두 번 묻는 사이에 시작해서 끝난 받기도 이 값이 바뀐 것으로 압니다 */
  lastFinished: z.object({ batchId: idOf('bat_'), finishedAt: z.string() }).nullable(),
})
export type StatusResponse = z.infer<typeof StatusResponse>

export * from './retract.ts'

/** 실패 응답 본문 */
export const ErrorResponse = z.object({ message: z.string() })
export type ErrorResponse = z.infer<typeof ErrorResponse>

// 자료 카드·중복·계보·기능 등급 등록부(/api/v1/library, /api/v1/features)
export * from './library.ts'

// 격리 구역(/api/v1/quarantine)
export * from './quarantine.ts'

// 저장소 목록, 자료에 딸린 것(/api/v1/repos, /api/v1/items/:id/extras)
export * from './repos.ts'

// .md 색인 써 내기, 데이터세트(/api/v1/index-export, /api/v1/datasets)
export * from './datasets.ts'

// 잠금, 내 Claude 에 붙이기(MCP), 전송 기록(/api/v1/lock, /api/v1/mcp/setup, /api/v1/egress)
export * from './egress.ts'

// LLM 연결과 보강(/api/v1/llm)
export * from './llm.ts'

// 분류: 카테고리, 프로젝트, 질문함(/api/v1/categories, /api/v1/classify, /api/v1/projects)
export * from './classify.ts'

// 프로젝트 공간: 한눈에 · 저장소 · 내 Claude 에 붙이기(/api/v1/projects/:id/overview · repos · connect)
export * from './projects.ts'

// 프로젝트의 형식과 문서 갈래(/api/v1/projects/:id/docs · space)
export * from './project-docs.ts'
export * from './project-folder.ts'

// ───────────────────────────── 시작하기: 받지 않은 저장소를 묶으면서 받기 ─────────────────────────────
export * from './starter.ts'

// 오래된 문서와 어긋남 찾기(/api/v1/drift)
export * from './drift.ts'

// 받은 메일(/api/v1/mail)
export * from './mail.ts'

// 임베딩 — 뜻으로 찾기 · 비슷한 자료 · 거의 같은 문서(/api/v1/embedding, /api/v1/search/semantic)
export * from './embedding.ts'

// 준비 n/m · 글이 거의 같은 문서 · 가까운 자료로 짐작한 자리와 갈래(/api/v1/embedding/coverage, /api/v1/near-text, …/near)
export * from './embedding-more.ts'

// 넣을 곳 찾기 · 살펴보기 · 가려 받기(/api/v1/places, /api/v1/fs/dirs, /api/v1/surveys)
export * from './survey.ts'

// 디스크 정리 — 찾아 보여 주고, 고른 것만 비우기(/api/v1/disk)
export * from './disk.ts'
