/** 써 낸 기록(export_run) — 덧붙이기 전용 */
import { randomBytes } from 'node:crypto'
import { v1 } from '@ragdb/contract'
import { toIsoDateTimeKst } from '@ragdb/core'
import type { Database, Store } from '@ragdb/store'
import type { Kysely } from 'kysely'

export function newLocalId(prefix: 'dst_' | 'exp_', now: number): string {
  return `${prefix}${now.toString(36)}${randomBytes(5).toString('hex')}`
}

export interface RunRecord {
  workspaceId: string
  kind: 'index' | 'dataset' | 'project'
  /** 데이터세트 ID. 프로젝트 폴더는 프로젝트 ID 를 여기에 적습니다(칸의 이름과 뜻이 다릅니다). 색인은 null */
  datasetId: string | null
  dir: string
  at: number
  numbers: Record<string, number>
}

export async function recordRun(store: Store, run: RunRecord): Promise<void> {
  await store.write(async (trx) => {
    await trx
      .insertInto('export_run')
      .values({
        id: newLocalId('exp_', run.at),
        workspace_id: run.workspaceId as never,
        kind: run.kind,
        dataset_id: run.datasetId,
        out_dir: run.dir,
        at: run.at,
        summary_json: JSON.stringify(run.numbers),
      })
      .execute()
  })
}

function lineOf(row: { at: number; out_dir: string; summary_json: string }): v1.ExportRunLine {
  let numbers: Record<string, number> = {}
  try {
    numbers = JSON.parse(row.summary_json) as Record<string, number>
  } catch {
    numbers = {}
  }
  return { at: toIsoDateTimeKst(Number(row.at)), dir: row.out_dir, numbers }
}

export async function runsOf(db: Kysely<Database>, workspaceId: string, kind: RunRecord['kind'], datasetId: string | null, limit: number): Promise<v1.ExportRunLine[]> {
  let query = db
    .selectFrom('export_run')
    .select(['at', 'out_dir', 'summary_json'])
    .where('workspace_id', '=', workspaceId as never)
    .where('kind', '=', kind)
  if (datasetId !== null) query = query.where('dataset_id', '=', datasetId)
  const rows = await query.orderBy('at', 'desc').orderBy('id', 'desc').limit(limit).execute()
  return rows.map(lineOf)
}

export async function lastRunOf(db: Kysely<Database>, workspaceId: string, kind: RunRecord['kind'], datasetId: string | null): Promise<v1.ExportRunLine | null> {
  return (await runsOf(db, workspaceId, kind, datasetId, 1))[0] ?? null
}
