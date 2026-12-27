/**
 * 읽어 낸 글의 정리와 읽기 품질.
 *
 * 정리: NFC 로 정규화하고, 줄 끝을 \n 으로 통일하고, 맨 앞의 BOM 글자와 끝의 빈 줄을 걷어 냅니다.
 *
 * 품질(화면의 ReadQuality: good · fair · poor)은 두 가지를 봅니다.
 *   깨진 글자 비율   U+FFFD, 글에 있을 수 없는 제어 문자, 사용자 정의 영역(글꼴에 묶여 뜻을 알 수 없는 글자)
 *   글자 수 대비 크기 파일은 큰데 글자가 거의 없으면 글이 그림으로 들어 있는 것(스캔 문서)으로 봅니다(PDF)
 * 글이 한 글자도 없으면 poor 입니다. 상한 때문에 줄여 적은 글은 good 이 될 수 없습니다.
 */
import type { ReadQuality } from '@ragdb/contract'

export function normalizeText(raw: string): string {
  let text = raw
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  text = text.replace(/\r\n?/g, '\n').normalize('NFC')
  // 끝의 공백 줄은 하나의 줄바꿈으로.
  text = text.replace(/[ \t\n]+$/, '')
  return text === '' ? '' : `${text}\n`
}

/** 글자 수(코드 포인트 기준). 공백과 줄바꿈은 세지 않습니다 */
export function countChars(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 0x20 || code === 0x0a || code === 0x09 || code === 0x0d) continue
    // 대행 쌍의 뒤쪽은 세지 않습니다.
    if (code >= 0xdc00 && code <= 0xdfff) continue
    count += 1
  }
  return count
}

/** 깨진 글자 수: U+FFFD, 탭·줄바꿈이 아닌 제어 문자, 사용자 정의 영역 */
export function countBrokenChars(text: string): number {
  let broken = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 0xfffd) broken += 1
    else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) broken += 1
    else if (code >= 0x7f && code <= 0x9f) broken += 1
    else if (code >= 0xe000 && code <= 0xf8ff) broken += 1
  }
  return broken
}

export interface QualityInput {
  /** 쪽 표지를 뺀 글 */
  content: string
  chars: number
  /** 원본 파일의 크기 */
  sizeBytes: number
  /** 글이 그림으로 들어 있을 수 있는 형식인가(PDF) */
  mayBeScanned: boolean
  /** 쪽 수와 글이 없는 쪽 수(PDF) */
  pages?: number | null
  emptyPages?: number
  /** 상한 때문에 줄여 적었나 */
  truncated: boolean
  /** 깨진 자리를 바꿔 읽었나 */
  lossy: boolean
}

const POOR_BROKEN_RATIO = 0.05
const FAIR_BROKEN_RATIO = 0.002
/** 이 크기보다 작은 파일에는 '글자 수 대비 크기'를 보지 않습니다 */
const DENSITY_MIN_BYTES = 200 * 1024
const POOR_BYTES_PER_CHAR = 20_000
const FAIR_BYTES_PER_CHAR = 2_000

export function assessQuality(input: QualityInput): ReadQuality {
  if (input.chars === 0) return 'poor'
  let quality: ReadQuality = 'good'
  const lower = (to: ReadQuality): void => {
    if (to === 'poor' || quality === 'good') quality = to
  }

  const brokenRatio = countBrokenChars(input.content) / input.chars
  if (brokenRatio >= POOR_BROKEN_RATIO) lower('poor')
  else if (brokenRatio >= FAIR_BROKEN_RATIO || input.lossy) lower('fair')

  if (input.mayBeScanned) {
    if (input.sizeBytes >= DENSITY_MIN_BYTES) {
      const bytesPerChar = input.sizeBytes / input.chars
      if (bytesPerChar >= POOR_BYTES_PER_CHAR) lower('poor')
      else if (bytesPerChar >= FAIR_BYTES_PER_CHAR) lower('fair')
    }
    const pages = input.pages ?? 0
    const emptyPages = input.emptyPages ?? 0
    if (pages > 0) {
      const emptyRatio = emptyPages / pages
      if (emptyRatio >= 0.5) lower('poor')
      else if (emptyRatio > 0.2) lower('fair')
    }
  }

  if (input.truncated) lower('fair')
  return quality
}
