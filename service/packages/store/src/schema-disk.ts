/**
 * 디스크 정리의 표 형식(이주 0013-disk · 0014-disk-drives · 0015-disk-cleanup). schema.ts 의 Database 가 이 표를 싣습니다.
 * 파일 내용과 해시는 어느 표에도 적지 않습니다. 지우기는 찾은 줄의 번호로만 하고, 경로는 서버가 이 표에서 짓습니다.
 */
import type { DiskCleanupId, DiskScanId, MemberId, WorkspaceId } from '@ragdb/contract'

type Millis = number

/** 「비울 것 찾기」 한 번 */
export interface DiskScanTable {
  id: DiskScanId
  workspace_id: WorkspaceId
  /** 'running' | 'done' | 'failed' | 'canceled' */
  status: string
  error: string | null
  /** 끝났을 때만: contract v1 의 DiskScanStats (JSON) */
  stats_json: string | null
  /** 끝낼 때 한 번 셈한 값: 훑은 드라이브 · 훑지 않은 곳 · 판정하지 않은 것의 합 · 합계 (JSON). 뺌 · 되돌리기 때 합계만 고칩니다 */
  summary_json: string | null
  started_at: Millis
  finished_at: Millis | null
  member_id: MemberId | null
}

/** 찾은 줄 */
export interface DiskFindingTable {
  scan_id: DiskScanId
  seq: number
  workspace_id: WorkspaceId
  /** 쓰지 않습니다(늘 빈 글자). 0013 의 NOT NULL 열이라 남아 있습니다 */
  survey_id: string
  /** 드라이브 뿌리의 열쇠('c:')와 원래 모양('C:\\'). 경로는 늘 root_path 에서 만듭니다 */
  root_key: string
  root_path: string
  /** 드라이브 이름표('C:') */
  place_label: string
  /** 드라이브 안의 상대 경로(구분자 /) */
  rel_path: string
  path_key: string
  name: string
  /** 'file' | 'dir' */
  entry_kind: string
  /** contract v1 의 DISK_RULES */
  rule: string
  /** 'listed' | 'held-recent' | 'held-cloud' | 'dismissed' | 'kept' | 'removed' | 'changed' | 'partial' | 'unverified'(뒤의 넷은 비우기가 만듭니다) */
  state: string
  /** 폴더는 안의 합(다른 곳과 함께 쓰는 크기는 빼고) */
  size_bytes: number | null
  /** 폴더만: 하드 링크라 지워도 돌아오지 않는 크기 */
  shared_bytes: number | null
  /** 1 이면 다 재지 못함(이보다 큽니다) */
  size_floor: number
  /** 폴더만 */
  file_count: number | null
  mtime_ms: Millis | null
  /** 규칙이 쓰는 짧은 글(본디 이름, 잠금 파일 이름, 갈래 낱말). 남길 벌을 못 정한 묶음의 줄에는 그 까닭 */
  detail: string | null
  /** 이 찾기 안에서만 뜻이 있는 저장소 번호(저장소 밖의 폴더는 그 폴더마다 하나) */
  repo_no: number | null
  repo_name: string | null
  /** 저장소(저장소 밖의 폴더면 그 폴더가 든 자리)의 곳 안 상대 경로. 곳 자신이면 빈 글자 */
  repo_rel: string | null
  repo_touched_ms: Millis | null
  /** "npm ci" 같은, 적어 주기만 하는 명령 */
  remake: string | null
  /** 이 찾기 안에서만 뜻이 있는 묶음 번호 */
  dup_group: number | null
  /** kept 줄: 'received' | 'tidy' | 'earliest' */
  keep_why: string | null
  /** 그 줄이 있는 알려진 곳: 'downloads' | 'desktop' | 'documents' | null (0014) */
  place_kind: string | null
}

/** 「크기와 나이로 보기」의 줄(0014). 찾기와 함께 태어나고 함께 지워집니다 */
export interface DiskSizeRowTable {
  scan_id: DiskScanId
  /** 'big' | 'old' | 'shots' | 'folders' */
  tab: string
  /** 갈래 안의 번호: 모든 드라이브의 담은 줄을 합쳐 크기 큰 것부터(같으면 path_key 차례), 0 부터 */
  no: number
  workspace_id: WorkspaceId
  drive_id: string
  drive_label: string
  root_key: string
  root_path: string
  rel_path: string
  path_key: string
  name: string
  /** 'file' | 'dir' */
  entry_kind: string
  size_bytes: number | null
  size_floor: number
  /** 폴더만 */
  file_count: number | null
  /** 파일만 */
  mtime_ms: Millis | null
  /** 크기만 잰 곳의 갈래: 'app-data' | 'tool-home' | 'cache' | 'program' | 'other-user'. 동기화 폴더 아래의 줄은 'cloud'. 그 밖은 null */
  area: string | null
}

/** "비울 것이 아님"으로 뺀 자리 */
export interface DiskDismissTable {
  workspace_id: WorkspaceId
  root_key: string
  path_key: string
  dismissed_at: Millis
  member_id: MemberId | null
}

/** 지우기를 켠 값(0015). 작업 공간마다 한 줄, 줄이 없으면 꺼짐 */
export interface DiskCleanupSettingTable {
  workspace_id: WorkspaceId
  /** 1 이면 켜짐 */
  enabled: number
  changed_at: Millis
  member_id: MemberId | null
}

/** 비우기 한 번(0015). 지우지 않습니다 */
export interface DiskCleanupRunTable {
  id: DiskCleanupId
  workspace_id: WorkspaceId
  scan_id: string
  /** 'running' | 'done' | 'stopped' | 'halted' | 'failed' */
  status: string
  error: string | null
  /** { purge: Sum, trash: Sum, total } — 확인 장에서 누른 숫자와 실행하려던 줄 수 */
  planned_json: string
  /** 끝날 때 한 번: contract v1 의 DiskCleanupTotals (JSON). 없으면 줄에서 셉니다 */
  totals_json: string | null
  /** 끝날 때 한 번: DiskCleanupState.drives (JSON) */
  drives_json: string | null
  started_at: Millis
  finished_at: Millis | null
  member_id: MemberId | null
}

/** 비우기의 줄 하나(0015). 찾은 줄에서 필요한 것을 베껴 둡니다 */
export interface DiskCleanupItemTable {
  run_id: DiskCleanupId
  /** 이 비우기 안의 차례(0 부터). 실행하려는 줄이 앞, 미리 뺀 줄이 뒤 */
  no: number
  workspace_id: WorkspaceId
  /** 그 찾기의 줄 번호 */
  seq: number
  root_key: string
  root_path: string
  rel_path: string
  path_key: string
  name: string
  /** 'file' | 'dir' */
  entry_kind: string
  rule: string
  /** 'purge' | 'trash' */
  way: string
  size_bytes: number | null
  /** 폴더: 하드 링크 파일의 크기(찾을 때의 값) */
  shared_bytes: number | null
  file_count: number | null
  /** 파일: 찾을 때의 고친 날 */
  mtime_ms: Millis | null
  remake: string | null
  repo_name: string | null
  /** contract v1 의 DISK_CLEANUP_OUTCOMES */
  outcome: string
  /** contract v1 의 DISK_CLEANUP_REASONS */
  reason: string | null
  /** 까닭 글에 끼울 짧은 값(오류 코드 · 남은 파일 수 · 지운 파일 수) */
  detail: string | null
  started_at: Millis | null
  finished_at: Millis | null
}
