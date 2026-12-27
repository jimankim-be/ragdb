/**
 * /api/v1 — 묶음 되돌리기와 수집 경로 떼기. 형식의 원본은 @ragdb/contract 의 v1(retract.ts)입니다.
 *
 *   GET  /api/v1/batches/:id/revert-plan   되돌리면 무엇이 사라지는지(숫자만)
 *   POST /api/v1/batches/:id/revert        되돌리기
 *   GET  /api/v1/sources/:id/detach-plan   떼면 무엇이 달라지는지(숫자만)
 *   POST /api/v1/sources/:id/detach        떼기
 *
 * 실제 일은 ../../retract.ts 가 합니다. 여기서는 받은 값을 검사하고, 지금 해도 되는지를 봅니다:
 * 움직이는 묶음(기다리거나 돌고 있는 작업이 있는 묶음)이 있는 동안에는 자료를 물리지 않습니다(409).
 * 일꾼이 같은 내용을 보관소에 넣는 것과 여기서 그 복사본을 지우는 것이 엇갈리지 않게 하려는 것입니다.
 * 자료를 남기고 경로만 떼는 것은 그 경로의 묶음이 움직이지 않으면 됩니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1, type BatchId, type SourceId } from '@ragdb/contract'
import { RagdbError, type Scope } from '@ragdb/core'
import { createDrift } from '../../drift/drift.ts'
import { createDriftResumer } from '../../drift/resume.ts'
import { createDocKindResumer } from '../../projects/docs/resume.ts'
import { createRetractor } from '../../retract.ts'
import { checkOutput, notFound, parseInput, scopeOf, type RouteContext } from '../context.ts'

export async function registerRetractRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services, queries } = ctx
  const retractor = createRetractor({ store: services.store, search: services.search, clock: services.clock, ids: services.ids })
  // 물린 코드에만 있던 이름이 '있음'으로 남지 않게, 끝나면 문서를 다시 견줍니다.
  const resumeDrift = createDriftResumer(app, services, createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock }))

  // 앞선 판으로 돌아간 문서를 다시 읽습니다.
  const resumeDocs = createDocKindResumer(app, services)

  /** 움직이는 묶음. sourceId 를 주면 그 경로의 것만 봅니다 */
  async function movingBatch(scope: Scope, sourceId?: string): Promise<{ batchNo: number } | null> {
    for (const batch of await queries.runningBatches(scope)) {
      if (sourceId !== undefined && batch.sourceId !== sourceId) continue
      if (batch.status === 'scanning') return { batchNo: batch.batchNo }
      const progress = await services.jobs.queue.progress(scope, batch.batchId)
      if (progress.status === 'ok' && progress.value.queued + progress.value.leased > 0) return { batchNo: batch.batchNo }
    }
    return null
  }

  const busyText = (batchNo: number): string => `지금 받는 중인 묶음이 있습니다(묶음 #${batchNo}). 끝난 뒤에 할 수 있습니다.`

  // ───────────────────────────── 묶음 되돌리기 ─────────────────────────────

  app.get('/api/v1/batches/:id/revert-plan', async (request): Promise<v1.BatchRevertPlan> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.BatchIdParam, request.params, '묶음 ID')
    const plan = await retractor.planBatchRevert(scope, id as BatchId)
    if (plan === null) throw notFound(`묶음을 찾지 못했습니다: ${id}`)
    const reverted = plan.batch.status === 'reverted'
    const moving = reverted ? null : await movingBatch(scope)
    const reason = reverted ? '이미 되돌린 묶음입니다.' : moving !== null ? busyText(moving.batchNo) : null
    return checkOutput(v1.BatchRevertPlan, {
      batchId: plan.batch.id,
      batchNo: plan.batch.no,
      label: plan.batch.label,
      sourceId: plan.batch.source_id,
      allowed: reason === null,
      reason,
      reverted,
      numbers: plan.numbers,
      seenByLaterBatches: plan.seenByLaterBatches,
    })
  })

  app.post('/api/v1/batches/:id/revert', async (request): Promise<v1.BatchRevertResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.BatchIdParam, request.params, '묶음 ID')
    const moving = await movingBatch(scope)
    if (moving !== null) throw new RagdbError('conflict', busyText(moving.batchNo))
    const done = await retractor.revertBatch(scope, id as BatchId)
    resumeDrift(scope)
    resumeDocs(scope)
    return checkOutput(v1.BatchRevertResponse, { batchId: done.batch.id, batchNo: done.batch.no, numbers: done.numbers })
  })

  // ───────────────────────────── 수집 경로 떼기 ─────────────────────────────

  app.get('/api/v1/sources/:id/detach-plan', async (request): Promise<v1.SourceDetachPlan> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.SourceIdParam, request.params, '수집 경로 ID')
    const plan = await retractor.planSourceDetach(scope, id as SourceId)
    if (plan === null) throw notFound(`수집 경로를 찾지 못했습니다: ${id}`)
    const moving = await movingBatch(scope, id)
    return checkOutput(v1.SourceDetachPlan, {
      sourceId: plan.source.id,
      name: plan.source.name,
      location: plan.source.root_path ?? '',
      received: plan.batches > 0,
      batches: plan.batches,
      items: plan.items,
      allowed: moving === null,
      reason: moving === null ? null : `이 수집 경로는 지금 받는 중입니다(묶음 #${moving.batchNo}). 끝난 뒤에 뗄 수 있습니다.`,
      numbers: plan.numbers,
    })
  })

  app.post('/api/v1/sources/:id/detach', async (request): Promise<v1.SourceDetachResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.SourceIdParam, request.params, '수집 경로 ID')
    const body = parseInput(v1.SourceDetachBody, request.body ?? {}, '요청 본문')
    const plan = await retractor.planSourceDetach(scope, id as SourceId)
    if (plan === null) throw notFound(`수집 경로를 찾지 못했습니다: ${id}`)
    // 받은 자료가 있는 경로는 자료를 어떻게 할지 골라야 합니다(모르고 지우거나 모르고 남기지 않게).
    if (plan.items > 0 && body.items === undefined) {
      throw new RagdbError('invalid_input', `요청 본문의 값이 올바르지 않습니다: items: 받은 자료가 ${plan.items}건 있습니다. 남길지(keep) 함께 뺄지(remove) 골라야 합니다`)
    }
    // 남은 자료가 없으면 고를 것이 없습니다(경로만 뗍니다).
    const choice = plan.items === 0 ? 'keep' : (body.items ?? 'keep')
    const own = await movingBatch(scope, id)
    if (own !== null) throw new RagdbError('conflict', `이 수집 경로는 지금 받는 중입니다(묶음 #${own.batchNo}). 끝난 뒤에 뗄 수 있습니다.`)
    if (choice === 'remove') {
      const moving = await movingBatch(scope)
      if (moving !== null) throw new RagdbError('conflict', busyText(moving.batchNo))
    }
    const done = await retractor.detachSource(scope, id as SourceId, choice)
    if (done.items > 0) {
      resumeDrift(scope)
      resumeDocs(scope)
    }
    return checkOutput(v1.SourceDetachResponse, { sourceId: done.source.id, removedItems: done.removed, items: done.items, numbers: done.numbers })
  })
}
