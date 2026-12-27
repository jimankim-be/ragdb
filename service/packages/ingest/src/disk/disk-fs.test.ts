/**
 * 디스크 정리의 읽는 부품 — 임시 폴더에 지어낸 자료(testkit 의 createDiskSandbox)를 만들어 돌려 봅니다.
 * 하드 링크 · 고친 날 · 접합점은 시험 자료에 하는 일입니다(서비스 코드가 아닙니다).
 */
import { appendFileSync, linkSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { toPathKey, toRootKey } from '@ragdb/core'
import { createDiskSandbox, createTempDir, DISK_SIZES, makeJunction, type DiskSandbox, type TempDir } from '@ragdb/testkit'

/** 읽지 못하는 폴더를 흉내 냅니다: 이 이름이 든 폴더의 readdir 은 EACCES 로 실패합니다(그 밖은 진짜 그대로) */
const DENIED = 'no-entry-shelf'
const SAME_INO = 'same-ino-shelf'
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const readdir = ((path: unknown, ...rest: unknown[]) => {
    if (typeof path === 'string' && path.includes(DENIED)) return Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }))
    return (real.readdir as (...args: unknown[]) => unknown)(path, ...rest)
  }) as typeof real.readdir
  // 같은 파일을 두 경로로 본 것을 흉내 냅니다: 이 이름이 든 경로의 lstat 은 dev · ino 가 같고 nlink 는 1 입니다.
  const lstat = (async (path: unknown, ...rest: unknown[]) => {
    const info = await (real.lstat as (...args: unknown[]) => Promise<object>)(path, ...rest)
    if (typeof path !== 'string' || !path.includes(SAME_INO)) return info
    const big = typeof (info as { ino: unknown }).ino === 'bigint'
    return Object.assign(Object.create(Object.getPrototypeOf(info) as object) as object, info, big ? { dev: 5n, ino: 77n, nlink: 1n } : { dev: 5, ino: 77, nlink: 1 })
  }) as typeof real.lstat
  return { ...real, readdir, lstat, default: { ...real, readdir, lstat } }
})

const { dataKeysOf, enterDir, readIgnoreText, scanLooseDir, scanRepo } = await import('./measure.ts')
const { findSameFiles } = await import('./same.ts')
const { freeSpaceOf } = await import('./check.ts')

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 26)

let pc: TempDir
let outer: TempDir
let box: DiskSandbox

function put(path: string, data: string | Uint8Array, mtimeMs: number): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs))
}

function snapshot(dir: string, rel = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const key = rel === '' ? dirent.name : `${rel}/${dirent.name}`
    if (dirent.isSymbolicLink()) out[key] = 'link'
    else if (dirent.isDirectory()) Object.assign(out, snapshot(join(dir, dirent.name), key))
    else {
      const info = statSync(join(dir, dirent.name))
      out[key] = `${info.size}:${Math.trunc(info.mtimeMs)}`
    }
  }
  return out
}

beforeAll(() => {
  pc = createTempDir('ragdb-diskfs-')
  outer = createTempDir('ragdb-diskfs-out-')
  box = createDiskSandbox(pc.path, { nowMs: NOW, outside: outer.path })
})

afterAll(() => {
  pc.cleanup()
  outer.cleanup()
})

describe('scanRepo — 저장소 하나를 한 번 걷습니다', () => {
  it('부품 · 빌드 폴더의 합과 파일 수, 잠금 파일 · 무시 규칙을 냅니다', async () => {
    const before = snapshot(box.work)
    const scan = await scanRepo(box.work, 'reader-app')
    expect(scan).not.toBeNull()
    const dirs = Object.fromEntries((scan?.dirs ?? []).map((dir) => [dir.rel, dir]))
    expect(Object.keys(dirs).sort()).toEqual(['dist', 'node_modules'])
    expect(dirs.node_modules).toMatchObject({ kind: 'parts', bytes: DISK_SIZES.nodeModules.bytes, sharedBytes: 0, files: DISK_SIZES.nodeModules.files, lockAt: 'beside', lockName: 'package-lock.json', partial: false })
    expect(dirs.dist).toMatchObject({ kind: 'build', bytes: DISK_SIZES.buildDir.bytes, files: DISK_SIZES.buildDir.files, ignore: 'ignored', partial: false })
    expect(dirs.node_modules?.siblings).toEqual(expect.arrayContaining(['package.json', 'package-lock.json', '.gitignore']))
    expect(scan).toMatchObject({ unreadable: 0, truncated: false, canceled: false, lastTouchedMs: NOW - 100 * DAY })
    expect(snapshot(box.work)).toEqual(before)
  })

  it('안쪽 packages/x/node_modules 의 잠금 파일은 윗폴더에서 찾습니다', async () => {
    const scan = await scanRepo(box.work, 'shelf-mono')
    expect(scan?.dirs).toHaveLength(1)
    expect(scan?.dirs[0]).toMatchObject({ rel: 'packages/x/node_modules', name: 'node_modules', kind: 'parts', lockAt: 'ancestor', lockName: 'pnpm-lock.yaml', bytes: DISK_SIZES.nodeModules.bytes, files: 5 })
    expect(scan?.dirs[0]?.siblings).toEqual(expect.arrayContaining(['package.json']))
  })

  it('잠금 파일이 없으면 null, .gitignore 에 없는 빌드 폴더는 not-ignored', async () => {
    const tools = await scanRepo(box.work, 'barcode-tools')
    expect(tools?.dirs[0]).toMatchObject({ rel: 'node_modules', lockAt: null, lockName: null })
    const report = await scanRepo(box.work, 'loan-report')
    expect(report?.dirs[0]).toMatchObject({ rel: 'build', kind: 'build', ignore: 'not-ignored', bytes: DISK_SIZES.buildDir.bytes })
    const pip = await scanRepo(box.work, 'fines-pip')
    expect(pip?.dirs[0]).toMatchObject({ rel: '.venv', kind: 'parts', lockAt: null, lockName: null, files: DISK_SIZES.venv.files, bytes: DISK_SIZES.venv.bytes })
    expect(pip?.dirs[0]?.siblings).toContain('requirements.txt')
  })

  it('접합점인 node_modules 는 재지 않고, 접합점인 저장소 폴더에는 들어가지 않습니다', async () => {
    if (!box.junctions) return
    const scan = await scanRepo(box.work, 'link-mods')
    expect(scan).not.toBeNull()
    expect(scan?.dirs).toEqual([])
    // work/link-out 자신이 접합점: 들어가는 검사에 걸립니다.
    expect(await scanRepo(box.work, 'link-out')).toBeNull()
    expect(await scanLooseDir(box.work, 'link-mods/node_modules')).toBeNull()
    expect(await enterDir(box.work, 'link-out')).toBeNull()
  })

  it('저장소 안의 접합점은 세지도 들어가지도 않습니다', async () => {
    const tree = createTempDir('ragdb-diskfs-j-')
    try {
      put(join(tree.path, 'repo', '.git', 'HEAD'), 'ref: refs/heads/main\n', NOW - 50 * DAY)
      put(join(tree.path, 'repo', 'package.json'), '{}\n', NOW - 50 * DAY)
      put(join(tree.path, 'repo', 'node_modules', 'kit', 'a.js'), 'a'.repeat(1000), NOW - 50 * DAY)
      put(join(tree.path, 'elsewhere', 'huge.bin'), 'b'.repeat(50_000), NOW - 1 * DAY)
      try {
        makeJunction(join(tree.path, 'elsewhere'), join(tree.path, 'repo', 'node_modules', 'linked'))
        makeJunction(join(tree.path, 'elsewhere'), join(tree.path, 'repo', 'docs-link'))
      } catch {
        return
      }
      const scan = await scanRepo(tree.path, 'repo')
      expect(scan?.dirs[0]).toMatchObject({ rel: 'node_modules', bytes: 1000, files: 1 })
      // 접합점 너머의 새 파일이 고친 날을 끌어가지 않습니다.
      expect(scan?.lastTouchedMs).toBe(NOW - 50 * DAY)
    } finally {
      tree.cleanup()
    }
  })

  it('뿌리 밖을 가리키는 상대 경로는 들어가지 않습니다', async () => {
    expect(await scanRepo(box.work, '../Downloads')).toBeNull()
    expect(await scanRepo(box.work, 'reader-app/../../Downloads')).toBeNull()
    expect(await scanRepo(box.work, 'no-such-repo')).toBeNull()
    // 파일은 폴더가 아닙니다.
    expect(await scanRepo(box.work, 'reader-app/package.json')).toBeNull()
  })

  it('뿌리가 저장소인 곳(repoRel 빈 글자)도 부품 폴더가 나옵니다', async () => {
    const scan = await scanRepo(join(box.work, 'reader-app'), '')
    expect(scan?.dirs.map((dir) => dir.rel).sort()).toEqual(['dist', 'node_modules'])
    expect(scan?.dirs.find((dir) => dir.rel === 'node_modules')).toMatchObject({ bytes: DISK_SIZES.nodeModules.bytes, lockAt: 'beside' })
  })

  it('읽지 못하는 폴더는 세고 넘어갑니다', async () => {
    const tree = createTempDir('ragdb-diskfs-u-')
    try {
      const old = NOW - 80 * DAY
      put(join(tree.path, '.git', 'HEAD'), 'ref: refs/heads/main\n', old)
      put(join(tree.path, 'package.json'), '{}\n', old)
      put(join(tree.path, 'node_modules', 'ok', 'a.js'), 'a'.repeat(2000), old)
      put(join(tree.path, 'node_modules', DENIED, 'b.js'), 'b'.repeat(3000), old)
      put(join(tree.path, 'src', DENIED, 'c.js'), 'c'.repeat(10), old)
      put(join(tree.path, 'src', 'main.js'), 'd', old)
      const scan = await scanRepo(tree.path, '')
      expect(scan?.unreadable).toBe(2)
      expect(scan?.dirs[0]).toMatchObject({ rel: 'node_modules', bytes: 2000, files: 1, partial: true })
      expect(scan?.truncated).toBe(false)
    } finally {
      tree.cleanup()
    }
  })

  it('저장소 윗선에서 truncated 로 끝나고, 잰 것은 아랫값입니다', async () => {
    const scan = await scanRepo(box.work, 'reader-app', { maxEntries: 6 })
    expect(scan?.truncated).toBe(true)
    expect(scan?.entries).toBeGreaterThan(6)
    const total = (scan?.dirs ?? []).reduce((sum, dir) => sum + dir.bytes, 0)
    expect(total).toBeLessThan(DISK_SIZES.nodeModules.bytes + DISK_SIZES.buildDir.bytes)
    for (const dir of scan?.dirs ?? []) expect(dir.partial).toBe(true)
    const deep = await scanRepo(box.work, 'shelf-mono', { maxDepth: 1 })
    expect(deep?.truncated).toBe(true)
    expect(deep?.dirs).toEqual([])
  })

  it('멈추라고 하면 멈춥니다', async () => {
    const tree = createTempDir('ragdb-diskfs-c-')
    try {
      put(join(tree.path, '.git', 'HEAD'), 'ref\n', NOW - 50 * DAY)
      put(join(tree.path, 'package.json'), '{}\n', NOW - 50 * DAY)
      for (let at = 0; at < 450; at += 1) writeFileSync(join(mkdirOnce(join(tree.path, 'node_modules', 'many')), `f-${at}.js`), 'x')
      let asked = 0
      const scan = await scanRepo(tree.path, '', {
        isCanceled: () => {
          asked += 1
          return true
        },
      })
      expect(scan?.canceled).toBe(true)
      expect(asked).toBe(1)
      expect(scan?.entries).toBeLessThan(450)
      const progress: number[] = []
      const full = await scanRepo(tree.path, '', { onProgress: (delta) => progress.push(delta.files) })
      expect(full?.canceled).toBe(false)
      expect(full?.dirs[0]).toMatchObject({ files: 450, bytes: 450 })
      expect(progress.reduce((sum, files) => sum + files, 0)).toBe(451)
    } finally {
      tree.cleanup()
    }
  })

  it('하드 링크: nlink 가 2 인 파일의 크기는 sharedBytes 로 가고 bytes 에 들지 않습니다', async () => {
    const tree = createTempDir('ragdb-diskfs-h-')
    try {
      const old = NOW - 50 * DAY
      put(join(tree.path, '.git', 'HEAD'), 'ref\n', old)
      put(join(tree.path, 'package.json'), '{}\n', old)
      put(join(tree.path, 'node_modules', 'kit', 'own.js'), 'a'.repeat(1500), old)
      put(join(tree.path, 'node_modules', 'kit', 'shared.js'), 'b'.repeat(4000), old)
      put(join(tree.path, 'store', 'keep.txt'), 'k', old)
      try {
        // 저장소 밖(다른 곳)과 함께 쓰는 한 벌, 그리고 같은 폴더 안에서 한 벌 더.
        linkSync(join(tree.path, 'node_modules', 'kit', 'shared.js'), join(tree.path, 'store', 'shared-elsewhere.js'))
        linkSync(join(tree.path, 'node_modules', 'kit', 'shared.js'), join(tree.path, 'node_modules', 'kit', 'shared-again.js'))
      } catch {
        return
      }
      const scan = await scanRepo(tree.path, '')
      // 같은 파일(dev + ino)은 한 번만 셉니다.
      expect(scan?.dirs[0]).toMatchObject({ rel: 'node_modules', bytes: 1500, sharedBytes: 4000, files: 3 })
    } finally {
      tree.cleanup()
    }
  })

  it('링크인 .gitignore 는 읽지 않고 unsure, .git 이 파일(워크트리)이면 그 안을 보지 않습니다', async () => {
    const tree = createTempDir('ragdb-diskfs-g-')
    try {
      const old = NOW - 70 * DAY
      put(join(tree.path, 'wt', '.git'), 'gitdir: ../elsewhere/.git/worktrees/wt\n', NOW - 2 * DAY)
      put(join(tree.path, 'wt', 'package.json'), '{}\n', old)
      put(join(tree.path, 'wt', 'dist', 'app.js'), 'x'.repeat(100), old)
      put(join(tree.path, 'real-ignore', 'placeholder.txt'), 'dist\n', old)
      let linked = true
      try {
        makeJunction(join(tree.path, 'real-ignore'), join(tree.path, 'wt', '.gitignore'))
      } catch {
        linked = false
      }
      const scan = await scanRepo(tree.path, 'wt')
      // `.git` 파일의 고친 날(이틀 전)은 저장소 뿌리의 보통 파일로 보이지만, 그 안(HEAD · index)을 lstat 하지는 않습니다.
      expect(scan?.lastTouchedMs).toBe(NOW - 2 * DAY)
      if (linked) {
        expect(scan?.dirs[0]).toMatchObject({ rel: 'dist', ignore: 'unsure' })
        expect(await readIgnoreText(join(tree.path, 'wt', '.gitignore'))).toBeNull()
      }
      // 없는 파일은 빈 글자, 큰 파일은 null.
      expect(await readIgnoreText(join(tree.path, 'wt', 'none'))).toBe('')
      put(join(tree.path, 'big', '.gitignore'), 'dist\n'.repeat(60_000), old)
      expect(await readIgnoreText(join(tree.path, 'big', '.gitignore'))).toBeNull()
      expect(await readIgnoreText(join(box.work, 'reader-app', '.gitignore'))).toBe('dist\nnode_modules\n')
    } finally {
      tree.cleanup()
    }
  })

  it('lastTouchedMs 가 node_modules · 무시 규칙이 빼 둔 dist 안의 새 파일에 끌려가지 않고, .git 의 세 파일은 봅니다', async () => {
    const tree = createTempDir('ragdb-diskfs-t-')
    try {
      const old = NOW - 90 * DAY
      put(join(tree.path, '.git', 'HEAD'), 'ref\n', old)
      put(join(tree.path, '.git', 'objects', 'aa', 'fresh'), 'o', NOW)
      put(join(tree.path, '.gitignore'), 'dist\nnode_modules\n', old)
      put(join(tree.path, 'package.json'), '{}\n', old)
      put(join(tree.path, 'src', 'main.js'), 'm', NOW - 60 * DAY)
      put(join(tree.path, 'node_modules', 'kit', 'fresh.js'), 'f', NOW)
      put(join(tree.path, 'dist', 'fresh.js'), 'f', NOW)
      const first = await scanRepo(tree.path, '')
      expect(first).toMatchObject({ lastTouchedMs: NOW - 60 * DAY, nestedRepos: 0 })
      expect(first?.dirs.find((dir) => dir.rel === 'dist')?.ignore).toBe('ignored')
      put(join(tree.path, '.git', 'logs', 'HEAD'), 'log\n', NOW - 10 * DAY)
      expect((await scanRepo(tree.path, ''))?.lastTouchedMs).toBe(NOW - 10 * DAY)
    } finally {
      tree.cleanup()
    }
  })

  it('안쪽 저장소: 들어가지 않지만 그 .git 의 고친 날을 보고, 있었다는 것을 세어 알립니다', async () => {
    const tree = createTempDir('ragdb-diskfs-n-')
    try {
      // loan-work(90일 전) 아래에 지금 쓰는 loan-api 가 있습니다. Node 는 윗폴더의 node_modules 를 찾아 씁니다.
      const old = NOW - 90 * DAY
      const repo = join(tree.path, 'loan-work')
      put(join(repo, '.git', 'HEAD'), 'ref\n', old)
      put(join(repo, '.git', 'index'), 'i', old)
      put(join(repo, 'package.json'), '{}\n', old)
      put(join(repo, 'package-lock.json'), '{}\n', old)
      put(join(repo, 'node_modules', 'kit', 'a.js'), 'a'.repeat(100), old)
      put(join(repo, 'loan-api', '.git', 'HEAD'), 'ref\n', old)
      put(join(repo, 'loan-api', '.git', 'index'), 'i', NOW - 2 * DAY)
      put(join(repo, 'loan-api', 'src', 'main.js'), 'm', NOW)
      put(join(repo, 'loan-api', 'package.json'), '{}\n', NOW)
      put(join(repo, 'loan-api', 'node_modules', 'inner.js'), 'n', NOW)
      const scan = await scanRepo(tree.path, 'loan-work')
      // 안쪽의 .git/index(이틀 전)는 봅니다. 안쪽의 파일(오늘 고친 src/main.js)은 보지 않으므로 nestedRepos 로 알립니다.
      expect(scan).toMatchObject({ lastTouchedMs: NOW - 2 * DAY, nestedRepos: 1, unreadable: 0, truncated: false })
      // 안쪽 저장소의 부품 폴더는 재지 않습니다.
      expect(scan?.dirs.map((dir) => dir.rel)).toEqual(['node_modules'])

      // 안쪽 저장소의 .git 까지 오래됐어도(파일만 오늘 고침) 세어 알립니다 — 부르는 쪽이 확실에 두지 않습니다.
      put(join(repo, 'loan-api', '.git', 'index'), 'i', old)
      expect(await scanRepo(tree.path, 'loan-work')).toMatchObject({ lastTouchedMs: old, nestedRepos: 1 })

      // 안쪽의 .git 이 파일(서브모듈 · 워크트리)이면 그 안을 보지 않고 파일 자신의 고친 날만 봅니다.
      put(join(repo, 'loan-sub', '.git'), 'gitdir: ../.git/modules/loan-sub\n', NOW - 5 * DAY)
      put(join(repo, 'loan-sub', 'lib.js'), 'l', NOW)
      expect(await scanRepo(tree.path, 'loan-work')).toMatchObject({ lastTouchedMs: NOW - 5 * DAY, nestedRepos: 2 })
    } finally {
      tree.cleanup()
    }
  })

  it('빌드 이름의 폴더가 무시 규칙으로 확인되지 않았으면 그 안의 파일도 고친 날에 넣습니다(추적 중인 소스일 수 있음)', async () => {
    const tree = createTempDir('ragdb-diskfs-b-')
    try {
      const old = NOW - 90 * DAY
      const repo = join(tree.path, 'reader-app')
      put(join(repo, '.git', 'HEAD'), 'ref\n', old)
      put(join(repo, 'package.json'), '{}\n', old)
      put(join(repo, 'package-lock.json'), '{}\n', old)
      put(join(repo, '.gitignore'), 'node_modules\n', old)
      put(join(repo, 'node_modules', 'kit', 'a.js'), 'a'.repeat(100), NOW)
      put(join(repo, 'build', 'webpack.config.js'), 'module.exports = {}\n', NOW)
      put(join(repo, 'build', 'old.js'), 'o', old)
      const scan = await scanRepo(tree.path, 'reader-app')
      expect(scan?.dirs.find((dir) => dir.rel === 'build')).toMatchObject({ kind: 'build', ignore: 'not-ignored', files: 2 })
      // build 는 .gitignore 에 없습니다: 오늘 고친 build/webpack.config.js 가 저장소의 고친 날이 됩니다(node_modules 의 것은 아닙니다).
      expect(scan?.lastTouchedMs).toBe(NOW)

      // .gitignore 가 build 를 빼 두면(확인됨) 그 안의 새 파일은 고친 날에 넣지 않습니다.
      put(join(repo, '.gitignore'), 'node_modules\nbuild\n', old)
      const ignored = await scanRepo(tree.path, 'reader-app')
      expect(ignored?.dirs.find((dir) => dir.rel === 'build')?.ignore).toBe('ignored')
      expect(ignored?.lastTouchedMs).toBe(old)

      // 맞을 수도 있는 줄뿐이면(unsure) 소스일 수 있다고 보고 넣습니다.
      put(join(repo, '.gitignore'), 'node_modules\nb*ld\n', old)
      const unsure = await scanRepo(tree.path, 'reader-app')
      expect(unsure?.dirs.find((dir) => dir.rel === 'build')?.ignore).toBe('unsure')
      expect(unsure?.lastTouchedMs).toBe(NOW)
    } finally {
      tree.cleanup()
    }
  })

  it('이 프로그램의 자료 폴더는 만나도 들어가지 않습니다', async () => {
    const tree = createTempDir('ragdb-diskfs-d-')
    try {
      const old = NOW - 90 * DAY
      put(join(tree.path, '.git', 'HEAD'), 'ref\n', old)
      put(join(tree.path, 'package.json'), '{}\n', old)
      put(join(tree.path, 'node_modules', 'kit', 'a.js'), 'a'.repeat(10), old)
      put(join(tree.path, 'node_modules', 'ledger-home', 'workspace.db'), 'z'.repeat(9999), NOW)
      put(join(tree.path, 'home2', 'workspace.db'), 'z', NOW)
      const dataKeys = new Set([...(await dataKeysOf(join(tree.path, 'node_modules', 'ledger-home'))), ...(await dataKeysOf(join(tree.path, 'home2')))])
      const scan = await scanRepo(tree.path, '', { dataKeys })
      expect(scan?.dirs[0]).toMatchObject({ bytes: 10, files: 1 })
      expect(scan?.lastTouchedMs).toBe(old)
      expect((await dataKeysOf(null)).size).toBe(0)
    } finally {
      tree.cleanup()
    }
  })
})

describe('scanRepo — 드라이브를 통째로 훑는 쪽이 쓰는 값', () => {
  it('저장소 전체의 크기 · 파일 수와 안쪽 저장소의 자리를 돌려주고, classifyDir 대로 건너뛰거나 크기만 더합니다', async () => {
    const tree = createTempDir('ragdb-diskfs-w-')
    try {
      const old = NOW - 90 * DAY
      const repo = join(tree.path, 'loan-work')
      put(join(repo, '.git', 'HEAD'), 'ref\n', old)
      put(join(repo, 'package.json'), '{}\n', old)
      put(join(repo, 'package-lock.json'), '{}\n', old)
      put(join(repo, 'src', 'main.js'), 'm'.repeat(50), old)
      put(join(repo, 'node_modules', 'kit', 'a.js'), 'a'.repeat(100), old)
      put(join(repo, '.idea', 'workspace.xml'), 'w'.repeat(30), NOW - 10 * DAY)
      put(join(repo, '$Recycle.Bin', 'gone.tmp'), 'g'.repeat(999), NOW)
      put(join(repo, 'packages', 'inner', '.git', 'HEAD'), 'ref\n', old)
      put(join(repo, 'packages', 'inner', 'node_modules', 'b.js'), 'b'.repeat(70), old)
      const scan = await scanRepo(tree.path, 'loan-work', { classifyDir: (_abs, name) => (name === '$Recycle.Bin' ? 'skip' : name === '.idea' ? 'size' : null) })
      // .git(4) + package.json(3) + package-lock.json(3) + src(50) + node_modules(100) + .idea(30). 휴지통과 안쪽 저장소는 들지 않습니다.
      expect(scan).toMatchObject({ bytes: 4 + 3 + 3 + 50 + 100 + 30, files: 6, nestedRepos: 1, nestedRels: ['loan-work/packages/inner'.slice('loan-work/'.length)], unreadable: 0, truncated: false })
      // 크기만 더한 폴더(.idea)의 고친 날은 저장소를 손댄 것으로 칩니다. 건너뛴 폴더의 것은 보지 않습니다.
      expect(scan?.lastTouchedMs).toBe(NOW - 10 * DAY)
      expect(scan?.dirs.map((dir) => dir.rel)).toEqual(['node_modules'])
      // 안쪽 저장소는 그 자리에서 따로 잽니다.
      const inner = await scanRepo(tree.path, 'loan-work/packages/inner')
      expect(inner?.dirs.map((dir) => [dir.rel, dir.bytes])).toEqual([['node_modules', 70]])
    } finally {
      tree.cleanup()
    }
  })
})

describe('scanLooseDir — 저장소 밖의 부품 · 빌드 폴더', () => {
  it('크기와 같은 자리의 파일 이름을 내고, 고친 날은 내지 않습니다', async () => {
    const scan = await scanLooseDir(box.work, 'notes-tool/node_modules')
    expect(scan?.lastTouchedMs).toBeNull()
    expect(scan?.dirs).toHaveLength(1)
    expect(scan?.dirs[0]).toMatchObject({ name: 'node_modules', kind: 'parts', bytes: DISK_SIZES.nodeModules.bytes, files: 5, lockAt: 'beside', lockName: 'package-lock.json', ignore: 'unsure' })
    expect(scan?.dirs[0]?.siblings.sort()).toEqual(['notes.js', 'package-lock.json', 'package.json'])
  })

  it('부품 · 빌드 이름이 아닌 폴더, 곳 자신, 없는 폴더는 재지 않습니다', async () => {
    expect((await scanLooseDir(box.work, 'notes-tool'))?.dirs).toEqual([])
    expect(await scanLooseDir(box.work, '')).toBeNull()
    expect(await scanLooseDir(box.work, 'notes-tool/none')).toBeNull()
  })
})

describe('findSameFiles — 크기 → 앞부분 → 전체', () => {
  let tree: TempDir
  const HEAD = 65_536
  const big = (size: number, fill: number, tailFill = fill): Uint8Array => {
    const bytes = new Uint8Array(size).fill(fill)
    bytes.fill(tailFill, HEAD)
    return bytes
  }
  const made: Array<{ id: number; rootAbs: string; relPath: string; fullKey: string; sizeBytes: number; mtimeMs: number | null }> = []
  const add = (root: string, rel: string, data: Uint8Array, mtimeMs = NOW - 5 * DAY): number => {
    const rootAbs = join(tree.path, root)
    put(join(rootAbs, ...rel.split('/')), data, mtimeMs)
    const id = made.length
    made.push({ id, rootAbs, relPath: rel, fullKey: `${toRootKey(rootAbs)}/${toPathKey(rel)}`, sizeBytes: data.length, mtimeMs })
    return id
  }
  const ids: Record<string, number> = {}

  beforeAll(() => {
    tree = createTempDir('ragdb-diskfs-s-')
    // 곳을 넘나드는 겹침(셋)
    ids.a1 = add('Downloads', '교육영상.mp4', big(200_000, 1))
    ids.a2 = add('Documents', '장서점검/교육영상.mp4', big(200_000, 1))
    ids.a3 = add('Documents', '보관/교육영상_사본.mp4', big(200_000, 1))
    // 크기는 같고 앞부분이 다름
    ids.b1 = add('Downloads', '통계_가.bin', big(200_000, 2))
    // 앞부분만 같고 뒤가 다름
    ids.c1 = add('Downloads', '통계_나.bin', big(200_000, 1, 9))
    // 크기가 하나뿐인 것
    ids.d1 = add('Downloads', '홀로.bin', big(70_000, 3))
    // 앞부분이 곧 전체인 작은 것 둘
    ids.e1 = add('Downloads', '작은것.bin', big(HEAD, 4))
    ids.e2 = add('Documents', '작은것.bin', big(HEAD, 4))
    // 동기화 폴더 아래의 벌(읽으면 안 됨)
    ids.f1 = add('OneDrive', '교육영상.mp4', big(200_000, 1))
  })
  afterAll(() => tree.cleanup())

  const sorted = (groups: number[][]): number[][] => groups.map((group) => [...group].sort((a, b) => a - b)).sort((a, b) => (a[0] as number) - (b[0] as number))

  it('내용이 같은 것끼리만 묶습니다(곳을 넘나들며)', async () => {
    const before = snapshot(tree.path)
    const seen: number[] = []
    let total = -1
    const out = await findSameFiles({ candidates: made.filter((one) => one.id !== ids.f1), onCompared: (done) => seen.push(done), onCandidates: (count) => (total = count) })
    expect(sorted(out.groups)).toEqual([
      [ids.a1, ids.a2, ids.a3],
      [ids.e1, ids.e2],
    ])
    expect(out).toMatchObject({ changed: 0, vanished: 0, unreadable: 0, skippedGroups: 0, canceled: false })
    // 크기가 하나뿐인 것은 후보에 들지 않습니다(읽지 않습니다).
    expect(total).toBe(7)
    expect(seen.at(-1)).toBe(7)
    expect(snapshot(tree.path)).toEqual(before)
  })

  it('앞부분을 읽을 후보가 윗선을 넘으면 얻는 크기가 큰 묶음부터 담고, 넘는 묶음은 건너뛰고 셉니다', async () => {
    const pool = made.filter((one) => one.id !== ids.f1)
    // 크기 묶음은 둘: 200,000바이트 다섯(a1 a2 a3 b1 c1 — 얻는 크기가 큼)과 65,536바이트 둘(e1 e2).
    const seen: number[] = []
    let total = -1
    const tight = await findSameFiles({ candidates: pool, headMaxCandidates: 5, onCompared: (done) => seen.push(done), onCandidates: (count) => (total = count) })
    expect(sorted(tight.groups)).toEqual([[ids.a1, ids.a2, ids.a3]])
    expect(tight.skippedGroups).toBe(1)
    // 건너뛴 묶음의 파일은 읽지 않습니다(앞부분도).
    expect([total, seen.at(-1)]).toEqual([5, 5])

    // 큰 묶음이 윗선을 혼자 넘으면 그것을 건너뛰고 작은 묶음으로 이어 갑니다.
    const tiny = await findSameFiles({ candidates: pool, headMaxCandidates: 2 })
    expect(sorted(tiny.groups)).toEqual([[ids.e1, ids.e2]])
    expect(tiny.skippedGroups).toBe(1)

    // 아무것도 담지 못하면 하나도 읽지 않고 모두 셉니다.
    let read = 0
    const none = await findSameFiles({ candidates: pool, headMaxCandidates: 1, onCompared: () => (read += 1) })
    expect([none.groups, none.skippedGroups, read]).toEqual([[], 2, 0])
  })

  it('온 경로가 동기화 폴더 아래인 파일은 읽지 않습니다', async () => {
    const cloudKey = toRootKey(join(tree.path, 'OneDrive'))
    const out = await findSameFiles({ candidates: made, cloudKeys: [cloudKey] })
    expect(sorted(out.groups)[0]).toEqual([ids.a1, ids.a2, ids.a3])
    // 동기화 폴더를 알리지 않으면 묶입니다(견줄 수 있는 파일이라는 뜻 — 위의 빠짐이 읽지 않아서임을 보입니다).
    const open = await findSameFiles({ candidates: made })
    expect(sorted(open.groups)[0]).toEqual([ids.a1, ids.a2, ids.a3, ids.f1])
  })

  it('같은 온 경로는 한 벌로 칩니다(자기 자신과 묶이지 않습니다)', async () => {
    const one = made[ids.d1 as number] as (typeof made)[number]
    const out = await findSameFiles({ candidates: [one, { ...one, id: 99 }] })
    expect(out.groups).toEqual([])
  })

  it('묶음 하나가 남은 양을 넘으면 건너뛰고 다음 작은 묶음은 견줍니다', async () => {
    const extra = createTempDir('ragdb-diskfs-b-')
    try {
      const list: typeof made = []
      const addTo = (rel: string, data: Uint8Array): void => {
        put(join(extra.path, rel), data, NOW - 5 * DAY)
        list.push({ id: list.length, rootAbs: extra.path, relPath: rel, fullKey: `${toRootKey(extra.path)}/${toPathKey(rel)}`, sizeBytes: data.length, mtimeMs: NOW - 5 * DAY })
      }
      addTo('큰것_1.img', big(300_000, 5))
      addTo('큰것_2.img', big(300_000, 5))
      addTo('가운데_1.bin', big(100_000, 6))
      addTo('가운데_2.bin', big(100_000, 6))
      const out = await findSameFiles({ candidates: list, readBudgetBytes: 250_000 })
      expect(out.skippedGroups).toBe(1)
      expect(out.groups).toEqual([[2, 3]])
      const tooBig = await findSameFiles({ candidates: list, fileMaxBytes: 150_000 })
      expect(tooBig.skippedGroups).toBe(1)
      expect(tooBig.groups).toEqual([[2, 3]])
    } finally {
      extra.cleanup()
    }
  })

  it('살펴본 뒤 크기나 고친 날이 바뀐 파일 · 없어진 파일은 뺍니다', async () => {
    const extra = createTempDir('ragdb-diskfs-x-')
    try {
      const list: typeof made = []
      const addTo = (rel: string, data: Uint8Array): void => {
        put(join(extra.path, rel), data, NOW - 5 * DAY)
        list.push({ id: list.length, rootAbs: extra.path, relPath: rel, fullKey: `${toRootKey(extra.path)}/${toPathKey(rel)}`, sizeBytes: data.length, mtimeMs: NOW - 5 * DAY })
      }
      for (const name of ['가.bin', '나.bin', '다.bin', '라.bin', '마.bin']) addTo(name, big(90_000, 7))
      // 가: 크기가 바뀜 / 나: 고친 날이 바뀜 / 다: 살펴본 값이 뿌리 밖을 가리킴 / 라 · 마: 그대로
      appendFileSync(join(extra.path, '가.bin'), 'more')
      utimesSync(join(extra.path, '나.bin'), new Date(NOW), new Date(NOW))
      ;(list[2] as (typeof list)[number]).relPath = '../다.bin'
      const out = await findSameFiles({ candidates: list })
      expect(out.groups).toEqual([[3, 4]])
      expect(out).toMatchObject({ changed: 2, vanished: 1 })
    } finally {
      extra.cleanup()
    }
  })

  it('하드 링크로 이어진 같은 파일은 한 벌로 칩니다', async () => {
    const extra = createTempDir('ragdb-diskfs-l-')
    try {
      put(join(extra.path, '원본.bin'), big(80_000, 8), NOW - 5 * DAY)
      try {
        linkSync(join(extra.path, '원본.bin'), join(extra.path, '이은것.bin'))
      } catch {
        return
      }
      const mtimeMs = Math.trunc(statSync(join(extra.path, '원본.bin')).mtimeMs)
      const list = ['원본.bin', '이은것.bin'].map((rel, id) => ({ id, rootAbs: extra.path, relPath: rel, fullKey: `${toRootKey(extra.path)}/${toPathKey(rel)}`, sizeBytes: 80_000, mtimeMs }))
      expect((await findSameFiles({ candidates: list })).groups).toEqual([])
    } finally {
      extra.cleanup()
    }
  })

  it('멈추라고 하면 묶음을 내지 않습니다', async () => {
    const out = await findSameFiles({ candidates: made, isCanceled: () => true })
    expect(out).toMatchObject({ canceled: true, groups: [] })
  })

  it('nlink 가 1 이어도 dev · ino 가 같으면 한 벌로 칩니다(같은 파일을 두 경로로 본 것)', async () => {
    const extra = createTempDir('ragdb-diskfs-i-')
    try {
      // 내용이 같은 두 파일. lstat 가짜가 둘에 같은 dev · ino 를 돌려줍니다(별명 드라이브로 같은 파일을 두 번 본 꼴).
      put(join(extra.path, SAME_INO, '가.bin'), big(80_000, 8), NOW - 5 * DAY)
      put(join(extra.path, SAME_INO, '나.bin'), big(80_000, 8), NOW - 5 * DAY)
      put(join(extra.path, 'plain', '가.bin'), big(80_000, 8), NOW - 5 * DAY)
      put(join(extra.path, 'plain', '나.bin'), big(80_000, 8), NOW - 5 * DAY)
      const listOf = (dir: string) => ['가.bin', '나.bin'].map((name, id) => ({ id, rootAbs: extra.path, relPath: `${dir}/${name}`, fullKey: `${toRootKey(extra.path)}/${toPathKey(`${dir}/${name}`)}`, sizeBytes: 80_000, mtimeMs: NOW - 5 * DAY }))
      expect((await findSameFiles({ candidates: listOf(SAME_INO) })).groups).toEqual([])
      // 가짜가 걸리지 않는 폴더의 같은 두 파일은 묶입니다(다른 파일입니다).
      expect((await findSameFiles({ candidates: listOf('plain') })).groups).toEqual([[0, 1]])
    } finally {
      extra.cleanup()
    }
  })

  it('여기까지만(stopEarly): 남은 견주기를 건너뛰고, 건너뛴 묶음을 셉니다', async () => {
    const out = await findSameFiles({ candidates: made, stopEarly: () => true })
    expect(out.canceled).toBe(false)
    expect(out.groups).toEqual([])
    expect(out.skippedGroups).toBeGreaterThan(0)
  })
})

describe('남은 공간', () => {
  it('freeSpaceOf: 남은 공간과 전체 크기, 못 재면 null', async () => {
    const free = await freeSpaceOf(pc.path)
    expect(free).not.toBeNull()
    expect(free?.totalBytes).toBeGreaterThan(0)
    expect(free?.freeBytes).toBeLessThanOrEqual(free?.totalBytes ?? 0)
    expect(await freeSpaceOf(join(pc.path, 'no', 'such', 'place'))).toBeNull()
  })
})

describe('전후 대조 — 훑어도 자료가 그대로입니다', () => {
  it('저장소를 모두 재고 똑같은 파일을 찾은 앞뒤로 지문(이름 · 크기 · 고친 날)이 같습니다', async () => {
    const before = snapshot(pc.path)
    const outsideBefore = snapshot(outer.path)
    for (const name of readdirSync(box.work)) {
      await scanRepo(box.work, name)
      await scanLooseDir(box.work, `${name}/node_modules`)
    }
    const candidates = Object.entries(before)
      .filter(([, mark]) => mark !== 'link')
      .map(([rel, mark], id) => ({ id, rootAbs: pc.path, relPath: rel, fullKey: `${toRootKey(pc.path)}/${toPathKey(rel)}`, sizeBytes: Number(mark.split(':')[0]), mtimeMs: Number(mark.split(':')[1]) }))
      .filter((one) => one.sizeBytes >= 65_536)
    const out = await findSameFiles({ candidates })
    expect(out.groups.length).toBeGreaterThanOrEqual(4)
    expect(snapshot(pc.path)).toEqual(before)
    expect(snapshot(outer.path)).toEqual(outsideBefore)
  })
})

function mkdirOnce(dir: string): string {
  mkdirSync(dir, { recursive: true })
  return dir
}
