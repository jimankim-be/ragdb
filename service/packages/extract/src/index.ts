/**
 * @ragdb/extract — 형식별 읽기, 글자 집합, 실패 이유, 품질. Extractor 포트의 구현입니다.
 *
 *   createExtractor({ store, blobStore, home, clock, ids, limits?, processors? }) → Extractor
 *
 * 읽는 형식: 글 · 마크다운 · 소스코드(UTF-8 엄격 → CP949 → UTF-16 BOM), DOCX(mammoth), PDF(unpdf + 로컬 글자 대응표),
 * HWPX · XLSX · PPTX(zip + XML 직접 읽기), 옛 한글 HWP 5.x(복합 문서 + 본문 구역 직접 읽기), HTML(글만), 바로가기(.url · .gdoc …),
 * zip 압축 파일(안의 목록. 안의 파일을 꺼내는 함수 openArchive 는 서버의 풀기 걸음이 씁니다). 그림 같은 것은 '파일 정보만'입니다.
 * 읽는 동안 네트워크 요청을 하지 않습니다. 자세한 것은 이 꾸러미의 README.md 에 있습니다.
 */
import type { PartInfo } from '@ragdb/core'

export const PART: PartInfo = { name: 'extract', label: '읽기(형식별 글 뽑기)', implemented: true }

export { createExtractor, type ExtractorDeps } from './extractor.ts'
export { DEFAULT_LIMITS, configHashOf, resolveLimits, type ExtractLimits } from './limits.ts'
export { DEFAULT_PROCESSORS, FILE_INFO_PROCESSOR, UNSUPPORTED_PROCESSOR } from './registry.ts'
export type { ExtractProcessor, ProcessorInput, ProcessorOutput } from './processors/types.ts'
export { ReadFailure } from './failure.ts'
export { detectFormat, sniffZipFormat, textFormatByName, type Detection, type FormatId } from './detect.ts'
export { decodeCp949, decodeText, type DecodedText, type TextEncoding } from './encoding.ts'
export { assessQuality, countChars, normalizeText } from './quality.ts'
export { pageMarker } from './markdown.ts'
export { localPdfAssets, PDF_ENGINE } from './processors/pdf.ts'
export { openArchive, archiveListingText, safeMemberPath, type ArchiveMember, type ArchiveSkipReason, type OpenedArchive } from './archive.ts'
export { shortcutUrlFromText, shortcutTargetOf, SHORTCUT_TITLE, SHORTCUT_URL_PREFIX } from './processors/shortcut.ts'
export { SHORTCUT_EXTENSIONS } from './detect.ts'
export { parseMail, parseMailHead, safeAttachmentName, mailToText, mailDateText, splitMbox, MboxSplitter, decodeHeaderValue, MAIL_EXTENSIONS, MAILBOX_EXTENSIONS, MAIL_TEXT_LABEL, type MailAttachment, type ParsedMail } from './mail.ts'
