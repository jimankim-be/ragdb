/**
 * ID 규칙.
 *
 * 모든 ID 는 `<접두어>_<이름>` 모양의 문자열이다. 접두어만 보면 무엇을 가리키는지 알 수 있고,
 * 형식 검사가 "자료 ID 자리에 카테고리 ID 를 넣는" 실수를 잡아 준다.
 *
 * - 이름 부분은 영문 소문자·숫자·밑줄만 쓴다(주소에 그대로 들어간다).
 * - 사람·거래처·카테고리·수집 경로·데이터세트은 뜻이 드러나는 이름을 쓸 수 있다
 *   (예: cat_tax, src_gmail_export).
 * - 자료처럼 수가 많은 것은 번호나 16진수를 쓴다(아래 ITEM_ID_RULE).
 */

/** 자료(원본 한 건, 또는 정리 공간의 자료 한 건). 예: itm_8f3a21, itm_b00042 */
export type ItemId = `itm_${string}`
/** 사람 사전의 사람. 예: per_yoon_seojin */
export type PersonId = `per_${string}`
/** 거래처·기관. 예: org_dodam */
export type OrgId = `org_${string}`
/** 사람 또는 거래처(보낸 사람, 작성자, 관련 인물 자리에 쓴다) */
export type PartyId = PersonId | OrgId
/** 로그인하는 구성원. 예: mem_seojin */
export type MemberId = `mem_${string}`
/** 일감(면의 "프로젝트"). 예: wp_garam. 제품의 프로젝트(ProductProjectId)와 다르다 */
export type WorkProjectId = `wp_${string}`
/** 소스코드 저장소. 예: repo_shop_backend */
export type RepoId = `repo_${string}`
/** 수집 경로. 예: src_gdrive_sync */
export type SourceId = `src_${string}`
/** 투입 묶음. 예: bat_0031 (네 자리 번호) */
export type BatchId = `bat_${string}`
/** 카테고리(후보, 확정, 저장소 모두). 예: cat_tax, cat_office_lease, cat_repo_shop_backend */
export type CategoryId = `cat_${string}`
/** 카테고리 묶음 머리(자료를 직접 담지 않는다). 예: grp_clients */
export type CategoryGroupId = `grp_${string}`
/** 데이터세트. 예: ds_company_ops */
export type DatasetId = `ds_${string}`
/** 데이터세트의 판. 예: ds_company_ops@v3 */
export type BuildId = `${DatasetId}@v${number}`
/** 조각. 예: chk_company_ops_v3_000123 */
export type ChunkId = `chk_${string}`
/** 규칙. 예: rule_quote_by_client */
export type RuleId = `rule_${string}`
/** 가정. 예: asm_0007 */
export type AssumptionId = `asm_${string}`
/** 질문 카드. 예: q_sensitive_rrn */
export type QuestionId = `q_${string}`
/** 제안 카드. 예: sug_cand_office_lease */
export type SuggestionId = `sug_${string}`
/** 전송함 요청. 예: out_classify_212 */
export type OutboxRequestId = `out_${string}`
/** 전송 기록 한 줄. 예: tx_1220_1410 */
export type TransmissionId = `tx_${string}`
/** LLM 연결. 예: llm_claude_api */
export type LlmConnectionId = `llm_${string}`
/** 활동 기록 한 줄. 예: act_000231 */
export type ActivityId = `act_${string}`
/** 중복 묶음. 예: dup_quote_pdf */
export type DuplicateGroupId = `dup_${string}`
/** 버전 사슬. 예: vc_112 */
export type VersionChainId = `vc_${string}`
/** 코디네이터 대화 대본. 예: dlg_01_first_report */
export type DialogueId = `dlg_${string}`
/** 시험 질문. 예: tq_company_ops_01 */
export type TestQuestionId = `tq_${string}`

/**
 * 제품의 프로젝트(위쪽 띠에서 바꾸는 것). 예: prj_main.
 * 여기서는 ID 의 모양만 정한다. 어떤 프로젝트가 있는지는 서버가 알려 준다.
 */
export type ProductProjectId = `prj_${string}`

/** 접두어 표. */
export const ID_PREFIX = {
  item: 'itm_',
  person: 'per_',
  org: 'org_',
  member: 'mem_',
  workProject: 'wp_',
  productProject: 'prj_',
  repo: 'repo_',
  source: 'src_',
  batch: 'bat_',
  category: 'cat_',
  categoryGroup: 'grp_',
  dataset: 'ds_',
  chunk: 'chk_',
  rule: 'rule_',
  assumption: 'asm_',
  question: 'q_',
  suggestion: 'sug_',
  outboxRequest: 'out_',
  transmission: 'tx_',
  llmConnection: 'llm_',
  activity: 'act_',
  duplicateGroup: 'dup_',
  versionChain: 'vc_',
  dialogue: 'dlg_',
  testQuestion: 'tq_',
} as const

/**
 * 자료 ID 의 두 갈래. 서로 겹치지 않게 모양을 나눴다.
 * - 대표 자료(본문까지 쓴 것): `itm_` + 16진수 여섯 자리. 첫 글자는 b 가 아니다. 예: itm_8f3a21
 * - 목록용 자료(스크립트가 만든 것): `itm_b` + 숫자 다섯 자리. 예: itm_b00042
 */
export const ITEM_ID_RULE = {
  featured: /^itm_[0-9ac-f][0-9a-f]{5}$/,
  bulk: /^itm_b\d{5}$/,
} as const

export function isFeaturedItemId(id: string): id is ItemId {
  return ITEM_ID_RULE.featured.test(id)
}

export function isBulkItemId(id: string): id is ItemId {
  return ITEM_ID_RULE.bulk.test(id)
}

/** 목록용 자료 ID 를 만든다. bulkItemId(42) → 'itm_b00042' */
export function bulkItemId(seq: number): ItemId {
  return `itm_b${String(seq).padStart(5, '0')}`
}

/** 투입 묶음 ID 를 만든다. batchId(31) → 'bat_0031' */
export function batchId(no: number): BatchId {
  return `bat_${String(no).padStart(4, '0')}`
}

/** 판 ID 를 만든다. buildId('ds_company_ops', 3) → 'ds_company_ops@v3' */
export function buildId(datasetId: DatasetId, version: number): BuildId {
  return `${datasetId}@v${version}`
}
