/**
 * 압축 파일(zip) 처리기 — 읽어 낸 글로 '안에 든 파일의 목록'을 적습니다(읽은 방법 archive).
 * 안의 파일을 자료로 받는 일은 서버의 풀기 걸음(apps/server/src/archive-step.ts)이 archive.ts 의 openArchive 로 따로 합니다.
 * 암호가 걸린 압축 파일은 '암호', 깨진 것은 '손상', 항목이 너무 많은 것은 '너무 큼'으로 실패합니다.
 * zip 이 아닌 압축 형식(7z · rar · tar …)은 이 처리기로 오지 않고 '미지원'으로 남습니다.
 */
import { archiveListingText, openArchive } from '../archive.ts'
import type { ExtractProcessor } from './types.ts'

export const archiveProcessor: ExtractProcessor = {
  info: { name: 'zip-archive', version: '1', formats: ['archive'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxFileBytes,
  config: (limits) => ({
    zipMaxFileBytes: limits.zipMaxFileBytes,
    zipMaxEntries: limits.zipMaxEntries,
    zipMaxEntryBytes: limits.zipMaxEntryBytes,
    zipMaxTotalBytes: limits.zipMaxTotalBytes,
    archiveMaxMembers: limits.archiveMaxMembers,
  }),
  async read(input) {
    const archive = openArchive(input.bytes, input.limits)
    return { text: archiveListingText(archive), method: 'archive', pages: null }
  },
}
