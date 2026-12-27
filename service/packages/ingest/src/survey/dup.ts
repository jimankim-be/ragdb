/**
 * 살펴보기 — 겹침(복사본 · 이미 가진 것) 확인. 살펴보기에서 파일 내용을 읽는 곳은 여기뿐이고, 읽어서 해시만 계산합니다
 * (해시도 내용도 장부나 보관소에 남기지 않습니다).
 *
 *   ① 이름 꼴(' (1)' · ' - 복사본' …) + 같은 폴더에 본디 이름이 있고 크기가 같음 → 해시가 같으면 복사본(copy-name)
 *   ② 이번 살펴보기 안에서 크기와 확장자가 같은 것끼리 해시 → 같으면 경로순 둘째부터(same-content)
 *   ③ 이 곳이 이미 넣은 곳이고 경로·크기·고친 시각이 지금 판과 같으면 해시 없이(already-received),
 *      장부에 크기와 이름이 같은 자료가 있으면 해시를 견줘 같으면(already-have)
 *
 * 해시는 크기가 같은 후보만, 64MB 이하만, 동기화 폴더(cloud)에서는 하지 않습니다(읽으면 내려받기가 일어날 수 있음).
 * 해시하지 않은 후보는 겹침으로 치지 않습니다. 후보는 부르는 쪽이 문서·표·발표 자료·메일로 좁혀 줍니다
 * (개인 서류로 보이는 것은 후보에 넣지 않아 읽지 않습니다).
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { copyBaseOf, type DupFinding } from './bundles.ts'
import { createLinkGuard, resolveInside, safeRelParts } from '../safe-path.ts'

export const DUP_HASH_LIMIT_BYTES = 64 * 1024 * 1024

export interface DupCandidate {
  relPath: string
  pathKey: string
  name: string
  extension: string
  sizeBytes: number
  mtimeMs: number | null
}

export interface LedgerProbe {
  /** 이 곳(수집 경로)에서 이미 받았고 지금 판의 크기·고친 시각이 같은 경로 열쇠들 */
  receivedSame(candidates: readonly DupCandidate[]): Promise<Set<string>>
  /** 장부에서 이름(소문자)과 크기가 같은 자료의 해시들. 열쇠는 `${이름 소문자}\n${크기}` */
  sameNameAndSize(candidates: readonly DupCandidate[]): Promise<Map<string, string[]>>
}

export interface DupInput {
  rootAbs: string
  candidates: readonly DupCandidate[]
  /** 동기화 폴더면 true — 해시를 하지 않습니다 */
  cloud: boolean
  ledger?: LedgerProbe
  isCanceled?(): boolean
  /** 해시를 하나 끝낼 때마다 부릅니다(지금까지 견준 파일 수) */
  onHashed?(done: number): void
  hashLimitBytes?: number
}

export const ledgerKeyOf = (name: string, sizeBytes: number): string => `${name.normalize('NFC').toLowerCase()}\n${sizeBytes}`

function dirOf(relPath: string): string {
  const at = relPath.lastIndexOf('/')
  return at === -1 ? '' : relPath.slice(0, at)
}

/**
 * 겹침으로 확인된 줄: 상대 경로(원래 이름 그대로) → 까닭.
 * 열쇠가 경로 열쇠가 아닌 까닭: 대소문자·유니코드 정규화(NFC/NFD)만 다른 두 이름은 경로 열쇠가 같아서,
 * 경로 열쇠로 기억하면 한 파일의 해시가 다른 파일의 것으로 쓰여 읽지도 않고 '내용이 같음'이 됩니다.
 */
export async function findDuplicates(input: DupInput): Promise<Map<string, DupFinding>> {
  const found = new Map<string, DupFinding>()
  const limit = input.hashLimitBytes ?? DUP_HASH_LIMIT_BYTES
  const links = createLinkGuard()
  const hashes = new Map<string, Promise<string | null>>()
  let hashed = 0

  /** 파일을 읽기 전용으로 열어 해시만 계산합니다. 읽지 못하거나 그 사이 바뀌었으면 null */
  const hashOf = (candidate: DupCandidate): Promise<string | null> => {
    let known = hashes.get(candidate.relPath)
    if (known === undefined) {
      known = (async () => {
        if (input.cloud || candidate.sizeBytes > limit || input.isCanceled?.() === true) return null
        const abs = resolveInside(input.rootAbs, candidate.relPath)
        const parts = safeRelParts(candidate.relPath)
        if (abs === null || parts === null) return null
        if ((await links.firstLinkDepth(input.rootAbs, parts, parts.length - 1)) !== null) return null
        try {
          const before = await lstat(abs)
          if (!before.isFile() || before.size !== candidate.sizeBytes) return null
          const hash = createHash('sha256')
          const finished = await new Promise<boolean>((resolve, reject) => {
            const stream = createReadStream(abs, { flags: 'r' })
            stream.on('data', (chunk) => {
              // 큰 파일을 읽는 도중에도 멈추라는 말을 듣습니다.
              if (input.isCanceled?.() === true) {
                stream.destroy()
                resolve(false)
                return
              }
              hash.update(chunk)
            })
            stream.on('error', reject)
            stream.on('end', () => resolve(true))
          })
          if (!finished) return null
          hashed += 1
          input.onHashed?.(hashed)
          return hash.digest('hex')
        } catch {
          return null
        }
      })()
      hashes.set(candidate.relPath, known)
    }
    return known
  }

  // 경로 열쇠가 겹치는 줄(대소문자·정규화만 다른 이름)은 받을 때 하나만 받습니다. 장부의 줄과 견줄 때는 경로순 첫째만 봅니다.
  const byKey = new Map<string, DupCandidate>()
  for (const candidate of input.candidates) {
    const have = byKey.get(candidate.pathKey)
    if (have === undefined || candidate.relPath < have.relPath) byKey.set(candidate.pathKey, candidate)
  }

  // ③-가: 이 곳에서 이미 받았고 그대로인 것(해시 없이)
  if (input.ledger !== undefined) {
    const same = await input.ledger.receivedSame([...byKey.values()])
    for (const key of same) {
      const candidate = byKey.get(key)
      if (candidate !== undefined) found.set(candidate.relPath, { why: 'already-received', detail: null })
    }
  }

  // ① 이름 꼴 + 같은 폴더의 본디 이름 + 같은 크기 → 해시
  const byDirAndName = new Map<string, DupCandidate>()
  for (const candidate of input.candidates) {
    const key = `${dirOf(candidate.pathKey)}\n${candidate.name.normalize('NFC').toLowerCase()}`
    if (!byDirAndName.has(key)) byDirAndName.set(key, candidate)
  }
  for (const candidate of input.candidates) {
    if (found.has(candidate.relPath)) continue
    const baseName = copyBaseOf(candidate.name)
    if (baseName === null) continue
    const original = byDirAndName.get(`${dirOf(candidate.pathKey)}\n${baseName.normalize('NFC').toLowerCase()}`)
    if (original === undefined || original.pathKey === candidate.pathKey || original.sizeBytes !== candidate.sizeBytes) continue
    const [mine, theirs] = await Promise.all([hashOf(candidate), hashOf(original)])
    if (mine !== null && mine === theirs) found.set(candidate.relPath, { why: 'copy-name', detail: original.name })
  }

  // ② 크기와 확장자가 같은 것끼리 → 해시가 같으면 경로순 둘째부터
  const groups = new Map<string, DupCandidate[]>()
  for (const candidate of input.candidates) {
    const key = `${candidate.sizeBytes}\n${candidate.extension}`
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [candidate])
    else group.push(candidate)
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    if (input.isCanceled?.() === true) break
    const byHash = new Map<string, DupCandidate[]>()
    for (const candidate of group) {
      const hash = await hashOf(candidate)
      if (hash === null) continue
      const same = byHash.get(hash)
      if (same === undefined) byHash.set(hash, [candidate])
      else same.push(candidate)
    }
    for (const same of byHash.values()) {
      if (same.length < 2) continue
      // 아직 겹침으로 보지 않은 것 가운데 경로순 첫째를 남기고, 나머지를 겹침으로 둡니다.
      const fresh = same.filter((candidate) => !found.has(candidate.relPath)).sort((a, b) => (a.pathKey < b.pathKey ? -1 : a.pathKey > b.pathKey ? 1 : a.relPath < b.relPath ? -1 : 1))
      const keeper = fresh[0] ?? same[0]
      if (keeper === undefined) continue
      for (const candidate of fresh.slice(1)) found.set(candidate.relPath, { why: 'same-content', detail: keeper.name })
    }
  }

  // ③-나: 장부에 크기와 이름이 같은 자료가 있으면 해시를 견줍니다
  if (input.ledger !== undefined) {
    const rest = input.candidates.filter((candidate) => !found.has(candidate.relPath))
    const known = await input.ledger.sameNameAndSize(rest)
    for (const candidate of rest) {
      const wanted = known.get(ledgerKeyOf(candidate.name, candidate.sizeBytes))
      if (wanted === undefined || wanted.length === 0) continue
      const hash = await hashOf(candidate)
      if (hash !== null && wanted.includes(hash)) found.set(candidate.relPath, { why: 'already-have', detail: null })
    }
  }

  return found
}
