/**
 * 데이터세트와 써 내기 기록의 표 형식(이주 0007-datasets). schema.ts 의 Database 가 이 표들을 싣습니다.
 */
import type { WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 이름 붙인 자료 묶음. 자료 목록이 아니라 고르는 조건을 저장합니다 */
export interface DatasetTable {
  /** 'dst_' 로 시작 */
  id: string
  workspace_id: WorkspaceId
  name: string
  /** 한 줄 소개. 없으면 빈 글자 */
  note: string
  /** 고르는 조건(contract v1 의 DatasetRecipe). JSON */
  recipe_json: string
  /** 조각 나누기 설정(contract v1 의 ChunkOptions). JSON */
  chunk_json: string
  created_at: Millis
  updated_at: Millis
  /** 지운 시각. 써 낸 파일은 건드리지 않습니다 */
  deleted_at: Millis | null
}

/** 써 낸 기록 한 줄 */
export interface ExportRunTable {
  /** 'exp_' 로 시작 */
  id: string
  workspace_id: WorkspaceId
  /** 'index': .md 색인 · 'dataset': 조각 jsonl */
  kind: string
  dataset_id: string | null
  /** 써 낸 폴더의 절대 경로 */
  out_dir: string
  at: Millis
  /** 무엇을 몇 건 썼는지(JSON) */
  summary_json: string
}
