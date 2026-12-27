/**
 * /api/v1/drift — 오래된 문서와 어긋남 찾기. 입력과 응답의 원본은 @ragdb/contract 의 v1/drift.ts 입니다.
 *
 *   GET  /api/v1/drift          문서별 어긋남 후보와 '오래됐을 수 있음'
 *   POST /api/v1/drift/sync     새로 받은 코드·문서 살피기(한 번에 3초쯤만 하고 남은 수를 답함. 화면이 남은 것이 없을 때까지 부릅니다)
 *   POST /api/v1/drift/ignore   후보 무시 · 되돌리기
 *
 * 서버가 포트를 열면, 지난번에 끝내지 못한 견주기를 뒤에서 이어 돌립니다.
 *
 * 계산과 장부 쓰기는 ../../drift/drift.ts 가 합니다. 고치는 것은 장부의 파생 표뿐이고 원본·보관소는 건드리지 않습니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1 } from '@ragdb/contract'
import { createRepoReader } from '@ragdb/ingest'
import { isItemVisible } from '@ragdb/store'
import { unwrap } from '@ragdb/core'
import { createDrift } from '../../drift/drift.ts'
import { createDriftResumer } from '../../drift/resume.ts'
import { checkOutput, notFound, parseInput, scopeOf, type RouteContext } from '../context.ts'

const SYNC_BUDGET_MS = 3000
const iso = (ms: number | null): string | null => (ms === null || ms <= 0 ? null : new Date(ms).toISOString())

export async function registerDriftRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const drift = createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock, repoReader: createRepoReader({ store: services.store }) })

  // 포트를 연 뒤에만 합니다(시험처럼 포트 없이 부르는 앱에서는 돌지 않습니다). 서버가 뜨는 것을 기다리게 하지 않습니다.
  const resume = createDriftResumer(app, services, drift)
  app.addHook('onListen', (done) => {
    done()
    void (async () => resume(unwrap(await services.auth.resolve())))().catch((error: unknown) => console.error(`남은 견주기를 잇지 못했습니다: ${error instanceof Error ? error.message : String(error)}`))
  })

  app.get('/api/v1/drift', async (request): Promise<v1.DriftResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.DriftQuery, request.query ?? {}, '조회 조건')
    const view = await drift.list(scope, { show: query.show })
    return checkOutput(v1.DriftResponse, {
      ...view,
      docs: view.docs.map((doc) => ({
        ...doc,
        findings: doc.findings.map((one) => ({ ...one, lastSeen: one.lastSeen === null ? null : { ...one.lastSeen, goneAt: iso(one.lastSeen.goneAt) } })),
        stale: doc.stale === null ? null : { ...doc.stale, docAt: new Date(doc.stale.docAt).toISOString(), codeAt: new Date(doc.stale.codeAt).toISOString() },
      })),
    })
  })

  app.post('/api/v1/drift/sync', async (request): Promise<v1.DriftSyncResponse> => {
    const scope = await scopeOf(ctx, request)
    return checkOutput(v1.DriftSyncResponse, await drift.sync(scope, { budgetMs: SYNC_BUDGET_MS }))
  })

  app.post('/api/v1/drift/ignore', async (request): Promise<v1.DriftIgnoreResponse> => {
    const scope = await scopeOf(ctx, request)
    const body = parseInput(v1.DriftIgnoreBody, request.body ?? {}, '요청 본문')
    if (body.itemId !== null && !(await isItemVisible(services.store.db, scope, body.itemId as never))) throw notFound(`자료를 찾지 못했습니다: ${body.itemId}`)
    return checkOutput(v1.DriftIgnoreResponse, await drift.ignore(scope, { itemId: body.itemId, kind: body.kind, nameKey: body.nameKey, name: body.name, ignored: body.ignored }))
  })
}
