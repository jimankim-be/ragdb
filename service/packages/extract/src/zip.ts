/**
 * zip 을 상한 안에서 읽기 — docx · hwpx · xlsx · pptx 가 같이 씁니다(풀린 크기와 항목 수의 상한).
 *
 * 하는 일
 *   - 끝 목록(중앙 디렉터리)을 직접 읽어 항목 이름·크기·압축 방식·암호 여부를 압니다. 이때 아무것도 풀지 않습니다.
 *   - 항목 수가 상한을 넘으면 '너무 큼'.
 *   - 항목을 풀 때: 목록에 적힌 크기가 항목 상한이나 남은 합계 상한을 넘으면 풀지 않고 '너무 큼'.
 *     푸는 동안 실제로 나온 바이트를 세어, 적힌 크기를 넘는 순간 멈춥니다(크기를 속인 압축 폭탄). 이때는 '손상'.
 *   - 다 푼 뒤 크기와 CRC-32 를 목록과 견줍니다. 다르면 '손상'.
 *   - 암호가 걸린 항목은 '암호', 모르는 압축 방식은 '미지원'.
 *
 * 압축 풀기는 fflate 의 흘려 풀기(Inflate)를 씁니다. 끝 목록 해석을 직접 하는 까닭은
 * fflate 의 unzipSync 가 적힌 크기보다 많이 나오는 항목을 오류 없이 잘라 버리고 CRC 도 보지 않기 때문입니다.
 */
import { crc32 } from 'node:zlib'
import { Inflate } from 'fflate'
import { describeError, ReadFailure } from './failure.ts'
import { formatBytes, type ExtractLimits } from './limits.ts'

export type ZipLimits = Pick<ExtractLimits, 'zipMaxEntries' | 'zipMaxEntryBytes' | 'zipMaxTotalBytes'>

export interface ZipEntry {
  name: string
  compressedSize: number
  /** 목록에 적힌 풀린 크기 */
  size: number
  /** 0: 그대로 · 8: deflate */
  method: number
  encrypted: boolean
  crc32: number
  localOffset: number
  isDirectory: boolean
  /** 목록에 적힌 이름의 바이트(이름이 UTF-8 이 아닐 때 다른 글자 집합으로 다시 읽는 데 씁니다) */
  nameBytes: Uint8Array
  /** 이름이 UTF-8 이라고 표시돼 있는지(일반 목적 비트 11) */
  utf8Name: boolean
}

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50
const SIG_EOCD64 = 0x06064b50
const SIG_EOCD64_LOCATOR = 0x07064b50
const EOCD_MIN = 22
const INFLATE_CHUNK = 16 * 1024

export function looksLikeZip(head: Uint8Array): boolean {
  if (head.length < 4 || head[0] !== 0x50 || head[1] !== 0x4b) return false
  return (head[2] === 0x03 && head[3] === 0x04) || (head[2] === 0x05 && head[3] === 0x06) || (head[2] === 0x07 && head[3] === 0x08)
}

function corrupt(detail: string): ReadFailure {
  return new ReadFailure('corrupt', `zip 손상: ${detail}`)
}

function safeNumber(value: bigint, what: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new ReadFailure('too-large', `zip 의 ${what} 값이 너무 큽니다`)
  return Number(value)
}

export class ZipArchive {
  readonly entries: readonly ZipEntry[]
  private readonly bytes: Uint8Array
  private readonly view: DataView
  private readonly limits: ZipLimits
  private readonly byName = new Map<string, ZipEntry>()
  private readonly byLowerName = new Map<string, ZipEntry>()
  private inflated = 0

  constructor(bytes: Uint8Array, limits: ZipLimits) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.limits = limits
    this.entries = this.readDirectory()
    for (const entry of this.entries) {
      if (!this.byName.has(entry.name)) this.byName.set(entry.name, entry)
      const lower = entry.name.toLowerCase()
      if (!this.byLowerName.has(lower)) this.byLowerName.set(lower, entry)
    }
  }

  /** 지금까지 푼 바이트의 합 */
  get inflatedBytes(): number {
    return this.inflated
  }

  /** 이름으로 찾습니다. 꾸러미 안의 조각 이름은 대소문자를 가리지 않으므로 정확한 이름이 없으면 소문자로 한 번 더 찾습니다 */
  find(name: string): ZipEntry | undefined {
    return this.byName.get(name) ?? this.byLowerName.get(name.toLowerCase())
  }

  has(name: string): boolean {
    return this.find(name) !== undefined
  }

  private u16(at: number): number {
    if (at < 0 || at + 2 > this.bytes.length) throw corrupt('목록이 파일 밖을 가리킵니다')
    return this.view.getUint16(at, true)
  }

  private u32(at: number): number {
    if (at < 0 || at + 4 > this.bytes.length) throw corrupt('목록이 파일 밖을 가리킵니다')
    return this.view.getUint32(at, true)
  }

  private u64(at: number, what: string): number {
    if (at < 0 || at + 8 > this.bytes.length) throw corrupt('목록이 파일 밖을 가리킵니다')
    return safeNumber(this.view.getBigUint64(at, true), what)
  }

  private findEocd(): number {
    const lowest = Math.max(0, this.bytes.length - EOCD_MIN - 0xffff)
    for (let at = this.bytes.length - EOCD_MIN; at >= lowest; at -= 1) {
      if (this.view.getUint32(at, true) === SIG_EOCD) return at
    }
    throw corrupt('끝 목록을 찾지 못했습니다(파일이 잘렸을 수 있습니다)')
  }

  private readDirectory(): ZipEntry[] {
    if (this.bytes.length < EOCD_MIN) throw corrupt('파일이 너무 짧습니다')
    const eocd = this.findEocd()
    let total = this.u16(eocd + 10)
    let directorySize = this.u32(eocd + 12)
    let directoryOffset = this.u32(eocd + 16)

    if (total === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
      // ZIP64: 끝 목록 바로 앞의 위치 표지가 진짜 끝 목록을 가리킵니다.
      const locator = eocd - 20
      if (locator < 0 || this.u32(locator) !== SIG_EOCD64_LOCATOR) throw corrupt('ZIP64 위치 표지가 없습니다')
      const eocd64 = this.u64(locator + 8, '끝 목록 위치')
      if (this.u32(eocd64) !== SIG_EOCD64) throw corrupt('ZIP64 끝 목록이 없습니다')
      total = this.u64(eocd64 + 32, '항목 수')
      directorySize = this.u64(eocd64 + 40, '목록 크기')
      directoryOffset = this.u64(eocd64 + 48, '목록 위치')
    }

    if (total > this.limits.zipMaxEntries) {
      throw new ReadFailure('too-large', `zip 안의 항목이 ${total}개로 상한(${this.limits.zipMaxEntries}개)을 넘습니다`)
    }
    if (directoryOffset + directorySize > this.bytes.length) throw corrupt('목록이 파일 밖을 가리킵니다')

    const utf8 = new TextDecoder('utf-8')
    const latin1 = new TextDecoder('latin1')
    const entries: ZipEntry[] = []
    let at = directoryOffset
    for (let index = 0; index < total; index += 1) {
      if (this.u32(at) !== SIG_CENTRAL) throw corrupt(`목록의 ${index + 1}번째 줄이 깨졌습니다`)
      const flags = this.u16(at + 8)
      const method = this.u16(at + 10)
      const crc = this.u32(at + 16)
      let compressedSize = this.u32(at + 20)
      let size = this.u32(at + 24)
      const nameLength = this.u16(at + 28)
      const extraLength = this.u16(at + 30)
      const commentLength = this.u16(at + 32)
      let localOffset = this.u32(at + 42)
      const nameStart = at + 46
      const extraStart = nameStart + nameLength
      const next = extraStart + extraLength + commentLength
      if (next > this.bytes.length) throw corrupt('목록이 파일 밖을 가리킵니다')
      const nameBytes = this.bytes.subarray(nameStart, extraStart)
      const name = ((flags & 0x0800) !== 0 ? utf8 : latin1).decode(nameBytes)

      if (size === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
        // ZIP64 덧붙임(0x0001): 넘친 칸만 순서대로 들어 있습니다.
        let cursor = extraStart
        let found = false
        while (cursor + 4 <= extraStart + extraLength) {
          const id = this.u16(cursor)
          const length = this.u16(cursor + 2)
          if (id === 0x0001) {
            let field = cursor + 4
            if (size === 0xffffffff) {
              size = this.u64(field, '풀린 크기')
              field += 8
            }
            if (compressedSize === 0xffffffff) {
              compressedSize = this.u64(field, '압축 크기')
              field += 8
            }
            if (localOffset === 0xffffffff) localOffset = this.u64(field, '항목 위치')
            found = true
            break
          }
          cursor += 4 + length
        }
        if (!found) throw corrupt('ZIP64 크기 정보가 없습니다')
      }

      entries.push({
        name,
        compressedSize,
        size,
        method,
        encrypted: (flags & 0x0001) !== 0,
        crc32: crc,
        localOffset,
        isDirectory: name.endsWith('/'),
        nameBytes,
        utf8Name: (flags & 0x0800) !== 0,
      })
      at = next
    }
    return entries
  }

  /** 항목 하나를 풉니다. 상한·암호·손상은 ReadFailure 로 던집니다 */
  read(target: string | ZipEntry): Uint8Array {
    const entry = typeof target === 'string' ? this.find(target) : target
    if (entry === undefined) throw corrupt(`있어야 할 조각이 없습니다: ${String(target)}`)
    if (entry.encrypted) throw new ReadFailure('password', `zip 안의 항목에 암호가 걸려 있습니다: ${entry.name}`)
    if (entry.method !== 0 && entry.method !== 8) throw new ReadFailure('unsupported', `모르는 압축 방식(${entry.method})입니다: ${entry.name}`)
    if (entry.size > this.limits.zipMaxEntryBytes) {
      throw new ReadFailure('too-large', `zip 안의 ${entry.name} 이(가) 풀면 ${formatBytes(entry.size)}로 항목 상한(${formatBytes(this.limits.zipMaxEntryBytes)})을 넘습니다`)
    }
    if (this.inflated + entry.size > this.limits.zipMaxTotalBytes) {
      throw new ReadFailure('too-large', `zip 을 풀면 합계 상한(${formatBytes(this.limits.zipMaxTotalBytes)})을 넘습니다(${entry.name} 에서 멈춤)`)
    }

    if (this.u32(entry.localOffset) !== SIG_LOCAL) throw corrupt(`항목 머리가 깨졌습니다: ${entry.name}`)
    const dataStart = entry.localOffset + 30 + this.u16(entry.localOffset + 26) + this.u16(entry.localOffset + 28)
    const dataEnd = dataStart + entry.compressedSize
    if (dataEnd > this.bytes.length) throw corrupt(`항목이 파일 밖으로 나갑니다: ${entry.name}`)
    const data = this.bytes.subarray(dataStart, dataEnd)

    let out: Uint8Array
    if (entry.method === 0) {
      if (entry.compressedSize !== entry.size) throw corrupt(`적힌 크기가 서로 다릅니다: ${entry.name}`)
      out = data
    } else {
      out = this.inflate(entry, data)
    }
    if ((crc32(out) >>> 0) !== entry.crc32 >>> 0) throw corrupt(`내용 검사 값(CRC)이 다릅니다: ${entry.name}`)
    this.inflated += out.length
    return out
  }

  private inflate(entry: ZipEntry, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(entry.size)
    let written = 0
    const inflater = new Inflate((chunk) => {
      if (written + chunk.length > entry.size) {
        throw corrupt(`풀린 크기가 목록에 적힌 크기(${formatBytes(entry.size)})를 넘습니다: ${entry.name}`)
      }
      out.set(chunk, written)
      written += chunk.length
    })
    try {
      if (data.length === 0) inflater.push(data, true)
      for (let at = 0; at < data.length; at += INFLATE_CHUNK) {
        const end = Math.min(data.length, at + INFLATE_CHUNK)
        inflater.push(data.subarray(at, end), end === data.length)
      }
    } catch (error) {
      if (error instanceof ReadFailure) throw error
      throw corrupt(`압축을 풀지 못했습니다: ${entry.name} (${describeError(error)})`)
    }
    if (written !== entry.size) throw corrupt(`풀린 크기가 목록에 적힌 크기와 다릅니다: ${entry.name}`)
    return out
  }

  /** 항목을 UTF-8 글로 읽습니다(XML 조각). BOM 은 걷어 냅니다 */
  readText(target: string | ZipEntry): string {
    const bytes = this.read(target)
    if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
      return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes)
    }
    return new TextDecoder('utf-8').decode(bytes)
  }

  /**
   * 항목들을 풀어 보기만 합니다(결과는 버립니다). 압축을 스스로 푸는 다른 라이브러리(mammoth)에 넘기기 전에
   * 상한·크기·CRC 를 먼저 확인하는 데 씁니다.
   */
  verify(filter: (entry: ZipEntry) => boolean): void {
    for (const entry of this.entries) {
      if (entry.isDirectory || !filter(entry)) continue
      this.read(entry)
    }
  }
}

export function openZip(bytes: Uint8Array, limits: ZipLimits): ZipArchive {
  return new ZipArchive(bytes, limits)
}

/** 꾸러미 안의 상대 경로를 풉니다. base 는 기준 조각의 폴더(끝에 / 없이), target 이 / 로 시작하면 뿌리 기준 */
export function resolvePartPath(baseDir: string, target: string): string {
  const parts = target.startsWith('/') ? [] : baseDir.split('/').filter((part) => part !== '')
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}
