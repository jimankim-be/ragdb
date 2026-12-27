/**
 * 수집에서 쓰는 값 이름 — batch_entry.outcome 과 reason, 그 화면 표기.
 *
 * 영수증 등식: 훑음 = 받음 + 이미 있음 + 제외 + 받지 않음
 * (받는 도중에는 '대기'가 남아 있습니다. 묶음이 끝나면 대기는 0 입니다.)
 */
import type { BatchStatus, SourceKind, SourceMethod, StorageMode } from './web-model.ts'

/** 훑은 한 줄의 결과 */
export const ENTRY_OUTCOMES = ['pending', 'received', 'already_had', 'excluded', 'not_received'] as const
export type EntryOutcome = (typeof ENTRY_OUTCOMES)[number]

export const ENTRY_OUTCOME_LABEL: Record<EntryOutcome, string> = {
  pending: '대기',
  received: '받음',
  already_had: '이미 있음',
  excluded: '제외',
  not_received: '받지 않음',
}

/** 제외 사유 — 기본 제외 규칙이나 사용자 규칙에 걸려 보관하지 않은 것 */
export const EXCLUDE_REASONS = [
  'vcs-dir',
  'dependency-dir',
  'build-dir',
  'secret-file',
  'lock-file',
  'os-temp-file',
  'gitignore',
  'empty-file',
  'user-rule',
  'data-dir',
  'skipped-dir',
  'own-export',
] as const
export type ExcludeReason = (typeof EXCLUDE_REASONS)[number]

export const EXCLUDE_REASON_LABEL: Record<ExcludeReason, string> = {
  'vcs-dir': 'git 폴더(.git)',
  'dependency-dir': '의존성·캐시 폴더(node_modules, .venv 등)',
  'build-dir': '빌드 폴더',
  'secret-file': '비밀 값 파일(.env, 키 파일 등)',
  'lock-file': '잠금 파일(package-lock.json 등)',
  'os-temp-file': '운영체제·편집기 임시 파일',
  gitignore: '.gitignore 에 걸림',
  'empty-file': '0바이트 파일',
  'user-rule': '사용자 규칙',
  'data-dir': '이 프로그램의 데이터 폴더',
  'skipped-dir': '살펴보기에서 안을 보지 않은 폴더(따로 받는 저장소 포함)',
  'own-export': '이 프로그램이 폴더로 써 낸 파일',
}

/** 받지 않음 사유 — 규칙이 아니라 파일 시스템 사정으로 받지 못한 것 */
export const NOT_RECEIVED_REASONS = [
  'link',
  'vanished',
  'submodule',
  'changed-while-reading',
  'path-too-long',
  'unreadable',
  'online-only',
  'archive-limit',
  'archive-unsafe-path',
] as const
export type NotReceivedReason = (typeof NOT_RECEIVED_REASONS)[number]

export const NOT_RECEIVED_REASON_LABEL: Record<NotReceivedReason, string> = {
  link: '링크(따라가지 않음)',
  vanished: '목록에 있지만 디스크에 없음',
  submodule: '하위 모듈(따로 받지 않음)',
  'changed-while-reading': '읽는 중에 바뀜',
  'path-too-long': '경로가 너무 김',
  unreadable: '읽을 수 없음(권한·잠금)',
  'online-only': '온라인 전용 파일',
  'archive-limit': '압축 파일 안의 한도를 넘음(크기·개수·깊이)',
  'archive-unsafe-path': '압축 파일 안의 경로가 밖을 가리킴',
}

export type EntryReason = ExcludeReason | NotReceivedReason

/** 사유의 화면 표기. 모르는 값이면 받은 글자를 그대로 돌려줍니다 */
export function entryReasonLabel(reason: string): string {
  return (
    (EXCLUDE_REASON_LABEL as Record<string, string>)[reason] ??
    (NOT_RECEIVED_REASON_LABEL as Record<string, string>)[reason] ??
    reason
  )
}

/**
 * 훑기 방식. git: 저장소의 git 목록 · walk: 폴더 걷기 · mixed: 걷다가 만난 저장소는 git 목록으로
 */
export const SCAN_MODES = ['git', 'walk', 'mixed'] as const
export type ScanMode = (typeof SCAN_MODES)[number]

/** 명령과 v1 요청에서 고르는 보관 방식. 저장되는 값은 StorageMode('copied' | 'referenced')입니다 */
export const STORAGE_CHOICES = ['copy', 'reference'] as const
export type StorageChoice = (typeof STORAGE_CHOICES)[number]

export function storageModeOf(choice: StorageChoice): StorageMode {
  return choice === 'copy' ? 'copied' : 'referenced'
}

/**
 * 명령과 v1 요청에서 알리는 수집 경로의 종류(`--kind`).
 *   auto    뿌리에 .git 이 있으면 git, 아니면 folder
 *   folder  던져 넣은 폴더·파일      → SourceKind 'folder', SourceMethod 'drop'
 *   git     로컬 git 저장소          → SourceKind 'code',   SourceMethod 'drop'
 *   sync    동기화 폴더              → SourceKind 'drive',  SourceMethod 'sync-folder'
 */
export const SOURCE_KIND_CHOICES = ['auto', 'folder', 'git', 'sync'] as const
export type SourceKindChoice = (typeof SOURCE_KIND_CHOICES)[number]

export function sourceKindOf(choice: Exclude<SourceKindChoice, 'auto'>): { kind: SourceKind; method: SourceMethod } {
  if (choice === 'git') return { kind: 'code', method: 'drop' }
  if (choice === 'sync') return { kind: 'drive', method: 'sync-folder' }
  return { kind: 'folder', method: 'drop' }
}

/**
 * 보관 방식의 기본값: 던져 넣은 폴더·파일은 복사, git 저장소와 동기화 폴더는 위치만 기억.
 * 이 값이 source.storage_default 에 들어가고 `--storage` 로 바꿀 수 있습니다.
 */
export function defaultStorageFor(source: { kind: SourceKind; method: SourceMethod }): StorageMode {
  if (source.kind === 'code') return 'referenced'
  if (source.method === 'sync-folder' || source.method === 'watch-folder' || source.method === 'git-url') return 'referenced'
  return 'copied'
}

/** 이 크기를 넘는 파일은 복사 방식에서도 위치만 기억합니다(기본 200MB) */
export const DEFAULT_COPY_LIMIT_BYTES = 200 * 1024 * 1024

/**
 * 자료의 식별 열쇠 종류(item.key_kind).
 *   path     수집 경로 안의 파일(경로 열쇠)
 *   archive  압축 파일에서 꺼낸 파일. 열쇠는 '<압축 파일의 경로 열쇠>!/<안의 경로 열쇠>' (ARCHIVE_PATH_MARK)
 */
export const ITEM_KEY_KINDS = ['path', 'archive'] as const
/** 보여 줄 경로와 열쇠에서 '압축 파일 안'을 뜻하는 표지 */
export const ARCHIVE_PATH_MARK = '!/'
export type ItemKeyKind = (typeof ITEM_KEY_KINDS)[number]

/**
 * 프로젝트 연결의 근거(project_item.link_kind)와 상태.
 *   batch: 받을 때 묶음이 넣음 · rule: 규칙 · manual: 사람이 고름 · frame: 틀의 뼈대(저장소 · 폴더째) · scattered: 틀이 흩어진 데서 찾아 이음
 * frame · scattered 는 link_ref_id 에 'run:<실행 표시>' 를 적습니다. 열에 검사 조건이 없어 값을 더해도 옮김(migration)이 필요 없습니다.
 */
export const PROJECT_LINK_KINDS = ['batch', 'rule', 'manual', 'frame', 'scattered'] as const
export type ProjectLinkKind = (typeof PROJECT_LINK_KINDS)[number]
export const PROJECT_ITEM_STATUSES = ['included', 'excluded'] as const
export type ProjectItemStatus = (typeof PROJECT_ITEM_STATUSES)[number]

/** 장부의 묶음 상태(batch.status). 화면의 BatchStatus 에 scanning 을 더한 것입니다 */
export const LEDGER_BATCH_STATUSES = ['scanning', 'receiving', 'reading', 'classifying', 'done', 'reverted'] as const
export type LedgerBatchStatus = (typeof LEDGER_BATCH_STATUSES)[number]

/** 장부의 묶음 상태 → 화면의 BatchStatus (scanning 은 화면에 없어 receiving 으로 보입니다) */
export function toWebBatchStatus(status: LedgerBatchStatus): BatchStatus {
  return status === 'scanning' ? 'receiving' : status
}

/** 파생물의 종류(derivation.kind). text: 읽어 낸 글 · fts: 낱말 색인 단위 */
export const DERIVATION_KINDS = ['text', 'fts'] as const
export type DerivationKind = (typeof DERIVATION_KINDS)[number]

/**
 * 파생물의 상태(derivation.status).
 *   pending       아직 만들지 않음
 *   done          만들었음
 *   failed        만들다 실패(이유는 failure_reason)
 *   stale         입력이나 규칙이 바뀌어 다시 만들어야 함
 *   unrecoverable 위치만 기억한 원본이 바뀌거나 사라져 다시 만들 수 없음
 */
export const DERIVATION_STATUSES = ['pending', 'done', 'failed', 'stale', 'unrecoverable'] as const
export type DerivationStatus = (typeof DERIVATION_STATUSES)[number]
