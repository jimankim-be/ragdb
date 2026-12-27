/**
 * 격리 구역의 표 형식(이주 0002-quarantine). schema.ts 의 Database 가 이 표들을 싣습니다.
 */
import type { ItemId, MemberId, RevisionId, SensitiveType, SourceId, WorkspaceId } from '@ragdb/contract'

type Millis = number
type Bool = 0 | 1

/** 내용 하나를 격리 규칙으로 검사한 기록. 걸린 것이 없어도 남습니다(다시 검사할 것을 고르는 데 씁니다) */
export interface ContentScreeningTable {
  workspace_id: WorkspaceId
  sha256: string
  /** 검사에 쓴 규칙의 판(core 의 SCREENING_RULES_VERSION) */
  rules_version: string
  screened_at: Millis
}

/** 내용 하나에서 규칙 하나가 걸린 결과. 찾은 값 자체는 적지 않습니다(가린 꼴만) */
export interface ContentFindingTable {
  workspace_id: WorkspaceId
  sha256: string
  /** 찾은 주체. 규칙 검사는 'rule'. LLM 보강이 생기면 다른 값으로 같은 표에 얹습니다 */
  detector: string
  rule_id: string
  type: SensitiveType
  kind: 'secret' | 'sensitive'
  /** 걸린 자리 수 */
  hit_count: number
  /** 서로 다른 값의 수 */
  distinct_count: number
  /** 격리 기준을 넘었으면 1. 0 은 후보로만 남긴 것 */
  active: Bool
  /** 확신 정도: 'high' | 'medium' | 'low' */
  confidence: string
  /** [{ line, masked }] — 읽어 낸 글의 줄 번호와 가린 값 */
  samples_json: string
  /** 근거를 적는 자리(규칙 검사는 비워 둡니다) */
  note: string | null
  created_at: Millis
}

/** 자료에 내린 결정의 기록. keep = 괜찮음(검색에 넣음), mask = 계속 가림, pending = 결정을 되돌림 */
export interface QuarantineDecisionTable {
  workspace_id: WorkspaceId
  item_id: ItemId
  /** 자료 안에서의 순번(1부터). 가장 큰 줄이 지금 결정입니다 */
  seq: number
  decision: 'keep' | 'mask' | 'pending'
  /** 결정할 때 걸려 있던 규칙 이름들. 내용이 바뀌어 여기에 없는 규칙이 새로 걸리면 다시 묻습니다 */
  rule_ids_json: string
  revision_id: RevisionId | null
  decided_by_member_id: MemberId
  decided_at: Millis
}

/** 수집 경로에서 꺼 둔 규칙. 줄이 있으면 꺼진 것입니다 */
export interface SourceRuleOffTable {
  workspace_id: WorkspaceId
  source_id: SourceId
  rule_id: string
  off_by_member_id: MemberId
  off_at: Millis
}
