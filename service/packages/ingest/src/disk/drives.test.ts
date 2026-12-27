/**
 * 디스크 정리 — 드라이브 목록. 실제 드라이브는 부르지 않습니다: 가짜 probe 와 임시 폴더의 울타리만 씁니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, parse } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTempDir, type TempDir } from '@ragdb/testkit'
import { createDriveLister, DRIVE_COOLDOWN_MS, DRIVES_CACHE_MS, isSandboxDriveDirName, type DriveProbe } from './drives.ts'

const GB = 1024 * 1024 * 1024
const space = { bavail: 10, bsize: GB, blocks: 100 }
const missing = (): Promise<never> => Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }))
const never = <T>(): Promise<T> => new Promise<T>(() => undefined)

/** 가짜 드라이브들: 글자 → 풀리는 경로(null 이면 제때 답하지 않음) */
function fakeProbe(letters: Record<string, string | null>, timeoutMs = 40) {
  const calls: string[] = []
  let hanging = 0
  let maxHanging = 0
  const probe: DriveProbe = {
    timeoutMs,
    statfs: (path) => {
      calls.push(`statfs ${path}`)
      const letter = path[0] as string
      if (!(letter in letters)) return missing()
      if (letters[letter] === null) {
        hanging += 1
        maxHanging = Math.max(maxHanging, hanging)
        return never()
      }
      return Promise.resolve(space)
    },
    realpath: (path) => {
      calls.push(`realpath ${path}`)
      return Promise.resolve(letters[path[0] as string] as string)
    },
  }
  return { probe, calls, maxHanging: () => maxHanging }
}

describe('listDrives — 가짜 probe', () => {
  it('있는 글자만, 글자 차례로. local · network · alias 를 가립니다', async () => {
    const fake = fakeProbe({ C: 'C:\\', D: 'd:\\', N: '\\\\loan-nas.example\\share', S: 'C:\\work\\loan-api', X: 'X:' })
    const drives = await createDriveLister()({ sandbox: null, platform: 'win32', probe: fake.probe })
    expect(drives).toEqual([
      { id: 'drv_c', label: 'C:', path: 'C:\\', kind: 'local', target: null, freeBytes: 10 * GB, totalBytes: 100 * GB },
      { id: 'drv_d', label: 'D:', path: 'D:\\', kind: 'local', target: null, freeBytes: 10 * GB, totalBytes: 100 * GB },
      { id: 'drv_n', label: 'N:', path: 'N:\\', kind: 'network', target: null, freeBytes: 10 * GB, totalBytes: 100 * GB },
      // 다른 폴더로 풀리는 글자(subst)는 별명입니다 — 풀린 경로를 적습니다.
      { id: 'drv_s', label: 'S:', path: 'S:\\', kind: 'alias', target: 'C:\\work\\loan-api', freeBytes: 10 * GB, totalBytes: 100 * GB },
      { id: 'drv_x', label: 'X:', path: 'X:\\', kind: 'local', target: null, freeBytes: 10 * GB, totalBytes: 100 * GB },
    ])
    // A: · B: 는 보지 않고, C~Z 를 하나씩 차례로 봅니다.
    const asked = fake.calls.filter((call) => call.startsWith('statfs')).map((call) => call.slice(7, 8))
    expect(asked).toEqual('CDEFGHIJKLMNOPQRSTUVWXYZ'.split(''))
  })

  it('제때 답하지 않는 글자: 한도 안에 돌아오고, 다음 부름이 그 글자를 다시 부르지 않고, 걸린 부름은 한 번에 하나뿐입니다', async () => {
    const fake = fakeProbe({ C: 'C:\\', E: null, F: null, G: null, H: 'H:\\' }, 30)
    const lister = createDriveLister()
    const started = Date.now()
    const drives = await lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 1_000 })
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(drives.map((drive) => drive.id)).toEqual(['drv_c', 'drv_h'])
    // 끝내 돌아오지 않은 부름은 글자마다 하나씩, 모두 셋입니다(같은 글자를 두 번 걸지 않았습니다).
    expect(fake.maxHanging()).toBe(3)
    const before = fake.calls.length
    // 30초가 지나 기억이 낡은 뒤의 부름: 답하지 않은 글자 셋은 다시 부르지 않습니다(앞선 부름이 아직 돌아오지 않았고, 5분 쉬는 중).
    const again = await lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 1_000 + DRIVES_CACHE_MS + 1 })
    expect(again.map((drive) => drive.id)).toEqual(['drv_c', 'drv_h'])
    const asked = fake.calls.slice(before).filter((call) => call.startsWith('statfs')).map((call) => call.slice(7, 8))
    expect(asked).not.toContain('E')
    expect(asked).not.toContain('F')
    expect(asked).not.toContain('G')
    expect(asked).toContain('C')
    expect(DRIVE_COOLDOWN_MS).toBe(5 * 60_000)
  })

  it('답하지 않는 글자를 기다리는 동안 다른 글자의 부름을 겹쳐 걸지 않습니다', async () => {
    let active = 0
    let maxActive = 0
    const probe: DriveProbe = {
      timeoutMs: 20,
      statfs: async (path) => {
        active += 1
        maxActive = Math.max(maxActive, active)
        try {
          if (path.startsWith('E')) await sleep(15)
          else if (!path.startsWith('C')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
          return space
        } finally {
          active -= 1
        }
      },
      realpath: async (path) => path,
    }
    const drives = await createDriveLister()({ sandbox: null, platform: 'win32', probe })
    expect(drives.map((drive) => drive.id)).toEqual(['drv_c', 'drv_e'])
    expect(maxActive).toBe(1)
  })

  it('늦게라도 멀쩡히 답한 글자는 쉬는 시간이 풀려 다음 부름에 다시 나옵니다. 끝내 실패한 글자는 그대로 쉽니다', async () => {
    // D: 는 깨어나는 데 60ms 걸리는 디스크(한도 20ms 를 넘김), E: 는 늦게 실패하는 글자입니다.
    const asked: string[] = []
    const probe: DriveProbe = {
      timeoutMs: 20,
      statfs: async (path) => {
        asked.push(path.slice(0, 1))
        if (path.startsWith('C')) return space
        if (path.startsWith('D')) {
          await sleep(60)
          return space
        }
        if (path.startsWith('E')) {
          await sleep(60)
          throw Object.assign(new Error('EIO'), { code: 'EIO' })
        }
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      },
      realpath: async (path) => path,
    }
    const lister = createDriveLister()
    const first = await lister({ sandbox: null, platform: 'win32', probe, nowMs: 1_000 })
    expect(first.map((drive) => drive.id)).toEqual(['drv_c'])
    // 늦은 답이 돌아올 때까지 기다립니다.
    await sleep(150)
    asked.length = 0
    // 30초 안의 부름인데도 기억해 둔 목록(D: 가 빠진 것)을 쓰지 않고 다시 잽니다. 이번에는 D: 가 깨어 있어 제때 답합니다.
    probe.statfs = async (path) => {
      asked.push(path.slice(0, 1))
      if (path.startsWith('C') || path.startsWith('D')) return space
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    }
    const second = await lister({ sandbox: null, platform: 'win32', probe, nowMs: 2_000 })
    expect(second.map((drive) => drive.id)).toEqual(['drv_c', 'drv_d'])
    expect(asked).toContain('D')
    // 늦게 실패한 글자는 5분 쉬는 그대로입니다.
    expect(asked).not.toContain('E')
  })

  it('겹친 두 부름은 probe 를 한 번만 부르고, 30초 안의 부름은 기억해 둔 값을 냅니다', async () => {
    const fake = fakeProbe({ C: 'C:\\' })
    const lister = createDriveLister()
    const [one, two] = await Promise.all([lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 5 }), lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 5 })])
    expect(one).toBe(two)
    expect(fake.calls.filter((call) => call === 'statfs C:\\')).toHaveLength(1)
    await lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 5 + DRIVES_CACHE_MS - 1 })
    expect(fake.calls.filter((call) => call === 'statfs C:\\')).toHaveLength(1)
    // fresh 는 기억을 쓰지 않고 한 번 잽니다.
    await lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 6, fresh: true })
    expect(fake.calls.filter((call) => call === 'statfs C:\\')).toHaveLength(2)
  })

  it('cachedOnly 는 재지 않습니다(기억이 없으면 빈 목록, 있으면 낡았어도 그 값)', async () => {
    const fake = fakeProbe({ C: 'C:\\' })
    const lister = createDriveLister()
    expect(await lister({ sandbox: null, platform: 'win32', probe: fake.probe, cachedOnly: true })).toEqual([])
    expect(fake.calls).toEqual([])
    await lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 0 })
    const count = fake.calls.length
    expect((await lister({ sandbox: null, platform: 'win32', probe: fake.probe, nowMs: 10 * DRIVES_CACHE_MS, cachedOnly: true })).map((drive) => drive.id)).toEqual(['drv_c'])
    expect(fake.calls).toHaveLength(count)
  })

  it('win32 가 아니면 빈 목록, 시험 러너 안에서 울타리도 가짜 probe 도 없으면 빈 목록입니다', async () => {
    const fake = fakeProbe({ C: 'C:\\' })
    expect(await createDriveLister()({ sandbox: null, platform: 'linux', probe: fake.probe })).toEqual([])
    expect(await createDriveLister()({ sandbox: null, platform: 'darwin', probe: fake.probe })).toEqual([])
    expect(fake.calls).toEqual([])
    // 이 시험은 vitest 안에서 돕니다(process.env.VITEST). 실제 드라이브를 부르지 않고 빈 목록을 냅니다.
    expect(process.env.VITEST).toBeDefined()
    expect(await createDriveLister()({ sandbox: null, platform: 'win32' })).toEqual([])
    expect(await createDriveLister()({ sandbox: null, platform: 'win32', env: { VITEST: 'true' } })).toEqual([])
  })
})

describe('listDrives — 시험용 울타리', () => {
  let box: TempDir
  beforeAll(() => {
    box = createTempDir('ragdb-drives-')
    for (const name of ['drive-e', 'Drive-F2', 'netdrive-z', 'drive-box', 'drive-root', 'netdrive-box', 'netdrive-root', 'drive-', 'drive-e-x', 'mydrive-q', 'Documents']) mkdirSync(join(box.path, name), { recursive: true })
    // 폴더가 아닌 것은 드라이브가 아닙니다.
    writeFileSync(join(box.path, 'drive-g'), '')
  })
  afterAll(() => box.cleanup())

  it('울타리 뿌리가 drv_box, drive-* 는 local, netdrive-* 는 network. 예약 이름 · 꼴이 다른 이름 · 파일은 아닙니다', async () => {
    // 가짜 probe 를 주어도 울타리가 있으면 부르지 않습니다(실제 드라이브는 하나도 내지 않습니다).
    const fake = fakeProbe({ C: 'C:\\' })
    const drives = await createDriveLister()({ sandbox: box.path, platform: 'win32', probe: fake.probe })
    expect(fake.calls).toEqual([])
    expect(drives.map((drive) => [drive.id, drive.label, drive.kind, drive.path, drive.target])).toEqual([
      ['drv_box', parse(box.path).base, 'local', box.path, null],
      ['drv_e', 'E:', 'local', join(box.path, 'drive-e'), null],
      ['drv_f2', 'F2:', 'local', join(box.path, 'Drive-F2'), null],
      ['drv_z', 'Z:', 'network', join(box.path, 'netdrive-z'), null],
    ])
    expect(drives[0]?.totalBytes).toBeGreaterThan(0)
    // 운영체제와 상관없이 같습니다.
    expect((await createDriveLister()({ sandbox: box.path, platform: 'linux' })).map((drive) => drive.id)).toEqual(['drv_box', 'drv_e', 'drv_f2', 'drv_z'])
    for (const [name, want] of [['drive-e', true], ['netdrive-z', true], ['Drive-F2', true], ['drive-box', false], ['drive-root', false], ['netdrive-box', false], ['netdrive-root', false], ['drive-', false], ['drive-e-x', false], ['mydrive-q', false], ['Documents', false]] as const) {
      expect([name, isSandboxDriveDirName(name)]).toEqual([name, want])
    }
  })

  it('울타리 값이 없는 폴더 · 폴더가 아닌 것 · 드라이브 뿌리면 빈 목록입니다(실제 드라이브로 넘어가지 않습니다)', async () => {
    const fake = fakeProbe({ C: 'C:\\' })
    expect(await createDriveLister()({ sandbox: join(box.path, 'no', 'such'), platform: 'win32', probe: fake.probe })).toEqual([])
    expect(await createDriveLister()({ sandbox: join(box.path, 'drive-g'), platform: 'win32', probe: fake.probe })).toEqual([])
    expect(await createDriveLister()({ sandbox: parse(box.path).root, platform: 'win32', probe: fake.probe })).toEqual([])
    expect(fake.calls).toEqual([])
  })
})
