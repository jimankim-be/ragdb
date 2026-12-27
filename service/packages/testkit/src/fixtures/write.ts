/**
 * 시험 자료를 디스크에 쓰기 — 주는 폴더 아래에만 씁니다.
 * 긴 경로(260자 초과)도 씁니다(Node 가 Windows 의 긴 경로 모양으로 바꿔 부릅니다).
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { FIXTURE_MTIME_MS, FIXTURE_SEED, type FixtureSpec } from './spec.ts'

export interface ManifestLine {
  /** 뿌리 기준 상대 경로(구분자 `/`) */
  path: string
  sizeBytes: number
  sha256: string
}

/** 정의대로 파일을 씁니다. 폴더가 있으면 먼저 비웁니다. 고친 시각은 고정 값입니다 */
export function writeFixtureTree(spec: FixtureSpec, destDir: string, options: { only?: (path: string) => boolean } = {}): ManifestLine[] {
  rmSync(destDir, { recursive: true, force: true })
  mkdirSync(destDir, { recursive: true })
  const lines: ManifestLine[] = []
  const mtime = new Date(FIXTURE_MTIME_MS)
  for (const file of spec.files) {
    if (options.only !== undefined && !options.only(file.path)) continue
    const target = join(destDir, ...file.path.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, file.data)
    utimesSync(target, mtime, mtime)
    lines.push({ path: file.path, sizeBytes: file.data.length, sha256: createHash('sha256').update(file.data).digest('hex') })
  }
  return lines.sort(byPath)
}

function byPath(a: ManifestLine, b: ManifestLine): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0
}

/** 디스크의 폴더를 걸어 실제 파일의 해시 목록을 만듭니다(링크는 따라가지 않습니다) */
export function hashTree(rootDir: string): ManifestLine[] {
  const lines: ManifestLine[] = []
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walk(abs, relPath)
      else if (entry.isFile()) {
        const data = readFileSync(abs)
        lines.push({ path: relPath, sizeBytes: data.length, sha256: createHash('sha256').update(data).digest('hex') })
      }
    }
  }
  walk(rootDir, '')
  return lines.sort(byPath)
}

/** 해시 목록 전체의 지문 한 줄 */
export function manifestDigest(lines: readonly ManifestLine[]): string {
  const hash = createHash('sha256')
  for (const line of lines) hash.update(`${line.sha256}  ${line.sizeBytes}  ${line.path}\n`)
  return hash.digest('hex')
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface BulkTreeResult {
  root: string
  files: number
  dirs: number
  bytes: number
  /** 서로 다른 내용의 수(일부러 넣은 같은 내용이 있어 files 보다 적습니다) */
  distinctContents: number
}

const BULK_WORDS = ['대출', '반납', '예약', '연체료', '회원', '도서', '열람실', '서가', '대기', '알림', 'loan', 'member', 'reserve', 'late_fee_rule', 'member_grade']

/**
 * 작은 파일을 많이 만듭니다(규모 시험용, 기본 30,000개). 주는 폴더 아래에만 씁니다.
 * 폴더 하나에 100개씩 넣고, 100번째마다 앞 파일과 같은 내용을 넣습니다(중복 묶음).
 * 씨앗이 같으면 같은 이름과 내용이 나옵니다.
 */
export function writeBulkTree(destDir: string, options: { count?: number; seed?: number } = {}): BulkTreeResult {
  const count = options.count ?? 30000
  const random = mulberry32(options.seed ?? FIXTURE_SEED)
  const mtime = new Date(FIXTURE_MTIME_MS)
  rmSync(destDir, { recursive: true, force: true })
  mkdirSync(destDir, { recursive: true })
  const contents = new Set<string>()
  let bytes = 0
  let dirs = 0
  let previous = ''
  for (let index = 0; index < count; index += 1) {
    const dirNo = Math.floor(index / 100)
    const dir = join(destDir, `서가-${String(Math.floor(dirNo / 20)).padStart(2, '0')}`, `칸-${String(dirNo).padStart(3, '0')}`)
    if (index % 100 === 0) {
      mkdirSync(dir, { recursive: true })
      dirs += 1
    }
    let text: string
    if (index % 100 === 99) {
      text = previous
    } else {
      const words: string[] = []
      const length = 6 + Math.floor(random() * 10)
      for (let at = 0; at < length; at += 1) words.push(BULK_WORDS[Math.floor(random() * BULK_WORDS.length)] as string)
      text = `# 기록 ${index}\n${words.join(' ')}\n`
    }
    previous = text
    contents.add(text)
    const target = join(dir, `기록-${String(index).padStart(5, '0')}.md`)
    writeFileSync(target, text)
    utimesSync(target, mtime, mtime)
    bytes += Buffer.byteLength(text)
  }
  return { root: destDir, files: count, dirs, bytes, distinctContents: contents.size }
}
