/**
 * 압축 파일(zip) 풀기 — 안의 파일을 하나씩 꺼낼 수 있게 목록과 읽기 함수를 냅니다. 디스크에 풀지 않습니다(메모리에서만).
 *
 * 안전 장치(압축 파일의 모든 값은 데이터입니다)
 *   - 경로: `..` · 절대 경로 · 드라이브 글자 · 빈 조각 · 제어 글자 · 너무 긴 이름은 꺼내지 않습니다('unsafe-path').
 *     꺼낸 파일은 어디에도 그 이름으로 쓰지 않습니다 — 이름은 장부에 적는 글자일 뿐입니다.
 *   - 한도: 항목 수(zipMaxEntries), 꺼내는 파일 수(archiveMaxMembers), 파일 하나의 풀린 크기(zipMaxEntryBytes),
 *     풀린 크기의 합(zipMaxTotalBytes). 넘는 것은 꺼내지 않고 까닭을 적습니다('too-large' · 'too-many').
 *   - 크기를 속인 항목(압축 폭탄)과 CRC 가 다른 항목은 zip.ts 가 '손상'으로 멈춥니다.
 *   - 암호가 걸린 항목이 하나라도 있으면 압축 파일 전체를 '암호'로 실패시킵니다(일부만 꺼내지 않습니다).
 *   - 겹쳐 든 압축 파일의 깊이는 부르는 쪽(서버의 풀기 걸음)이 archiveMaxDepth 로 막습니다.
 *
 * 이름의 글자 집합: UTF-8 표시가 없으면 UTF-8 → CP949(한국어 Windows 가 만든 zip) → latin1 순서로 읽어 봅니다.
 */
import { decodeCp949 } from './encoding.ts'
import { ReadFailure } from './failure.ts'
import { formatBytes, type ExtractLimits } from './limits.ts'
import { openZip, type ZipArchive, type ZipEntry } from './zip.ts'

export type ArchiveLimits = Pick<ExtractLimits, 'zipMaxEntries' | 'zipMaxEntryBytes' | 'zipMaxTotalBytes' | 'archiveMaxMembers'>

export type ArchiveSkipReason = 'unsafe-path' | 'too-large' | 'too-many' | 'empty' | 'duplicate-name' | 'unsupported'

export interface ArchiveMember {
  /** 압축 파일 안의 경로(구분자 /, NFC). 안전한 모양으로 확인된 것만 */
  path: string
  /** 목록에 적힌 풀린 크기 */
  sizeBytes: number
  /** 꺼내지 않는 까닭. 꺼낼 수 있으면 null */
  skip: { reason: ArchiveSkipReason; detail: string } | null
}

export interface OpenedArchive {
  /** 파일 항목(폴더 항목은 빠짐). 압축 파일 안의 순서 그대로 */
  members: readonly ArchiveMember[]
  /** 경로가 위험해 이름조차 적지 않은 항목 수 */
  unsafeCount: number
  /** 꺼낼 수 있는 항목 하나를 풉니다. 한도·손상은 ReadFailure 로 던집니다 */
  read(member: ArchiveMember): Uint8Array
}

const MEMBER_PATH_MAX = 1024
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

function decodeName(entry: ZipEntry): string {
  if (entry.utf8Name) return entry.name
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(entry.nameBytes)
  } catch {
    return decodeCp949(entry.nameBytes) ?? entry.name
  }
}

/** 압축 파일 안의 이름을 안전한 상대 경로로 바꿉니다. 밖을 가리킬 수 있는 모양이면 null */
export function safeMemberPath(name: string): string | null {
  const unified = name.replace(/\\/g, '/').normalize('NFC')
  if (unified === '' || unified.length > MEMBER_PATH_MAX || CONTROL.test(unified)) return null
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) return null
  const parts = unified.split('/')
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') return null
    // 장부의 경로에서 '!/' 는 '압축 파일 안'을 뜻하는 표지입니다. 이름이 '!' 로 끝나는 폴더는 그 표지와 헷갈리므로 받지 않습니다.
    if (part.includes(':') || part.endsWith('!')) return null
    if (part !== part.trim() || part.endsWith('.')) return null
  }
  return parts.join('/')
}

/** 압축 파일을 엽니다(목록만 읽습니다). 암호가 걸린 항목이 있으면 '암호'로 던집니다 */
export function openArchive(bytes: Uint8Array, limits: ArchiveLimits): OpenedArchive {
  const zip: ZipArchive = openZip(bytes, limits)
  const files = zip.entries.filter((entry) => !entry.isDirectory)
  const locked = files.find((entry) => entry.encrypted)
  if (locked !== undefined) throw new ReadFailure('password', `암호가 걸린 압축 파일입니다(${files.filter((entry) => entry.encrypted).length}개 항목)`)

  const members: ArchiveMember[] = []
  const entryOf = new Map<ArchiveMember, ZipEntry>()
  const seen = new Set<string>()
  let unsafeCount = 0
  let planned = 0
  let plannedBytes = 0
  for (const entry of files) {
    const path = safeMemberPath(decodeName(entry))
    if (path === null) {
      unsafeCount += 1
      continue
    }
    const key = path.toLowerCase()
    let skip: ArchiveMember['skip'] = null
    if (seen.has(key)) skip = { reason: 'duplicate-name', detail: '압축 파일 안에 같은 이름이 또 있습니다' }
    else if (entry.method !== 0 && entry.method !== 8) skip = { reason: 'unsupported', detail: `모르는 압축 방식(${entry.method})` }
    else if (entry.size === 0) skip = { reason: 'empty', detail: '0바이트 파일' }
    else if (entry.size > limits.zipMaxEntryBytes) skip = { reason: 'too-large', detail: `풀면 ${formatBytes(entry.size)}(파일 하나의 한도 ${formatBytes(limits.zipMaxEntryBytes)})` }
    else if (planned >= limits.archiveMaxMembers) skip = { reason: 'too-many', detail: `한 압축 파일에서 꺼내는 파일은 ${limits.archiveMaxMembers}개까지입니다` }
    else if (plannedBytes + entry.size > limits.zipMaxTotalBytes) skip = { reason: 'too-large', detail: `풀린 크기의 합이 한도(${formatBytes(limits.zipMaxTotalBytes)})를 넘습니다` }
    seen.add(key)
    if (skip === null) {
      planned += 1
      plannedBytes += entry.size
    }
    const member: ArchiveMember = { path, sizeBytes: entry.size, skip }
    members.push(member)
    entryOf.set(member, entry)
  }

  return {
    members,
    unsafeCount,
    read(member) {
      const entry = entryOf.get(member)
      if (entry === undefined || member.skip !== null) throw new ReadFailure('corrupt', `꺼낼 수 없는 항목입니다: ${member.path}`)
      return zip.read(entry)
    },
  }
}

/** 압축 파일의 읽어 낸 글: 안에 든 파일의 목록(이름으로 찾을 수 있게) */
export function archiveListingText(archive: OpenedArchive): string {
  const takable = archive.members.filter((member) => member.skip === null)
  const skipped = archive.members.length - takable.length + archive.unsafeCount
  const lines = [`압축 파일 — 안의 파일 ${archive.members.length + archive.unsafeCount}개${skipped > 0 ? `(꺼내지 않는 것 ${skipped}개)` : ''}`, '']
  for (const member of archive.members) {
    lines.push(`- ${member.path} (${formatBytes(member.sizeBytes)})${member.skip === null ? '' : ` — 꺼내지 않음: ${member.skip.detail}`}`)
  }
  if (archive.unsafeCount > 0) lines.push(`- (경로가 밖을 가리키는 항목 ${archive.unsafeCount}개는 이름을 적지 않았습니다)`)
  return lines.join('\n')
}
