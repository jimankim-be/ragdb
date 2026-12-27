/**
 * 자료 상세(GET /api/items/:itemId).
 *
 * 채우는 것: 목록용 한 줄, 원본 한 건(문서 모양), 자료 카드(장부에서 아는 값만), 정리본(읽어 낸 글), 완전 동일 중복 묶음.
 * 채우지 않는 것: 비슷한 자료, 부모·자식, 버전 사슬(해당 걸음이 아직 없음).
 *
 * 읽어 낸 글은 이 꾸러미가 파일을 직접 읽지 않고 부른 쪽이 건넨 readText(읽기 포트)로 받습니다.
 * 본문을 내보여도 되는 자료(store 의 bodyVisibleItems)일 때만 부릅니다 — '비밀 의심'·격리 자료의 글은 나가지 않습니다.
 */
import {
  hashLabel,
  MOCK_HAS_BODY,
  MOCK_WHY,
  type CuratedDoc,
  type DocumentFormat,
  type DuplicateGroup,
  type ItemCard,
  type ItemId,
  type ItemLocation,
  type RawItem,
  type Sensitivity,
  type SensitiveType,
  type views,
} from '@ragdb/contract'
import type { Scope, SecretFinding } from '@ragdb/core'
import { bodyVisibleItems } from '@ragdb/store'
import { dateOf, dateTimeOf, itemBase, parseJson, rawKindOf, type QueryContext } from './base.ts'
import { toDuplicateGroup } from './items.ts'
import { selectRowColumns, toListRow, type RowRecord } from './rows.ts'

export interface ItemDetailOptions {
  /**
   * 읽어 낸 글을 가져오는 함수(읽기 포트의 readText 를 감싼 것). 없거나 null 을 돌려주면 정리본은 비웁니다.
   * 본문을 내보여도 되는 자료일 때만 불립니다.
   */
  readText?: (sha256: string) => Promise<string | null>
}

const DOCUMENT_FORMATS: ReadonlySet<string> = new Set<DocumentFormat>([
  'pdf',
  'pdf-scan',
  'hwp',
  'docx',
  'xlsx',
  'pptx',
  'image',
  'text',
  'markdown',
  'zip',
  'design',
  'dwg',
  'shortcut',
  'other',
])

function documentFormatOf(kind: string): DocumentFormat {
  const format = kind.startsWith('document/') ? kind.slice('document/'.length) : ''
  return DOCUMENT_FORMATS.has(format) ? (format as DocumentFormat) : 'other'
}

const HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/g
const LATIN = /[A-Za-z]/g

/** 한글과 영문 글자의 비율로 언어를 추정합니다. 글자가 없으면 null */
export function guessLanguage(text: string): 'ko' | 'en' | 'mixed' | null {
  const sample = text.length > 20_000 ? text.slice(0, 20_000) : text
  const hangul = sample.match(HANGUL)?.length ?? 0
  const latin = sample.match(LATIN)?.length ?? 0
  const letters = hangul + latin
  if (letters === 0) return null
  const share = hangul / letters
  if (share >= 0.7) return 'ko'
  if (share <= 0.1) return 'en'
  return 'mixed'
}

function sensitivityOf(record: RowRecord): Sensitivity | null {
  const findings = parseJson<SecretFinding[]>(record.secret_findings_json, [])
  const byType = new Map<SensitiveType, number>()
  for (const finding of findings) {
    if (typeof finding?.type !== 'string' || typeof finding.count !== 'number') continue
    byType.set(finding.type, (byType.get(finding.type) ?? 0) + finding.count)
  }
  if (byType.size === 0 && record.sensitivity_decision === null && record.secret_suspect === 0) return null
  return {
    findings: [...byType.entries()].map(([type, count]) => ({ type, count })),
    decision: record.sensitivity_decision ?? 'pending',
    // 결정한 날을 적는 칸이 장부에 아직 없습니다.
    decidedAt: null,
  }
}

function locationOf(record: RowRecord): ItemLocation {
  return {
    sourceId: record.source_id,
    path: record.display_path,
    batchId: record.first_batch_id,
    receivedAt: dateTimeOf(record.received_at),
  }
}

/** 원본 한 건. 문서 모양으로만 냅니다(코드·메일 원본은 화면 형식의 필수 칸을 채울 수 없어 비웁니다) */
function rawsOf(record: RowRecord, others: readonly RowRecord[]): RawItem[] {
  if (rawKindOf(record.kind) !== 'document') return []
  const readStatus = record.read_status
  return [
    {
      kind: 'document',
      id: record.id,
      fileName: record.file_name,
      // 첫 번째가 이 자료의 자리, 나머지는 같은 내용이 있는 다른 자리(중복 묶음의 다른 자료)
      locations: [locationOf(record), ...others.map(locationOf)],
      sizeBytes: record.size_bytes,
      hash: hashLabel(record.sha256),
      storage: record.storage,
      readStatus,
      ...(readStatus === 'failed' && record.failure_reason !== null
        ? { readFailure: { reason: record.failure_reason, detail: record.failure_detail ?? '' } }
        : {}),
      parentId: null,
      ownerId: record.owner_member_id,
      visibility: record.visibility,
      changedAt: null,
      format: documentFormatOf(record.kind),
      extension: record.extension,
      fileCreatedAt: null,
      fileModifiedAt: dateOf(record.mtime_ms),
      fileAuthor: null,
      pages: record.pages ?? null,
    },
  ]
}

function cardOf(record: RowRecord, sourceName: string, duplicateGroup: DuplicateGroup | null, text: string | null): ItemCard {
  const date = dateOf(record.mtime_ms)
  const fromText = text === null ? null : guessLanguage(text)
  const fromName = guessLanguage(record.file_name)
  return {
    id: record.id,
    rawIds: [record.id],
    title: { value: record.file_name, origin: 'extracted', note: '파일 이름 그대로' },
    kind: { value: record.kind, origin: 'extracted' },
    source: { value: `${sourceName}:/${record.display_path}`, origin: 'extracted' },
    created: { value: date, origin: 'inferred', note: '파일의 고친 시각' },
    authors: { value: [], origin: 'extracted' },
    people: { value: [], origin: 'extracted' },
    category: { value: null, origin: 'assumed', note: '아직 분류 차례가 오지 않음' },
    classification: { state: 'unclassified', basis: null },
    facets: { project: null, year: date === null ? null : Number(date.slice(0, 4)), repo: record.repo_id },
    language:
      fromText !== null
        ? { value: fromText, origin: 'inferred', note: '읽어 낸 글의 글자 비율로 추정' }
        : { value: fromName ?? 'ko', origin: 'inferred', confidence: 0, note: '글을 보지 못해 파일 이름으로만 추정' },
    summary: { value: '', origin: 'extracted', kind: 'none' },
    keywords: { value: [], origin: 'extracted' },
    sensitivity: sensitivityOf(record),
    parent: null,
    attachments: [],
    versions: null,
    duplicateGroup: duplicateGroup?.id ?? null,
    hash: hashLabel(record.sha256),
    extracted: {
      method: record.method ?? 'text',
      // 내용을 읽지 못하고 파일 정보만 남긴 줄은 품질이 비어 있습니다.
      quality: record.quality ?? 'poor',
      confidence: null,
      pages: record.pages ?? null,
      chars: record.chars ?? 0,
      processor: `${record.processor ?? ''} ${record.processor_version ?? ''}`.trim(),
    },
    cardSentence: `${record.file_name} — ${record.kind}, ${sourceName}:/${record.display_path}`,
    // 비슷한 자료는 여기서 내지 않습니다.
    vector: { status: 'ready-text-only' },
    validity: null,
    llmSentCount: 0,
  }
}

function curatedOf(record: RowRecord, text: string): CuratedDoc {
  return {
    itemId: record.id,
    // 데이터 폴더 기준의 상대 경로
    path: record.output_path ?? '',
    markdown: text,
    corrections: [],
    builtAt: dateOf(record.derivation_updated_at) ?? dateOf(record.received_at) ?? '',
    // 대강의 분량: 글자 수 / 3
    tokenEstimate: Math.ceil(text.length / 3),
  }
}

/** 자료 하나. 이 Scope 가 볼 수 없거나 없는 자료면 null */
export async function getItem(ctx: QueryContext, scope: Scope, itemId: string, options: ItemDetailOptions = {}): Promise<views.ItemDetail | null> {
  const { db } = ctx
  const record = await selectRowColumns(itemBase(db, scope).where('i.id', '=', itemId as ItemId)).executeTakeFirst()
  if (record === undefined) return null

  // 같은 내용을 가리키는 다른 자료(받은 순서)
  const sameContent = await selectRowColumns(itemBase(db, scope).where('r.sha256', '=', record.sha256))
    .orderBy('i.received_at')
    .orderBy('i.id')
    .execute()
  const duplicateGroup =
    sameContent.length > 1
      ? toDuplicateGroup(
          record.sha256,
          sameContent.map((other) => ({ itemId: other.id, fileName: other.file_name, receivedAt: other.received_at })),
        )
      : null
  const others = sameContent.filter((other) => other.id !== record.id)

  const source = await db
    .selectFrom('source')
    .select('name')
    .where('workspace_id', '=', scope.workspaceId)
    .where('id', '=', record.source_id)
    .executeTakeFirst()

  const read = record.read_status === 'read'
  let text: string | null = null
  if (read && record.method !== 'metadata-only' && options.readText !== undefined) {
    const allowed = await bodyVisibleItems(db, scope).select('i.id').where('i.id', '=', record.id).executeTakeFirst()
    if (allowed !== undefined) text = await options.readText(record.sha256)
  }

  return {
    row: toListRow(record, duplicateGroup === null ? new Set() : new Set([record.sha256])),
    hasBody: MOCK_HAS_BODY,
    raws: rawsOf(record, others),
    // 아직 읽지 않은 자료에는 카드가 없습니다.
    card: read ? cardOf(record, source?.name ?? record.source_id, duplicateGroup, text) : null,
    curated: text === null ? null : curatedOf(record, text),
    why: MOCK_WHY,
    similar: [],
    parent: null,
    children: [],
    duplicateGroup,
    versionChain: null,
    versions: [],
  }
}
