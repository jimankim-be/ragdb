/**
 * 결정적인 zip 만들기 — 같은 입력이면 어느 컴퓨터에서나 같은 바이트가 나옵니다.
 * (항목 순서 고정, 고친 시각 고정. fflate 는 고친 시각을 그 컴퓨터의 지역 시각으로 적으므로
 *  지역 시각의 연·월·일·시가 고정되게 Date 를 만듭니다.)
 */
import { strToU8, zipSync, type Zippable } from 'fflate'

/** zip 안의 고친 시각: 지역 시각 2026-01-05 00:00:00 */
const ZIP_MTIME = new Date(2026, 0, 5, 0, 0, 0)

export interface ZipEntry {
  name: string
  data: Uint8Array | string
  /** true 면 압축하지 않고 넣습니다(hwpx 의 mimetype 처럼) */
  store?: boolean
}

export function zipDeterministic(entries: readonly ZipEntry[]): Uint8Array {
  const files: Zippable = {}
  for (const entry of entries) {
    const bytes = typeof entry.data === 'string' ? strToU8(entry.data) : entry.data
    files[entry.name] = [bytes, { level: entry.store === true ? 0 : 6, mtime: ZIP_MTIME, os: 0, attrs: 0 }]
  }
  return zipSync(files, { mtime: ZIP_MTIME })
}

export function xmlEscape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
