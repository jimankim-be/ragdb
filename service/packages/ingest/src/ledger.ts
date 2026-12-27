/**
 * 수집이 장부를 읽는 작은 도우미들 — 수집 경로 찾기, 묶음의 선택 값, batch_entry 세기.
 * 쓰기는 index.ts · receive.ts 가 store 의 쓰기 트랜잭션 도우미로만 합니다.
 */
import { resolve } from 'node:path'
import type { BatchId, EntryCounts, SourceId } from '@ragdb/contract'
import { DEFAULT_COPY_LIMIT_BYTES, views } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import type { BatchTable, Database, SourceTable } from '@ragdb/store'
import type { Kysely, Transaction } from 'kysely'

export type Db = Kysely<Database> | Transaction<Database>

/** batch.options_json 에 적는 것 — 받기(receive)가 훑기 때의 선택을 다시 읽습니다 */
export interface BatchOptions {
  rehash: boolean
  copyLimitBytes: number
  mode: 'auto' | 'git' | 'walk'
  /** 이 묶음의 보관 방식을 부른 쪽이 직접 골랐는지. 고르지 않았으면 저장소 안의 파일은 위치만 기억합니다 */
  storageExplicit: boolean
  /** git 이 실패해 폴더 걷기로 물러선 자리와 까닭 */
  fallbacks: Array<{ relRoot: string; reason: string }>
}

export function parseBatchOptions(json: string | null): BatchOptions {
  const fallback: BatchOptions = { rehash: false, copyLimitBytes: DEFAULT_COPY_LIMIT_BYTES, mode: 'auto', storageExplicit: false, fallbacks: [] }
  if (json === null) return fallback
  try {
    const parsed = JSON.parse(json) as Partial<BatchOptions>
    return {
      rehash: parsed.rehash === true,
      copyLimitBytes: typeof parsed.copyLimitBytes === 'number' && parsed.copyLimitBytes >= 0 ? parsed.copyLimitBytes : fallback.copyLimitBytes,
      mode: parsed.mode === 'git' || parsed.mode === 'walk' ? parsed.mode : 'auto',
      storageExplicit: parsed.storageExplicit === true,
      fallbacks: Array.isArray(parsed.fallbacks) ? parsed.fallbacks : [],
    }
  } catch {
    return fallback
  }
}

/** 저장해 둔 뿌리 경로(구분자 /) → 이 PC 의 절대 경로. 'D:' 처럼 드라이브만 남은 값은 그 드라이브의 뿌리로 봅니다 */
export function absRootOf(rootPath: string): string {
  return resolve(/^[a-zA-Z]:$/.test(rootPath) ? `${rootPath}/` : rootPath)
}

export async function loadSource(db: Db, scope: Scope, sourceId: SourceId): Promise<SourceTable | undefined> {
  return db.selectFrom('source').selectAll().where('workspace_id', '=', scope.workspaceId).where('id', '=', sourceId).executeTakeFirst()
}

export async function loadBatch(db: Db, scope: Scope, batchId: BatchId): Promise<BatchTable | undefined> {
  return db.selectFrom('batch').selectAll().where('workspace_id', '=', scope.workspaceId).where('id', '=', batchId).executeTakeFirst()
}

/** 묶음의 batch_entry 를 결과별·사유별로 셉니다(영수증은 저장하지 않고 셉니다) */
export async function countEntries(db: Db, scope: Scope, batchId: BatchId): Promise<EntryCounts> {
  const rows = await db
    .selectFrom('batch_entry')
    .select(['outcome', 'reason'])
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('workspace_id', '=', scope.workspaceId)
    .where('batch_id', '=', batchId)
    .groupBy(['outcome', 'reason'])
    .execute()
  const counts: EntryCounts = { scanned: 0, received: 0, alreadyHad: 0, excluded: 0, notReceived: 0, pending: 0, excludedByReason: {}, notReceivedByReason: {} }
  for (const row of rows) {
    const n = Number(row.n)
    counts.scanned += n
    if (row.outcome === 'received') counts.received += n
    else if (row.outcome === 'already_had') counts.alreadyHad += n
    else if (row.outcome === 'pending') counts.pending += n
    else if (row.outcome === 'excluded') {
      counts.excluded += n
      const key = row.reason ?? 'user-rule'
      counts.excludedByReason[key] = (counts.excludedByReason[key] ?? 0) + n
    } else {
      counts.notReceived += n
      const key = row.reason ?? 'unreadable'
      counts.notReceivedByReason[key] = (counts.notReceivedByReason[key] ?? 0) + n
    }
  }
  return counts
}

/**
 * 활동 기록에 적는 묶음 한 줄. 화면(홈·활동 기록)에 그대로 보이는 글이라 **화면 영수증의 뜻**으로 적습니다
 * (contract 의 views/receipt.ts): 받지 않음 = 장부의 제외 + 받지 않음, 받음 = 장부의 받음 + 이미 있음.
 * 장부의 말(receiptLine)로 적으면 다시 받은 묶음이 홈에는 '받음 0', 영수증 화면에는 '받음 18'로 나와 서로 어긋납니다.
 */
export function activityLine(counts: EntryCounts): string {
  const receipt = views.toBatchReceipt(counts)
  return `훑음 ${receipt.scanned} · 받지 않음 ${receipt.notReceived} · 받음 ${receipt.received}(새로 받았거나 바뀐 것 ${receipt.received - receipt.alreadyHad} · 이미 있던 것 ${receipt.alreadyHad})`
}

/** 영수증 한 줄(명령줄 출력이 씁니다 — 장부의 말) */
export function receiptLine(counts: EntryCounts): string {
  return `훑음 ${counts.scanned} = 받음 ${counts.received} + 이미 있음 ${counts.alreadyHad} + 제외 ${counts.excluded} + 받지 않음 ${counts.notReceived}`
}
