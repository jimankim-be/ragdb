/**
 * 그 밖의 시험 자료 만들기: PNG 그림, 옛 한글(.hwp) 모양의 파일, CP949·UTF-16 글.
 */
import { crc32, deflateSync } from 'node:zlib'

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
  return Buffer.concat([head, data, crc])
}

/** 한 가지 색으로 칠한 작은 PNG(진짜 그림 파일) */
export function buildPng(width: number, height: number, rgb: [number, number, number]): Uint8Array {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x += 1) row.set(rgb, 1 + x * 3)
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk('IHDR', header),
      pngChunk('IDAT', deflateSync(raw, { level: 9 })),
      pngChunk('IEND', new Uint8Array(0)),
    ]),
  )
}

/**
 * 옛 한글(.hwp, 이진 형식) 모양의 파일 — 복합 문서(CFB) 머리글만 있고 내용은 채움 바이트입니다.
 * '지원하지 않는 형식'의 본보기로만 씁니다(진짜 한글 문서가 아닙니다).
 */
export function buildFakeHwp(seedByte: number): Uint8Array {
  const out = new Uint8Array(2048)
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
  out.set(Buffer.from('HWP Document File', 'latin1'), 512)
  for (let at = 600; at < out.length; at += 1) out[at] = (seedByte + at * 31) & 0xff
  return out
}

let cp949Table: Map<string, [number, number]> | null = null

function loadCp949Table(): Map<string, [number, number]> {
  if (cp949Table !== null) return cp949Table
  // Node 에는 EUC-KR 로 적는 기능이 없어, 읽는 기능(TextDecoder 'euc-kr')으로 거꾸로 가는 표를 만듭니다.
  const decoder = new TextDecoder('euc-kr', { fatal: true })
  const table = new Map<string, [number, number]>()
  const pair = new Uint8Array(2)
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x41; trail <= 0xfe; trail += 1) {
      pair[0] = lead
      pair[1] = trail
      try {
        const char = decoder.decode(pair)
        if (char.length === 1 && !table.has(char)) table.set(char, [lead, trail])
      } catch {
        // 비어 있는 자리
      }
    }
  }
  cp949Table = table
  return table
}

/** 글을 CP949(EUC-KR 확장)로 적습니다. 적을 수 없는 글자가 있으면 예외 */
export function encodeCp949(text: string): Uint8Array {
  const table = loadCp949Table()
  const out: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0) as number
    if (code < 0x80) {
      out.push(code)
      continue
    }
    const pair = table.get(char)
    if (pair === undefined) throw new Error(`CP949 로 적을 수 없는 글자입니다: ${char}`)
    out.push(pair[0], pair[1])
  }
  return Uint8Array.from(out)
}

/** 글을 UTF-16LE(BOM 포함)로 적습니다 */
export function encodeUtf16Le(text: string): Uint8Array {
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))
}

/** 글을 UTF-8 로 적습니다 */
export function utf8(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'utf8'))
}
