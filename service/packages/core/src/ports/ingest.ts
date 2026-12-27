/**
 * Ingest 포트 — 수집. 두 걸음으로 나뉩니다: 훑기(scan) → 받기(receive).
 *
 *   registerSource  경로로 수집 경로를 찾거나 만듭니다(뿌리 열쇠가 같으면 같은 수집 경로).
 *                   파일 경로를 주면 '부모 폴더 수집 경로 + 그 파일만의 범위'가 됩니다(scopePath 로 돌려줌).
 *   preview         받기 전 범위 미리보기(장부에 적지 않음)
 *   scan            훑은 줄을 batch_entry 에 적습니다. 제외·받지 않음은 여기서 판정이 끝나고, 받을 후보는 '대기'로 남습니다.
 *                   걷다가 만난 .git 은 git_repo 로 등록하고 그 안은 그 저장소의 git 목록으로 훑습니다.
 *   receive         '대기' 줄을 limit 개까지 받습니다(해시, 보관, item·item_revision 기록). 다시 불러도 같은 결과가 됩니다
 *   receipt         batch_entry 를 세어 영수증을 냅니다(저장하지 않고 셉니다)
 *
 * 구현: packages/ingest. git 호출 규칙과 파일 시스템 규칙은 구현이 지킵니다.
 * 쓰기는 store 의 쓰기 트랜잭션 도우미만 씁니다.
 */
import type {
  BatchId,
  EntryCounts,
  ScanMode,
  SourceId,
  SourceKind,
  SourceKindChoice,
  SourceMethod,
  StorageChoice,
  StorageMode,
} from '@ragdb/contract'
import type { PortResult } from '../result.ts'
import type { Scope } from '../scope.ts'

export interface RegisterSourceInput {
  /** 이 PC 의 절대 경로. 폴더 또는 파일 하나 */
  path: string
  /** 보일 이름. 없으면 폴더 이름 */
  name?: string
  /** 수집 경로의 종류. 기본 auto(뿌리에 .git 이 있으면 git, 아니면 folder). 동기화 폴더는 sync */
  kind?: SourceKindChoice
  /** 보관 방식의 기본값을 바꿉니다. 없으면 종류에 따른 기본값(contract 의 defaultStorageFor) */
  storage?: StorageChoice
}

export interface RegisteredSource {
  sourceId: SourceId
  /** false 면 이미 있던 수집 경로 */
  created: boolean
  name: string
  /** 보여 줄 뿌리 경로 */
  rootPath: string
  rootKey: string
  kind: SourceKind
  method: SourceMethod
  /** 이 수집 경로의 보관 방식 기본값 */
  storage: StorageMode
  /** 받은 경로가 파일이었으면 그 파일의 상대 경로(보여 줄 모양). 폴더면 null */
  scopePath: string | null
}

export interface IngestOptions {
  /** 이 묶음의 보관 방식. 없으면 수집 경로의 기본값. 복사 방식에서도 상한을 넘는 파일은 위치만 기억합니다 */
  storage?: StorageChoice
  /** true 면 크기와 고친 시각이 같아도 해시를 다시 계산합니다(--rehash) */
  rehash?: boolean
  /** 복사 상한(바이트). 기본 DEFAULT_COPY_LIMIT_BYTES */
  copyLimitBytes?: number
  /** auto: .git 이 있고 git 이 되면 git 목록, 아니면 폴더 걷기 */
  mode?: 'auto' | 'git' | 'walk'
  /**
   * 범위(수집 경로 안의 상대 경로: 폴더나 파일 하나). 없으면 수집 경로 전체.
   * '이번 훑기에 안 나온 자료는 사라짐' 판정은 이 범위 안에서만 합니다.
   */
  scopePath?: string | null
  /**
   * 수집 경로 안의 상대 경로 목록(구분자 /). 주면 폴더를 걷지 않고 그 경로만 살펴(lstat) 훑은 줄을 만듭니다.
   * 이름 규칙·링크 검사·0바이트 판정은 그대로입니다. 살펴보기에서 고른 파일만 받을 때 씁니다.
   */
  onlyPaths?: readonly string[]
  /**
   * 폴더 걷기에서 안으로 들어가지 않을 폴더의 상대 경로 목록(구분자 /). 만나면 폴더 줄 하나를 '제외(skipped-dir)'로 적습니다.
   * 살펴보기의 '통째로 받기'가 살펴보기에서 안을 보지 않은 폴더와 따로 받은 저장소를 넘겨줍니다.
   */
  skipPaths?: readonly string[]
  /** 폴더 걷기에서 어디서든 안으로 들어가지 않을 폴더 이름(소문자). 만나면 폴더 줄 하나를 '제외(skipped-dir)'로 적습니다 */
  skipDirNames?: readonly string[]
}

export interface ReasonCount {
  key: string
  count: number
  bytes: number | null
}

export interface IngestPreview {
  sourceId: SourceId
  scanMode: ScanMode
  /** 이 범위에서 찾은 git 저장소 수 */
  repos: number
  total: { count: number; bytes: number }
  receive: { count: number; bytes: number }
  /** 제외 + 받지 않음의 사유별 건수 */
  skipped: ReasonCount[]
  /** 받으면 보관소가 늘어나는 용량 */
  extraBytes: number
}

export interface ScanResult {
  sourceId: SourceId
  batchId: BatchId
  batchNo: number
  scanMode: ScanMode
  /** 이 범위에서 찾은(등록하거나 갱신한) git 저장소 수 */
  repos: number
  /** 훑은 줄 수 */
  scanned: number
  /** 받을 후보('대기') 줄 수 */
  pending: number
}

export interface ReceiveResult {
  batchId: BatchId
  /** 이번에 판정한 줄 수 */
  processed: number
  /** 아직 '대기'인 줄 수. 0 이면 받기가 끝난 것 */
  remaining: number
}

export interface IngestReceipt {
  sourceId: SourceId
  batchId: BatchId
  batchNo: number
  scanMode: ScanMode
  counts: EntryCounts
  /** 새로 생긴 자료 수(새 경로) */
  newItems: number
  /** 새로 생긴 판 수(새 자료의 첫 판 포함) */
  newRevisions: number
  /** 이번에 보관소에 새로 저장한 blob 수 */
  blobsCreated: number
  /** 받았지만 blob 은 이미 있던 줄 수 */
  blobsReused: number
  /** 위치만 기억한 줄 수 */
  referenced: number
  /** 위치만 기억했고 커밋으로도 되살릴 수 없는 판 수('되살릴 수 없음' 표시) */
  unrecoverable: number
  /** 이번 훑기(범위 안)에 나오지 않아 '원본에서 사라짐'으로 적은 자료 수 */
  vanished: number
  /** '비밀 의심'으로 적은 자료 수 */
  secretSuspects: number
}

export interface Ingest {
  registerSource(scope: Scope, input: RegisterSourceInput): Promise<PortResult<RegisteredSource>>
  preview(scope: Scope, sourceId: SourceId, options?: IngestOptions): Promise<PortResult<IngestPreview>>
  scan(scope: Scope, sourceId: SourceId, options?: IngestOptions): Promise<PortResult<ScanResult>>
  receive(scope: Scope, batchId: BatchId, options?: { limit?: number }): Promise<PortResult<ReceiveResult>>
  receipt(scope: Scope, batchId: BatchId): Promise<PortResult<IngestReceipt>>
}
