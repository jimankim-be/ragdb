/**
 * 우리가 써 낸 파일 알아보기 — 프로젝트를 폴더로 받으면 지도와 문서 사본이 저장소들의 윗 폴더에 놓입니다.
 * 그 폴더를 자료로 받을 때 사본이 다시 자료가 되지 않게, 표지(.ragdb-export.json)에 적힌 파일을 뺍니다.
 *
 *   - 표지는 데이터입니다. 파일을 빼는 것은 이 장부가 받은 적이 있는 프로젝트의 것만 따르고, 우리가 쓰는 자리(맨 위의 네 파일과 guide/) 밖의 줄은 버립니다.
 *   - CLAUDE.md 는 사용자의 파일일 수 있어, 우리 지도가 들어 있을 때만 뺍니다.
 *   - 맨 위의 AGENTS.md · repos.md 도 사람이 제 글로 바꿨으면 받습니다. guide/ 의 사본은 고쳤어도 뺍니다(원본이 이미 자료입니다).
 *   - 우리 .gitignore 는 코드 저장소를 폴더의 git 에서 빼려는 것이라, 자료를 받을 때는 그 저장소에 대지 않습니다. 받는 것을 늘릴 뿐이라 남의 표지여도 따릅니다.
 *   - 표지는 git 에 올라가지 않습니다. 다른 PC에서 내려받은 폴더는 우리 .gitignore 의 머리글로 알아보고, 저장소의 자리만 읽습니다(파일은 빼지 않습니다).
 */
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { toPathKey, toRootKey } from '@ragdb/core'
import { realPathOf } from './safe-path.ts'

/** 써 낸 폴더의 표지 파일. 색인과 데이터세트를 써 낼 때도 같은 이름을 씁니다 */
export const EXPORT_MARKER_FILE = '.ragdb-export.json'
/** CLAUDE.md 에서 우리 구역이 시작하는 자리 */
export const MAP_START = '<!-- ragdb:map 시작'

/** BOM 을 떼고 줄 끝을 \n 으로. 우리가 쓰는 글도 지문도 이 꼴입니다. 이어진 \r 의 첫 자리에서만 견줘 긴 글에서도 느려지지 않습니다 */
export const plainText = (text: string): string => text.replace(/^\uFEFF+/, '').replace(/(?<!\r)\r+\n/g, '\n')
/** 써 낸 글의 지문. git 이 줄 끝을 바꿔도 '고친 것' 이 되지 않습니다 */
export const exportHash = (text: string): string => createHash('sha256').update(plainText(text), 'utf8').digest('hex')

const MARKER_MAX_BYTES = 64 * 1024 * 1024
const TOP_MAX_BYTES = 4 * 1024 * 1024
const IGNORE_MAX_BYTES = 1024 * 1024
const TOP_FILES = new Set(['CLAUDE.md', 'AGENTS.md', 'repos.md', '.gitignore'])
const isOurPlace = (rel: string): boolean => TOP_FILES.has(rel) || (rel.startsWith('guide/') && !/(^|\/)\.{0,2}(\/|$)|\\/.test(rel))

/** 우리 .gitignore 의 첫 줄과, 코드 저장소의 자리가 시작하는 줄 */
export const IGNORE_HEAD = '# 이 PC에서 다시 받을 때 쓰는 파일'
export const IGNORE_REPOS = '# 코드 저장소는 따로 받습니다(repos.md)'

/** 우리가 쓴 .gitignore 에 적힌 저장소의 자리. 우리 것이 아니면 null */
function ignoredIn(text: string | null): string[] | null {
  const rows = plainText(text ?? '').split('\n')
  if (rows[0] !== IGNORE_HEAD || rows[1] !== '/.ragdb-*') return null
  const places: string[] = []
  for (const row of rows[2] === IGNORE_REPOS ? rows.slice(3) : []) {
    const place = /^\/(.+)\/$/.exec(row)?.[1]
    if (place === undefined) break
    places.push(place.replace(/\\(.)/g, '$1'))
  }
  return places
}

/** 프로젝트를 받은 폴더(다른 장부가 받은 것 포함) */
export interface OwnFolder {
  /** 이 장부가 받은 폴더인가 */
  mine: boolean
  /** 우리 .gitignore 가 뺀 저장소의 자리(이 폴더 기준 경로 열쇠). 전부터 있던 .gitignore 면 비어 있습니다 */
  ignored: ReadonlySet<string>
  /** 위와 같은 자리를 적힌 글자 그대로 */
  places: readonly string[]
}

export interface OwnExports {
  /** 폴더를 봅니다. 이 장부가 받은 폴더면 우리 파일들을 기억합니다. 같은 폴더는 한 번만 읽습니다 */
  look(dirAbs: string): Promise<OwnFolder | null>
  /** 폴더 자신과 그 윗 폴더를 모두 봅니다 */
  lookUp(dirAbs: string): Promise<void>
  /** 본 폴더에서 우리가 쓴 파일인가 */
  has(abs: string): Promise<boolean>
}

async function readSmall(path: string, max: number): Promise<string | null> {
  try {
    const info = await lstat(path)
    return info.isFile() && info.size <= max ? await readFile(path, 'utf8') : null
  } catch {
    return null
  }
}

const nameOf = (abs: string): string => abs.slice(dirname(abs).length).replace(/^[\\/]+/, '')

/** owners: 이 장부가 폴더로 받은 프로젝트의 번호 */
export function createOwnExports(owners: ReadonlySet<string>): OwnExports {
  const folders = new Map<string, OwnFolder | null>()
  /** 우리 파일의 열쇠 → 우리가 쓴 글의 지문 */
  const files = new Map<string, readonly unknown[]>()
  /** 맨 위의 파일의 열쇠 */
  const tops = new Set<string>()
  /** 폴더 → 링크를 푼 자리(다를 때만). 정션으로 적힌 뿌리에서도 표지를 찾습니다 */
  const reals = new Map<string, string | null>()

  async function read(dirAbs: string): Promise<OwnFolder | null> {
    const text = await readSmall(join(dirAbs, EXPORT_MARKER_FILE), MARKER_MAX_BYTES)
    if (text === null) {
      const places = ignoredIn(await readSmall(join(dirAbs, '.gitignore'), IGNORE_MAX_BYTES))
      return places === null ? null : { mine: false, ignored: new Set(places.map(toPathKey)), places }
    }
    let marker: { tool?: unknown; kind?: unknown; owner?: unknown; files?: unknown; ignored?: unknown } | null
    try {
      marker = JSON.parse(text.replace(/^\uFEFF/, '')) as typeof marker
    } catch {
      return null
    }
    if (marker?.tool !== 'ragdb' || marker.kind !== 'project' || typeof marker.owner !== 'string') return null
    const rows = (typeof marker.files === 'object' && marker.files !== null ? marker.files : {}) as Record<string, { hash?: unknown } | null>
    const written = Object.keys(rows).filter(isOurPlace)
    if (owners.has(marker.owner)) {
      files.set(toRootKey(join(dirAbs, EXPORT_MARKER_FILE)), [])
      for (const rel of written) {
        const hash = rows[rel]?.hash
        const key = toRootKey(join(dirAbs, rel))
        files.set(key, Array.isArray(hash) ? hash : [])
        if (TOP_FILES.has(rel)) tops.add(key)
      }
    }
    const ignored = Array.isArray(marker.ignored) && written.includes('.gitignore') ? marker.ignored.filter((rel): rel is string => typeof rel === 'string') : []
    return { mine: owners.has(marker.owner), ignored: new Set(ignored.map(toPathKey)), places: ignored }
  }

  async function look(dirAbs: string): Promise<OwnFolder | null> {
    const key = toRootKey(dirAbs)
    const have = folders.get(key)
    if (have !== undefined) return have
    const found = await read(dirAbs)
    folders.set(key, found)
    return found
  }

  async function climb(dirAbs: string): Promise<void> {
    for (let at = dirAbs; ; at = dirname(at)) {
      await look(at)
      if (dirname(at) === at) return
    }
  }

  return {
    look,
    async lookUp(dirAbs) {
      const key = toRootKey(dirAbs)
      if (reals.has(key)) return
      const real = await realPathOf(dirAbs)
      reals.set(key, toRootKey(real) === key ? null : real)
      await climb(dirAbs)
      if (reals.get(key) !== null) await climb(real)
    },
    async has(abs) {
      const name = nameOf(abs)
      // 받은 폴더를 git 저장소로 만들었을 때의 .git 과, 쓰다가 멈춘 임시 파일
      const folder = folders.get(toRootKey(dirname(abs))) ?? null
      if (folder !== null && name === '.git') return true
      if (folder?.mine === true && /^\.ragdb-tmp-[0-9a-f]{12}$/.test(name)) return true
      let key = toRootKey(abs)
      let hashes = files.get(key)
      for (const [from, real] of reals) {
        if (hashes !== undefined) break
        if (real === null || !key.startsWith(`${from}/`)) continue
        key = `${toRootKey(real).replace(/\/$/, '')}${key.slice(from.length)}`
        hashes = files.get(key)
      }
      if (hashes === undefined) return false
      // 맨 위의 파일은 사람의 것일 수 있어 글을 봅니다.
      const top = name.toLowerCase()
      if (!['claude.md', 'agents.md', 'repos.md'].includes(top) || !tops.has(key)) return true
      const text = await readSmall(abs, TOP_MAX_BYTES)
      if (text === null) return false
      return top === 'claude.md' ? text.includes(MAP_START) : hashes.includes(exportHash(text))
    },
  }
}
