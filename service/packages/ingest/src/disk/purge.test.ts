/**
 * 디스크 정리 — 바로 지우기(purgeDir)와 지우기 직전의 확인(cleanup-check)을 직접 불러 봅니다.
 *
 * 지우는 것은 이 시험이 임시 폴더(울타리) 안에 지어낸 폴더뿐입니다. 울타리 변수는 testkit 의 withFenceEnv 로만 세웁니다.
 * 못 박는 것:
 *   - 링크 · 접합점을 따라가지 않습니다: 지울 폴더 안의 접합점은 고리만 끊고, 그것이 가리키는 울타리 밖의 파일은 그대로입니다.
 *   - 울타리 밖 · 울타리 변수가 없는 시험 러너 · 꼴이 틀린 울타리에서는 아무것도 지우지 않습니다(지우는 함수 자신이 봅니다).
 *   - 이름이 허용 목록에 없거나 · 대상이 링크이거나 · 찾을 때와 다르면 아무것도 지우지 않습니다.
 */
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, parse } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v1 } from '@ragdb/contract'
import { createTempDir, makeJunction, withFenceEnv, withRawFenceEnv, type TempDir } from '@ragdb/testkit'
import { badNamePart, cleanupRelParts, countDir, devOf, dirSignals, fenceOf, insideFence, statTarget } from './cleanup-check.ts'
import { purgeDir } from './purge.ts'
import { PARTS_DIR_NAMES } from './rules.ts'

const DAY = 24 * 60 * 60 * 1000
let fence: TempDir
let outer: TempDir
let serial = 0
const OLD = Date.now() - 100 * DAY
/** 찾기를 시작한 때로 치는 값: 이 시험이 폴더를 만든 뒤입니다(폴더의 고친 날은 만든 때입니다) */
const NOT_AFTER = Date.now() + 10 * 60 * 1000

function put(path: string, size: number, mtimeMs = OLD): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, new Uint8Array(size).fill(7))
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs))
}

/** 지어낸 저장소 하나: <울타리>/work/<이름>/node_modules 에 파일 다섯(합 5 × 600) */
function repo(dirName = 'node_modules'): { name: string; parts: string[]; abs: string; expect: { files: number; bytes: number; sharedBytes: number; notAfterMs: number } } {
  serial += 1
  const name = `loan-api-${serial}`
  const parts = ['work', name, dirName]
  const abs = join(fence.path, ...parts)
  for (let at = 0; at < 5; at += 1) put(join(abs, 'shelf-kit', 'lib', `part-${at}.js`), 600)
  put(join(fence.path, 'work', name, 'package.json'), 40)
  put(join(fence.path, 'work', name, 'server.js'), 80)
  return { name, parts, abs, expect: { files: 5, bytes: 3_000, sharedBytes: 0, notAfterMs: NOT_AFTER } }
}

beforeAll(() => {
  fence = createTempDir('ragdb-purge-')
  outer = createTempDir('ragdb-purge-out-')
  put(join(outer.path, 'mods', 'outer-kit', 'big.js'), 4_000)
  put(join(outer.path, 'mods', 'outer-kit', 'deep', 'more.js'), 2_000)
})

afterAll(() => {
  fence.cleanup()
  outer.cleanup()
})

const inFence = <T>(fn: () => Promise<T>): Promise<T> => withFenceEnv(fence.path, fn)

describe('purgeDir — 바로 지우기', () => {
  it('허용 목록의 이름은 약속의 것과 같습니다', () => {
    expect([...PARTS_DIR_NAMES].sort()).toEqual([...v1.DISK_PURGE_DIR_NAMES].sort())
  })

  it('울타리 안의 부품 폴더를 지우고, 옆의 파일은 그대로 둡니다', async () => {
    const made = repo()
    const result = await inFence(() => purgeDir(fence.path, made.parts, made.expect))
    expect(result).toEqual({ done: true, files: 5, bytes: 3_000 })
    expect(existsSync(made.abs)).toBe(false)
    expect(readdirSync(dirname(made.abs)).sort()).toEqual(['package.json', 'server.js'])
  })

  it('안의 접합점은 고리만 끊습니다 — 가리키는 울타리 밖의 파일은 그대로입니다', async () => {
    const made = repo()
    try {
      makeJunction(join(outer.path, 'mods'), join(made.abs, 'linked-kit'))
    } catch {
      return
    }
    // 접합점 안의 파일은 세지 않습니다(찾을 때와 같은 셈).
    const result = await inFence(() => purgeDir(fence.path, made.parts, made.expect))
    expect(result).toEqual({ done: true, files: 5, bytes: 3_000 })
    expect(existsSync(made.abs)).toBe(false)
    expect(readdirSync(join(outer.path, 'mods', 'outer-kit')).sort()).toEqual(['big.js', 'deep'])
    expect(readdirSync(join(outer.path, 'mods', 'outer-kit', 'deep'))).toEqual(['more.js'])
  })

  it('대상 자신이 접합점이면 지우지 않습니다(link)', async () => {
    serial += 1
    const name = `loan-api-${serial}`
    put(join(fence.path, 'work', name, 'package.json'), 40)
    try {
      makeJunction(join(outer.path, 'mods'), join(fence.path, 'work', name, 'node_modules'))
    } catch {
      return
    }
    const result = await inFence(() => purgeDir(fence.path, ['work', name, 'node_modules'], { files: 2, bytes: 6_000, sharedBytes: 0, notAfterMs: NOT_AFTER }))
    expect(result).toEqual({ done: false, why: 'refused', reason: 'link' })
    expect(existsSync(join(fence.path, 'work', name, 'node_modules'))).toBe(true)
    expect(readdirSync(join(outer.path, 'mods', 'outer-kit')).sort()).toEqual(['big.js', 'deep'])
  })

  it('경로 가운데에 접합점이 끼면 지우지 않습니다(link)', async () => {
    put(join(outer.path, 'far-repo', 'node_modules', 'kit', 'a.js'), 500)
    try {
      makeJunction(join(outer.path, 'far-repo'), join(fence.path, 'work', 'link-repo'))
    } catch {
      return
    }
    const result = await inFence(() => purgeDir(fence.path, ['work', 'link-repo', 'node_modules'], { files: 1, bytes: 500, sharedBytes: 0, notAfterMs: NOT_AFTER }))
    expect(result.done).toBe(false)
    expect(existsSync(join(outer.path, 'far-repo', 'node_modules', 'kit', 'a.js'))).toBe(true)
  })

  it('이름이 허용 목록에 없으면 지우지 않습니다(name) — dist · build · 구분 글자가 든 조각', async () => {
    const made = repo('dist')
    expect(await inFence(() => purgeDir(fence.path, made.parts, made.expect))).toEqual({ done: false, why: 'refused', reason: 'name' })
    expect(existsSync(made.abs)).toBe(true)
    for (const parts of [[], ['work', '..', 'node_modules'], ['work/x', 'node_modules'], ['work', '', 'node_modules']]) {
      expect(await inFence(() => purgeDir(fence.path, parts, made.expect))).toEqual({ done: false, why: 'refused', reason: 'name' })
    }
  })

  it('찾을 때와 다르면 지우지 않습니다(changed): 파일 수 · 크기 · 찾은 뒤에 고친 파일', async () => {
    const made = repo()
    expect(await inFence(() => purgeDir(fence.path, made.parts, { ...made.expect, files: 4 }))).toEqual({ done: false, why: 'refused', reason: 'changed' })
    expect(await inFence(() => purgeDir(fence.path, made.parts, { ...made.expect, bytes: 2_999 }))).toEqual({ done: false, why: 'refused', reason: 'changed' })
    expect(await inFence(() => purgeDir(fence.path, made.parts, { ...made.expect, sharedBytes: 1 }))).toEqual({ done: false, why: 'refused', reason: 'changed' })
    expect(await inFence(() => purgeDir(fence.path, made.parts, { ...made.expect, notAfterMs: OLD - DAY }))).toEqual({ done: false, why: 'refused', reason: 'changed' })
    expect(readdirSync(join(made.abs, 'shelf-kit', 'lib'))).toHaveLength(5)
    // 없는 폴더 · 폴더가 아닌 것.
    mkdirSync(join(fence.path, 'work', made.name, 'bare'))
    expect(await inFence(() => purgeDir(fence.path, ['work', made.name, 'bare', 'node_modules'], made.expect))).toEqual({ done: false, why: 'refused', reason: 'vanished' })
    // 윗폴더부터 없으면 울타리 안쪽인지 알 수 없어 거절합니다.
    expect(await inFence(() => purgeDir(fence.path, ['work', made.name, 'nope', 'node_modules'], made.expect))).toEqual({ done: false, why: 'refused', reason: 'outside-fence' })
    put(join(fence.path, 'work', made.name, 'sub', 'venv'), 10)
    expect(await inFence(() => purgeDir(fence.path, ['work', made.name, 'sub', 'venv'], made.expect))).toEqual({ done: false, why: 'refused', reason: 'changed' })
  })

  it('울타리 밖은 지우지 않습니다(outside-fence): 밖의 폴더 · 울타리 변수가 없는 시험 러너 · 꼴이 틀린 울타리', async () => {
    put(join(outer.path, 'work', 'loan-api', 'node_modules', 'kit', 'a.js'), 500)
    put(join(outer.path, 'work', 'loan-api', 'package.json'), 40)
    const parts = ['work', 'loan-api', 'node_modules']
    const expectOut = { files: 1, bytes: 500, sharedBytes: 0, notAfterMs: NOT_AFTER }
    const refused = { done: false, why: 'refused', reason: 'outside-fence' }
    expect(await inFence(() => purgeDir(outer.path, parts, expectOut))).toEqual(refused)
    // 시험 러너 안에서는 울타리 변수가 없으면 어디도 지우지 않습니다.
    expect(await withRawFenceEnv(undefined, () => purgeDir(outer.path, parts, expectOut))).toEqual(refused)
    const made = repo()
    expect(await withRawFenceEnv(undefined, () => purgeDir(fence.path, made.parts, made.expect))).toEqual(refused)
    // 꼴이 틀린 울타리: 상대 경로 · 없는 폴더 · 드라이브 뿌리 · 홈 · 홈의 윗폴더 · 파일.
    const file = join(fence.path, 'work', made.name, 'package.json')
    for (const bad of ['work', join(fence.path, 'no-such-dir'), parse(fence.path).root, homedir(), dirname(homedir()), file, '   ']) {
      expect([bad, await withRawFenceEnv(bad, () => purgeDir(fence.path, made.parts, made.expect))]).toEqual([bad, refused])
      expect([bad, await withRawFenceEnv(bad, () => purgeDir(outer.path, parts, expectOut))]).toEqual([bad, refused])
    }
    expect(existsSync(join(outer.path, 'work', 'loan-api', 'node_modules', 'kit', 'a.js'))).toBe(true)
    expect(readdirSync(join(made.abs, 'shelf-kit', 'lib'))).toHaveLength(5)
    // 울타리 자신은 지울 수 없습니다.
    expect(await inFence(() => insideFence(fence.path))).toBe(false)
  })
})

describe('cleanup-check — 지우기 직전의 확인(읽기만)', () => {
  it('fenceOf · insideFence: 시험 러너에서는 울타리가 서 있을 때 그 안쪽만 참입니다', async () => {
    expect(await withRawFenceEnv(undefined, () => fenceOf())).toEqual({ on: true, dir: null })
    expect(await inFence(() => fenceOf())).toEqual({ on: true, dir: fence.path })
    const made = repo()
    expect(await inFence(() => insideFence(made.abs))).toBe(true)
    expect(await inFence(() => insideFence(join(outer.path, 'mods')))).toBe(false)
    expect(await inFence(() => insideFence('work/x'))).toBe(false)
    // 울타리 안의 접합점을 지나 밖을 가리키는 경로는 안쪽이 아닙니다(부모의 실제 경로로 봅니다).
    let linked = true
    try {
      makeJunction(join(outer.path, 'mods'), join(fence.path, 'work', made.name, 'out-link'))
    } catch {
      linked = false
    }
    if (linked) expect(await inFence(() => insideFence(join(fence.path, 'work', made.name, 'out-link', 'outer-kit')))).toBe(false)
  })

  it('badNamePart · cleanupRelParts: 다른 파일을 가리킬 수 있는 이름과 밖을 가리키는 경로를 거절합니다', () => {
    for (const bad of ['', 'loan.', 'loan ', 'CON', 'nul.txt', 'com1', 'LPT9.log', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'a/b', 'a\u0001b']) expect([bad, badNamePart(bad)]).toEqual([bad, true])
    for (const good of ['node_modules', '.venv', '대출규정 (1).txt', 'loan-export.csv.crdownload', 'console', 'com10']) expect([good, badNamePart(good)]).toEqual([good, false])
    expect(cleanupRelParts('work/loan-api/node_modules')).toEqual(['work', 'loan-api', 'node_modules'])
    for (const bad of ['../x', 'work/../../x', '/work', 'C:/work', 'work\\..\\x']) expect([bad, cleanupRelParts(bad)]).toEqual([bad, null])
  })

  it('statTarget: 종류 · 링크 · 크기 · 고친 날을 답하고, 없는 것은 vanished 입니다', async () => {
    const made = repo()
    const dir = await statTarget(fence.path, made.parts)
    expect(dir).toMatchObject({ found: true, kind: 'dir', isLink: false, sameReal: true, sameVolume: true })
    const file = await statTarget(fence.path, ['work', made.name, 'server.js'])
    expect(file).toMatchObject({ found: true, kind: 'file', isLink: false, sameReal: true, size: 80, mtimeMs: Math.trunc(OLD) })
    expect(await statTarget(fence.path, ['work', made.name, 'gone.js'])).toEqual({ found: false, why: 'vanished' })
    try {
      makeJunction(join(outer.path, 'mods'), join(fence.path, 'work', made.name, 'jump'))
    } catch {
      return
    }
    expect(await statTarget(fence.path, ['work', made.name, 'jump'])).toMatchObject({ found: true, isLink: true, sameReal: false })
    // 경로 가운데에 링크가 끼면 대상 자신은 링크가 아니어도 sameReal 이 거짓입니다.
    expect(await statTarget(fence.path, ['work', made.name, 'jump', 'outer-kit'])).toMatchObject({ found: true, kind: 'dir', isLink: false, sameReal: false })
  })

  it('countDir: 찾을 때와 같은 셈 + 링크 수 · 가장 새 고친 날 · 비밀 값 · 개인 서류로 보이는 이름', async () => {
    const made = repo()
    const rootDev = (await devOf(made.abs)) as string
    const plain = await countDir(made.abs, { rootDev, maxEntries: 1_000, maxDepth: 10, names: true })
    expect(plain).toMatchObject({ files: 5, bytes: 3_000, sharedBytes: 0, fullBytes: 3_000, links: 0, reparse: 0, unreadable: 0, cut: false, secretName: null, personalName: null })
    // 가장 새 고친 날은 안의 폴더까지 봅니다(폴더는 방금 만들었습니다).
    expect(plain.newestMs as number).toBeLessThan(NOT_AFTER)
    const later = NOT_AFTER + DAY
    put(join(made.abs, 'shelf-kit', '.env'), 20)
    put(join(made.abs, 'shelf-kit', '주민등록등본_사본.pdf'), 30, later)
    const named = await countDir(made.abs, { rootDev, maxEntries: 1_000, maxDepth: 10, names: true })
    expect(named).toMatchObject({ files: 7, bytes: 3_050, secretName: '.env', personalName: '주민등록등본_사본.pdf' })
    expect(named.newestMs).toBe(Math.trunc(later))
    expect(await countDir(made.abs, { rootDev, maxEntries: 1_000, maxDepth: 10, names: false })).toMatchObject({ secretName: null, personalName: null })
    // 윗선에 걸리면 다 세지 못했다고 알립니다.
    expect((await countDir(made.abs, { rootDev, maxEntries: 3, maxDepth: 10, names: false })).cut).toBe(true)
    expect((await countDir(made.abs, { rootDev, maxEntries: 1_000, maxDepth: 1, names: false })).cut).toBe(true)
    try {
      makeJunction(join(outer.path, 'mods'), join(made.abs, 'linked-kit'))
    } catch {
      return
    }
    // 접합점은 들어가지 않고 수만 셉니다.
    expect(await countDir(made.abs, { rootDev, maxEntries: 1_000, maxDepth: 10, names: false })).toMatchObject({ files: 7, bytes: 3_050, links: 1, reparse: 0 })
  })

  it('dirSignals: 동기화 표식 · .exe 와 .dll · 폴더 이름을 봅니다', async () => {
    const dir = join(fence.path, 'signals')
    put(join(dir, 'reader.exe'), 10)
    put(join(dir, 'reader.dll'), 10)
    put(join(dir, 'sub', 'a.txt'), 10)
    expect(await dirSignals(dir, 100)).toMatchObject({ marker: false, placeholderFile: false, exeAndDll: true, unreadable: false })
    expect((await dirSignals(dir, 100)).dirNames.has('sub')).toBe(true)
    mkdirSync(join(dir, '.stfolder'))
    expect((await dirSignals(dir, 100)).marker).toBe(true)
    expect((await dirSignals(join(dir, 'no-such'), 100)).unreadable).toBe(true)
  })
})
