import type { ByLlm, Capability, LlmText, Period } from './common'
import type {
  CategoryGroupId,
  CategoryId,
  DatasetId,
  DuplicateGroupId,
  ItemId,
  QuestionId,
  RepoId,
  VersionChainId,
} from './ids'

/**
 * 카테고리의 형식.
 *
 * - 단계는 화면에 "후보 / 확정" 두 가지만 보인다.
 *   '자람'은 "확정까지 남은 조건 N개"로만 드러난다 → confirmChecklist.
 * - 종류는 둘이다. topic: 주제 카테고리 · repo: 저장소 하나가 통째로 한 카테고리(카테고리 상세의 저장소 변형).
 *   화면의 "확정 N · 후보 N"은 주제 카테고리만 센 수다. 저장소는 따로 센다.
 * - 자료 하나는 주 카테고리 하나에만 속한다. 그래서 카테고리 건수의 합이 "분류됨" 건수와 같다.
 */

export type CategoryStage = 'candidate' | 'confirmed'
export type CategoryKind = 'topic' | 'repo'

export const CATEGORY_STAGE_LABEL: Record<CategoryStage, string> = {
  candidate: '후보',
  confirmed: '확정',
}

/** 묶음 머리. '고객사', '저장소'처럼 이름만 있고 자료를 직접 담지 않는다 */
export interface CategoryGroup {
  id: CategoryGroupId
  name: string
}

/** 카테고리 설명서. 분류 기준, LLM 지시문의 근거, 색인의 일부를 겸한다 */
export interface CategoryDescription {
  /** 한 줄 설명. LLM 이 없으면 틀에 채운 문장 */
  oneLine: LlmText
  includes: string[]
  excludes: string[]
  representativeItemIds: ItemId[]
}

/** 확정까지 남은 조건. 세 줄이 모두 true 여야 확정으로 올릴 수 있다 */
export interface ConfirmChecklist {
  hasDescription: boolean
  /** 미확인 가정이 10% 이하인가 */
  assumptionsWithinLimit: boolean
  noOpenQuestions: boolean
}

/** 진단 줄. 임베딩이 켜져 있을 때만 보인다 */
export interface CategoryDiagnostics {
  cohesion: 'high' | 'medium' | 'low'
  overlaps: Array<{ categoryId: CategoryId; percent: number }>
  outliers: number
}

/** 후보가 수락되면 자료가 어디서 옮겨 오나. from 이 null 이면 미분류에서 */
export interface CandidateMove {
  from: CategoryId | null
  count: number
}

/** 후보일 때만 있는 정보 */
export interface CandidateInfo {
  /** 화면의 '묶음 #12' */
  clusterNo: number
  /**
   * 무엇을 보고 묶었나. embedding: 내용의 비슷함(로컬 임베딩) · structure: 파일명·경로·보낸 사람.
   * 임베딩이 꺼지면 embedding 기준 후보는 화면에서 사라진다.
   */
  basis: 'embedding' | 'structure'
  capability: Capability
  /** 자주 나오는 말 */
  frequentWords: string[]
  movesFrom: CandidateMove[]
}

export interface Category {
  id: CategoryId
  kind: CategoryKind
  stage: CategoryStage
  /**
   * 이름. 확정 카테고리는 사용자가 정한 이름이라 off 만 있다.
   * 후보는 LLM 이 없으면 구조에서 나온 이름(off), 있으면 LLM 이 지은 이름(on).
   * 예: { off: '임대차·보증금', on: '사무실 임대' }
   */
  name: ByLlm<string>
  /** 묶음 머리. 없으면 null */
  groupId: CategoryGroupId | null
  /** 색인 파일 이름에 쓰는 영문. 예: 'office-lease' → index/categories/office-lease.md */
  slug: string
  /** 화면에 보이는 건수 */
  count: number
  /** 목록에 실제로 들어 있는 건수. count 이하 */
  mockCount: number
  period: Period
  description: CategoryDescription | null
  /** 사람이 확인하지 않은 가정 건수 */
  unverifiedAssumptions: number
  openQuestionIds: QuestionId[]
  confirmChecklist: ConfirmChecklist
  diagnostics: CategoryDiagnostics | null
  /** 최근 7일 동안 늘어난 건수(지도 칸 구석의 '+23') */
  recent7d: number
  /** 저장소 변형일 때 */
  repoId: RepoId | null
  /** 후보일 때 */
  candidate: CandidateInfo | null
  /** 이 카테고리를 쓰는 데이터세트 */
  datasetIds: DatasetId[]
  /** 전송함 규칙에서 "절대 보내지 않음"으로 묶인 카테고리인지 */
  neverSend: boolean
}

// ───────────────────────────── 중복·버전 ─────────────────────────────

/** 중복의 세 단. 화면의 세 탭과 같다 */
export type DuplicateTier = 'identical' | 'near' | 'semantic'

export const DUPLICATE_TIER_LABEL: Record<DuplicateTier, string> = {
  identical: '완전 동일',
  near: '거의 동일',
  semantic: '내용이 같음',
}

export interface DuplicateGroup {
  id: DuplicateGroupId
  tier: DuplicateTier
  capability: Capability
  itemIds: ItemId[]
  /** 정리 공간에 남긴 대표 */
  representativeId: ItemId | null
  /** semantic 일 때 비슷함(%) */
  similarity: number | null
  /** 사용자의 판단. undecided 는 아직 고르지 않음. identical 은 자동으로 same */
  decision: 'undecided' | 'same' | 'version' | 'related' | 'separate'
  /** 화면에 보이는 한 줄 */
  text: string
}

/** 버전 사슬 */
export interface VersionChain {
  id: VersionChainId
  title: string
  /** 오래된 것부터 */
  itemIds: ItemId[]
  /** 정본. 정해지지 않았으면 null("정본이 정해지지 않은 버전 묶음") */
  canonicalId: ItemId | null
  /** 버전 사이의 변화 요약. itemIds 보다 하나 적다 */
  changes: LlmText[]
}
