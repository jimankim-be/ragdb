/**
 * 복합 문서(CFB, OLE 묶음) 읽기 — 옛 한글(HWP 5.x)이 쓰는 그릇입니다. 직접 읽습니다(꾸러미를 더하지 않습니다).
 *
 * 구조(MS-CFB): 머리글 512바이트 → 구역(512 또는 4096바이트)들. 구역의 이음은 FAT 에, 작은 흐름(4096바이트 미만)의
 * 이음은 mini FAT 에 있고 작은 흐름의 내용은 뿌리 항목의 흐름(mini stream) 안에 64바이트 단위로 들어 있습니다.
 * 폴더 표(directory)의 항목은 128바이트이고 이름은 UTF-16LE, 형제는 왼쪽·오른쪽, 자식은 child 로 잇습니다.
 *
 * 파일의 값은 모두 데이터입니다: 이음이 돌거나(고리) 파일 밖을 가리키면 '손상'으로 멈추고, 흐름 하나의 크기와
 * 항목 수에 상한을 둡니다.
 */
import { ReadFailure } from './failure.ts'
import { formatBytes } from './limits.ts'

const MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const END_OF_CHAIN = 0xfffffffe
const FREE_SECT = 0xffffffff
const NO_STREAM = 0xffffffff
const MAX_REGULAR = 0xfffffffa
const DIR_ENTRY_BYTES = 128
const MINI_SECTOR_BYTES = 64
/** 폴더 표 항목 수의 상한 */
const MAX_DIR_ENTRIES = 20_000

export interface CfbEntry {
  /** 뿌리부터의 길(구분자 /). 예: 'BodyText/Section0' */
  path: string
  name: string
  /** 1: 폴더(storage) · 2: 흐름(stream) · 5: 뿌리 */
  type: number
  size: number
  start: number
}

export interface CfbLimits {
  /** 흐름 하나의 크기 상한(바이트) */
  maxStreamBytes: number
}

function corrupt(detail: string): ReadFailure {
  return new ReadFailure('corrupt', `복합 문서 손상: ${detail}`)
}

export class CfbFile {
  readonly entries: readonly CfbEntry[]
  private readonly bytes: Uint8Array
  private readonly view: DataView
  private readonly sectorBytes: number
  private readonly miniCutoff: number
  private readonly fat: Uint32Array
  private readonly miniFat: Uint32Array
  private readonly limits: CfbLimits
  private readonly byPath = new Map<string, CfbEntry>()
  private miniStream: Uint8Array | null = null
  private rootEntry: { start: number; size: number } = { start: END_OF_CHAIN, size: 0 }

  constructor(bytes: Uint8Array, limits: CfbLimits) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.limits = limits
    if (bytes.length < 512) throw corrupt('파일이 너무 짧습니다')
    for (let i = 0; i < MAGIC.length; i += 1) if (bytes[i] !== MAGIC[i]) throw corrupt('복합 문서의 머리글이 아닙니다')

    const sectorShift = this.view.getUint16(30, true)
    if (sectorShift !== 9 && sectorShift !== 12) throw corrupt(`모르는 구역 크기입니다(2^${sectorShift})`)
    this.sectorBytes = 1 << sectorShift
    this.miniCutoff = this.view.getUint32(56, true) || 4096

    const fatSectors = this.view.getUint32(44, true)
    const dirStart = this.view.getUint32(48, true)
    const miniFatStart = this.view.getUint32(60, true)
    const miniFatSectors = this.view.getUint32(64, true)
    let difatSector = this.view.getUint32(68, true)
    const difatSectors = this.view.getUint32(72, true)

    const maxSectors = Math.ceil(bytes.length / this.sectorBytes)
    if (fatSectors > maxSectors || miniFatSectors > maxSectors || difatSectors > maxSectors) throw corrupt('이음 표의 크기가 파일보다 큽니다')

    // FAT 구역의 자리: 머리글의 109칸 + DIFAT 구역들
    const fatLocations: number[] = []
    for (let i = 0; i < 109 && fatLocations.length < fatSectors; i += 1) {
      const sector = this.view.getUint32(76 + i * 4, true)
      if (sector <= MAX_REGULAR) fatLocations.push(sector)
    }
    const perSector = this.sectorBytes / 4
    for (let hop = 0; difatSector <= MAX_REGULAR && fatLocations.length < fatSectors; hop += 1) {
      if (hop > difatSectors) throw corrupt('DIFAT 이음이 돕니다')
      const at = this.sectorOffset(difatSector)
      for (let i = 0; i < perSector - 1 && fatLocations.length < fatSectors; i += 1) {
        const sector = this.view.getUint32(at + i * 4, true)
        if (sector <= MAX_REGULAR) fatLocations.push(sector)
      }
      difatSector = this.view.getUint32(at + (perSector - 1) * 4, true)
    }

    this.fat = new Uint32Array(fatLocations.length * perSector)
    fatLocations.forEach((sector, index) => {
      const at = this.sectorOffset(sector)
      for (let i = 0; i < perSector; i += 1) this.fat[index * perSector + i] = this.view.getUint32(at + i * 4, true)
    })

    const dirBytes = this.readChain(dirStart, null, MAX_DIR_ENTRIES * DIR_ENTRY_BYTES, '폴더 표')
    const miniFatBytes = miniFatSectors === 0 || miniFatStart > MAX_REGULAR ? new Uint8Array(0) : this.readChain(miniFatStart, null, miniFatSectors * this.sectorBytes, 'mini FAT')
    this.miniFat = new Uint32Array(Math.floor(miniFatBytes.length / 4))
    const miniView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength)
    for (let i = 0; i < this.miniFat.length; i += 1) this.miniFat[i] = miniView.getUint32(i * 4, true)

    this.entries = this.readDirectory(dirBytes)
    for (const entry of this.entries) if (!this.byPath.has(entry.path)) this.byPath.set(entry.path, entry)
  }

  private sectorOffset(sector: number): number {
    const at = (sector + 1) * this.sectorBytes
    if (sector > MAX_REGULAR || at + this.sectorBytes > this.bytes.length + this.sectorBytes - 1 || at >= this.bytes.length) throw corrupt('구역이 파일 밖을 가리킵니다')
    return at
  }

  /** FAT 이음을 따라 읽습니다. size 가 null 이면 이음이 끝날 때까지 */
  private readChain(start: number, size: number | null, maxBytes: number, what: string): Uint8Array {
    if (size !== null && size > maxBytes) throw new ReadFailure('too-large', `${what} 이(가) ${formatBytes(size)}로 상한(${formatBytes(maxBytes)})을 넘습니다`)
    const chunks: Uint8Array[] = []
    let total = 0
    let sector = start
    const maxHops = Math.ceil(this.bytes.length / this.sectorBytes) + 1
    for (let hop = 0; sector !== END_OF_CHAIN && sector !== FREE_SECT; hop += 1) {
      if (hop > maxHops) throw corrupt(`${what} 의 이음이 돕니다`)
      if (sector >= this.fat.length) throw corrupt(`${what} 의 이음이 표 밖을 가리킵니다`)
      const at = this.sectorOffset(sector)
      const chunk = this.bytes.subarray(at, Math.min(at + this.sectorBytes, this.bytes.length))
      chunks.push(chunk)
      total += chunk.length
      if (total > maxBytes + this.sectorBytes) throw new ReadFailure('too-large', `${what} 이(가) 상한(${formatBytes(maxBytes)})을 넘습니다`)
      if (size !== null && total >= size) break
      sector = this.fat[sector] as number
    }
    const out = new Uint8Array(size ?? total)
    let written = 0
    for (const chunk of chunks) {
      const take = Math.min(chunk.length, out.length - written)
      out.set(chunk.subarray(0, take), written)
      written += take
      if (written >= out.length) break
    }
    if (size !== null && written < size) throw corrupt(`${what} 이(가) 적힌 크기보다 짧습니다`)
    return out
  }

  private readDirectory(dirBytes: Uint8Array): CfbEntry[] {
    const view = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength)
    const count = Math.floor(dirBytes.length / DIR_ENTRY_BYTES)
    if (count === 0) throw corrupt('폴더 표가 비어 있습니다')
    interface Raw {
      name: string
      type: number
      left: number
      right: number
      child: number
      start: number
      size: number
    }
    const raws: Raw[] = []
    const utf16 = new TextDecoder('utf-16le')
    for (let i = 0; i < count; i += 1) {
      const at = i * DIR_ENTRY_BYTES
      const nameLength = Math.min(64, Math.max(0, view.getUint16(at + 64, true)))
      const name = nameLength >= 2 ? utf16.decode(dirBytes.subarray(at, at + nameLength - 2)) : ''
      raws.push({
        name,
        type: dirBytes[at + 66] as number,
        left: view.getUint32(at + 68, true),
        right: view.getUint32(at + 72, true),
        child: view.getUint32(at + 76, true),
        start: view.getUint32(at + 116, true),
        // 512바이트 구역(판 3)에서는 크기의 위쪽 32비트를 쓰지 않습니다.
        size: view.getUint32(at + 120, true),
      })
    }
    const root = raws[0] as Raw
    if (root.type !== 5) throw corrupt('뿌리 항목이 없습니다')
    this.rootEntry = { start: root.start, size: root.size }

    const entries: CfbEntry[] = []
    const seen = new Set<number>()
    // 형제 나무(왼쪽·오른쪽)와 자식을 스택으로 걷습니다(깊은 되부름을 피합니다).
    const stack: Array<{ index: number; prefix: string }> = []
    if (root.child !== NO_STREAM) stack.push({ index: root.child, prefix: '' })
    while (stack.length > 0) {
      const { index, prefix } = stack.pop() as { index: number; prefix: string }
      if (index === NO_STREAM) continue
      if (index >= raws.length) throw corrupt('폴더 표의 이음이 표 밖을 가리킵니다')
      if (seen.has(index)) throw corrupt('폴더 표의 이음이 돕니다')
      seen.add(index)
      const raw = raws[index] as Raw
      const path = prefix === '' ? raw.name : `${prefix}/${raw.name}`
      if (raw.type === 1 || raw.type === 2) entries.push({ path, name: raw.name, type: raw.type, size: raw.size, start: raw.start })
      if (raw.left !== NO_STREAM) stack.push({ index: raw.left, prefix })
      if (raw.right !== NO_STREAM) stack.push({ index: raw.right, prefix })
      if (raw.type === 1 && raw.child !== NO_STREAM) stack.push({ index: raw.child, prefix: path })
    }
    return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  }

  find(path: string): CfbEntry | undefined {
    return this.byPath.get(path)
  }

  /** 흐름을 통째로 읽습니다. 없으면 '손상', 상한을 넘으면 '너무 큼' */
  read(path: string): Uint8Array {
    const entry = this.byPath.get(path)
    if (entry === undefined || entry.type !== 2) throw corrupt(`있어야 할 흐름이 없습니다: ${path}`)
    if (entry.size > this.limits.maxStreamBytes) {
      throw new ReadFailure('too-large', `${path} 흐름이 ${formatBytes(entry.size)}로 상한(${formatBytes(this.limits.maxStreamBytes)})을 넘습니다`)
    }
    if (entry.size === 0) return new Uint8Array(0)
    if (entry.size < this.miniCutoff) return this.readMini(entry)
    return this.readChain(entry.start, entry.size, this.limits.maxStreamBytes, path)
  }

  private readMini(entry: CfbEntry): Uint8Array {
    this.miniStream ??= this.rootEntry.size === 0 ? new Uint8Array(0) : this.readChain(this.rootEntry.start, this.rootEntry.size, Math.max(this.limits.maxStreamBytes, this.rootEntry.size), 'mini stream')
    const mini = this.miniStream
    const out = new Uint8Array(entry.size)
    let written = 0
    let sector = entry.start
    for (let hop = 0; written < entry.size; hop += 1) {
      if (sector === END_OF_CHAIN || sector === FREE_SECT || sector >= this.miniFat.length) throw corrupt(`${entry.path} 의 작은 흐름 이음이 끊겼습니다`)
      if (hop > this.miniFat.length) throw corrupt(`${entry.path} 의 작은 흐름 이음이 돕니다`)
      const at = sector * MINI_SECTOR_BYTES
      if (at >= mini.length) throw corrupt(`${entry.path} 의 작은 흐름이 밖을 가리킵니다`)
      const take = Math.min(MINI_SECTOR_BYTES, entry.size - written, mini.length - at)
      out.set(mini.subarray(at, at + take), written)
      written += take
      if (take < MINI_SECTOR_BYTES && written < entry.size) throw corrupt(`${entry.path} 의 작은 흐름이 잘렸습니다`)
      sector = this.miniFat[sector] as number
    }
    return out
  }
}

export function openCfb(bytes: Uint8Array, limits: CfbLimits): CfbFile {
  return new CfbFile(bytes, limits)
}
