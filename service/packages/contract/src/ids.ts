/**
 * ID 규칙과 발급.
 *
 * 모든 ID 는 `<접두어>_<소문자 ULID>` 입니다(예: itm_01jh2k3m4n5p6q7r8s9tvwxyz0).
 * 접두어는 화면의 규칙(web/src/model/ids.ts)을 따르고, 화면에 없는 것(작업 공간, 자료 판, 작업 등)은 여기서 정합니다.
 * 한번 정한 ID 는 바꾸지 않습니다. 내용 해시는 ID 가 아닙니다(자료의 정체성은 수집 경로 + 경로 열쇠).
 */
import { monotonicFactory } from 'ulid'
import type {
  ActivityId,
  BatchId,
  DuplicateGroupId,
  ItemId,
  MemberId,
  ProductProjectId,
  RepoId,
  RuleId,
  SourceId,
} from './web-model.ts'

/** 작업 공간 */
export type WorkspaceId = `ws_${string}`
/** 자료의 판(item_revision 한 줄) */
export type RevisionId = `rev_${string}`
/** 훑은 파일 한 줄(batch_entry) */
export type BatchEntryId = `ben_${string}`
/** 파생물 한 줄(derivation) */
export type DerivationId = `drv_${string}`
/** 대기열의 작업 */
export type JobId = `job_${string}`
/** 자료 사이의 연결(link) */
export type LinkId = `lnk_${string}`
/** 자료 카드의 필드 값(item_fact) */
export type FactId = `fct_${string}`

/** 살펴보기 한 번(survey) */
export type SurveyId = `svy_${string}`
/** 비울 것 찾기 한 번(disk_scan) */
export type DiskScanId = `dsk_${string}`
/** 비우기 한 번(disk_cleanup_run) */
export type DiskCleanupId = `dcl_${string}`
/** 비우기 계획(장부에 적지 않는다 — 서버의 메모리에만 있다) */
export type DiskPlanId = `dpl_${string}`
/** 문서 갈래를 바꾼 일 하나(project_doc_kind.change_id). 되돌릴 때 이 번호로 찾습니다 */
export type DocKindChangeId = `kch_${string}`

/** 접두어 표. 왼쪽 이름으로 newId 를 부릅니다 */
export const ID_PREFIX = {
  workspace: 'ws_',
  member: 'mem_',
  project: 'prj_',
  source: 'src_',
  batch: 'bat_',
  batchEntry: 'ben_',
  item: 'itm_',
  revision: 'rev_',
  derivation: 'drv_',
  fact: 'fct_',
  link: 'lnk_',
  repo: 'repo_',
  rule: 'rule_',
  activity: 'act_',
  job: 'job_',
  duplicateGroup: 'dup_',
  survey: 'svy_',
  diskScan: 'dsk_',
  diskCleanup: 'dcl_',
  diskPlan: 'dpl_',
  docKindChange: 'kch_',
} as const

export type IdKind = keyof typeof ID_PREFIX

/** 종류 이름 → ID 형식 */
export interface IdTypeMap {
  workspace: WorkspaceId
  member: MemberId
  project: ProductProjectId
  source: SourceId
  batch: BatchId
  batchEntry: BatchEntryId
  item: ItemId
  revision: RevisionId
  derivation: DerivationId
  fact: FactId
  link: LinkId
  repo: RepoId
  rule: RuleId
  activity: ActivityId
  job: JobId
  duplicateGroup: DuplicateGroupId
  survey: SurveyId
  diskScan: DiskScanId
  diskCleanup: DiskCleanupId
  diskPlan: DiskPlanId
  docKindChange: DocKindChangeId
}

export interface IdFactory {
  /** 새 ID. 같은 밀리초에 여러 번 불러도 순서가 지켜집니다(단조 증가) */
  newId<K extends IdKind>(kind: K): IdTypeMap[K]
}

export interface IdFactoryOptions {
  /** 지금 시각(UTC 밀리초). 주지 않으면 Date.now */
  now?: () => number
  /** 0 이상 1 미만의 난수. 시험에서 결과를 고정할 때만 줍니다 */
  random?: () => number
}

/** ID 발급기를 만듭니다. 시험에서는 now 와 random 을 고정해 같은 ID 열을 얻습니다 */
export function createIdFactory(options: IdFactoryOptions = {}): IdFactory {
  const now = options.now ?? Date.now
  const next = monotonicFactory(options.random)
  return {
    newId<K extends IdKind>(kind: K): IdTypeMap[K] {
      return `${ID_PREFIX[kind]}${next(now()).toLowerCase()}` as IdTypeMap[K]
    },
  }
}

const defaultFactory = createIdFactory()

/** 기본 발급기로 새 ID 를 만듭니다 */
export function newId<K extends IdKind>(kind: K): IdTypeMap[K] {
  return defaultFactory.newId(kind)
}

const ID_BODY = /^[0-9a-z_]+$/

/** 글자값이 그 종류의 ID 모양인지 봅니다(접두어 + 영문 소문자·숫자·밑줄) */
export function isIdOf<K extends IdKind>(kind: K, value: unknown): value is IdTypeMap[K] {
  if (typeof value !== 'string') return false
  const prefix = ID_PREFIX[kind]
  return value.startsWith(prefix) && value.length > prefix.length && ID_BODY.test(value.slice(prefix.length))
}

/**
 * 완전 동일 중복 묶음의 ID. 저장하지 않고 계산하는 묶음이라 내용 해시에서 만듭니다
 * (같은 blob 을 가리키는 자료들 → 늘 같은 ID).
 */
export function duplicateGroupIdOf(sha256: string): DuplicateGroupId {
  return `dup_${sha256.slice(0, 24).toLowerCase()}`
}

/** 화면에 보이는 내용 지문 글자값. 예: 'sha256:9f2c…' */
export function hashLabel(sha256: string): string {
  return `sha256:${sha256}`
}
