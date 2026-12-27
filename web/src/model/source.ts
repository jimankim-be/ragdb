import type { Capability, CountLine, IsoDateTime, LlmText, Period } from './common'
import type { BatchId, MemberId, RepoId, SourceId } from './ids'
import type { ReadFailureReason, StorageMode } from './item'

/**
 * 수집 경로와 투입 묶음의 형식.
 */

/** 무엇을 받는 경로인가. 연결 마법사의 네 가지 변형(mail·drive·code·mcp)에 folder(던져 넣기)를 더했다 */
export type SourceKind = 'mail' | 'drive' | 'code' | 'folder' | 'mcp'

/** 경로 추가 타일의 세 묶음 */
export type SourceLayer = 'manual' | 'auto' | 'mcp'

export const SOURCE_LAYER_LABEL: Record<SourceLayer, string> = {
  manual: '수동',
  auto: '자동',
  mcp: 'MCP',
}

/** 받는 방법 */
export type SourceMethod =
  | 'drop' // 파일·폴더를 던져 넣음(수동)
  | 'export-file' // 메일함 내보내기 파일(수동)
  | 'sync-folder' // 내 컴퓨터에 동기화된 폴더를 감시(자동)
  | 'watch-folder' // 로컬 폴더 감시(자동)
  | 'account' // 계정을 연결해 계속 받기(자동)
  | 'git-url' // git 주소 복제·주기적 가져오기(자동)
  | 'mcp-server' // MCP 서버의 읽기 도구를 부름

export const SOURCE_METHOD_LABEL: Record<SourceMethod, string> = {
  drop: '던져 넣기',
  'export-file': '내보내기 파일',
  'sync-folder': '동기화 폴더',
  'watch-folder': '폴더 감시',
  account: '계정 연결',
  'git-url': 'git 주소',
  'mcp-server': 'MCP',
}

export type SourceStatus =
  | 'ok' // 받기를 마침(수동)
  | 'watching' // 감시 중(자동)
  | 'receiving' // 받는 중
  | 'paused' // 잠시 멈춤
  | 'reauth-needed' // 재인증 필요
  | 'error'

export const SOURCE_STATUS_LABEL: Record<SourceStatus, string> = {
  ok: '받음',
  watching: '감시 중',
  receiving: '받는 중',
  paused: '잠시 멈춤',
  'reauth-needed': '재인증 필요',
  error: '오류',
}

/** 이 연결이 할 수 있는 것과 없는 것 */
export interface SourcePermission {
  label: string
  allowed: boolean
}

/** 받기 전 범위 미리보기 */
export interface SourcePreview {
  /** 그 자리에 있는 전체 */
  totalCount: number
  totalBytes: number
  /** 받을 것 */
  receiveCount: number
  receiveText: string
  /** 빼는 것. 예: 동영상 214개(38GB) */
  skipped: Array<{ label: string; count: number; bytes: number | null }>
  estimatedMinutes: number
  /** 받으면 늘어나는 용량 */
  extraBytes: number
  /** 폴더별 건수 나무(체크 상자로 켜고 끔) */
  folders: Array<{ path: string; count: number; included: boolean }>
}

/** 깔때기에서 이 경로가 차지하는 몫. 다섯 경로를 더하면 전체 깔때기와 같다 */
export interface SourceFunnel {
  /** 수집됨(원본 보관소) */
  raw: number
  readFailed: number
  /** 받았지만 정리에서 뺌 */
  excluded: number
  /** 읽음 = raw − readFailed − excluded */
  read: number
  unclassified: number
  /** 분류됨 = read − unclassified */
  classified: number
}

export interface Source {
  id: SourceId
  /** 카드에 보이는 이름. 예: 'Gmail(내보내기 파일)' */
  name: string
  kind: SourceKind
  layer: SourceLayer
  method: SourceMethod
  /** 서비스 이름. 예: 'Gmail', 'Google Drive'. 로컬 폴더면 null */
  provider: string | null
  /** 자리. 예: 'G:\\내 드라이브', 'takeout-2026-12-20.mbox' */
  location: string
  status: SourceStatus
  /** 상태에 덧붙이는 말. 예: '마지막 변화 3분 전', '2026-12-20에 넣음' */
  statusText: string
  storage: StorageMode
  funnel: SourceFunnel
  /** 자료의 날짜 범위 */
  period: Period | null
  addedAt: IsoDateTime
  lastReceivedAt: IsoDateTime | null
  /** 자동 반영. 수동 경로는 null */
  autoSync: { enabled: boolean; intervalText: string } | null
  permissions: SourcePermission[]
  preview: SourcePreview | null
  /** 경로 종류별로 카드에 덧붙는 사실. 예: 라벨 14개, 첨부 2,130개 */
  facts: Array<{ label: string; value: string }>
  /** 받을 때 뜬 경고. 예: Google 문서 412개는 바로가기로만 있어 내용을 읽을 수 없습니다 */
  warnings: string[]
  /** 저장소를 담은 경로일 때 */
  repoIds: RepoId[]
  /** MCP 경로일 때 */
  mcp: {
    serverName: string
    operator: string
    toolsTotal: number
    toolsRead: number
    /** 도구 짝짓기. 예: 목록 → search_files */
    mapping: Array<{ role: string; tool: string | null }>
    limitsText: string
  } | null
  ownerId: MemberId
}

// ───────────────────────────── 투입 묶음 ─────────────────────────────

/** 수집 영수증 */
export interface BatchReceipt {
  /** 훑은 파일 수 */
  scanned: number
  /** 처음부터 받지 않은 것(동영상, 설치 파일, 의존성 폴더 등 기본 제외) */
  notReceived: number
  notReceivedLines: CountLine[]
  /** 받음(원본 보관소에 들어옴) = scanned − notReceived */
  received: number
  /** 받은 것 가운데 이미 같은 내용이 있던 것 */
  alreadyHad: number
  /** 받았지만 정리에서 뺀 것 */
  excluded: number
  excludedLines: CountLine[]
  readFailed: number
  readFailedLines: CountLine<ReadFailureReason>[]
}

/** 판정 보고. 여섯 칸을 더하면 받은 건수와 같다 */
export interface BatchVerdict {
  /** 기존 카테고리에 넣음 */
  classified: number
  /** 몇 곳에 넣었나 */
  classifiedInto: number
  /** 새 카테고리 후보에 묶인 건수 */
  newCandidateItems: number
  newCandidates: number
  /** 중복이라 묶음 */
  duplicates: number
  /** 판단이 어려워 질문으로 올린 건수 */
  askedItems: number
  questions: number
  excluded: number
  readFailed: number
  /** 이웃 기준으로 확정한 건수와 LLM 에 물어야 했던 건수. 임베딩이 켜져 있을 때만 보인다 */
  byNeighbors: number
  neededLlm: number
  /** 보고 문장. off 는 고정 문장 틀에 숫자를 채운 것, on 은 LLM 이 쓴 서술 문장 */
  text: LlmText
  capability: Capability
}

export type BatchStatus = 'receiving' | 'reading' | 'classifying' | 'done' | 'reverted'

export const BATCH_STATUS_LABEL: Record<BatchStatus, string> = {
  receiving: '받는 중',
  reading: '읽어 내는 중',
  classifying: '분류 중',
  done: '끝남',
  reverted: '되돌림',
}

/** 누가 넣었나. my-claude 는 "내 Claude 가 대신 넣음" */
export type BatchActor = { type: 'member'; memberId: MemberId } | { type: 'auto' } | { type: 'my-claude' }

export interface Batch {
  id: BatchId
  /** 화면의 '묶음 #31' */
  no: number
  sourceId: SourceId
  method: SourceMethod
  /** 무엇을 넣었나. 예: '내려받기/ 폴더' */
  label: string
  startedAt: IsoDateTime
  finishedAt: IsoDateTime | null
  by: BatchActor
  status: BatchStatus
  receipt: BatchReceipt
  /** 판정 보고. 분류가 끝나기 전에는 null */
  verdict: BatchVerdict | null
}
