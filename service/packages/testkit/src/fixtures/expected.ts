/**
 * fixtures/expected.json 의 모양과 계산.
 *
 * 기대값은 '빈 작업 공간에 그 시험 자료를 처음 넣었을 때'의 것입니다.
 *   modes.git    library-loans 를 createGitRepoFixture 로 만든 저장소에서 git 목록으로 훑었을 때(수집 경로 종류 code · 위치만 기억)
 *   modes.walk   폴더를 그대로 폴더 걷기로 훑었을 때(수집 경로 종류 folder · 복사)
 */
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import type { ExcludeReason, NotReceivedReason } from '@ragdb/contract'
import { FIXTURE_MTIME_MS, FIXTURE_SEED, GIT_DELETED_TRACKED_PATH, SEARCH_TERMS, fixtureSpecs, type EntryExpectation, type FixtureName, type FixtureSpec, type ReadExpectation, type ScanModeName } from './spec.ts'

export interface ExpectedEntry {
  /** 상대 경로(디스크에 적힌 모양) */
  path: string
  /** 경로 열쇠: NFC + `/` + 소문자 */
  pathKey: string
  isDir: boolean
  outcome: 'received' | 'excluded' | 'not_received'
  reason: ExcludeReason | NotReceivedReason | null
}

export interface ExpectedCounts {
  /** 훑음 = 받음 + 이미 있음 + 제외 + 받지 않음 */
  scanned: number
  received: number
  alreadyHad: number
  excluded: number
  notReceived: number
}

export interface ExpectedMode {
  scanMode: ScanModeName
  /** 수집 경로의 종류와 기본 보관 방식(화면의 값 이름) */
  sourceKind: 'code' | 'folder'
  storage: 'referenced' | 'copied'
  /** 훑은 줄 전부(경로 열쇠 순) */
  entries: ExpectedEntry[]
  counts: ExpectedCounts
  excludedByReason: Partial<Record<ExcludeReason, number>>
  notReceivedByReason: Partial<Record<NotReceivedReason, number>>
  /** 자료 건수(= 받음) */
  items: number
  /** 받은 파일의 서로 다른 내용 수 */
  blobs: number
  /** 지금 판이 같은 blob 을 가리키는 자료가 둘 이상인 묶음의 수 */
  duplicateGroups: number
  /** 중복 묶음마다의 경로 */
  duplicates: string[][]
  /** '비밀 의심'으로 적혀야 하는 자료의 경로 */
  secretSuspects: string[]
  /** 같은 것을 바꾸지 않고 한 번 더 넣었을 때의 칸별 건수 */
  reingest: ExpectedCounts
  /**
   * 흐름 전체(서버·명령줄 도구)를 돌린 뒤의 값: 받은 zip 압축 파일 안의 파일이 자료로 더해집니다.
   * 위의 값들은 수집 꾸러미만 돌렸을 때(압축 파일을 풀기 전)의 것입니다. zip 이 없는 자료에서는 둘이 같습니다.
   */
  afterExpand: {
    /** 압축 파일에서 꺼낸 자료의 경로('<zip 의 경로>!/<안의 경로>') */
    members: string[]
    counts: ExpectedCounts
    items: number
    blobs: number
    reingest: ExpectedCounts
  }
}

export interface ExpectedFile {
  path: string
  pathKey: string
  sizeBytes: number
  sha256: string
  /** 파일 이름의 유니코드 모양 */
  nameForm: 'NFC' | 'NFD'
  /** 상대 경로의 길이(UTF-16 단위) */
  pathLength: number
  git: 'tracked' | 'untracked' | 'ignored' | null
  /** 받았을 때 읽은 결과의 기대값. 어느 방식에서도 받지 않는 파일이면 null */
  read: ReadExpectation | null
  /** 읽어 낸 글에 들어 있어야 하는 낱말 */
  contains: string[]
  secretSuspect: boolean
  /** 낱말 색인에 들어가야 하나(글을 읽어 냈고 비밀 의심이 아님) */
  indexed: boolean
  note: string
}

export interface ExpectedSearchCase {
  fixture: FixtureName
  mode: ScanModeName
  q: string
  /** 본문에 낱말이 있고 색인에 들어가는 자료: 결과에 나와야 합니다 */
  mustHit: string[]
  /** 비밀 의심 자료와, 본문에도 경로에도 낱말이 없는 자료: 결과에 나오면 안 됩니다 */
  mustNotHit: string[]
}

export interface ExpectedFixture {
  name: FixtureName
  /** fixtures 폴더 기준의 상대 경로 */
  root: string
  description: string
  modes: Partial<Record<ScanModeName, ExpectedMode>>
  files: ExpectedFile[]
}

export interface Expected {
  version: 1
  seed: number
  /** 파일의 고친 시각(ms, 고정) */
  mtimeMs: number
  note: string
  fixtures: Record<FixtureName, ExpectedFixture>
  /** git 변형: createGitRepoFixture({ deleteTracked: true }) 로 만들었을 때 base 와 달라지는 줄 */
  gitVariants: { deletedTracked: { path: string; outcome: 'not_received'; reason: 'vanished'; counts: ExpectedCounts } }
  search: ExpectedSearchCase[]
}

export function pathKeyOf(relPath: string): string {
  return relPath.replace(/\\/g, '/').normalize('NFC').toLowerCase()
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function countBy<K extends string>(keys: K[]): Partial<Record<K, number>> {
  const out: Partial<Record<K, number>> = {}
  for (const key of [...keys].sort()) out[key] = (out[key] ?? 0) + 1
  return out
}

function buildMode(spec: FixtureSpec, mode: ScanModeName): ExpectedMode {
  const lines: Array<{ path: string; isDir: boolean; expect: EntryExpectation; sha: string | null; secret: boolean }> = []
  for (const file of spec.files) {
    const expect = mode === 'git' ? file.expect.git : file.expect.walk
    if (expect === undefined) throw new Error(`${spec.name}: ${file.path} 에 ${mode} 기대값이 없습니다`)
    lines.push({ path: file.path, isDir: false, expect, sha: sha256(file.data), secret: file.secretSuspect })
  }
  if (mode === 'walk') for (const dir of spec.walkDirEntries) lines.push({ path: dir.path, isDir: true, expect: dir.expect.walk, sha: null, secret: false })

  const entries: ExpectedEntry[] = []
  const receivedShas = new Map<string, string[]>()
  const secretSuspects: string[] = []
  for (const line of lines) {
    if (line.expect.outcome === 'absent') continue
    entries.push({ path: line.path, pathKey: pathKeyOf(line.path), isDir: line.isDir, outcome: line.expect.outcome, reason: line.expect.outcome === 'received' ? null : line.expect.reason })
    if (line.expect.outcome === 'received' && line.sha !== null) {
      receivedShas.set(line.sha, [...(receivedShas.get(line.sha) ?? []), line.path])
      if (line.secret) secretSuspects.push(line.path)
    }
  }
  entries.sort((a, b) => (a.pathKey < b.pathKey ? -1 : a.pathKey > b.pathKey ? 1 : 0))

  const received = entries.filter((entry) => entry.outcome === 'received').length
  const excludedEntries = entries.filter((entry) => entry.outcome === 'excluded')
  const notReceivedEntries = entries.filter((entry) => entry.outcome === 'not_received')
  const duplicates = [...receivedShas.values()].filter((paths) => paths.length > 1).map((paths) => [...paths].sort())
  const counts: ExpectedCounts = { scanned: entries.length, received, alreadyHad: 0, excluded: excludedEntries.length, notReceived: notReceivedEntries.length }

  // 받은 zip 압축 파일(읽은 결과가 'archive')에서 꺼내는 파일. 시험 자료의 zip 에는 제외·한도에 걸리는 항목이 없습니다.
  const members: string[] = []
  const allShas = new Set(receivedShas.keys())
  for (const file of spec.files) {
    const expect = mode === 'git' ? file.expect.git : file.expect.walk
    if (expect?.outcome !== 'received' || file.read?.status !== 'done' || file.read.format !== 'archive') continue
    for (const [name, data] of Object.entries(unzipSync(file.data))) {
      if (name.endsWith('/') || data.length === 0) continue
      members.push(`${file.path}!/${name}`)
      allShas.add(sha256(data))
    }
  }
  members.sort()
  const expandedCounts: ExpectedCounts = { ...counts, scanned: counts.scanned + members.length, received: received + members.length }
  return {
    scanMode: mode,
    sourceKind: mode === 'git' ? 'code' : 'folder',
    storage: mode === 'git' ? 'referenced' : 'copied',
    entries,
    counts,
    excludedByReason: countBy(excludedEntries.map((entry) => entry.reason as ExcludeReason)),
    notReceivedByReason: countBy(notReceivedEntries.map((entry) => entry.reason as NotReceivedReason)),
    items: received,
    blobs: receivedShas.size,
    duplicateGroups: duplicates.length,
    duplicates,
    secretSuspects: secretSuspects.sort(),
    reingest: { ...counts, received: 0, alreadyHad: received },
    afterExpand: {
      members,
      counts: expandedCounts,
      items: received + members.length,
      blobs: allShas.size,
      reingest: { ...expandedCounts, received: 0, alreadyHad: received + members.length },
    },
  }
}

function isIndexed(read: ReadExpectation | null, secretSuspect: boolean): boolean {
  return read !== null && read.status === 'done' && read.format !== 'metadata-only' && !secretSuspect
}

function buildFiles(spec: FixtureSpec): ExpectedFile[] {
  return spec.files
    .map((file): ExpectedFile => {
      const name = file.path.split('/').pop() as string
      return {
        path: file.path,
        pathKey: pathKeyOf(file.path),
        sizeBytes: file.data.length,
        sha256: sha256(file.data),
        nameForm: name === name.normalize('NFC') ? 'NFC' : 'NFD',
        pathLength: file.path.length,
        git: file.git ?? null,
        read: file.read,
        contains: file.contains,
        secretSuspect: file.secretSuspect,
        indexed: isIndexed(file.read, file.secretSuspect),
        note: file.note,
      }
    })
    .sort((a, b) => (a.pathKey < b.pathKey ? -1 : a.pathKey > b.pathKey ? 1 : 0))
}

function buildSearch(spec: FixtureSpec, mode: ScanModeName, expectedMode: ExpectedMode): ExpectedSearchCase[] {
  const received = new Set(expectedMode.entries.filter((entry) => entry.outcome === 'received').map((entry) => entry.path))
  return SEARCH_TERMS.map((q) => {
    const needle = q.toLowerCase()
    const mustHit: string[] = []
    const mustNotHit: string[] = []
    for (const file of spec.files) {
      if (!received.has(file.path)) continue
      const inBody = file.body.normalize('NFC').toLowerCase().includes(needle)
      const inPath = file.path.normalize('NFC').toLowerCase().includes(needle)
      if (file.secretSuspect) mustNotHit.push(file.path)
      else if (inBody && isIndexed(file.read, false)) mustHit.push(file.path)
      else if (!inBody && !inPath) mustNotHit.push(file.path)
    }
    return { fixture: spec.name, mode, q, mustHit: mustHit.sort(), mustNotHit: mustNotHit.sort() }
  })
}

export function buildExpected(): Expected {
  const fixtures = {} as Record<FixtureName, ExpectedFixture>
  const search: ExpectedSearchCase[] = []
  for (const spec of fixtureSpecs()) {
    const modes: Partial<Record<ScanModeName, ExpectedMode>> = { walk: buildMode(spec, 'walk') }
    if (spec.name === 'library-loans') modes.git = buildMode(spec, 'git')
    fixtures[spec.name] = { name: spec.name, root: spec.name, description: spec.description, modes, files: buildFiles(spec) }
    for (const [mode, expectedMode] of Object.entries(modes) as Array<[ScanModeName, ExpectedMode]>) search.push(...buildSearch(spec, mode, expectedMode))
  }
  const gitBase = fixtures['library-loans'].modes.git as ExpectedMode
  return {
    version: 1,
    seed: FIXTURE_SEED,
    mtimeMs: FIXTURE_MTIME_MS,
    note: '빈 작업 공간에 처음 넣었을 때의 기대값입니다. scripts/gen-fixtures.ts 가 만듭니다. 손으로 고치지 않습니다.',
    fixtures,
    gitVariants: {
      deletedTracked: {
        path: GIT_DELETED_TRACKED_PATH,
        outcome: 'not_received',
        reason: 'vanished',
        counts: { ...gitBase.counts, received: gitBase.counts.received - 1, notReceived: gitBase.counts.notReceived + 1 },
      },
    },
    search,
  }
}

/** 기대값을 글로(끝에 줄바꿈). 같은 정의면 같은 글이 나옵니다 */
export function expectedJson(): string {
  return `${JSON.stringify(buildExpected(), null, 2)}\n`
}
