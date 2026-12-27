/**
 * Extractor 포트 — 읽기(원본에서 글 뽑기).
 *
 * 결과는 derived/<workspace_id>/text/… 의 .md 파일과 derivation 한 줄(종류 'text')입니다.
 * 같은 (원본 해시, 처리기, 판, 설정 해시)가 있으면 다시 읽지 않습니다.
 * 읽기 실패는 예외가 아니라 derivation 의 상태 failed 와 이유(ReadFailureReason)로 남습니다.
 * 읽는 동안 네트워크 요청을 하지 않습니다. 읽어 낸 글은 NFC 로 정규화해 저장합니다.
 * PDF 와 PPTX 의 글에는 쪽·슬라이드 표지 `<!-- p.1 -->` 를 넣습니다(화면 형식의 쪽 표지 약속).
 *
 * 글로 읽을 수 없는 형식(그림, 실행 파일 등)은 실패가 아니라 status done · method 'metadata-only' 입니다.
 * 압축 파일과 HWP(옛 이진 형식)는 failed · unsupported 입니다.
 * 구현: packages/extract. derivation 을 적을 때는 store 의 쓰기 트랜잭션 도우미만 씁니다.
 */
import type { Capability, DerivationId, ExtractMethod, ReadFailureReason, ReadQuality } from '@ragdb/contract'
import type { PortResult } from '../result.ts'
import type { Scope } from '../scope.ts'

export interface ExtractorInfo {
  /** 처리기 이름(영문 소문자·숫자·줄표). 파일 이름과 derivation.processor 에 들어갑니다 */
  name: string
  version: string
  /** 다루는 형식. 예: 'text', 'markdown', 'code', 'docx', 'pdf', 'hwpx', 'xlsx', 'pptx' */
  formats: string[]
  /** 기능 등급(none: 모델 없이 · local: 내 컴퓨터의 모델 · llm). 처리기는 모두 none */
  grade: Capability
}

export interface ExtractInput {
  /** 원본의 내용 해시 */
  sha256: string
  /** 형식 판별에 쓰는 파일 이름(확장자). 내용이 아니라 힌트입니다 */
  fileName: string
  sizeBytes: number
  /**
   * 읽을 파일의 절대 경로. 복사한 원본이면 보관소 안의 경로, 위치만 기억한 원본이면 원래 자리.
   * 주지 않으면 구현이 BlobStore 에서 찾습니다.
   */
  absPath?: string
}

export interface ExtractedText {
  derivationId: DerivationId
  status: 'done' | 'failed'
  /** status 가 failed 일 때 */
  failure: { reason: ReadFailureReason; detail: string } | null
  processor: string
  processorVersion: string
  configHash: string
  grade: Capability
  method: ExtractMethod | null
  quality: ReadQuality | null
  chars: number
  pages: number | null
  /** 읽어 낸 글의 상대 경로(데이터 폴더 기준). 실패면 null */
  outputPath: string | null
  /** true 면 이미 있던 줄을 돌려준 것(이번에 읽지 않음) */
  reused: boolean
}

export interface Extractor {
  /** 등록된 읽기 처리기와 판 */
  list(): ExtractorInfo[]
  /** 원본 하나를 읽습니다. 다룰 처리기가 없으면 failed(unsupported) 줄을 남기고 ok 로 돌려줍니다 */
  extractBlob(scope: Scope, input: ExtractInput): Promise<PortResult<ExtractedText>>
  /** 읽어 낸 글을 가져옵니다(가장 최근의 done 줄). 없으면 not_found 실패 */
  readText(scope: Scope, sha256: string): Promise<PortResult<{ text: string; derivationId: DerivationId; outputPath: string }>>
}
