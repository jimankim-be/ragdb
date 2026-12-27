/**
 * 흩어진 것 찾기와 통째로 잇기의 시간 재기 — 장부에 줄을 많이 넣고 요청 한 번의 시간을 잽니다.
 *
 *     npm run measure:scatter                                   후보 30,000 + 뼈대 저장소 파일 30,000(찾기는 앞의 20,000만 읽음)
 *     npm run measure:scatter -- --candidates 3000 --files 2000 개수를 바꿔서
 *     npm run measure:scatter -- --work <폴더>                  임시 데이터 폴더를 만들 자리(기본은 운영체제 임시 폴더)
 *
 * 하는 일: 임시 데이터 폴더에 장부를 만들고(파일은 만들지 않습니다 — 장부의 줄만), 지어낸 도서관 자료의 이름을 넣은 뒤
 *   GET /api/v1/scattered (뼈대를 직접 줌)  ·  POST /api/v1/projects/:id/items (저장소 하나를 통째로)  ·
 *   GET /api/v1/scattered?projectId=        ·  POST … { unlink, runId }
 * 를 fastify.inject 로 불러 시간을 잽니다. 포트를 열지 않습니다. 끝나면 임시 폴더를 지웁니다.
 * 결과는 한 번 잰 값입니다. 다른 일이 함께 돌면 달라집니다.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { BatchId, ItemId, RepoId, RevisionId, SourceId } from '@ragdb/contract'
import { createNoEmbedder, dataHomeAt, type BlobStore, type Closeable, type Extractor, type Ingest, type JobQueue, type JobRunner, type SearchIndex } from '@ragdb/core'
import { createItemQueries } from '@ragdb/queries'
import { buildApp, type Services } from '@ragdb/server'
import { createLocalAuth } from '@ragdb/store'
import { openTestStore, seededRandom, sha256Hex, type TestStore } from '@ragdb/testkit'
import type { v1 } from '@ragdb/contract'

const { values } = parseArgs({ options: { candidates: { type: 'string', default: '30000' }, files: { type: 'string', default: '30000' }, docs: { type: 'string', default: '2000' }, work: { type: 'string' } } })
const CANDIDATES = Number(values.candidates)
const REPO_FILES = Number(values.files)
const FRAME_DOCS = Number(values.docs)

const random = seededRandom(16)
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T
// 지어낸 낱말(도서관 업무). 단서와 겹치지 않는 것과 겹치는 것을 섞습니다.
const NOUNS = ['열람실', '좌석', '서가', '장서', '점검', '수서', '기증', '상호대차', '반납함', '회원증', '안내문', '행사', '독서회', '전시', '분관', '정산', '예산', '통계', '설문', '교육', '봉사', '시설', '공사', '소독', '주차']
const TAILS = ['현황', '기록', '초고', '정리본', '모음', '점검표', '일람', '회신', '요청', '보고']
const WORDS = ['한도', '연장', '반납예정일', '예약대기', '연체', '회원', '서가', '좌석', '점검', '통계', '예산', '행사', '기증', '분관', '교육', '봉사']

interface Row {
  id: ItemId
  revisionId: RevisionId
  path: string
  repoId: RepoId | null
  sourceId: SourceId
  size: number
  sha: string
  features: string | null
}

async function insertItems(t: TestStore, batchId: BatchId, rows: Row[]): Promise<void> {
  const ws = t.scope.workspaceId
  const at = t.clock.now()
  for (let from = 0; from < rows.length; from += 400) {
    const part = rows.slice(from, from + 400)
    await t.store.write(async (trx) => {
      await trx
        .insertInto('item')
        .values(
          part.map((row) => {
            const fileName = row.path.split('/').pop() as string
            return {
              id: row.id,
              workspace_id: ws,
              source_id: row.sourceId,
              key_kind: 'path' as const,
              item_key: row.path.toLowerCase(),
              display_path: row.path,
              file_name: fileName,
              extension: fileName.split('.').pop() ?? '',
              kind: 'document/text' as never,
              repo_id: row.repoId,
              current_revision_id: row.revisionId,
              owner_member_id: t.scope.memberId,
              visibility: 'private' as const,
              secret_suspect: 0 as const,
              sensitivity_decision: null,
              quarantine_reason: null,
              quarantined_at: null,
              first_batch_id: batchId,
              received_at: at,
              vanished_at: null,
              vanished_batch_id: null,
              deleted_at: null,
              updated_at: at,
            }
          }),
        )
        .execute()
      await trx
        .insertInto('item_revision')
        .values(part.map((row) => ({ id: row.revisionId, workspace_id: ws, item_id: row.id, seq: 1, sha256: row.sha, size_bytes: row.size, mtime_ms: at, storage: 'copied' as const, batch_id: batchId, seen_at: at, git_tracked: null, git_blob_id: null, git_commit: null, git_path: null, origin_abs_path: null, recoverable: 1 as const, secret_findings_json: null })))
        .execute()
      await trx
        .insertInto('project_item')
        .values(part.map((row) => ({ workspace_id: ws, project_id: t.scope.projectId as never, item_id: row.id, status: 'included' as const, link_kind: 'batch' as const, link_ref_id: batchId, linked_by_member_id: t.scope.memberId, linked_at: at, excluded_rule_id: null, excluded_at: null })))
        .execute()
      const withState = part.filter((row) => row.features !== null)
      if (withState.length > 0) {
        await trx
          .insertInto('classify_state')
          .values(withState.map((row) => ({ workspace_id: ws, item_id: row.id, revision_id: row.revisionId, engine_version: '2', status: 'unplaced' as const, aside_kind: null, aside_decision: null, signature: null, candidates_json: '[]', features_json: row.features, classified_at: at })))
          .execute()
      }
    })
  }
}

function servicesOf(t: TestStore): Services {
  return {
    home: t.home,
    store: t.store,
    clock: t.clock,
    ids: t.ids,
    auth: createLocalAuth(t.store),
    blobStore: {} as BlobStore,
    ingest: {} as Ingest,
    jobs: { queue: {} as JobQueue, runner: {} as JobRunner },
    extractor: { list: () => [] } as unknown as Extractor,
    search: {} as SearchIndex & Closeable,
    embedder: createNoEmbedder(),
    queries: createItemQueries({ store: t.store, clock: t.clock }),
    parts: [],
    firstRun: null,
    async close() {},
  }
}

const base = values.work ?? tmpdir()
mkdirSync(base, { recursive: true })
const work = mkdtempSync(join(base, 'ragdb-scatter-'))
const t = await openTestStore({ home: dataHomeAt(join(work, 'home')) })
try {
  console.log(`흩어진 것 찾기 재기: 후보 ${CANDIDATES} · 뼈대 저장소 파일 ${REPO_FILES} · 뼈대 문서 ${FRAME_DOCS} — 임시 폴더 ${work}`)
  const seeded = performance.now()
  const reposSource = (await t.seed.source({ name: '저장소 모음', root_path: 'X:/example/repos' })).id
  const frameSource = (await t.seed.source({ name: '대출개편 문서', root_path: 'X:/example/loan-renewal-docs' })).id
  const inbox = (await t.seed.source({ name: '받은 파일', root_path: 'X:/example/inbox' })).id
  const repo = (await t.seed.repo({ source_id: reposSource, rel_root: 'loan-api', name: 'loan-api', remote_url: 'https://git.library.example/circulation/loan-api.git', branch: 'feature/LOAN-212-limit' })).id
  const batchId = (await t.seed.batch({ source_id: inbox })).id
  let seq = 0
  const next = (path: string, sourceId: SourceId, repoId: RepoId | null, features: string | null = null): Row => {
    seq += 1
    const tail = String(seq).padStart(21, '0')
    return { id: `itm_01kfh${tail}` as ItemId, revisionId: `rev_01kfh${tail}` as RevisionId, path, repoId, sourceId, size: 600 + (seq % 5000), sha: sha256Hex(`measure:${seq}`), features }
  }
  const featuresOf = (): string => JSON.stringify({ title: `${pick(NOUNS)} ${pick(TAILS)}`, words: Array.from({ length: 8 }, () => pick(WORDS)) })

  const rows: Row[] = []
  for (let at = 0; at < REPO_FILES; at += 1) rows.push(next(`loan-api/src/mod${at % 300}/${at % 7 === 0 ? `LOAN-${100 + (at % 900)}-` : ''}file-${at}.ts`, reposSource, repo))
  for (let at = 0; at < FRAME_DOCS; at += 1) rows.push(next(`대출개편/${at % 3 === 0 ? '대출개편_' : ''}${pick(NOUNS)}_${pick(TAILS)}_${at}.md`, frameSource, null, featuresOf()))
  let expectedHits = 0
  for (let at = 0; at < CANDIDATES; at += 1) {
    // 100개에 하나는 저장소 이름, 150개에 하나는 번호 꼴, 200개에 하나는 폴더 이름이 닿습니다. 나머지는 닿지 않는 이름입니다.
    const name = at % 100 === 0 ? `loan-api_${pick(TAILS)}_${at}.md` : at % 150 === 1 ? `LOAN-${at}_${pick(TAILS)}.md` : `${pick(NOUNS)}_${pick(TAILS)}_${at}.md`
    const folder = at % 200 === 2 ? '대출개편/' : `${pick(NOUNS)}함/`
    if (at % 100 === 0 || at % 150 === 1 || at % 200 === 2) expectedHits += 1
    rows.push(next(`${folder}${name}`, inbox, null, at % 2 === 0 ? featuresOf() : null))
  }
  await insertItems(t, batchId, rows)
  console.log(`  장부에 줄 ${rows.length}개를 넣음 — ${((performance.now() - seeded) / 1000).toFixed(1)}초`)

  // 디스크 정리가 이 PC의 실제 드라이브를 내지 않게 합니다(listDrives 덮어쓰기 — 드라이브 없음).
  const app = await buildApp(servicesOf(t), { disk: { listDrives: async () => [] } })
  const timed = async <T>(label: string, run: () => Promise<{ statusCode: number; body: string }>, show: (body: T) => string): Promise<T> => {
    const started = performance.now()
    const response = await run()
    const ms = performance.now() - started
    if (response.statusCode !== 200) throw new Error(`${label}: ${response.statusCode} ${response.body.slice(0, 300)}`)
    const body = JSON.parse(response.body) as T
    console.log(`  ${label}: ${ms.toFixed(0)}ms — ${show(body)}`)
    return body
  }
  const showFound = (body: v1.ScatteredResponse): string => `후보 ${body.scanned.candidates}${body.scanned.truncated ? '(잘림)' : ''} · 걸린 것 ${body.total.items}(확실 ${body.total.sure} · 아마 ${body.total.likely} · 물어봐야 함 ${body.total.ask}) · 묶음 ${body.bundles.length}(숨은 묶음 ${body.hidden.bundles}) · 단서 ${body.clues.length} · 버린 단서 ${body.dropped.length} · 답 ${Math.round(JSON.stringify(body).length / 1024)}KB`
  const frameQuery = new URLSearchParams({ repoIds: repo, sourceIds: frameSource, name: '대출 API 개편' }).toString()
  console.log(`  (이름으로 닿게 만든 후보 ${expectedHits}개)`)
  for (const turn of ['첫 번째', '두 번째', '세 번째']) await timed<v1.ScatteredResponse>(`GET /api/v1/scattered (뼈대를 줌, ${turn})`, () => app.inject({ method: 'GET', url: `/api/v1/scattered?${frameQuery}` }), showFound)
  const found = await timed<v1.ScatteredResponse>('GET /api/v1/scattered (한 번 더)', () => app.inject({ method: 'GET', url: `/api/v1/scattered?${frameQuery}` }), showFound)
  const firstBundle = found.bundles[0]
  if (firstBundle !== undefined) await timed<v1.ScatteredItemsResponse>('GET /api/v1/scattered/items (묶음 하나)', () => app.inject({ method: 'GET', url: `/api/v1/scattered/items?${frameQuery}&bundle=${firstBundle.key}` }), (body) => `줄 ${body.rows.length}`)

  const json = { 'content-type': 'application/json' }
  const project = JSON.parse((await app.inject({ method: 'POST', url: '/api/v1/projects', headers: json, payload: JSON.stringify({ name: '대출 API 개편' }) })).body) as v1.ProjectRow
  const post = (body: unknown) => () => app.inject({ method: 'POST', url: `/api/v1/projects/${project.id}/items`, headers: json, payload: JSON.stringify(body) })
  const showLink = (body: v1.ProjectItemsResponse): string => `고른 것 ${body.matched} · 바뀐 것 ${body.changed}`
  await timed<v1.ProjectItemsResponse>(`POST …/items { link, repoId } (저장소 하나, 파일 ${REPO_FILES})`, post({ action: 'link', repoId: repo, via: 'frame', runId: 'run000000001' }), showLink)
  await timed<v1.ProjectItemsResponse>('POST …/items { link, repoId } (다시 보냄)', post({ action: 'link', repoId: repo, via: 'frame', runId: 'run000000001' }), showLink)
  await timed<v1.ProjectItemsResponse>(`POST …/items { link, sourceId } (수집 경로 하나, 문서 ${FRAME_DOCS})`, post({ action: 'link', sourceId: frameSource, via: 'frame', runId: 'run000000001' }), showLink)
  await timed<v1.ScatteredResponse>('GET /api/v1/scattered?projectId= (프로젝트로 다시 찾기)', () => app.inject({ method: 'GET', url: `/api/v1/scattered?projectId=${project.id}` }), showFound)
  await timed<v1.ProjectDetail>('GET /api/v1/projects/:id', () => app.inject({ method: 'GET', url: `/api/v1/projects/${project.id}` }), (body) => `자료 ${body.project.items} · 저장소 ${body.project.repos}`)
  await timed<v1.ProjectsResponse>('GET /api/v1/projects', () => app.inject({ method: 'GET', url: '/api/v1/projects' }), (body) => `프로젝트 ${body.projects.length}`)
  await timed<v1.ProjectItemsResponse>('POST …/items { unlink, runId } (이 실행이 이은 것만)', post({ action: 'unlink', runId: 'run000000001' }), showLink)
  await timed<v1.ProjectDeleteResponse>('DELETE /api/v1/projects/:id (빈 프로젝트)', () => app.inject({ method: 'DELETE', url: `/api/v1/projects/${project.id}` }), (body) => `함께 지운 이음 줄 ${body.clearedLinks}`)
  console.log(`  메모리(rss) ${Math.round(process.memoryUsage().rss / 1024 / 1024)}MB`)
  await app.close()
} finally {
  await t.cleanup()
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
