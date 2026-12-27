/**
 * 돌고 있는 묶음의 걸음별 진행 — 받기 · 읽기 · 낱말 색인.
 *
 *   받기   판정이 끝난 줄 / 훑은 줄(batch_entry)
 *   읽기   읽기 결과가 난 자료 / 이 묶음이 지금 판을 들여온 자료
 *   색인   색인 줄이 생긴 자료 / 색인할 자료(읽어 낸 글이 있고 본문을 내보여도 되는 것) + 아직 읽지 않은 자료
 *
 * 전체 퍼센트는 세 걸음의 끝난 수를 세 걸음의 전체로 나눈 값입니다. 아직 받지 않은 줄은 '읽기·색인도 남았다'고 쳐서
 * 받는 동안 막대가 먼저 차 버리지 않게 합니다(그래서 받다 보면 '이미 있음'·'받지 않음'으로 판정된 만큼 전체가 줄어듭니다).
 * 끝나지 않은 묶음은 99 를 넘기지 않습니다.
 *
 * 숫자는 저장하지 않고 셉니다. 자료는 itemBase(scope) 에서 시작합니다(이 Scope 가 볼 수 있는 자료만).
 */
import type { BatchId } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { sql } from 'kysely'
import { itemBase, num, readStatusSql, type QueryContext } from './base.ts'
import { countEntries } from './sources.ts'

export interface StepCount {
  done: number
  total: number
}

export interface BatchSteps {
  receive: StepCount
  read: StepCount
  index: StepCount
  /** 세 걸음을 합친 진행(0~100) */
  percent: number
}

const CHUNK = 400

export async function batchSteps(ctx: QueryContext, scope: Scope, batchIds: readonly BatchId[]): Promise<Map<BatchId, BatchSteps>> {
  const out = new Map<BatchId, BatchSteps>()
  if (batchIds.length === 0) return out
  const { db } = ctx
  const entries = await countEntries(db, scope, batchIds)

  /** 색인할 자료인가: 읽어 낸 글이 있고(파일 정보만 읽은 것 제외) 본문을 내보여도 되는 자료 */
  const indexableSql = sql<number>`case
    when ${sql.ref('d.status')} = 'done' and ${sql.ref('d.output_path')} is not null and coalesce(${sql.ref('d.method')}, '') <> 'metadata-only'
      and ${sql.ref('i.secret_suspect')} = 0 and ${sql.ref('i.quarantine_reason')} is null
      and coalesce(${sql.ref('i.sensitivity_decision')}, '') <> 'exclude' then 1
    else 0
  end`
  const indexedSql = sql<number>`case when exists (
    select 1 from derivation as f
    where f.workspace_id = ${sql.ref('i.workspace_id')} and f.kind = 'fts' and f.input_key = ${sql.ref('r.id')}
  ) then 1 else 0 end`

  const reads = new Map<BatchId, { items: number; settled: number; indexable: number; indexed: number }>()
  for (let at = 0; at < batchIds.length; at += CHUNK) {
    const rows = await itemBase(db, scope)
      .select((eb) => ['r.batch_id', readStatusSql.as('read_status'), indexableSql.as('indexable'), indexedSql.as('indexed'), eb.fn.countAll().as('n')])
      .where('r.batch_id', 'in', batchIds.slice(at, at + CHUNK))
      .groupBy(['r.batch_id', readStatusSql, indexableSql, indexedSql])
      .execute()
    for (const row of rows) {
      const own = reads.get(row.batch_id) ?? { items: 0, settled: 0, indexable: 0, indexed: 0 }
      const count = num(row.n)
      own.items += count
      if (row.read_status !== 'pending') own.settled += count
      if (num(row.indexable) === 1) {
        own.indexable += count
        if (num(row.indexed) === 1) own.indexed += count
      }
      reads.set(row.batch_id, own)
    }
  }

  for (const batchId of batchIds) {
    const entry = entries.get(batchId)
    const read = reads.get(batchId) ?? { items: 0, settled: 0, indexable: 0, indexed: 0 }
    const scanned = entry?.scanned ?? 0
    const pending = entry?.pending ?? 0
    const receive: StepCount = { done: scanned - pending, total: scanned }
    const readStep: StepCount = { done: read.settled, total: read.items }
    const index: StepCount = { done: read.indexed, total: read.indexable + (read.items - read.settled) }
    // 아직 받지 않은 줄은 읽기와 색인이 한 번씩 더 남은 것으로 칩니다.
    const total = receive.total + readStep.total + index.total + pending * 2
    const done = receive.done + readStep.done + index.done
    out.set(batchId, { receive, read: readStep, index, percent: total === 0 ? 0 : Math.min(99, Math.floor((done / total) * 100)) })
  }
  return out
}
