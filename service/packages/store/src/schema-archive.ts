/**
 * 압축 파일에서 꺼낸 자료와 파일 하나짜리 수집 경로의 표 형식(이주 0004-archive-scope). schema.ts 의 Database 가 이 표들을 싣습니다.
 */
import type { ItemId, SourceId, WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 압축 파일에서 꺼낸 자료 하나의 출처 */
export interface ArchiveMemberTable {
  workspace_id: WorkspaceId
  /** 꺼낸 자료 */
  item_id: ItemId
  /** 그 자료가 들어 있던 압축 파일 자료(겹쳐 든 압축 파일이면 바로 위의 것) */
  parent_item_id: ItemId
  /** 압축 파일 안의 경로(보여 줄 모양, 구분자 /) */
  inner_path: string
  /** 겹친 깊이. 디스크의 압축 파일에서 바로 꺼냈으면 1 */
  depth: number
  created_at: Millis
}

/** 파일 하나만 가리키는 수집 경로의 범위. 줄이 없으면 수집 경로는 뿌리 폴더 전체입니다 */
export interface SourceScopeTable {
  workspace_id: WorkspaceId
  source_id: SourceId
  /** 뿌리 폴더 안의 상대 경로(보여 줄 모양). 지금은 파일 이름 하나 */
  scope_path: string
  created_at: Millis
}
