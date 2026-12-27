/**
 * /api/v1/* — 서버가 먼저 정하는 요청. 입력과 응답의 원본은 @ragdb/contract 의 v1 zod 스키마입니다.
 *
 *   POST /api/v1/sources               수집 경로 추가(폴더 경로, 또는 파일 하나의 경로)
 *   POST /api/v1/sources/:id/preview   범위 미리보기(훑기만, 장부에 적지 않음)
 *   POST /api/v1/sources/:id/receive   받기 시작(훑은 뒤 받기 작업을 대기열에 넣고 일꾼을 띄움)
 *   GET  /api/v1/search?q=             본문 낱말 검색
 *   GET  /api/v1/status                돌고 있는 작업, 읽기 처리기, 임베딩·LLM 상태
 *
 * 수집·대기열·검색·읽기는 직접 하지 않고 포트(Services)를 부릅니다. 포트가 '막힘'을 내면 409 입니다.
 * 받은 값은 스키마로 검사하고(틀리면 400), 내보내는 값도 스키마로 한 번 더 확인합니다.
 *
 * 화면(브라우저)에서 오는 요청에만 거는 것 — 명령줄 ingest 의 동작은 바꾸지 않습니다:
 *   - 네트워크 위치(\\서버\공유)는 등록하지 않습니다(400). 요청 하나로 서버가 다른 컴퓨터에 접속을 시도하게 되는 길이라서입니다.
 *   - 경로로 쓸 수 없는 글자가 든 값(NUL, Windows 에서 드라이브 글자 뒤의 ':')은 등록하지 않습니다(400). 파일 시스템까지 가면 500 이나 엉뚱한 '권한 없음'이 됩니다.
 *   - 같은 수집 경로를 실제로 받고 있는 동안 또 받기를 부르면 새 묶음을 만들지 않습니다(409).
 */
import { isAbsolute } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { ENTRY_OUTCOMES, entryReasonLabel, v1, type ItemId, type ScanMode, type SourceId } from '@ragdb/contract'
import { RagdbError, type IngestOptions, type Scope } from '@ragdb/core'
import type { BatchSteps, RunningBatch } from '@ragdb/queries'
import { hasLlmKey } from '../../llm/service.ts'
import { startWorkers } from '../../main.ts'
import { startBatch } from '../../pipeline.ts'
import { createSlowMemo } from '../slow-memo.ts'
import { checkOutput, notFound, parseInput, scopeOf, unwrap, type RouteContext } from '../context.ts'

/** 장부의 묶음 상태 → v1 의 단계 이름(화면의 던져 넣기 단계) */
function stageOf(status: RunningBatch['status']): v1.IngestStage {
  if (status === 'scanning') return 'scanning'
  if (status === 'receiving') return 'receiving'
  if (status === 'done' || status === 'reverted') return 'done'
  // 이 응답은 분류 걸음을 따로 보이지 않습니다. 읽기 뒤의 단계는 모두 '읽는 중'으로 보입니다.
  return 'reading'
}

/**
 * 네트워크 위치로 보이는 경로인지(Windows): \\서버\공유, //서버/공유, 그리고 \\?\ · \\.\ 로 시작하는 장치 경로.
 * Node 의 isAbsolute 는 이런 값을 절대 경로로 보고, 그 뒤의 stat 이 그 서버로 접속을 시도합니다.
 * 다른 운영체제에서는 // 로 시작해도 이 PC 의 경로이므로 보지 않습니다.
 */
export function isNetworkPath(path: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && /^[\\/]{2}/.test(path)
}

/**
 * 경로로 쓸 수 없는 글자가 들었으면 그 까닭을, 아니면 null 을 돌려줍니다.
 *   - NUL 글자: Node 가 ERR_INVALID_ARG_VALUE 를 던져 500 이 됩니다.
 *   - Windows 에서 드라이브 글자 뒤가 아닌 자리의 ':' — 파일 이름에 쓸 수 없고, '파일::$DATA' 같은 대체 데이터 스트림 꼴은
 *     stat 이 '권한 없음'으로 실패해 맞지 않는 문장이 나갑니다. 다른 운영체제에서는 ':' 이 이름에 들 수 있어 보지 않습니다.
 */
export function badPathReason(path: string, platform: NodeJS.Platform = process.platform): string | null {
  if (path.includes('\0')) return '경로에 쓸 수 없는 글자(NUL)가 있습니다'
  if (platform === 'win32' && path.slice(/^[A-Za-z]:/.test(path) ? 2 : 0).includes(':')) return "경로에 쓸 수 없는 글자(':')가 있습니다"
  return null
}

const NO_STEP = { done: 0, total: 0 }

function stepsOf(steps: BatchSteps | undefined): v1.StatusResponse['batches'][number]['steps'] {
  return steps === undefined ? { receive: NO_STEP, read: NO_STEP, index: NO_STEP } : { receive: steps.receive, read: steps.read, index: steps.index }
}

function ingestOptionsOf(body: { storage?: IngestOptions['storage']; scope?: string; rehash?: boolean }): IngestOptions {
  const options: IngestOptions = {}
  if (body.storage !== undefined) options.storage = body.storage
  if (body.scope !== undefined) options.scopePath = body.scope
  if (body.rehash !== undefined) options.rehash = body.rehash
  return options
}

/** '받는 중' 검사 — 받기 요청과 살펴보기의 받기(survey.ts)가 같은 것을 씁니다 */
export interface ReceiveGuard {
  receiving: Set<SourceId>
  movingBatchNoOf(scope: Scope, sourceId: SourceId): Promise<number | null>
}

const receiveGuards = new WeakMap<RouteContext, ReceiveGuard>()

/** 요청 문맥 하나에 '받는 중' 검사 하나(같은 Set 을 나눠 씁니다) */
export function receiveGuardOf(ctx: RouteContext): ReceiveGuard {
  const known = receiveGuards.get(ctx)
  if (known !== undefined) return known
  const { services, queries } = ctx

  /** 이 프로세스가 지금 받기 요청을 처리하고 있는(훑는 중인) 수집 경로. 같은 순간의 두 요청이 둘 다 묶음을 만드는 틈을 막습니다 */
  const receiving = new Set<SourceId>()

  /**
   * 이 수집 경로에 '움직이는' 묶음이 있으면 그 묶음 번호를 돌려줍니다: 끝나지 않았고, 기다리거나 돌고 있는 작업이 있는 묶음.
   * 끝나지 않았지만 멈춰 있는 묶음(막힌·실패한 작업만 남음, 훑다가 죽음)은 세지 않습니다 — 그런 묶음 하나 때문에
   * 그 수집 경로를 영영 다시 받을 수 없게 되면 안 됩니다. 대기열을 읽지 못하면 '작업 없음'으로 봅니다(뒤의 startBatch 가 409 를 냅니다).
   */
  async function movingBatchNoOf(scope: Scope, sourceId: SourceId): Promise<number | null> {
    for (const batch of await queries.runningBatches(scope)) {
      if (batch.sourceId !== sourceId) continue
      const progress = await services.jobs.queue.progress(scope, batch.batchId)
      if (progress.status === 'ok' && progress.value.queued + progress.value.leased > 0) return batch.batchNo
    }
    return null
  }

  const guard: ReceiveGuard = { receiving, movingBatchNoOf }
  receiveGuards.set(ctx, guard)
  return guard
}

export async function registerV1Routes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services, queries } = ctx
  const { receiving, movingBatchNoOf } = receiveGuardOf(ctx)

  /** 주소의 :id 를 검사하고(모양이 틀리면 400) 수집 경로가 있는지 봅니다(없으면 404) */
  async function sourceIdOf(scope: Scope, params: unknown): Promise<SourceId> {
    const { id } = parseInput(v1.SourceIdParam, params, '수집 경로 ID')
    if (!(await queries.sourceExists(scope, id))) throw notFound(`수집 경로를 찾지 못했습니다: ${id}`)
    return id as SourceId
  }

  // ───────────────────────────── 수집 경로 추가 ─────────────────────────────

  app.post('/api/v1/sources', async (request): Promise<v1.CreateSourceResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.CreateSourceBody, request.body ?? {}, '요청 본문')
    if (!isAbsolute(body.path)) throw new RagdbError('invalid_input', '요청 본문의 값이 올바르지 않습니다: path 는 이 PC 의 절대 경로여야 합니다')
    // 응답에 NUL 글자를 그대로 싣지 않으려고 값은 되적지 않습니다.
    // 네트워크 위치(\\?\X:\… 포함)는 아래에서 그 까닭으로 거절합니다. NUL 이 든 값만 여기서 먼저 거절합니다.
    const bad = isNetworkPath(body.path) && !body.path.includes('\0') ? null : badPathReason(body.path)
    if (bad !== null) throw new RagdbError('invalid_input', `요청 본문의 값이 올바르지 않습니다: ${bad}`)
    // 수집 포트를 부르기 전에 봅니다(포트의 stat 이 그 서버로 접속을 시도하기 전에).
    if (isNetworkPath(body.path)) throw new RagdbError('invalid_input', `요청 본문의 값이 올바르지 않습니다: 네트워크 위치는 아직 받지 않습니다: ${body.path}`)
    const registered = unwrap(
      await services.ingest.registerSource(scope, {
        path: body.path,
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.kind === undefined ? {} : { kind: body.kind }),
        ...(body.storage === undefined ? {} : { storage: body.storage }),
      }),
    )
    // 훑기 방식의 예상: 저장소로 등록된 경로는 git 목록, 그 밖은 폴더 걷기(안에서 저장소를 만나면 실제 훑기는 mixed 가 될 수 있습니다)
    const scanMode: ScanMode = registered.kind === 'code' ? 'git' : 'walk'
    return checkOutput(v1.CreateSourceResponse, {
      sourceId: registered.sourceId,
      created: registered.created,
      name: registered.name,
      location: registered.rootPath,
      kind: registered.kind,
      method: registered.method,
      storage: registered.storage,
      scanMode,
      scope: registered.scopePath,
    })
  })

  // ───────────────────────────── 범위 미리보기 ─────────────────────────────

  app.post('/api/v1/sources/:id/preview', async (request): Promise<v1.PreviewSourceResponse> => {
    const scope = await scopeOf(ctx, request)
    const sourceId = await sourceIdOf(scope, request.params)
    const body = parseInput(v1.PreviewSourceBody, request.body ?? {}, '요청 본문')
    const preview = unwrap(await services.ingest.preview(scope, sourceId, ingestOptionsOf(body)))
    return checkOutput(v1.PreviewSourceResponse, {
      sourceId: preview.sourceId,
      scanMode: preview.scanMode,
      repos: preview.repos,
      total: preview.total,
      receive: preview.receive,
      skipped: preview.skipped.map((line) => ({ key: line.key, label: entryReasonLabel(line.key), count: line.count, bytes: line.bytes })),
      extraBytes: preview.extraBytes,
    })
  })

  // ───────────────────────────── 받기 시작 ─────────────────────────────

  app.post('/api/v1/sources/:id/receive', async (request): Promise<v1.ReceiveSourceResponse> => {
    const scope = await scopeOf(ctx, request)
    const sourceId = await sourceIdOf(scope, request.params)
    const body = parseInput(v1.ReceiveSourceBody, request.body ?? {}, '요청 본문')

    // 같은 수집 경로를 실제로 받고 있는 동안에는 새 묶음을 만들지 않습니다(409).
    // 검사(has)와 넣기(add) 사이에 await 를 두지 않습니다 — 서버는 한 프로세스라 그 사이에 다른 요청이 끼어들지 못합니다.
    if (receiving.has(sourceId)) throw new RagdbError('conflict', '이 수집 경로는 지금 훑는 중입니다. 잠시 뒤에 다시 해 주세요.')
    receiving.add(sourceId)
    try {
      const movingNo = await movingBatchNoOf(scope, sourceId)
      if (movingNo !== null) throw new RagdbError('conflict', `이 수집 경로는 지금 받는 중입니다(묶음 #${movingNo}). 끝난 뒤에 다시 받을 수 있습니다.`)

      // 훑기는 이 요청 안에서 끝냅니다(묶음 번호를 응답에 실어야 합니다). 받기부터는 대기열의 작업이 합니다(pipeline.ts).
      const scanned = unwrap(await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, scope, sourceId, ingestOptionsOf(body)))
      unwrap(await startWorkers(services, scope))
      const stage: v1.IngestStage = scanned.pending > 0 ? 'receiving' : 'reading'
      return checkOutput(v1.ReceiveSourceResponse, { sourceId: scanned.sourceId, batchId: scanned.batchId, batchNo: scanned.batchNo, stage })
    } finally {
      receiving.delete(sourceId)
    }
  })

  // ───────────────────────────── 본문 검색 ─────────────────────────────

  app.get('/api/v1/search', async (request): Promise<v1.SearchResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.SearchQuery, request.query, '검색 조건')
    const found = unwrap(await services.search.search(scope, { q: query.q, limit: query.limit, offset: query.offset }))
    // 자료 종류를 붙이면서, 지금 이 Scope 가 본문을 볼 수 있는 자료인지 장부로 한 번 더 거릅니다.
    const kinds = await queries.bodyVisibleKinds(scope, found.hits.map((hit) => hit.itemId))
    const rows: v1.SearchResponse['rows'] = []
    for (const hit of found.hits) {
      const kind = kinds.get(hit.itemId as ItemId)
      if (kind === undefined) continue
      rows.push({
        itemId: hit.itemId,
        revisionId: hit.revisionId,
        sourceId: hit.sourceId,
        title: hit.title,
        path: hit.path,
        kind,
        score: hit.score,
        snippets: hit.snippets.map((snippet) => ({ text: snippet.text, matches: snippet.matches, start: snippet.start, line: snippet.line })),
      })
    }
    const dropped = found.hits.length - rows.length
    return checkOutput(v1.SearchResponse, {
      q: query.q,
      total: Math.max(rows.length, found.total - dropped),
      limit: query.limit,
      offset: query.offset,
      rows,
    })
  })

  // ───────────────────────────── 상태 ─────────────────────────────

  /** 가장 최근에 끝난 묶음. 두 번 묻는 사이에 시작해서 끝난 받기도 화면이 이 값이 바뀐 것으로 압니다 */
  async function lastFinishedOf(scope: Scope): Promise<{ batchId: string; finishedAt: string } | null> {
    const row = await services.store.db
      .selectFrom('batch')
      .select(['id', 'finished_at'])
      .where('workspace_id', '=', scope.workspaceId)
      .where('finished_at', 'is not', null)
      .orderBy('finished_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst()
    return row === undefined || row.finished_at === null ? null : { batchId: row.id, finishedAt: new Date(row.finished_at).toISOString() }
  }

  // 큰 묶음을 받는 동안에는 세는 데 1초 가까이 걸릴 수 있습니다. 그때만 잠깐 기억합니다(묶음이 끝나면 열쇠가 달라져 다시 셉니다).
  const slowBatches = createSlowMemo<v1.StatusResponse['batches']>({ now: () => performance.now() })

  async function statusBatches(scope: Scope): Promise<v1.StatusResponse['batches']> {
    const running = await queries.runningBatches(scope)
    const batches: v1.StatusResponse['batches'] = []
    const steps = await queries.batchSteps(scope, running.map((batch) => batch.batchId))
    for (const batch of running) {
      // 대기열이 막혀 있어도(부품이 아직 없음) 상태 요청은 답합니다. 그때 작업 수는 0 입니다.
      const progress = await services.jobs.queue.progress(scope, batch.batchId)
      const jobs = progress.status === 'ok' ? progress.value : { total: 0, done: 0, failed: 0, blocked: 0, queued: 0, leased: 0 }
      const entries: Record<(typeof ENTRY_OUTCOMES)[number], number> = {
        pending: batch.entries.pending,
        received: batch.entries.received,
        already_had: batch.entries.alreadyHad,
        excluded: batch.entries.excluded,
        not_received: batch.entries.notReceived,
      }
      batches.push({
        batchId: batch.batchId,
        batchNo: batch.batchNo,
        sourceId: batch.sourceId,
        stage: stageOf(batch.status),
        entries,
        // active = 기다리거나 돌고 있는 작업 수. 0 이면 이 묶음은 멈춰 있습니다(total·done 은 묶음 닫기 작업의 되풀이로 불어나 진행으로 쓰지 못합니다).
        jobs: { total: jobs.total, done: jobs.done, failed: jobs.failed, blocked: jobs.blocked, active: jobs.queued + jobs.leased },
        // 지금 걸음의 진행: 조회가 이미 계산해 둔 값을 그대로 싣습니다(받는 중: 판정이 끝난 줄 / 훑은 줄, 읽는 중: 읽기 결과가 난 자료 / 새로 들여온 자료).
        progress: { done: batch.done, total: batch.total },
        label: batch.label,
        // 걸음별 진행(받기·읽기·색인)과 합친 퍼센트 — 읽기가 끝난 뒤에도 색인이 남았으면 막대가 다 차지 않습니다.
        steps: stepsOf(steps.get(batch.batchId)),
        percent: steps.get(batch.batchId)?.percent ?? 0,
      })
    }
    return batches
  }

  app.get('/api/v1/status', async (request): Promise<v1.StatusResponse> => {
    const scope = await scopeOf(ctx, request)
    const lastFinished = await lastFinishedOf(scope)
    const key = [scope.workspaceId, scope.projectId, scope.memberId, lastFinished?.batchId, lastFinished?.finishedAt].join(' ')
    const batches = await slowBatches(key, () => statusBatches(scope))
    const embedder = services.embedder.info()
    return checkOutput(v1.StatusResponse, {
      batches,
      extractors: services.extractor.list().map((info) => ({ name: info.name, version: info.version, formats: [...info.formats], grade: info.grade })),
      embedding: embedder === null ? { state: 'none', model: null } : { state: 'ready', model: embedder.model },
      // LLM 연결: 사용자가 넣은 API 키가 있으면 켜짐(../../llm/keys.ts)
      llm: { state: hasLlmKey(services.home) ? 'on' : 'off' },
      blockedParts: services.parts.filter((part) => !part.implemented).map((part) => part.name),
      lastFinished,
    })
  })
}
