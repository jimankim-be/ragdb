/**
 * 장부의 줄 → 화면의 목록용 한 줄(ItemListRow).
 *
 * 이 조회가 다루지 않는 기능의 칸은 '없음'으로 채웁니다: 카테고리·분류·일감·사람·요약·버전·데이터세트.
 * 가짜 서버 전용 칸(featured, represents)은 contract 의 mock-fields 값만 씁니다.
 */
import {
  duplicateGroupIdOf,
  MOCK_FEATURED,
  MOCK_REPRESENTS,
  type ItemListRow,
  type ItemProgress,
  type ReadStatus,
} from '@ragdb/contract'
import { dateOf, dateTimeOf, quarantineSql, readStatusSql, type ItemBaseQuery } from './base.ts'

/** 목록의 한 줄과 상세가 함께 읽는 열 */
export function selectRowColumns(qb: ItemBaseQuery) {
  return qb.select([
    'i.id',
    'i.source_id',
    'i.display_path',
    'i.file_name',
    'i.extension',
    'i.kind',
    'i.repo_id',
    'i.owner_member_id',
    'i.visibility',
    'i.secret_suspect',
    'i.sensitivity_decision',
    'i.first_batch_id',
    'i.received_at',
    'i.vanished_at',
    'r.id as revision_id',
    'r.sha256',
    'r.size_bytes',
    'r.mtime_ms',
    'r.storage',
    'r.batch_id',
    'r.recoverable',
    'r.secret_findings_json',
    'd.id as derivation_id',
    'd.status as derivation_status',
    'd.failure_reason',
    'd.failure_detail',
    'd.quality',
    'd.method',
    'd.chars',
    'd.pages',
    'd.processor',
    'd.processor_version',
    'd.output_path',
    'd.updated_at as derivation_updated_at',
    readStatusSql.as('read_status'),
    quarantineSql.as('quarantine'),
  ])
}

export type RowRecord = Awaited<ReturnType<ReturnType<typeof selectRowColumns>['execute']>>[number]

/**
 * 처리 단계. 이 조회는 분류 결과를 보지 않으므로 읽은 자료는 '아직 분류 전'에 머뭅니다.
 * 읽기 실패와 '정리에서 뺌'은 더 할 일이 없어 '처리 끝남'입니다.
 */
export function progressOf(readStatus: ReadStatus): ItemProgress {
  if (readStatus === 'pending') return 'waiting-read'
  if (readStatus === 'read') return 'waiting-classify'
  return 'done'
}

/**
 * @param duplicateShas 이 Scope 가 볼 수 있는 자료 가운데 지금 판의 내용이 둘 이상 겹치는 해시
 */
export function toListRow(record: RowRecord, duplicateShas: ReadonlySet<string>): ItemListRow {
  const readStatus = record.read_status
  return {
    id: record.id,
    featured: MOCK_FEATURED,
    // 제목을 뽑는 걸음이 아직 없어 파일 이름 그대로입니다.
    title: record.file_name,
    titleFrom: 'filename',
    fileName: record.file_name,
    kind: record.kind,
    sourceId: record.source_id,
    path: record.display_path,
    // 지금 판을 들여온 묶음
    batchId: record.batch_id,
    // 자료의 날짜를 뽑는 걸음이 아직 없어 파일의 고친 시각을 씁니다.
    date: dateOf(record.mtime_ms),
    receivedAt: dateTimeOf(record.received_at),
    sizeBytes: record.size_bytes,
    storage: record.storage,
    readStatus,
    readFailure: readStatus === 'failed' ? record.failure_reason : null,
    readQuality: readStatus === 'read' ? record.quality : null,
    categoryId: null,
    classification: 'unclassified',
    decidedBy: null,
    unclassifiedReason: null,
    candidateId: null,
    projectId: null,
    repoId: record.repo_id,
    mainPartyId: null,
    summaryKind: 'none',
    sensitive: record.sensitivity_decision,
    quarantine: record.quarantine,
    duplicateGroup: duplicateShas.has(record.sha256) ? duplicateGroupIdOf(record.sha256) : null,
    versionChain: null,
    canonical: null,
    parentId: null,
    mailCount: null,
    attachmentCount: 0,
    changedAt: null,
    datasetIds: [],
    ownerId: record.owner_member_id,
    visibility: record.visibility,
    represents: MOCK_REPRESENTS,
    progress: progressOf(readStatus),
  }
}
