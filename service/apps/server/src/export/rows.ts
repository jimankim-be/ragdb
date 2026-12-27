/**
 * 써 내기와 데이터세트가 함께 쓰는 자료 줄 — 이 Scope 가 볼 수 있는 자료(queries 의 itemBase)에서 읽습니다.
 *
 * 자료마다 '써 내기에서 어떻게 되는지'(ExportState)를 하나 정합니다:
 *   text        글이 있음 — 글과 함께 써 냅니다
 *   info-only · empty · failed · pending   글이 없음 — 목록에 이름만 싣습니다
 *   secret · quarantine · excluded          아예 싣지 않습니다(본문을 내보이면 안 되는 자료 — store 의 bodyVisibleItems 와 같은 조건)
 *
 * 카테고리: 표가 있을 때만 읽습니다(categories.ts). 없으면 카테고리 없이 돕니다.
 */
import { v1 } from '@ragdb/contract'
import type { Scope } from '@ragdb/core'
import { itemBase, quarantineSql, readStatusSql, typeGroupOf } from '@ragdb/queries'
import type { Database } from '@ragdb/store'
import type { Kysely } from 'kysely'
import { loadItemCategories, type CategoryInfo } from './categories.ts'

export interface ExportRow {
  id: string
  sourceId: string
  sourceName: string
  sourceKind: string
  rootPath: string | null
  path: string
  fileName: string
  extension: string
  kind: string
  group: v1.TypeGroup
  sha256: string
  revisionSeq: number
  sizeBytes: number
  mtimeMs: number | null
  receivedAt: number
  /** 원본의 절대 경로(알 수 있을 때) */
  origin: string | null
  state: v1.ExportState
  failureReason: string | null
  method: string | null
  quality: string | null
  chars: number
  pages: number | null
  processor: string | null
  processorVersion: string | null
  derivationId: string | null
  derivationUpdatedAt: number | null
  /** 붙은 카테고리(확정한 것 먼저). 없으면 빈 배열 */
  categories: CategoryInfo[]
}

export interface ExportRows {
  rows: ExportRow[]
  /** 카테고리 기능이 있고 분류된 자료가 하나라도 있으면 true */
  hasCategories: boolean
}

/** 아예 싣지 않는 상태 */
export const LEFT_OUT: ReadonlySet<v1.ExportState> = new Set(['secret', 'quarantine', 'excluded'])

function originOf(rootPath: string | null, displayPath: string, originAbs: string | null): string | null {
  if (originAbs !== null && originAbs !== '') return originAbs.replace(/\\/g, '/')
  if (rootPath === null || rootPath === '') return null
  return `${rootPath.replace(/\\/g, '/').replace(/\/+$/, '')}/${displayPath}`
}

export async function loadExportRows(db: Kysely<Database>, scope: Scope): Promise<ExportRows> {
  const records = await itemBase(db, scope)
    .innerJoin('source as s', 's.id', 'i.source_id')
    .select([
      'i.id',
      'i.source_id',
      'i.display_path',
      'i.file_name',
      'i.extension',
      'i.kind',
      'i.secret_suspect',
      'i.sensitivity_decision',
      'i.received_at',
      's.name as source_name',
      's.kind as source_kind',
      's.root_path',
      'r.seq as revision_seq',
      'r.sha256',
      'r.size_bytes',
      'r.mtime_ms',
      'r.origin_abs_path',
      'd.id as derivation_id',
      'd.failure_reason',
      'd.quality',
      'd.method',
      'd.chars',
      'd.pages',
      'd.processor',
      'd.processor_version',
      'd.updated_at as derivation_updated_at',
      readStatusSql.as('read_status'),
      quarantineSql.as('quarantine'),
    ])
    .orderBy('s.name')
    .orderBy('i.display_path')
    .orderBy('i.id')
    .execute()

  const categories = await loadItemCategories(db, scope.workspaceId)
  let hasCategories = false
  const rows = records.map((record): ExportRow => {
    const chars = Number(record.chars ?? 0)
    let state: v1.ExportState
    if (record.secret_suspect === 1 || record.quarantine === 'secret') state = 'secret'
    else if (record.quarantine !== null) state = 'quarantine'
    else if (record.sensitivity_decision === 'exclude' || record.read_status === 'excluded') state = 'excluded'
    else if (record.read_status === 'failed') state = 'failed'
    else if (record.read_status === 'pending') state = 'pending'
    else if (record.method === 'metadata-only' || record.quality === null) state = 'info-only'
    else if (chars <= 0) state = 'empty'
    else state = 'text'
    const itemCategories = categories?.get(record.id) ?? []
    if (itemCategories.length > 0) hasCategories = true
    return {
      id: record.id,
      sourceId: record.source_id,
      sourceName: record.source_name,
      sourceKind: record.source_kind,
      rootPath: record.root_path,
      path: record.display_path,
      fileName: record.file_name,
      extension: record.extension,
      kind: record.kind,
      group: typeGroupOf(record.kind, record.extension),
      sha256: record.sha256,
      revisionSeq: Number(record.revision_seq),
      sizeBytes: Number(record.size_bytes),
      mtimeMs: record.mtime_ms === null ? null : Number(record.mtime_ms),
      receivedAt: Number(record.received_at),
      origin: originOf(record.root_path, record.display_path, record.origin_abs_path),
      state,
      failureReason: record.failure_reason,
      method: record.method,
      quality: record.quality,
      chars,
      pages: record.pages === null ? null : Number(record.pages),
      processor: record.processor,
      processorVersion: record.processor_version,
      derivationId: record.derivation_id,
      derivationUpdatedAt: record.derivation_updated_at === null ? null : Number(record.derivation_updated_at),
      categories: itemCategories,
    }
  })
  return { rows, hasCategories }
}

const EXAMPLES = 20

/** 글과 함께 싣지 못하는 자료를 까닭마다 모읍니다(건수가 0 인 줄은 내지 않습니다) */
export function skipLinesOf(rows: readonly ExportRow[], duplicates: readonly ExportRow[] = []): v1.ExportSkipLine[] {
  const order: Array<Exclude<v1.ExportState, 'text'>> = ['secret', 'quarantine', 'excluded', 'failed', 'pending', 'info-only', 'empty']
  const lines: v1.ExportSkipLine[] = []
  for (const state of order) {
    const hit = rows.filter((row) => row.state === state)
    if (hit.length === 0) continue
    lines.push({
      state,
      label: v1.EXPORT_STATE_LABEL[state],
      count: hit.length,
      effect: LEFT_OUT.has(state) ? 'left-out' : 'listed',
      examples: hit.slice(0, EXAMPLES).map((row) => `${row.sourceName}:/${row.path}`),
    })
  }
  if (duplicates.length > 0) {
    lines.push({
      state: 'duplicate',
      label: '같은 내용이 또 있음(한 벌만 실음)',
      count: duplicates.length,
      effect: 'left-out',
      examples: duplicates.slice(0, EXAMPLES).map((row) => `${row.sourceName}:/${row.path}`),
    })
  }
  return lines
}
