/**
 * 부품 표지 — 뒤 꾸러미(blobstore · ingest · jobs · extract · search · queries)가 자기 index.ts 에서 `PART` 로 내보냅니다.
 * 빈 구현은 implemented: false 이고, 구현을 채우면 true 로 바꿉니다.
 * `ragdb doctor` 와 GET /api/v1/status 의 blockedParts 가 이것을 읽습니다.
 */
export interface PartInfo {
  /** 꾸러미 이름(@ragdb/ 뒤의 이름) */
  name: 'blobstore' | 'ingest' | 'jobs' | 'extract' | 'search' | 'queries'
  /** 한 줄 설명 */
  label: string
  implemented: boolean
}

/** 연결이나 파일을 쥐고 있는 구현이 내는 닫기 */
export interface Closeable {
  close(): Promise<void>
}
