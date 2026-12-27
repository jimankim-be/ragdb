/**
 * 흐름의 걸음 — 훑기 → 받기 → 읽기 → 색인.
 *
 *   scan_source    수집 경로(의 범위)를 훑어 batch_entry 를 적습니다            → Ingest.scan
 *   receive_files  '대기' 줄을 RECEIVE_CHUNK 개씩 받습니다                      → Ingest.receive
 *   extract_blob   원본 하나를 읽어 글을 뽑습니다                               → Extractor.extractBlob
 *   index_text     자료 판 하나를 낱말 색인에 넣습니다                          → SearchIndex.indexRevision
 *
 * 여기에는 걸음의 이름, 작업 내용(payload)의 모양, 겹침 방지 키, 기본 제한 시간만 있습니다.
 * 걸음을 실제로 잇는 처리기(일꾼 조립 파일)는 apps/server/src/worker-assembly.ts 에 있습니다.
 * 작업은 작고, 같은 입력이면 같은 결과가 되게 만듭니다(꺼졌다 켜면 만료된 빌림을 대기로 돌려 이어 갑니다).
 * 진행률은 저장하지 않고 묶음별 작업 수와 batch_entry·derivation 을 세어 냅니다.
 */
import type { BatchId, Capability, ItemId, RevisionId, SourceId, StorageChoice } from '@ragdb/contract'
import type { NewJob } from './ports/job-queue.ts'

export const JOB_KINDS = {
  scanSource: 'scan_source',
  receiveFiles: 'receive_files',
  extractBlob: 'extract_blob',
  indexText: 'index_text',
} as const
export type PipelineJobKind = (typeof JOB_KINDS)[keyof typeof JOB_KINDS]

/** receive_files 한 번에 받는 줄 수 */
export const RECEIVE_CHUNK = 200

export interface ScanSourcePayload {
  sourceId: SourceId
  /** 범위(상대 경로). null 이면 수집 경로 전체 */
  scopePath: string | null
  storage: StorageChoice | null
  rehash: boolean
  mode: 'auto' | 'git' | 'walk'
}

export interface ReceiveFilesPayload {
  batchId: BatchId
  limit: number
}

export interface ExtractBlobPayload {
  /** 원본의 내용 해시 */
  sha256: string
  /** 형식 판별에 쓰는 파일 이름 */
  fileName: string
  sizeBytes: number
  /** 이 읽기를 부른 자료 판(읽고 나서 index_text 를 잇는 데 씁니다) */
  itemId: ItemId
  revisionId: RevisionId
}

export interface IndexTextPayload {
  revisionId: RevisionId
}

export interface PipelinePayloads {
  scan_source: ScanSourcePayload
  receive_files: ReceiveFilesPayload
  extract_blob: ExtractBlobPayload
  index_text: IndexTextPayload
}

export interface PipelineStep {
  kind: PipelineJobKind
  /** 화면과 명령줄에 보이는 이름 */
  label: string
  /** 이 걸음을 맡는 포트 */
  port: 'Ingest.scan' | 'Ingest.receive' | 'Extractor.extractBlob' | 'SearchIndex.indexRevision'
  /** 끝나면 잇는 걸음. 마지막이면 null */
  next: PipelineJobKind | null
  /** 작업 하나의 제한 시간(밀리초). 넘기면 주 스레드가 일꾼을 끝내고 시도 횟수를 올립니다 */
  timeoutMs: number
  maxAttempts: number
  grade: Capability
  /** 큰 값이 먼저. 앞 걸음을 먼저 비워 영수증이 빨리 나오게 합니다 */
  priority: number
}

export const PIPELINE_STEPS: readonly PipelineStep[] = [
  { kind: 'scan_source', label: '훑기', port: 'Ingest.scan', next: 'receive_files', timeoutMs: 10 * 60_000, maxAttempts: 2, grade: 'none', priority: 40 },
  { kind: 'receive_files', label: '받기', port: 'Ingest.receive', next: 'extract_blob', timeoutMs: 10 * 60_000, maxAttempts: 3, grade: 'none', priority: 30 },
  { kind: 'extract_blob', label: '읽기', port: 'Extractor.extractBlob', next: 'index_text', timeoutMs: 2 * 60_000, maxAttempts: 2, grade: 'none', priority: 20 },
  { kind: 'index_text', label: '색인', port: 'SearchIndex.indexRevision', next: null, timeoutMs: 60_000, maxAttempts: 3, grade: 'none', priority: 10 },
]

export function pipelineStep(kind: PipelineJobKind): PipelineStep {
  const step = PIPELINE_STEPS.find((candidate) => candidate.kind === kind)
  if (step === undefined) throw new Error(`흐름에 없는 걸음입니다: ${kind}`)
  return step
}

/** 겹침 방지 키. 같은 키로 두 번 넣으면 한 줄만 남습니다 */
export const dedupeKeys = {
  scanSource: (batchId: BatchId) => `scan_source:${batchId}`,
  /** 받기는 묶음마다 한 줄만 대기열에 있고, 남은 줄이 있으면 끝날 때 다음 줄을 넣습니다(seq 로 구분) */
  receiveFiles: (batchId: BatchId, seq: number) => `receive_files:${batchId}:${seq}`,
  /** 같은 원본은 한 번만 읽습니다(자료가 여럿이어도) */
  extractBlob: (sha256: string) => `extract_blob:${sha256}`,
  /**
   * 다시 읽기: 읽어 낸 글의 파일이 없어졌거나, 사라졌던 원본이 제자리로 돌아왔을 때 씁니다.
   * 처음 읽기의 키는 끝난 줄(done)로 남아 있어 같은 키로는 다시 들어가지 않으므로, 까닭(묶음 ID 등)을 붙여 새 줄로 넣습니다.
   * 같은 까닭으로 두 번 넣으면 한 줄만 남습니다.
   */
  extractBlobAgain: (sha256: string, why: string) => `extract_blob:${sha256}:${why}`,
  indexText: (revisionId: RevisionId) => `index_text:${revisionId}`,
}

/** 걸음의 기본값(제한 시간, 시도 횟수, 등급, 우선순위)을 채운 NewJob 을 만듭니다 */
export function pipelineJob<K extends PipelineJobKind>(
  kind: K,
  payload: PipelinePayloads[K],
  extra: { batchId?: BatchId | null; dedupeKey?: string | null; runAfter?: number } = {},
): NewJob {
  const step = pipelineStep(kind)
  return {
    kind,
    payload: { ...payload },
    batchId: extra.batchId ?? null,
    dedupeKey: extra.dedupeKey ?? null,
    priority: step.priority,
    executor: 'node',
    capability: null,
    grade: step.grade,
    maxAttempts: step.maxAttempts,
    timeoutMs: step.timeoutMs,
    ...(extra.runAfter === undefined ? {} : { runAfter: extra.runAfter }),
  }
}

/**
 * 읽어 낸 글의 줄(derivation, 종류 text, 상태 done)에 적는 덧말: 위치만 기억한 원본이 바뀌었거나 사라져,
 * 이 글을 원본에서 다시 만들 수 없게 됐음을 드러냅니다. 글 자체는 남아 있으므로 상태는 done 그대로 둡니다.
 * 같은 내용이 다시 들어오면(또는 다시 읽으면) 지웁니다.
 */
export const DERIVATION_ORIGIN_LOST = '원본 없음: 위치만 기억한 원본이 바뀌었거나 사라져 이 글을 원본에서 다시 만들 수 없습니다'
