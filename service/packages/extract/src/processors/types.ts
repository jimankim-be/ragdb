/**
 * 읽기 처리기의 모양.
 *
 * 처리기는 이름과 판을 가집니다. 판을 올리면 derivation 의 열쇠가 달라져 그 처리기가 읽은 원본을 새로 읽고,
 * 옛 줄과 옛 파일은 남습니다. 결과를 바꾸는 설정(상한, 안에서 쓰는 라이브러리의 판)은 config 로 내어 설정 해시에 넣습니다.
 *
 * read 는 바이트만 받습니다. 파일을 열거나 네트워크를 쓰지 않습니다(PDF 의 글자 대응표만 로컬 꾸러미 폴더에서 읽습니다).
 * 예상할 수 있는 실패는 ReadFailure 로 던집니다.
 */
import type { ExtractMethod } from '@ragdb/contract'
import type { ExtractorInfo } from '@ragdb/core'
import type { ExtractLimits } from '../limits.ts'

export interface ProcessorInput {
  bytes: Uint8Array
  /** 형식 판별에 쓴 파일 이름(힌트) */
  fileName: string
  /** 판별한 형식 */
  format: string
  limits: ExtractLimits
}

export interface ProcessorOutput {
  /** 읽어 낸 글(정리 전). 쪽 표지가 들어 있을 수 있습니다 */
  text: string
  method: ExtractMethod
  /** 쪽·슬라이드 수. 쪽이 없는 형식이면 null */
  pages: number | null
  /** 글이 없는 쪽 수(PDF) */
  emptyPages?: number
  /** 상한 때문에 줄여 적었으면 true */
  truncated?: boolean
  /** 깨진 자리를 바꿔 읽었으면 true */
  lossy?: boolean
  /** 글 파일이면 알아낸 글자 집합 */
  encoding?: string
  /** true 면 '글이 아님' — 글 없이 '파일 정보만'으로 적습니다 */
  metadataOnly?: boolean
}

export interface ExtractProcessor {
  info: ExtractorInfo
  /** 글이 그림으로 들어 있을 수 있는 형식(품질을 볼 때 글자 수 대비 크기를 봅니다) */
  mayBeScanned?: boolean
  /** 통째로 읽는 파일 크기의 상한 */
  maxBytes(limits: ExtractLimits): number
  /** 이 처리기의 결과를 바꾸는 설정. 설정 해시의 재료입니다 */
  config(limits: ExtractLimits): Record<string, unknown>
  read(input: ProcessorInput): Promise<ProcessorOutput>
}
