/**
 * 옛 한글(HWP 5.x, 이진 형식) 시험 문서 만들기 — 복합 문서(CFB) 그릇과 본문 구역을 코드로 직접 씁니다.
 * 한글 프로그램을 띄우지 않습니다. 진짜 문서의 뼈대(FileHeader, BodyText/Section<N>, 문단 머리·문단 글 레코드)만 있고
 * 글자 모양·문서 정보(DocInfo)는 넣지 않으므로 한글 프로그램으로 열리는 문서는 아닙니다 — 읽기 처리기의 시험용입니다.
 *
 *   buildCfb(streams)   이름(길, 구분자 /)과 내용으로 복합 문서를 만듭니다(512바이트 구역, 작은 흐름은 mini stream 에)
 *   buildHwp(sections)  구역마다 문단의 배열을 받아 HWP 5 문서를 만듭니다
 */
import { deflateRawSync } from 'node:zlib'

const SECTOR = 512
const MINI_SECTOR = 64
const MINI_CUTOFF = 4096
const END_OF_CHAIN = 0xfffffffe
const FREE = 0xffffffff
const FAT_SECT = 0xfffffffd
const NO_STREAM = 0xffffffff

export interface CfbStreamInput {
  /** 뿌리부터의 길. 폴더는 한 단계까지(예: 'BodyText/Section0') */
  path: string
  data: Uint8Array
}

interface DirNode {
  name: string
  type: 1 | 2 | 5
  data: Uint8Array | null
  children: DirNode[]
  index: number
  start: number
  size: number
}

function padTo(bytes: Uint8Array, unit: number): Uint8Array {
  const rest = bytes.length % unit
  if (rest === 0) return bytes
  const out = new Uint8Array(bytes.length + unit - rest)
  out.set(bytes)
  return out
}

/** CFB 의 이름 순서: 길이가 짧은 것 먼저, 같으면 대문자로 견줍니다 */
function byCfbName(a: DirNode, b: DirNode): number {
  if (a.name.length !== b.name.length) return a.name.length - b.name.length
  const x = a.name.toUpperCase()
  const y = b.name.toUpperCase()
  return x < y ? -1 : x > y ? 1 : 0
}

export function buildCfb(streams: readonly CfbStreamInput[]): Uint8Array {
  const root: DirNode = { name: 'Root Entry', type: 5, data: null, children: [], index: 0, start: END_OF_CHAIN, size: 0 }
  for (const stream of streams) {
    const parts = stream.path.split('/')
    let dir = root
    for (const part of parts.slice(0, -1)) {
      let next = dir.children.find((child) => child.name === part && child.type === 1)
      if (next === undefined) {
        next = { name: part, type: 1, data: null, children: [], index: 0, start: 0, size: 0 }
        dir.children.push(next)
      }
      dir = next
    }
    dir.children.push({ name: parts[parts.length - 1] as string, type: 2, data: stream.data, children: [], index: 0, start: END_OF_CHAIN, size: stream.data.length })
  }

  // 폴더 표의 순서: 뿌리, 그다음 너비 우선.
  const nodes: DirNode[] = [root]
  for (let at = 0; at < nodes.length; at += 1) {
    const node = nodes[at] as DirNode
    node.children.sort(byCfbName)
    for (const child of node.children) {
      child.index = nodes.length
      nodes.push(child)
    }
  }

  // 작은 흐름과 보통 흐름을 가릅니다.
  const miniChunks: Uint8Array[] = []
  const miniFat: number[] = []
  const regular: DirNode[] = []
  for (const node of nodes) {
    if (node.type !== 2 || node.data === null || node.data.length === 0) continue
    if (node.data.length < MINI_CUTOFF) {
      const count = Math.ceil(node.data.length / MINI_SECTOR)
      node.start = miniFat.length
      for (let i = 0; i < count; i += 1) miniFat.push(i === count - 1 ? END_OF_CHAIN : miniFat.length + 1)
      miniChunks.push(padTo(node.data, MINI_SECTOR))
    } else regular.push(node)
  }
  const miniStream = padTo(Buffer.concat(miniChunks), SECTOR)
  const miniStreamBytes = miniFat.length * MINI_SECTOR

  const dirSectors = Math.ceil((nodes.length * 128) / SECTOR)
  const miniFatSectors = Math.ceil((miniFat.length * 4) / SECTOR)
  const miniStreamSectors = miniStream.length / SECTOR
  const regularSectors = regular.reduce((sum, node) => sum + Math.ceil((node.data as Uint8Array).length / SECTOR), 0)
  const dataSectors = dirSectors + miniFatSectors + miniStreamSectors + regularSectors
  let fatSectors = 1
  while (fatSectors * (SECTOR / 4) < dataSectors + fatSectors) fatSectors += 1
  if (fatSectors > 109) throw new Error('시험용 CFB 가 너무 큽니다(FAT 구역 109개 초과)')

  const totalSectors = fatSectors + dataSectors
  const fat = new Uint32Array(fatSectors * (SECTOR / 4)).fill(FREE)
  const out = new Uint8Array(SECTOR * (1 + totalSectors))
  const view = new DataView(out.buffer)
  let next = 0
  for (let i = 0; i < fatSectors; i += 1) fat[next++] = FAT_SECT
  const chain = (count: number): number => {
    if (count === 0) return END_OF_CHAIN
    const start = next
    for (let i = 0; i < count; i += 1) {
      fat[next] = i === count - 1 ? END_OF_CHAIN : next + 1
      next += 1
    }
    return start
  }
  const put = (sector: number, bytes: Uint8Array): void => out.set(bytes, SECTOR * (1 + sector))

  const dirStart = chain(dirSectors)
  const miniFatStart = chain(miniFatSectors)
  root.start = chain(miniStreamSectors)
  root.size = miniStreamBytes
  if (miniStreamSectors > 0) put(root.start, miniStream)
  for (const node of regular) {
    const data = node.data as Uint8Array
    node.start = chain(Math.ceil(data.length / SECTOR))
    put(node.start, data)
  }

  // 폴더 표: 형제는 오른쪽으로만 잇습니다(균형을 맞추지 않은 나무. 읽는 쪽은 이음만 따라갑니다).
  const dir = new Uint8Array(dirSectors * SECTOR)
  const dirView = new DataView(dir.buffer)
  for (let i = 0; i < dirSectors * 4; i += 1) {
    // 빈 항목: 이음 칸을 '없음'으로
    dirView.setUint32(i * 128 + 68, NO_STREAM, true)
    dirView.setUint32(i * 128 + 72, NO_STREAM, true)
    dirView.setUint32(i * 128 + 76, NO_STREAM, true)
  }
  const siblingOf = new Map<DirNode, DirNode | null>()
  for (const node of nodes) node.children.forEach((child, at) => siblingOf.set(child, node.children[at + 1] ?? null))
  for (const node of nodes) {
    const at = node.index * 128
    const name = Buffer.from(`${node.name}\0`, 'utf16le')
    dir.set(name.subarray(0, 64), at)
    dirView.setUint16(at + 64, Math.min(64, name.length), true)
    dir[at + 66] = node.type
    dir[at + 67] = 1
    dirView.setUint32(at + 68, NO_STREAM, true)
    dirView.setUint32(at + 72, siblingOf.get(node)?.index ?? NO_STREAM, true)
    dirView.setUint32(at + 76, node.children[0]?.index ?? NO_STREAM, true)
    dirView.setUint32(at + 116, node.type === 1 ? 0 : node.start, true)
    dirView.setUint32(at + 120, node.type === 1 ? 0 : node.size, true)
  }
  put(dirStart, dir)

  if (miniFatSectors > 0) {
    const table = new Uint8Array(miniFatSectors * SECTOR).fill(0xff)
    const tableView = new DataView(table.buffer)
    miniFat.forEach((value, at) => tableView.setUint32(at * 4, value, true))
    put(miniFatStart, table)
  }

  for (let i = 0; i < fat.length; i += 1) view.setUint32(SECTOR + i * 4, fat[i] as number, true)

  // 머리글
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
  view.setUint16(24, 0x003e, true)
  view.setUint16(26, 3, true)
  view.setUint16(28, 0xfffe, true)
  view.setUint16(30, 9, true)
  view.setUint16(32, 6, true)
  view.setUint32(44, fatSectors, true)
  view.setUint32(48, dirStart, true)
  view.setUint32(56, MINI_CUTOFF, true)
  view.setUint32(60, miniFatSectors === 0 ? END_OF_CHAIN : miniFatStart, true)
  view.setUint32(64, miniFatSectors, true)
  view.setUint32(68, END_OF_CHAIN, true)
  view.setUint32(72, 0, true)
  for (let i = 0; i < 109; i += 1) view.setUint32(76 + i * 4, i < fatSectors ? i : FREE, true)
  return out
}

function record(tag: number, level: number, data: Uint8Array): Uint8Array {
  const long = data.length >= 0xfff
  const out = new Uint8Array((long ? 8 : 4) + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, (tag & 0x3ff) | ((level & 0x3ff) << 10) | ((long ? 0xfff : data.length) << 20), true)
  if (long) view.setUint32(4, data.length, true)
  out.set(data, long ? 8 : 4)
  return out
}

/** 구역 하나의 레코드 줄(풀린 모양). 첫 문단 앞에는 진짜 문서처럼 구역 정의 제어(8글자 자리 둘)를 둡니다 */
export function buildHwpSection(paragraphs: readonly string[]): Uint8Array {
  const parts: Uint8Array[] = []
  paragraphs.forEach((paragraph, index) => {
    const units: number[] = []
    if (index === 0) {
      // 구역 정의('secd')와 단 정의('cold'): 제어 글자 2 + 정보 6글자 자리 + 제어 글자 2
      for (const id of ['dces', 'dloc']) units.push(2, id.charCodeAt(0) | (id.charCodeAt(1) << 8), id.charCodeAt(2) | (id.charCodeAt(3) << 8), 0, 0, 0, 0, 2)
    }
    for (const char of paragraph) {
      if (char === '\t') units.push(9, 0, 0, 0, 0, 0, 0, 9)
      else for (let i = 0; i < char.length; i += 1) units.push(char.charCodeAt(i))
    }
    units.push(13)
    const text = new Uint8Array(units.length * 2)
    const view = new DataView(text.buffer)
    units.forEach((unit, at) => view.setUint16(at * 2, unit, true))
    parts.push(record(66, 0, new Uint8Array(22)), record(67, 1, text))
  })
  return Buffer.concat(parts)
}

export interface HwpOptions {
  /** 본문을 압축합니다(기본 true — 한글이 저장하는 기본 모양) */
  compressed?: boolean
  /** 암호 문서 표시(FileHeader 속성 bit1). 본문은 그대로 둡니다 */
  password?: boolean
  /** 배포용 문서 표시(bit2) */
  distribution?: boolean
  /** FileHeader 의 판(기본 [5, 0, 3, 4]) */
  version?: [number, number, number, number]
}

/** HWP 5 문서를 만듭니다. sections 는 구역마다의 문단 배열입니다(글자열 배열 하나를 주면 구역 하나) */
export function buildHwp(sections: readonly string[] | readonly string[][], options: HwpOptions = {}): Uint8Array {
  const list: readonly string[][] = sections.length > 0 && Array.isArray(sections[0]) ? (sections as readonly string[][]) : [sections as readonly string[] as string[]]
  const compressed = options.compressed !== false
  const header = new Uint8Array(256)
  header.set(Buffer.from('HWP Document File', 'latin1'), 0)
  const [major, minor, build, revision] = options.version ?? [5, 0, 3, 4]
  header.set([revision, build, minor, major], 32)
  new DataView(header.buffer).setUint32(36, (compressed ? 1 : 0) | (options.password === true ? 2 : 0) | (options.distribution === true ? 4 : 0), true)

  const streams: CfbStreamInput[] = [{ path: 'FileHeader', data: header }]
  list.forEach((paragraphs, index) => {
    const raw = buildHwpSection(paragraphs)
    streams.push({ path: `BodyText/Section${index}`, data: compressed ? new Uint8Array(deflateRawSync(raw)) : raw })
  })
  return buildCfb(streams)
}
