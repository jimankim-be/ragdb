/**
 * 흐름에 분류 걸음을 얹습니다 — 묶음이 닫히면(finish_batch 가 closed: true 를 내면) 분류기를 한 번 돌립니다.
 * worker-assembly.ts 가 부릅니다(archive-step.ts 의 withArchiveExpansion 과 같은 꼴).
 *
 * 분류가 실패해도 묶음은 닫힌 채로 둡니다(받기·읽기·색인의 결과를 분류 때문에 잃지 않습니다).
 * 그때는 화면의 카테고리 화면이 '아직 보지 않은 자료'를 보고 다시 분류를 부릅니다.
 */
import type { JobHandler, JobOutcome } from '@ragdb/core'
import { createClassifier, type ClassifierDeps } from './engine.ts'

export function withClassification(handlers: Record<string, JobHandler>, deps: ClassifierDeps): Record<string, JobHandler> {
  const finish = handlers.finish_batch
  if (finish === undefined) return handlers
  const classifier = createClassifier(deps)
  const wrapped: JobHandler = async (context, job): Promise<JobOutcome> => {
    const outcome = await finish(context, job)
    if (outcome.status !== 'done') return outcome
    const result = (outcome.result ?? {}) as Record<string, unknown>
    if (result.closed !== true) return outcome
    try {
      const summary = await classifier.run(context.scope)
      return { ...outcome, result: { ...result, classified: { placed: summary.placed, unplaced: summary.unplaced, asked: summary.asked, aside: summary.aside } } }
    } catch (error) {
      return { ...outcome, result: { ...result, classifyError: error instanceof Error ? error.message : String(error) } }
    }
  }
  return { ...handlers, finish_batch: wrapped }
}
