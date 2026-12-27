/**
 * 글자 집합 판별과 해석.
 *
 *   1. BOM 이 있으면 그것을 따릅니다: UTF-8(EF BB BF), UTF-16LE(FF FE), UTF-16BE(FE FF).
 *   2. UTF-8 로 엄격하게 해석해 봅니다(틀린 바이트가 하나라도 있으면 실패).
 *   3. 실패하면 CP949(EUC-KR 과 그 확장)로 엄격하게 해석해 봅니다.
 *   4. 그래도 안 되면 '글이 아님'(null)이거나, 글로 읽어야 하는 파일이면 깨진 자리를 U+FFFD 로 바꿔 읽습니다(lossy).
 *
 * CP949 를 직접 해석하는 까닭: Node 22.17.0(ICU 77.1)의 TextDecoder('euc-kr')는 KS X 1001 영역(첫 바이트 A1~FE)만 알고,
 * 확장 영역(첫 바이트 81~C6 의 한글 8,822자 — '똠', '됬', '뷁' 같은 글자)을 오류 없이 엉뚱한 글자로 바꿉니다
 * (fatal 로 열어도 81 41 을 U+0081 + 'A' 로 읽습니다). 그래서 내장 해석기는 KS X 1001 영역의 표를 만드는 데만 쓰고,
 * 확장 영역은 규칙으로 채웁니다: KS X 1001 에 없는 한글 음절을 유니코드 순서대로 확장 자리에 차례로 놓은 것이 CP949 입니다.
 * 이렇게 만든 표 17,236자리가 Windows 의 코드 페이지 949 와 같습니다.
 */

export type TextEncoding = 'utf-8' | 'euc-kr' | 'utf-16le' | 'utf-16be'

export interface DecodedText {
  text: string
  encoding: TextEncoding
  /** true 면 깨진 자리를 U+FFFD 로 바꿔 읽은 것 */
  lossy: boolean
}

const CP949_LEAD_MIN = 0x81
const CP949_LEAD_MAX = 0xfe
/** KS X 1001 에 없는 한글 음절 수(11,172 − 2,350) */
const CP949_EXTENSION_COUNT = 8822

let cp949Table: Uint16Array | null = null

function isExtensionTrail(trail: number): boolean {
  return (trail >= 0x41 && trail <= 0x5a) || (trail >= 0x61 && trail <= 0x7a) || (trail >= 0x81 && trail <= 0xfe)
}

/** (첫 바이트 − 0x81) × 256 + 둘째 바이트 → UTF-16 코드 단위. 0 은 빈 자리 */
function loadCp949Table(): Uint16Array {
  if (cp949Table !== null) return cp949Table
  const table = new Uint16Array((CP949_LEAD_MAX - CP949_LEAD_MIN + 1) * 256)
  const at = (lead: number, trail: number): number => ((lead - CP949_LEAD_MIN) << 8) | trail

  // KS X 1001 영역: 내장 해석기로 표를 만듭니다.
  const builtin = new TextDecoder('euc-kr', { fatal: true })
  const pair = new Uint8Array(2)
  const standardHangul = new Set<number>()
  for (let lead = 0xa1; lead <= 0xfe; lead += 1) {
    for (let trail = 0xa1; trail <= 0xfe; trail += 1) {
      pair[0] = lead
      pair[1] = trail
      let char: string
      try {
        char = builtin.decode(pair)
      } catch {
        continue
      }
      if (char.length !== 1) continue
      const code = char.charCodeAt(0)
      if (code < 0x80 || code === 0xfffd) continue
      table[at(lead, trail)] = code
      if (code >= 0xac00 && code <= 0xd7a3) standardHangul.add(code)
    }
  }
  // 코드 페이지 949 가 나중에 더한 두 자리(내장 해석기에는 없습니다).
  table[at(0xa2, 0xe6)] = 0x20ac // 유로 기호
  table[at(0xa2, 0xe7)] = 0x00ae // 등록 상표 기호

  // 확장 영역: KS X 1001 에 없는 한글 음절을 유니코드 순서대로 차례로 놓습니다.
  const cells: number[] = []
  for (let lead = 0x81; lead <= 0xa0; lead += 1) {
    for (let trail = 0x41; trail <= 0xfe; trail += 1) if (isExtensionTrail(trail)) cells.push(at(lead, trail))
  }
  for (let lead = 0xa1; lead <= 0xc6; lead += 1) {
    for (let trail = 0x41; trail <= 0xa0; trail += 1) if (isExtensionTrail(trail)) cells.push(at(lead, trail))
  }
  let next = 0
  for (let code = 0xac00; code <= 0xd7a3; code += 1) {
    if (standardHangul.has(code)) continue
    table[cells[next] as number] = code
    next += 1
  }
  if (next !== CP949_EXTENSION_COUNT) {
    throw new Error(`CP949 확장 영역의 글자 수가 맞지 않습니다: ${next} (기대 ${CP949_EXTENSION_COUNT}) — 내장 EUC-KR 표가 달라졌을 수 있습니다`)
  }
  cp949Table = table
  return table
}

function fromCodeUnits(units: Uint16Array, length: number): string {
  const CHUNK = 0x4000
  let out = ''
  for (let start = 0; start < length; start += CHUNK) {
    out += String.fromCharCode.apply(null, units.subarray(start, Math.min(length, start + CHUNK)) as unknown as number[])
  }
  return out
}

/** CP949 로 엄격하게 해석합니다. 표에 없는 자리가 하나라도 있으면 null */
export function decodeCp949(bytes: Uint8Array): string | null {
  const table = loadCp949Table()
  const units = new Uint16Array(bytes.length)
  let n = 0
  for (let i = 0; i < bytes.length; i += 1) {
    const lead = bytes[i] as number
    if (lead < 0x80) {
      units[n] = lead
      n += 1
      continue
    }
    if (lead < CP949_LEAD_MIN || lead > CP949_LEAD_MAX || i + 1 >= bytes.length) return null
    const code = table[((lead - CP949_LEAD_MIN) << 8) | (bytes[i + 1] as number)] as number
    if (code === 0) return null
    units[n] = code
    n += 1
    i += 1
  }
  return fromCodeUnits(units, n)
}

function decodeStrict(label: string, bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function decodeLossy(label: string, bytes: Uint8Array): string {
  return new TextDecoder(label, { fatal: false }).decode(bytes)
}

/** BOM 없는 UTF-16 을 짐작합니다: 앞부분의 짝수·홀수 자리 가운데 한쪽에만 0 이 몰려 있으면 UTF-16 입니다 */
function guessUtf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const length = Math.min(bytes.length, 4096) & ~1
  if (length < 4) return null
  let evenZero = 0
  let oddZero = 0
  for (let i = 0; i < length; i += 2) {
    if (bytes[i] === 0) evenZero += 1
    if (bytes[i + 1] === 0) oddZero += 1
  }
  const pairs = length / 2
  if (oddZero / pairs > 0.3 && evenZero / pairs < 0.05) return 'utf-16le'
  if (evenZero / pairs > 0.3 && oddZero / pairs < 0.05) return 'utf-16be'
  return null
}

export function hasNulByte(bytes: Uint8Array, limit = bytes.length): boolean {
  const end = Math.min(bytes.length, limit)
  for (let i = 0; i < end; i += 1) if (bytes[i] === 0) return true
  return false
}

export function bomOf(bytes: Uint8Array): { encoding: TextEncoding; length: number } | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: 'utf-8', length: 3 }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', length: 2 }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', length: 2 }
  return null
}

export interface DecodeOptions {
  /**
   * true 면 어느 글자 집합으로도 엄격하게 읽히지 않을 때 깨진 자리를 U+FFFD 로 바꿔 읽습니다(글로 읽어야 하는 확장자).
   * false 면 그때 null 을 돌려줍니다(글이 아닌 것으로 봅니다).
   */
  allowLossy: boolean
}

/** 바이트를 글로 해석합니다. 글이 아니라고 보면 null */
export function decodeText(bytes: Uint8Array, options: DecodeOptions = { allowLossy: false }): DecodedText | null {
  const bom = bomOf(bytes)
  if (bom !== null) {
    const body = bytes.subarray(bom.length)
    const strict = decodeStrict(bom.encoding, body)
    if (strict !== null) return { text: strict, encoding: bom.encoding, lossy: false }
    return { text: decodeLossy(bom.encoding, body), encoding: bom.encoding, lossy: true }
  }

  if (hasNulByte(bytes)) {
    const guessed = guessUtf16(bytes)
    if (guessed === null) return null
    const strict = decodeStrict(guessed, bytes)
    if (strict !== null) return { text: strict, encoding: guessed, lossy: false }
    return options.allowLossy ? { text: decodeLossy(guessed, bytes), encoding: guessed, lossy: true } : null
  }

  const utf8 = decodeStrict('utf-8', bytes)
  if (utf8 !== null) return { text: utf8, encoding: 'utf-8', lossy: false }

  const cp949 = decodeCp949(bytes)
  if (cp949 !== null) return { text: cp949, encoding: 'euc-kr', lossy: false }

  return options.allowLossy ? { text: decodeLossy('utf-8', bytes), encoding: 'utf-8', lossy: true } : null
}
