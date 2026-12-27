/**
 * 읽기의 상한과 설정 해시.
 *
 * 상한을 넘는 것은 예외가 아니라 읽기 실패 '너무 큼'(too-large)으로 적힙니다.
 * 상한은 설정 해시의 재료라서, 상한을 바꾸면 derivation 의 열쇠가 달라져 그 원본을 새로 읽습니다(옛 줄은 남습니다).
 */
import { createHash } from 'node:crypto'

const MIB = 1024 * 1024

export interface ExtractLimits {
  /** 글·마크다운·소스코드 파일의 크기 상한(바이트) */
  textMaxBytes: number
  /** PDF 파일의 크기 상한 */
  pdfMaxBytes: number
  /** PDF 의 쪽 수 상한 */
  pdfMaxPages: number
  /** zip 형식(docx, hwpx, xlsx, pptx) 파일 자체의 크기 상한 */
  zipMaxFileBytes: number
  /** zip 안의 항목 수 상한 */
  zipMaxEntries: number
  /** zip 안의 항목 하나가 풀린 크기 상한 */
  zipMaxEntryBytes: number
  /** 한 파일을 읽으며 푸는 바이트의 합 상한 */
  zipMaxTotalBytes: number
  /** 나무로 풀어 읽는 XML 조각 하나의 크기 상한(메모리 때문에 항목 상한보다 작게 둡니다) */
  xmlMaxPartBytes: number
  /** 시트 하나에서 옮겨 적는 행 수 상한(넘으면 줄이고 그 사실을 글에 적습니다) */
  sheetMaxRows: number
  /** 시트 하나에서 옮겨 적는 열 수 상한 */
  sheetMaxCols: number
  /** 압축 파일 하나에서 자료로 꺼내는 파일 수의 상한(넘는 것은 꺼내지 않고 까닭을 적습니다) */
  archiveMaxMembers: number
  /** 겹쳐 든 압축 파일을 푸는 깊이의 상한(1 이면 압축 파일 안의 압축 파일은 풀지 않습니다) */
  archiveMaxDepth: number
}

export const DEFAULT_LIMITS: ExtractLimits = {
  textMaxBytes: 16 * MIB,
  pdfMaxBytes: 128 * MIB,
  pdfMaxPages: 5000,
  zipMaxFileBytes: 128 * MIB,
  zipMaxEntries: 10_000,
  zipMaxEntryBytes: 64 * MIB,
  zipMaxTotalBytes: 256 * MIB,
  xmlMaxPartBytes: 32 * MIB,
  sheetMaxRows: 10_000,
  sheetMaxCols: 100,
  archiveMaxMembers: 2000,
  archiveMaxDepth: 3,
}

export function resolveLimits(over: Partial<ExtractLimits> = {}): ExtractLimits {
  const limits = { ...DEFAULT_LIMITS, ...over }
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`읽기 상한은 0보다 큰 수여야 합니다: ${key}=${String(value)}`)
  }
  return limits
}

/** 열쇠 순서를 고정해 JSON 으로 적습니다(같은 설정이면 같은 해시가 나오게) */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stableJson(inner)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

/** 설정 해시(소문자 16진수 64자). 파일 이름에는 앞 8자만 들어갑니다 */
export function configHashOf(config: unknown): string {
  return createHash('sha256').update(stableJson(config)).digest('hex')
}

export function formatBytes(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)}MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${bytes}바이트`
}
