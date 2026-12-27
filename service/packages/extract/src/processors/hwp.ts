/**
 * 옛 한글(HWP 5.x, 이진 형식) 처리기 — 복합 문서(cfb.ts) 안의 본문 구역을 풀어 문단 글을 뽑습니다.
 * 꾸러미를 쓰지 않고 공개된 형식 설명(한글 문서 파일 형식 5.0)대로 직접 읽습니다. 설치된 한글 프로그램을 쓰지 않습니다.
 *
 * 읽는 순서
 *   1. FileHeader 흐름(256바이트): 서명 'HWP Document File', 판(5.x 만), 속성 비트
 *        bit0 압축 · bit1 암호 · bit2 배포용 문서 · bit4 DRM 보안
 *      암호 문서는 '암호', 배포용·DRM 문서는 '미지원'(본문이 암호화돼 ViewText 에 들어 있습니다)으로 적습니다.
 *   2. BodyText/Section0, Section1 … 을 번호 순서로. 압축돼 있으면 raw deflate 로 풉니다(node:zlib, 풀린 크기 상한).
 *   3. 구역은 레코드의 줄입니다. 레코드 머리 4바이트 = 꼬리표 10비트 · 깊이 10비트 · 크기 12비트(0xFFF 면 다음 4바이트가 크기).
 *      꼬리표 67(HWPTAG_PARA_TEXT)의 내용이 문단의 글(UTF-16LE)입니다. 문단 하나를 한 줄로 적습니다.
 *      글 사이의 제어 글자(32 미만): 0·10·13·24~31 은 한 글자, 그 밖은 8글자 자리(표·그림 같은 개체의 자리 표시)를 차지합니다.
 * 읽지 않는 것: 글자 모양, 표의 칸 구조(칸 안의 문단은 줄로 나옵니다), 그림, 수식, 쪽 나눔.
 */
import { inflateRawSync } from 'node:zlib'
import { openCfb, type CfbFile } from '../cfb.ts'
import { ReadFailure } from '../failure.ts'
import { formatBytes } from '../limits.ts'
import type { ExtractProcessor } from './types.ts'

const SIGNATURE = 'HWP Document File'
const TAG_PARA_TEXT = 67
const SECTION_NAME = /^BodyText\/Section(\d+)$/

const FLAG_COMPRESSED = 0x01
const FLAG_PASSWORD = 0x02
const FLAG_DISTRIBUTION = 0x04
const FLAG_DRM = 0x10

/** 문단 글(UTF-16LE 바이트)을 글자로 옮깁니다. 개체의 자리 표시는 건너뜁니다 */
export function decodeParaText(data: Uint8Array): string {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const units = Math.floor(data.length / 2)
  let out = ''
  for (let at = 0; at < units; at += 1) {
    const code = view.getUint16(at * 2, true)
    if (code >= 32) {
      out += String.fromCharCode(code)
      continue
    }
    if (code === 9) {
      // 탭은 8글자 자리를 차지하는 제어입니다.
      out += '\t'
      at += 7
    } else if (code === 10) out += '\n'
    else if (code === 13 || code === 0) continue
    else if (code === 24) out += '-'
    else if (code === 30 || code === 31) out += ' '
    else if (code >= 25 && code <= 29) continue
    // 1~8, 11, 12, 14~23: 개체·구역 정의 같은 제어. 8글자 자리를 건너뜁니다.
    else at += 7
  }
  return out
}

/** 구역 하나(푼 바이트)에서 문단 글을 차례로 뽑습니다 */
export function paragraphsOfSection(section: Uint8Array): string[] {
  const view = new DataView(section.buffer, section.byteOffset, section.byteLength)
  const paragraphs: string[] = []
  let at = 0
  while (at + 4 <= section.length) {
    const header = view.getUint32(at, true)
    const tag = header & 0x3ff
    let size = (header >>> 20) & 0xfff
    at += 4
    if (size === 0xfff) {
      if (at + 4 > section.length) throw new ReadFailure('corrupt', 'HWP 구역의 레코드 머리가 잘렸습니다')
      size = view.getUint32(at, true)
      at += 4
    }
    if (at + size > section.length) throw new ReadFailure('corrupt', 'HWP 구역의 레코드가 구역 밖으로 나갑니다')
    if (tag === TAG_PARA_TEXT) {
      const text = decodeParaText(section.subarray(at, at + size)).replace(/[ \t]+\n/g, '\n').trim()
      if (text !== '') paragraphs.push(text)
    }
    at += size
  }
  return paragraphs
}

function readHeader(cfb: CfbFile): { flags: number; version: string } {
  const header = cfb.read('FileHeader')
  if (header.length < 40 || Buffer.from(header.subarray(0, SIGNATURE.length)).toString('latin1') !== SIGNATURE) {
    throw new ReadFailure('corrupt', 'HWP 문서의 서명(FileHeader)이 없습니다')
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  const version = `${header[35]}.${header[34]}.${header[33]}.${header[32]}`
  if (header[35] !== 5) throw new ReadFailure('unsupported', `HWP ${version} 판은 읽지 못합니다(5.x 만 읽습니다)`)
  return { flags: view.getUint32(36, true), version }
}

export const hwpProcessor: ExtractProcessor = {
  info: { name: 'hwp5', version: '1', formats: ['hwp'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxFileBytes,
  config: (limits) => ({ zipMaxFileBytes: limits.zipMaxFileBytes, zipMaxEntryBytes: limits.zipMaxEntryBytes, zipMaxTotalBytes: limits.zipMaxTotalBytes }),
  async read(input) {
    const cfb = openCfb(input.bytes, { maxStreamBytes: input.limits.zipMaxEntryBytes })
    const { flags } = readHeader(cfb)
    if ((flags & FLAG_PASSWORD) !== 0) throw new ReadFailure('password', '암호가 걸린 한글 문서입니다')
    if ((flags & FLAG_DRM) !== 0) throw new ReadFailure('unsupported', 'DRM 보안이 걸린 한글 문서는 읽지 못합니다')
    if ((flags & FLAG_DISTRIBUTION) !== 0) throw new ReadFailure('unsupported', '배포용 한글 문서(본문이 암호화돼 있음)는 읽지 못합니다')

    const sections = cfb.entries
      .map((entry) => ({ entry, match: SECTION_NAME.exec(entry.path) }))
      .filter((found): found is { entry: (typeof cfb.entries)[number]; match: RegExpExecArray } => found.match !== null && found.entry.type === 2)
      .sort((a, b) => Number(a.match[1]) - Number(b.match[1]))
    if (sections.length === 0) throw new ReadFailure('corrupt', 'HWP 문서에 본문 구역(BodyText/Section)이 없습니다')

    const compressed = (flags & FLAG_COMPRESSED) !== 0
    const paragraphs: string[] = []
    let total = 0
    for (const { entry } of sections) {
      let section = cfb.read(entry.path)
      if (compressed) {
        try {
          section = inflateRawSync(section, { maxOutputLength: input.limits.zipMaxEntryBytes })
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (code === 'ERR_BUFFER_TOO_LARGE') throw new ReadFailure('too-large', `HWP 구역 ${entry.name} 이(가) 풀면 상한(${formatBytes(input.limits.zipMaxEntryBytes)})을 넘습니다`)
          throw new ReadFailure('corrupt', `HWP 구역 ${entry.name} 의 압축을 풀지 못했습니다`)
        }
      }
      total += section.length
      if (total > input.limits.zipMaxTotalBytes) throw new ReadFailure('too-large', `HWP 문서를 풀면 합계 상한(${formatBytes(input.limits.zipMaxTotalBytes)})을 넘습니다`)
      paragraphs.push(...paragraphsOfSection(section))
    }
    return { text: paragraphs.join('\n\n'), method: 'hwp', pages: null }
  },
}
