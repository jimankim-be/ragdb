/**
 * 디스크 정리 — 드라이브 하나를 통째로 훑기(walkDrive)를 직접 불러 봅니다. 임시 폴더에 지어낸 '이 PC'를 만들어 그 안만 훑습니다.
 *
 * 울타리 시험(routes/disk.test.ts)에서는 울타리 뿌리가 드라이브 뿌리이자 홈이라 보지 못하는 것을 여기서 봅니다:
 *   - 실제 꼴: 홈이 `<드라이브>/Users/<이름>` 인 드라이브(Users 는 홈을 품은 윗폴더, 다른 사용자의 폴더, 홈의 도구 폴더, 홈에서의 층)
 *   - 동기화 폴더의 자리 표시 파일 · 다른 볼륨을 붙인 자리: 목록은 링크라 하는데 lstat 은 보통 파일 · 폴더라고 하는 이름.
 *     실제로는 만들 수 없어, 이름이 `ph-` 로 시작하는 것을 목록(opendir)이 링크라고 알리게 바꿔 끼웁니다(lstat 은 진짜 그대로).
 *   - 파일이 아주 많은 폴더 하나에서도 이벤트 루프를 내주고 멈춤을 봅니다.
 *   - 돌아오지 않는 lstat(이름에 `stuck-` 이 든 것)에서 한도 안에 떠납니다. 한꺼번에 거는 lstat 은 셋을 넘지 않습니다.
 * 파일을 만드는 것은 시험 자료에 하는 일입니다(서비스 코드가 아닙니다).
 */
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { toRootKey } from '@ragdb/core'
import { createTempDir, type TempDir } from '@ragdb/testkit'

const PLACEHOLDER = 'ph-'
const STUCK = 'stuck-'
const lstatWatch = vi.hoisted(() => ({ active: 0, max: 0 }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  // 목록: 이름이 ph- 로 시작하는 것은 링크라고 알립니다(Windows 가 재분석 지점을 알리는 꼴 — 파일도 폴더도 아니라고 합니다).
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
  const lstat = ((path: unknown, ...rest: unknown[]) => {
    // 돌아오지 않는 부름(끊긴 디스크).
    if (typeof path === 'string' && path.includes(STUCK)) return new Promise(() => undefined)
    lstatWatch.active += 1
    lstatWatch.max = Math.max(lstatWatch.max, lstatWatch.active)
    return (real.lstat as (...args: unknown[]) => Promise<unknown>)(path, ...rest).finally(() => {
      lstatWatch.active -= 1
    })
  }) as typeof real.lstat
  return { ...real, opendir, lstat, default: { ...real, opendir, lstat } }
})

const { walkDrive, INNER_YIELD_EVERY } = await import('./walk.ts')
const { LSTAT_BATCH } = await import('./measure.ts')
const { areaOf, fullKeyOf, isCloudPathKey, placeKindOfPath } = await import('./rules.ts')
type WalkDriveInput = Parameters<typeof walkDrive>[0]
type WalkDriveOutput = Awaited<ReturnType<typeof walkDrive>>

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 26)
const OLD = NOW - 200 * DAY

let temp: TempDir

function put(path: string, data: string | Uint8Array = 'x', mtimeMs = OLD): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs))
}
const bytes = (size: number, fill: number): Uint8Array => new Uint8Array(size).fill(fill)

const typeGroupOf: WalkDriveInput['typeGroupOf'] = (_pathKey, extension) => (extension === 'exe' || extension === 'msi' ? 'installer' : extension === 'zip' ? 'archive' : extension === 'png' ? 'image' : 'document') as ReturnType<WalkDriveInput['typeGroupOf']>

/** 실제 꼴의 입력: 홈은 `<뿌리>/Users/kim`, 알려진 곳은 그 아래의 Downloads · Documents */
function inputOf(rootAbs: string, over: Partial<WalkDriveInput> = {}): WalkDriveInput {
  const rootKey = toRootKey(rootAbs)
  const homeKeys = [fullKeyOf(rootKey, 'users/kim')]
  const known = [
    { rootKey: fullKeyOf(rootKey, 'users/kim/downloads'), kind: 'downloads' as const },
    { rootKey: fullKeyOf(rootKey, 'users/kim/documents'), kind: 'documents' as const },
  ]
  return {
    rootAbs,
    rootKey,
    nowMs: NOW,
    homeKeys,
    knownKeys: known.map((place) => place.rootKey),
    ownKeys: new Set(),
    skipKeys: new Set(),
    areaOf: (relSegs, fullKey) => areaOf(relSegs, { fullKey, homeKeys, envKeys: { system: [], appData: [] } }),
    // 이름으로 아는 동기화 폴더는 뿌리 안쪽의 조각만 봅니다(임시 폴더의 경로에 끌려가지 않게).
    isCloudKey: (fullKey) => isCloudPathKey(fullKey.slice(rootKey.length)),
    typeGroupOf,
    placeKindOf: (fullKey) => placeKindOfPath(fullKey, { known, homeKeys, driveKeys: [rootKey] }),
    caps: {
      dirNames: 200_000, measureRepoEntries: 100_000, measureDepth: 60, findingsPerRule: 1_000, dupCandidates: 10_000,
      bigFileBytes: 500_000, oldMinBytes: 10_000, oldAgeMs: 2 * 365 * DAY, sizeRows: 100, folderMinBytes: 1, folderRows: 1_000, folderCounters: 10_000, notEnteredTop: 50,
    },
    shared: { entriesLeft: 5_000_000, pairsLeft: 1_000, dupFloorBytes: 1_000 },
    stop: () => null,
    ...over,
  }
}

const draftsOf = (out: WalkDriveOutput): Record<string, string> => Object.fromEntries(out.drafts.map((draft) => [draft.rel, `${draft.rule}/${draft.state}`]).sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1)))

beforeAll(() => {
  temp = createTempDir('ragdb-walk-')
})
afterAll(() => {
  temp.cleanup()
})

describe('walkDrive — 실제 꼴(홈이 드라이브 뿌리가 아니라 <드라이브>/Users/<이름>)', () => {
  let root: string
  let out: WalkDriveOutput

  beforeAll(async () => {
    root = join(temp.path, 'pc-c')
    const home = join(root, 'Users', 'kim')
    // 들어가지 않는 곳.
    put(join(root, 'Windows', 'Temp', 'loan-setup.tmp'))
    // 드라이브 뿌리 · Users 에 .git 이 있어도 저장소로 보지 않습니다(홈을 품은 윗폴더).
    put(join(root, '.git', 'HEAD'), 'ref: refs/heads/main')
    put(join(root, 'Users', '.git', 'HEAD'), 'ref: refs/heads/main')
    // 다른 사용자의 폴더(Public · Default 포함): 들어가지 않습니다.
    put(join(root, 'Users', 'loan-guest', 'Downloads', 'guest-notes.tmp'))
    put(join(root, 'Users', 'loan-guest', 'Videos', 'guest-video.bin'), bytes(600_000, 1))
    put(join(root, 'Users', 'Public', 'Documents', 'public-list.txt'))
    // 홈: 알려진 곳의 남은 파일 · 설치 파일.
    put(join(home, 'Downloads', 'loan-cache.tmp'), bytes(2_000, 2))
    put(join(home, 'Downloads', 'loan-setup.exe'), bytes(3_000, 3))
    put(join(home, 'Documents', '대출규정.txt'), bytes(1_500, 4))
    // 홈의 도구 폴더(점으로 시작) · AppData: 크기만 잽니다.
    put(join(home, '.vscode', 'extensions', 'old.tmp'), bytes(4_000, 5))
    put(join(home, 'AppData', 'Local', 'loan-cache', 'Sub', 'Deep', 'blob.bin'), bytes(700_000, 6))
    // 홈 아래의 저장소 둘: 보통 저장소, 내려받아 그대로 쓰는 도구(.exe 와 .dll 이 뿌리에 함께).
    for (const [name, program] of [['loan-api', false], ['loan-cli', true]] as const) {
      const repo = join(home, name === 'loan-api' ? 'work' : 'tools', name)
      put(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main')
      put(join(repo, 'package.json'), '{}')
      put(join(repo, 'package-lock.json'), '{}')
      put(join(repo, 'node_modules', 'loan-lib', 'index.js'), bytes(5_000, 7))
      if (program) {
        put(join(repo, 'loan-cli.exe'), bytes(1_000, 8))
        put(join(repo, 'loan-core.dll'), bytes(1_000, 9))
      }
    }
    // 홈에서의 층: 셋째 층까지 「큰 폴더」 줄이 됩니다.
    put(join(home, 'a', 'b', 'c', 'd', 'big.bin'), bytes(20_000, 10))
    out = await walkDrive(inputOf(root))
  })

  it('운영체제 폴더와 다른 사용자의 폴더에는 들어가지 않고 "훑지 않은 곳"에 적습니다', () => {
    // Users 바로 아래의 폴더는 홈이 아니면 모두 다른 사용자의 것으로 봅니다(.git 이라는 이름의 폴더도).
    expect(Object.fromEntries(out.notEnteredTop.map((one) => [one.rel, one.area]))).toEqual({ Windows: 'system', 'Users/loan-guest': 'other-user', 'Users/Public': 'other-user', 'Users/.git': 'other-user' })
    expect([out.notEntered, out.otherUsers, out.mountDirs]).toEqual([4, 3, 0])
    // 다른 사용자의 폴더 안의 이름은 결과 어디에도 없습니다(큰 파일 · 큰 폴더 · 규칙 줄 · 똑같은 파일 후보).
    const everything = JSON.stringify(out)
    for (const name of ['guest-notes', 'guest-video', 'public-list', 'Videos']) expect([name, everything.includes(name)]).toEqual([name, false])
    expect([...out.sizeRows.big, ...out.sizeRows.old, ...out.folders].filter((row) => row.rel.startsWith('Users/loan-guest') || row.rel.startsWith('Users/Public'))).toEqual([])
    expect(out.interrupted).toBe(false)
    expect(out.stopped).toBeNull()
  })

  it('드라이브 뿌리 · Users(홈을 품은 윗폴더)는 .git 이 있어도 저장소로 보지 않고, 홈 아래의 저장소는 저마다 재집니다', () => {
    expect(out.units.map((unit) => [unit.kind, unit.rel, unit.scan.rootProgram]).sort()).toEqual([
      ['repo', 'Users/kim/tools/loan-cli', true],
      ['repo', 'Users/kim/work/loan-api', false],
    ])
    expect(out.repos).toBe(2)
    for (const unit of out.units) expect(unit.scan.dirs.map((dir) => [dir.rel, dir.kind, dir.lockAt, dir.bytes])).toEqual([['node_modules', 'parts', 'beside', 5_000]])
    // 알려진 곳의 줄은 그대로 나옵니다(Users 가 저장소로 통째로 넘어가지 않았습니다).
    expect(draftsOf(out)).toEqual({ 'Users/kim/Downloads/loan-cache.tmp': 'temp-file/listed', 'Users/kim/Downloads/loan-setup.exe': 'installer/listed' })
  })

  it('홈의 도구 폴더 · AppData 는 크기만 재고, 큰 폴더 줄은 홈에서 셋째 층(AppData 는 넷째 층)까지입니다', () => {
    // .vscode(tool-home) · AppData(app-data) 둘. 그 안의 .tmp 는 규칙에 없고, 큰 파일은 잠긴 갈래로만 나옵니다.
    expect(out.sizedOnly).toEqual({ count: 2, bytes: 4_000 + 700_000 })
    expect(out.sizeRows.big.map((row) => [row.rel, row.area])).toEqual([['Users/kim/AppData/Local/loan-cache/Sub/Deep/blob.bin', 'app-data']])
    const folders = Object.fromEntries(out.folders.map((folder) => [folder.rel, folder.area]))
    expect(folders['Users/kim/.vscode']).toBe('tool-home')
    expect(folders['Users/kim/AppData/Local/loan-cache/Sub']).toBe('app-data')
    expect(folders['Users/kim/AppData/Local/loan-cache/Sub/Deep']).toBeUndefined()
    expect(folders['Users/kim/a/b/c']).toBeNull()
    expect(folders['Users/kim/a/b/c/d']).toBeUndefined()
    expect(out.folders.find((folder) => folder.rel === 'Users/kim/a/b/c')).toMatchObject({ bytes: 20_000, files: 1, floor: false })
    // 남은 파일 셋은 알려진 곳 밖에서는 수만 셉니다(.vscode 안의 것은 크기만 재는 곳이라 세지도 않습니다).
    expect(out.leftoverElsewhere).toEqual({ count: 0, bytes: 0 })
  })
})

describe('walkDrive — 목록은 링크라 하는데 lstat 은 보통 파일 · 폴더인 이름', () => {
  let root: string
  let out: WalkDriveOutput

  beforeAll(async () => {
    root = join(temp.path, 'pc-reparse')
    const home = join(root, 'Users', 'kim')
    // 이름으로는 모르는 동기화 폴더: 자리 표시 파일이 하나 있습니다. 그 안의 폴더도 자리 표시입니다.
    put(join(root, 'loan-library', `${PLACEHOLDER}report.docx`), bytes(2_500_000, 1))
    put(join(root, 'loan-library', '대출통계.zip'), bytes(3_000, 2))
    put(join(root, 'loan-library', '대출통계', 'a.csv'), bytes(100, 3))
    put(join(root, 'loan-library', `${PLACEHOLDER}shelf`, 'inner.bin'), bytes(2_500_000, 1))
    // 다른 볼륨을 붙인 자리로 보이는 폴더(드라이브 뿌리 바로 아래). 안에는 큰 파일과 저장소가 있습니다.
    put(join(root, `${PLACEHOLDER}data`, 'volume.bin'), bytes(2_500_000, 1))
    put(join(root, `${PLACEHOLDER}data`, 'loan-app', '.git', 'HEAD'), 'ref: refs/heads/main')
    // 뿌리의 다른 것은 그대로 훑입니다.
    put(join(root, 'keep', 'copy-a.bin'), bytes(2_500_000, 1))
    // 알려진 곳(다운로드)의 자리 표시 파일 하나: 다운로드 전체가 동기화 폴더가 되지는 않습니다.
    put(join(home, 'Downloads', `${PLACEHOLDER}old.tmp`), bytes(2_000, 4))
    put(join(home, 'Downloads', 'loan-cache.tmp'), bytes(2_000, 5))
    put(join(home, 'Downloads', 'copy-b.bin'), bytes(2_500_000, 1))
    out = await walkDrive(inputOf(root))
  })

  it('다른 볼륨을 붙인 자리로 보이는 폴더는 들어가지 않고 적어 둡니다 — 그것을 품은 폴더(드라이브 뿌리)는 동기화 폴더가 되지 않습니다', () => {
    expect(out.notEnteredTop).toEqual([{ rel: `${PLACEHOLDER}data`, area: 'mount' }])
    expect([out.notEntered, out.mountDirs, out.links]).toEqual([1, 1, 0])
    const everything = JSON.stringify(out)
    expect(everything).not.toContain('volume.bin')
    expect(everything).not.toContain('loan-app')
    expect(out.repos).toBe(0)
    // 뿌리 아래의 다른 폴더는 보통대로: 다운로드의 줄이 올라오고(held-cloud 가 아닙니다), 똑같은 파일 후보도 담깁니다.
    expect(draftsOf(out)['Users/kim/Downloads/loan-cache.tmp']).toBe('temp-file/listed')
    expect(out.candidates.map((one) => one.rel).filter((rel) => rel.includes('copy-')).sort()).toEqual(['Users/kim/Downloads/copy-b.bin', 'keep/copy-a.bin'])
  })

  it('자리 표시 파일이 든 폴더는 동기화 폴더로 봅니다: 줄은 held-cloud, 내용을 견줄 후보에 넣지 않고, 그 안의 자리 표시 폴더는 동기화 폴더로 들어갑니다', () => {
    expect(draftsOf(out)['loan-library/대출통계.zip']).toBe('archive-extracted/held-cloud')
    expect([...out.candidates, ...out.pairCandidates].filter((one) => one.rel.startsWith('loan-library/'))).toEqual([])
    // 큰 파일 갈래에는 동기화 폴더의 줄(잠긴 줄)로 나옵니다 — 그 안의 자리 표시 폴더 안의 것도.
    const big = Object.fromEntries(out.sizeRows.big.map((row) => [row.rel, row.area]))
    expect(big[`loan-library/${PLACEHOLDER}report.docx`]).toBe('cloud')
    expect(big[`loan-library/${PLACEHOLDER}shelf/inner.bin`]).toBe('cloud')
    expect(big['keep/copy-a.bin']).toBeNull()
  })

  it('알려진 곳 안의 자리 표시 파일 하나는 그 파일만 동기화 폴더의 것으로 다룹니다', () => {
    expect(draftsOf(out)[`Users/kim/Downloads/${PLACEHOLDER}old.tmp`]).toBe('temp-file/held-cloud')
    expect(draftsOf(out)['Users/kim/Downloads/loan-cache.tmp']).toBe('temp-file/listed')
    expect(out.candidates.some((one) => one.rel.includes(PLACEHOLDER))).toBe(false)
  })
})

describe('walkDrive — 파일이 아주 많은 폴더 하나', () => {
  const MANY = INNER_YIELD_EVERY * 2 + 500
  let root: string

  beforeAll(() => {
    root = join(temp.path, 'pc-many')
    mkdirSync(join(root, 'photos'), { recursive: true })
    for (let at = 0; at < MANY; at += 1) writeFileSync(join(root, 'photos', `loan-photo-${String(at).padStart(5, '0')}.jpg`), '')
  }, 120_000)

  it('폴더 하나 안에서도 이벤트 루프를 내주며 진행을 알립니다(끝까지 다 셉니다)', async () => {
    const seen: number[] = []
    let turns = 0
    let running = true
    // 훑는 동안 이벤트 루프가 도는지: setImmediate 가 끼어든 수.
    const spin = (): void => {
      if (!running) return
      turns += 1
      setImmediate(spin)
    }
    setImmediate(spin)
    lstatWatch.max = 0
    const out = await walkDrive(inputOf(root, { onProgress: (progress) => seen.push(progress.files) }))
    running = false
    expect(out.files).toBe(MANY)
    expect(out.stopped).toBeNull()
    // 파일을 판정하는 고리 도중의 진행(0 과 전체 사이의 값)이 둘 넘게 있습니다.
    expect(seen.filter((files) => files > 0 && files < MANY).length).toBeGreaterThanOrEqual(2)
    expect(turns).toBeGreaterThan(MANY / LSTAT_BATCH / 2)
    // 한꺼번에 거는 lstat 은 셋을 넘지 않습니다(Node 의 파일 일꾼 넷 가운데 하나는 늘 남깁니다).
    expect(LSTAT_BATCH).toBeLessThanOrEqual(3)
    expect(lstatWatch.max).toBeLessThanOrEqual(3)
  }, 120_000)

  it('폴더 하나를 보는 도중에도 「여기까지만」 · 「버리고 그만」을 봅니다', async () => {
    for (const asked of ['keep', 'discard'] as const) {
      let midway = false
      const out = await walkDrive(
        inputOf(root, {
          onProgress: (progress) => {
            if (progress.files > 0 && progress.files < MANY) midway = true
          },
          stop: () => (midway ? asked : null),
        }),
      )
      expect([asked, out.stopped]).toEqual([asked, asked])
      expect(out.files).toBeGreaterThan(0)
      expect(out.files).toBeLessThan(MANY)
    }
  }, 120_000)
})

describe('walkDrive — 돌아오지 않는 lstat', () => {
  it('파일의 lstat 묶음이 한도 안에 돌아오지 않으면 드라이브가 끊긴 것으로 치고 떠납니다', async () => {
    const root = join(temp.path, 'pc-hang-files')
    put(join(root, 'ok', 'a.txt'))
    put(join(root, 'shelf', `${STUCK}b.bin`), bytes(10, 1))
    const started = Date.now()
    const out = await walkDrive(inputOf(root, { lstatStallMs: 60 }))
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(out.interrupted).toBe(true)
  })

  it('폴더마다의 .git 확인이 돌아오지 않아도 한도 안에 떠납니다', async () => {
    const root = join(temp.path, 'pc-hang-dir')
    put(join(root, `${STUCK}shelf`, 'a.txt'))
    const started = Date.now()
    const out = await walkDrive(inputOf(root, { lstatStallMs: 60 }))
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(out.interrupted).toBe(true)
  })

  it('저장소를 재는 도중의 lstat 이 돌아오지 않아도 같습니다', async () => {
    const root = join(temp.path, 'pc-hang-repo')
    put(join(root, 'work', 'loan-api', '.git', 'HEAD'), 'ref: refs/heads/main')
    put(join(root, 'work', 'loan-api', 'src', `${STUCK}main.ts`))
    const started = Date.now()
    const out = await walkDrive(inputOf(root, { lstatStallMs: 60 }))
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(out.interrupted).toBe(true)
    expect(out.units).toEqual([])
  })
})
