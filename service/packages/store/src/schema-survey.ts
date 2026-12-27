/**
 * 살펴보기의 표 형식(이주 0012-survey). schema.ts 의 Database 가 이 표를 싣습니다.
 * 파일 내용과 해시는 어느 표에도 적지 않습니다.
 */
import type { BatchId, MemberId, SourceId, SurveyId, WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 살펴보기 한 번 */
export interface SurveyTable {
  id: SurveyId
  workspace_id: WorkspaceId
  /** 살펴본 폴더(보여 줄 모양) */
  root_path: string
  /** 뿌리 열쇠(core 의 toRootKey). 같은 곳의 새 살펴보기가 끝나면 앞의 것을 지웁니다 */
  root_key: string
  /** 'downloads' | 'desktop' | 'documents' | 'source' | 'picked' */
  place_kind: string
  /** 'onedrive' 또는 null */
  cloud: string | null
  /** 이미 넣은 곳이면 그 수집 경로 */
  source_id: SourceId | null
  /** 'running' | 'done' | 'failed' | 'canceled' */
  status: string
  /** 'mixed' | 'tidy' | 'repo'. 끝나기 전에는 null */
  verdict: string | null
  verdict_reason: string | null
  /** 줄 수(= survey_entry 의 줄 수) */
  total_files: number
  total_bytes: number
  oldest_mtime_ms: Millis | null
  /** 1 이면 한도에서 멈춘 것 */
  truncated: number
  error: string | null
  started_at: Millis
  finished_at: Millis | null
  member_id: MemberId | null
}

/** 살펴본 줄 */
export interface SurveyEntryTable {
  survey_id: SurveyId
  seq: number
  workspace_id: WorkspaceId
  /** 살펴본 폴더 안의 상대 경로(구분자 /). 뿌리가 저장소인 줄은 빈 글자 */
  rel_path: string
  path_key: string
  name: string
  /** 확장자(점 없이, 소문자) */
  extension: string
  /** 'file' | 'repo' | 'chunk' */
  entry_kind: string
  size_bytes: number | null
  mtime_ms: Millis | null
  /** 종류 묶음(contract v1 의 TypeGroup) */
  type_group: string
  /** 무더기(contract v1 의 BundleKey) */
  bundle: string
  /** 이 무더기에 든 까닭의 key: ext · name-word · copy-name · same-content · already-have · already-received · old · recent · repo-root · pruned-dir · rule:<사유> · link · partial-download · no-ext · unreadable */
  why: string
  why_detail: string | null
  /** 낱개 선택. null 이면 무더기의 값 */
  picked: number | null
  /** 받기로 넘긴 묶음. 아직 두었으면 null */
  batch_id: BatchId | null
}

/** 이 곳의 지난 선택 */
export interface SurveyChoiceTable {
  workspace_id: WorkspaceId
  root_key: string
  bundle: string
  picked: number
  updated_at: Millis
}
