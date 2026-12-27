/**
 * LLM 연결의 표 형식(이주 0011-llm). schema.ts 의 Database 가 이 표를 싣습니다.
 * 키(API 키)는 장부에 없습니다 — 데이터 폴더의 llm-keys.json 파일에만 둡니다.
 */
import type { MemberId, WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 작업 공간의 LLM 설정. 줄이 없으면 기본값 */
export interface LlmSettingTable {
  workspace_id: WorkspaceId
  /** 'anthropic' | 'openai'. null 이면 키가 있는 곳 가운데 첫째 */
  active_provider: string | null
  /** null 이면 기본 모델 */
  anthropic_model: string | null
  openai_model: string | null
  updated_at: Millis
}

/** '이 종류는 다시 묻지 않기' */
export interface LlmConsentTable {
  workspace_id: WorkspaceId
  /** question-suggest · category-polish · item-summary · drift-fix */
  kind: string
  granted_at: Millis
  member_id: MemberId | null
}

/** LLM 이 낸 제안 한 건(종류 · 대상마다 마지막 것 하나) */
export interface LlmResultTable {
  /** llm_<무작위 16진수> */
  id: string
  workspace_id: WorkspaceId
  kind: string
  /** 대상: 질문 ID · 카테고리 ID · 자료 ID · '<문서 자료 ID>|<이름 종류>|<이름>' */
  subject: string
  /** 대상이 자료일 때(요약 · 고칠 문장) */
  item_id: string | null
  /** 그때의 판. 지금 판과 다르면 '앞선 판의 것' */
  revision_id: string | null
  provider: string
  model: string
  /** 종류마다 다른 제안의 내용(JSON). 근거(reason)를 함께 싣습니다 */
  result_json: string
  /** high · medium · low */
  confidence: string | null
  input_tokens: number
  output_tokens: number
  /** 이 호출의 전송 기록 */
  egress_id: string | null
  created_at: Millis
}
