/**
 * 디스크 정리 — 바로 지우기가 "목록은 링크라 하는데 lstat 은 보통 폴더 · 파일"인 항목(다른 디스크를 붙인 자리 · 동기화 자리 표시)을 만나면
 * 아무것도 지우지 않는다는 것을 못 박습니다.
 *
 * 그런 항목은 실제로 만들 수 없어, 이름이 `ph-` 로 시작하는 것을 목록(opendir)이 링크라고 알리게 바꿔 끼웁니다(lstat 은 진짜 그대로).
 * 지우는 것은 이 시험이 임시 폴더(울타리) 안에 지어낸 폴더뿐입니다.
 */
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTempDir, withFenceEnv, type TempDir } from '@ragdb/testkit'

const PLACEHOLDER = 'ph-'
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const opendir = (async (...args: unknown[]) => {
    const handle = await (real.opendir as (...rest: unknown[]) => Promise<{ read(): Promise<{ name: string } | null>; close(): Promise<void> }>)(...args)
    return {
      read: async () => {
        const dirent = await handle.read()
        if (dirent === null || !dirent.name.startsWith(PLACEHOLDER)) return dirent
        return { name: dirent.name, isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true }
      },
      close: () => handle.close(),
    }
  }) as unknown as typeof real.opendir
  // 이름에 stuck- 이 든 파일은 지울 수 없습니다(권한 없음을 흉내).
  const unlink = ((path: unknown, ...rest: unknown[]) =>
    typeof path === 'string' && path.includes('stuck-') ? Promise.reject(Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })) : (real.unlink as (...args: unknown[]) => Promise<void>)(path, ...rest)) as unknown as typeof real.unlink
  const out = { ...real, opendir, unlink }
  return { ...out, default: out }
})

const { countDir, devOf, dirSignals } = await import('./cleanup-check.ts')
const { purgeDir } = await import('./purge.ts')

const DAY = 24 * 60 * 60 * 1000
const OLD = Date.now() - 100 * DAY
const NOT_AFTER = Date.now() + 10 * 60 * 1000
let fence: TempDir

function put(path: string, size: number): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, new Uint8Array(size).fill(7))
  utimesSync(path, new Date(OLD), new Date(OLD))
}

beforeAll(() => {
  fence = createTempDir('ragdb-purge-ph-')
})
afterAll(() => {
  fence.cleanup()
})

describe('purgeDir — 붙인 자리 · 자리 표시 · 함께 쓰는 파일 · 쓰는 중인 파일', () => {
  it('안에 "목록은 링크 · lstat 은 폴더"인 항목이 있으면 들어가지 않고 아무것도 지우지 않습니다(has-reparse)', async () => {
    const abs = join(fence.path, 'work', 'loan-api', 'node_modules')
    put(join(abs, 'shelf-kit', 'a.js'), 500)
    put(join(abs, 'ph-mounted', 'far.js'), 700)
    const counted = await countDir(abs, { rootDev: (await devOf(abs)) as string, maxEntries: 1_000, maxDepth: 10, names: false })
    // 붙인 자리 안의 파일은 세지 않습니다(들어가지 않습니다).
    expect(counted).toMatchObject({ files: 1, bytes: 500, links: 0, reparse: 1 })
    const result = await withFenceEnv(fence.path, () => purgeDir(fence.path, ['work', 'loan-api', 'node_modules'], { files: 1, bytes: 500, sharedBytes: 0, notAfterMs: NOT_AFTER }))
    expect(result).toEqual({ done: false, why: 'refused', reason: 'has-reparse' })
    expect(existsSync(join(abs, 'shelf-kit', 'a.js'))).toBe(true)
    expect(existsSync(join(abs, 'ph-mounted', 'far.js'))).toBe(true)
  })

  it('안에 "목록은 링크 · lstat 은 파일"인 항목(동기화 자리 표시)이 있어도 같습니다. 윗폴더의 신호로도 잡힙니다', async () => {
    const abs = join(fence.path, 'work', 'loan-sync', 'node_modules')
    put(join(abs, 'shelf-kit', 'a.js'), 500)
    put(join(abs, 'shelf-kit', 'ph-online-only.js'), 900)
    const result = await withFenceEnv(fence.path, () => purgeDir(fence.path, ['work', 'loan-sync', 'node_modules'], { files: 1, bytes: 500, sharedBytes: 0, notAfterMs: NOT_AFTER }))
    expect(result).toEqual({ done: false, why: 'refused', reason: 'has-reparse' })
    expect(readdirSync(join(abs, 'shelf-kit')).sort()).toEqual(['a.js', 'ph-online-only.js'])
    const signals = await dirSignals(join(abs, 'shelf-kit'), 100)
    expect([signals.placeholderFile, signals.reparseNames.has('ph-online-only.js')]).toEqual([true, true])
  })

  it('함께 쓰는 파일(하드 링크)은 찾을 때와 같은 셈으로 셉니다: 크기는 따로, 온 크기는 겹쳐 빼지 않고', async () => {
    const abs = join(fence.path, 'work', 'loan-links', 'node_modules')
    put(join(abs, 'kit', 'plain.js'), 400)
    put(join(abs, 'kit', 'shared.js'), 1_000)
    try {
      linkSync(join(abs, 'kit', 'shared.js'), join(abs, 'kit', 'shared-again.js'))
    } catch {
      return
    }
    const counted = await countDir(abs, { rootDev: (await devOf(abs)) as string, maxEntries: 1_000, maxDepth: 10, names: false })
    expect(counted).toMatchObject({ files: 3, bytes: 400, sharedBytes: 1_000, fullBytes: 2_400, links: 0, reparse: 0 })
    // 함께 쓰는 크기가 장부와 다르면 지우지 않습니다.
    expect(await withFenceEnv(fence.path, () => purgeDir(fence.path, ['work', 'loan-links', 'node_modules'], { files: 3, bytes: 400, sharedBytes: 0, notAfterMs: NOT_AFTER }))).toEqual({ done: false, why: 'refused', reason: 'changed' })
    expect(await withFenceEnv(fence.path, () => purgeDir(fence.path, ['work', 'loan-links', 'node_modules'], { files: 3, bytes: 400, sharedBytes: 1_000, notAfterMs: NOT_AFTER }))).toEqual({ done: true, files: 3, bytes: 2_400 })
    expect(existsSync(abs)).toBe(false)
  })

  it('지우지 못한 파일이 있으면 "일부만 지움"으로 답합니다: 지운 수 · 남은 수 · 까닭 코드. 남은 것과 그 윗폴더는 그대로입니다', async () => {
    const abs = join(fence.path, 'work', 'loan-stuck', 'node_modules')
    put(join(abs, 'kit', 'a.js'), 300)
    put(join(abs, 'kit', 'deep', 'stuck-b.js'), 600)
    put(join(abs, 'other', 'c.js'), 200)
    const result = await withFenceEnv(fence.path, () => purgeDir(fence.path, ['work', 'loan-stuck', 'node_modules'], { files: 3, bytes: 1_100, sharedBytes: 0, notAfterMs: NOT_AFTER }))
    expect(result).toEqual({ done: false, why: 'partial', files: 2, bytes: 500, left: 1, code: 'EPERM' })
    expect(readdirSync(abs)).toEqual(['kit'])
    expect(readdirSync(join(abs, 'kit'))).toEqual(['deep'])
    expect(readdirSync(join(abs, 'kit', 'deep'))).toEqual(['stuck-b.js'])
  })

  it('열어 둔 파일이 지우기를 막는 운영 체제라면 "일부만 지움"입니다(막지 않으면 다 지워집니다)', async () => {
    const abs = join(fence.path, 'work', 'loan-busy', 'node_modules')
    put(join(abs, 'kit', 'a.js'), 300)
    put(join(abs, 'kit', 'held.js'), 600)
    const handle = openSync(join(abs, 'kit', 'held.js'), 'r')
    let result
    try {
      result = await withFenceEnv(fence.path, () => purgeDir(fence.path, ['work', 'loan-busy', 'node_modules'], { files: 2, bytes: 900, sharedBytes: 0, notAfterMs: NOT_AFTER }))
    } finally {
      closeSync(handle)
    }
    // 열어 둔 파일이 지우기를 막지 않는 운영 체제에서는 다 지워집니다 — 그때는 볼 것이 없습니다.
    if (result.done) return
    expect(result).toMatchObject({ done: false, why: 'partial' })
    if (result.why !== 'partial') return
    expect(result.left).toBeGreaterThanOrEqual(1)
    expect(result.code).not.toBe('')
    expect(existsSync(abs)).toBe(true)
  })
})
