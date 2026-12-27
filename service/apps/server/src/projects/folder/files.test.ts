import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createFixedClock } from '@ragdb/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hashOf, isEmptyFolder, leftoversOf, mapStateOf, readFolderMarker, stateOf, writeFolder, type FolderIo, type FolderMarker, type NextFile, type NextFolder } from './files.ts'

const clock = createFixedClock(Date.UTC(2026, 11, 20))
const MARKER = '.ragdb-export.json'
const A = 'itm_a'
const B = 'itm_b'
const region = (line: string): string => `<!-- ragdb:map 시작 — 더할 말은 구역 밖에 -->\n# 지도\n${line}\n<!-- ragdb:map 끝 -->`

let base: string
let dir: string
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'ragdb-folder-'))
  dir = join(base, 'loan-guide')
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const at = (rel: string): string => join(dir, rel)
const put = (rel: string, text: string | Buffer): void => {
  mkdirSync(dirname(at(rel)), { recursive: true })
  writeFileSync(at(rel), text)
}
const get = (rel: string): string => readFileSync(at(rel), 'utf8')

/** 받을 것 한 벌. n 이 바뀌면 모든 글이 바뀝니다 */
const bundle = (n: number, more: Record<string, NextFile> = {}): Record<string, NextFile> => ({
  'CLAUDE.md': { text: `${region(`판 ${n}`)}\n` },
  'AGENTS.md': { text: '지도는 `CLAUDE.md`에 있습니다.\n' },
  '.gitignore': { text: `# ${n}\n/.ragdb-*\n` },
  'guide/index.md': { text: `# 목록 ${n}\n` },
  'guide/design/안내.md': { text: `안내 ${n}\n둘째 줄\n`, item: A },
  'guide/links/design/안내.md': { text: `이음 ${n}\n`, item: A, rev: `rev_${n}`, code: [`itm_code${n}`] },
  ...more,
})
const nextOf = (files: Record<string, NextFile>, more: Partial<NextFolder> = {}): NextFolder => ({ owner: 'prj_loan', files: new Map(Object.entries(files)), picked: [], ignored: [], stay: new Set(), held: new Set(), ...more })
const receive = (files: Record<string, NextFile>, more: Partial<NextFolder> = {}, io?: FolderIo) => writeFolder(dir, existsSync(dir) ? readFolderMarker(dir) : null, nextOf(files, more), clock, io)
const without = (files: Record<string, NextFile>, ...rels: string[]): Record<string, NextFile> => Object.fromEntries(Object.entries(files).filter(([rel]) => !rels.includes(rel)))
const DOC = 'guide/design/안내.md'
const LINK = 'guide/links/design/안내.md'

const realIo = (over: Partial<FolderIo> = {}): FolderIo => ({ rename: renameSync, unlink: unlinkSync, sleep: async () => undefined, ...over })
const busy = (code = 'EBUSY'): Error => Object.assign(new Error(code), { code })
const temps = (): string[] => readdirSync(dir).filter((name) => name.startsWith('.ragdb-tmp-'))
/** 다 받은 상태: 글이 n 의 것이고 임시 파일이 없고 표지가 온전함 */
const expectDone = (n: number): void => {
  for (const [rel, file] of Object.entries(bundle(n))) expect([rel, get(rel)]).toEqual([rel, file.text])
  expect(temps()).toEqual([])
  const marker = readFolderMarker(dir) as FolderMarker
  expect(marker.state).toBe('done')
  for (const [rel, file] of Object.entries(bundle(n))) expect([rel, marker.files[rel]?.hash]).toEqual([rel, [hashOf(rel === 'CLAUDE.md' ? region(`판 ${n}`) : file.text)]])
}

describe('쓰기와 다시 받기', () => {
  it('새로 쓰고, 그대로면 쓰지 않고, 바뀐 것만 씁니다', async () => {
    expect(await receive(bundle(1))).toEqual({ written: 6, same: 0, removed: 0, map: 'ours', kept: [] })
    expectDone(1)
    expect(await receive(bundle(1))).toMatchObject({ written: 0, same: 6 })
    expect(await receive({ ...bundle(1), [DOC]: { text: '바뀜\n', item: A } })).toMatchObject({ written: 1, same: 5 })
    expect(get(DOC)).toBe('바뀜\n')
  })

  it('쓰지 않는 자리의 경로가 오면 아무것도 쓰지 않습니다', async () => {
    await expect(receive(bundle(1, { 'src/a.md': { text: 'x' } }))).rejects.toMatchObject({ kind: 'internal' })
    expect(existsSync(dir)).toBe(false)
  })

  it('사람이 고친 문서는 덮지 않고, 되돌려 놓으면 다시 새로 씁니다', async () => {
    await receive(bundle(1))
    put(DOC, '안내 1\n내가 고침\n')
    expect((await receive(bundle(1))).kept).toEqual([{ path: DOC, why: 'edited', behind: false }])
    expect((await receive(bundle(2))).kept).toEqual([{ path: DOC, why: 'edited', behind: true }])
    // 두 번째에도 새 내용이 있다고 알립니다.
    expect((await receive(bundle(2))).kept).toEqual([{ path: DOC, why: 'edited', behind: true }])
    expect(get(DOC)).toBe('안내 1\n내가 고침\n')
    put(DOC, '안내 1\n둘째 줄\n')
    expect(await receive(bundle(2))).toMatchObject({ written: 1, kept: [] })
    expectDone(2)
  })

  it('줄 끝이 CRLF 로만 바뀐 것과 BOM 이 붙은 것은 고친 것이 아닙니다', async () => {
    await receive(bundle(1))
    put(DOC, '\uFEFF안내 1\r\n둘째 줄\r\n')
    expect(await receive(bundle(1))).toMatchObject({ written: 0, kept: [] })
    expect((await receive(bundle(2))).kept).toEqual([])
    expectDone(2)
  })

  it('줄 끝이 섞인 글을 받아도 다음에 고친 것으로 보지 않습니다', async () => {
    const odd = { ...bundle(1), [DOC]: { text: '\uFEFF\uFEFF가\r\r\n나\r다\r\n', item: A } }
    await receive(odd)
    expect(await receive(odd)).toMatchObject({ written: 0, kept: [] })
    expect((await receive(bundle(2))).kept).toEqual([])
  })

  it('전부터 있던 파일은 덮지 않고 표지에도 적지 않습니다', async () => {
    put('repos.md', '내 글\n')
    mkdirSync(at('AGENTS.md'))
    const { kept } = await receive(bundle(1, { 'repos.md': { text: '우리 글\n' } }))
    expect(kept.map((one) => [one.path, one.why]).sort()).toEqual([['AGENTS.md', 'foreign'], ['repos.md', 'foreign']])
    expect(get('repos.md')).toBe('내 글\n')
    expect(Object.keys(readFolderMarker(dir)?.files ?? {})).not.toContain('repos.md')
  })

  it('사람이 지운 우리 파일은 다시 생깁니다', async () => {
    await receive(bundle(1))
    unlinkSync(at(DOC))
    expect(await receive(bundle(1))).toMatchObject({ written: 1 })
    expectDone(1)
  })
})

describe('많거나 긴 글', () => {
  it('파일이 많아도 쓰기 앞의 판정에서 다른 일에 차례를 내줍니다', async () => {
    const many = Object.fromEntries(Array.from({ length: 200 }, (_, n) => [`guide/etc/문서 ${n}.md`, { text: `글 ${n}\n`, item: `itm_${n}` }]))
    await receive(many)
    let beats = 0
    let going = true
    const beat = (): void => {
      beats += 1
      if (going) setImmediate(beat)
    }
    setImmediate(beat)
    let first: number | null = null
    await receive(many, {}, realIo({ rename: (from, to) => { first ??= beats; renameSync(from, to) } }))
    expect(first).toBeGreaterThan(3)
    beats = 0
    await leftoversOf(dir, readFolderMarker(dir), { paths: [], stay: new Set(), held: new Set() })
    going = false
    expect(beats).toBeGreaterThan(3)
  })

  it('CR 만 이어진 글에서 멈추지 않습니다', () => {
    const started = performance.now()
    hashOf(`${'\r'.repeat(200_000)}x`)
    expect(performance.now() - started).toBeLessThan(2_000)
    expect(hashOf('가\r\r\n나\r다\r\n')).toBe(hashOf('가\n나\r다\n'))
  })
})

describe('CLAUDE.md', () => {
  it('구역 밖에 더한 줄은 남고 구역만 바뀝니다', async () => {
    await receive(bundle(1))
    put('CLAUDE.md', `내 머리말\n\n${region('판 1')}\n\n내 꼬리말\n`)
    expect((await receive(bundle(2))).map).toBe('ours')
    expect(get('CLAUDE.md')).toBe(`내 머리말\n\n${region('판 2')}\n\n내 꼬리말\n`)
  })

  it('CP949 줄이 섞여 있어도 구역 밖이 바이트까지 같고, 줄 끝은 옛 구역을 따릅니다', async () => {
    await receive(bundle(1))
    // '가나다' 의 CP949 바이트. UTF-8 로는 풀리지 않습니다.
    const cp949 = Buffer.from([0xb0, 0xa1, 0xb3, 0xaa, 0xb4, 0xd9, 0x0d, 0x0a])
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(cp949)).toThrow()
    const head = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), cp949])
    const tail = Buffer.concat([Buffer.from('\r\n'), cp949, Buffer.from([0xff, 0xfe, 0x00])])
    put('CLAUDE.md', Buffer.concat([head, Buffer.from(region('판 1').replace(/\n/g, '\r\n')), tail]))
    expect(await receive(bundle(2))).toMatchObject({ map: 'ours', kept: [] })
    expect(readFileSync(at('CLAUDE.md')).equals(Buffer.concat([head, Buffer.from(region('판 2').replace(/\n/g, '\r\n')), tail]))).toBe(true)
  })

  it('구역 안을 고쳤거나 구역이 UTF-8 이 아니면 덮지 않습니다', async () => {
    await receive(bundle(1))
    put('CLAUDE.md', region('내가 고침'))
    expect(await receive(bundle(2))).toMatchObject({ map: 'edited', kept: [{ path: 'CLAUDE.md', why: 'edited', behind: true }] })
    expect(get('CLAUDE.md')).toBe(region('내가 고침'))
    const broken = Buffer.from(region('판 1'))
    broken[broken.indexOf('판')] = 0xff
    put('CLAUDE.md', broken)
    expect((await receive(bundle(2))).map).toBe('edited')
    expect(readFileSync(at('CLAUDE.md')).equals(broken)).toBe(true)
  })

  it('전부터 있던 파일은 그대로 두고 AGENTS.md 도 쓰지 않습니다. 준 글을 붙이면 다음부터 새로 씁니다', async () => {
    const mine = Buffer.from([0x23, 0x20, 0xb0, 0xa1, 0x0a])
    put('CLAUDE.md', mine)
    const first = await receive(bundle(1))
    expect(first.map).toBe('foreign')
    expect(first.kept).toEqual([{ path: 'CLAUDE.md', why: 'foreign', behind: false }])
    expect((await receive(bundle(2))).map).toBe('foreign')
    expect(readFileSync(at('CLAUDE.md')).equals(mine)).toBe(true)
    expect(existsSync(at('AGENTS.md'))).toBe(false)
    expect(mapStateOf(dir, readFolderMarker(dir))).toBe('foreign')
    // 먼저 받은 글을 뒤늦게 붙여도 알아봅니다.
    put('CLAUDE.md', Buffer.concat([mine, Buffer.from(`\n${region('판 1')}\n`)]))
    expect(mapStateOf(dir, readFolderMarker(dir))).toBe('ours')
    expect(await receive(bundle(3))).toMatchObject({ map: 'ours', kept: [] })
    expect(readFileSync(at('CLAUDE.md')).equals(Buffer.concat([mine, Buffer.from(`\n${region('판 3')}\n`)]))).toBe(true)
    expect(existsSync(at('AGENTS.md'))).toBe(true)
  })

  it('구역이 둘이거나 표시가 짝이 맞지 않으면 손대지 않습니다', async () => {
    await receive(bundle(1))
    for (const text of [`${region('판 1')}\n${region('판 1')}`, region('판 1').replace('<!-- ragdb:map 끝 -->', ''), '<!-- ragdb:map 끝 -->\n<!-- ragdb:map 시작 -->', '']) {
      put('CLAUDE.md', text)
      expect((await receive(bundle(2))).map).toBe('foreign')
      expect(get('CLAUDE.md')).toBe(text)
    }
  })
})

describe('사라진 문서', () => {
  const gone = (n: number) => without(bundle(n), DOC, LINK)

  it('그대로면 지우고, 고쳤으면 남겨 다음에도 알립니다', async () => {
    await receive(bundle(1))
    put(DOC, '내가 고침')
    const kept = [{ path: DOC, why: 'gone', behind: false }]
    const files = gone(1)
    expect(await leftoversOf(dir, readFolderMarker(dir), { paths: Object.keys(files), stay: new Set(), held: new Set() })).toEqual({ removes: [LINK], kept })
    expect(existsSync(at(LINK))).toBe(true)
    expect(await receive(files)).toMatchObject({ removed: 1, kept })
    expect(existsSync(at(LINK))).toBe(false)
    expect(await receive(files)).toMatchObject({ removed: 0, kept })
    expect(get(DOC)).toBe('내가 고침')
    // 사람이 지우면 표지의 줄도 빠집니다.
    unlinkSync(at(DOC))
    expect((await receive(files)).kept).toEqual([])
    expect(Object.keys(readFolderMarker(dir)?.files ?? {})).not.toContain(DOC)
  })

  it('글을 잠깐 읽지 못한 문서는 지우지도 다시 쓰지도 않습니다. 격리됐으면 지웁니다', async () => {
    await receive(bundle(1))
    const row = readFolderMarker(dir)?.files[LINK]
    const stay = new Set([DOC, LINK])
    expect(await receive(gone(1), { stay })).toMatchObject({ removed: 0, kept: [] })
    expect(get(DOC)).toBe(bundle(1)[DOC]?.text)
    expect(readFolderMarker(dir)?.files[LINK]).toEqual(row)
    expect(await receive(gone(1), { stay, held: new Set([A]) })).toMatchObject({ removed: 2 })
    expect(existsSync(at(DOC))).toBe(false)
  })

  it('격리된 문서를 고쳤으면 남기고 맨 위에 알립니다', async () => {
    await receive(bundle(1, { 'guide/etc/b.md': { text: 'b', item: B } }))
    put('guide/etc/b.md', '고침')
    put(DOC, '고침')
    const { kept, removed } = await receive(gone(1), { held: new Set([A]) })
    expect(kept.map((one) => one.why)).toEqual(['held', 'gone'])
    expect(kept[0]?.path).toBe(DOC)
    expect(removed).toBe(1)
  })

  it('고친 목록 · 지도 · 이음 파일에 격리된 자료의 이름이 남아 있으면 held 로 알립니다', async () => {
    const naming = (n: number): Record<string, NextFile> => {
      const files = bundle(n)
      return { ...files, 'CLAUDE.md': { ...(files['CLAUDE.md'] as NextFile), code: [A] }, 'guide/index.md': { ...(files['guide/index.md'] as NextFile), code: [A, B] } }
    }
    await receive(naming(1))
    put('guide/index.md', '내가 고침')
    put('CLAUDE.md', region('내가 고침'))
    put(LINK, '내가 고침')
    const kept = async (...held: string[]) => (await receive(bundle(2), { held: new Set(held) })).kept.map((one) => [one.path, one.why, one.behind])
    expect(await kept(B)).toEqual([['guide/index.md', 'held', false], ['CLAUDE.md', 'edited', true], [LINK, 'edited', true]])
    // 고친 채로 두면 다음에도 같습니다.
    expect((await kept(A)).map(([path, why]) => [path, why])).toEqual([['CLAUDE.md', 'held'], ['guide/index.md', 'held'], [LINK, 'held']])
    expect((await kept('itm_code1')).filter(([, why]) => why === 'held')).toEqual([[LINK, 'held', false]])
    expect((await kept()).every(([, why]) => why === 'edited')).toBe(true)
  })

  it('붙이지 않은 지도의 글에 든 이름 때문에 사람의 CLAUDE.md 를 held 로 알리지 않습니다. 붙인 뒤에 고쳤으면 알립니다', async () => {
    put('CLAUDE.md', '내 규칙\n')
    const files = { ...bundle(1), 'CLAUDE.md': { ...(bundle(1)['CLAUDE.md'] as NextFile), code: [A] } }
    await receive(files)
    expect((await receive(files, { held: new Set([A]) })).kept).toEqual([{ path: 'CLAUDE.md', why: 'foreign', behind: false }])
    put('CLAUDE.md', region('붙인 뒤에 고침'))
    expect((await receive(files, { held: new Set([A]) })).kept).toEqual([{ path: 'CLAUDE.md', why: 'held', behind: false }])
  })

  it('이음 파일에 실린 코드가 격리되면 그 파일은 남겨 두지 않습니다', async () => {
    await receive(bundle(1))
    expect(await receive(without(bundle(1), LINK), { stay: new Set([LINK]), held: new Set(['itm_code1']) })).toMatchObject({ removed: 1 })
    expect(existsSync(at(LINK))).toBe(false)
  })

  it('문서가 하나도 남지 않아도 옛 파일을 지웁니다', async () => {
    await receive(bundle(1))
    expect(await receive({}, { held: new Set([A]) })).toMatchObject({ removed: 3, written: 0 })
    expect(existsSync(at('CLAUDE.md'))).toBe(true)
    expect(existsSync(at('.gitignore'))).toBe(true)
  })

  it('지우다가 죽어도 다음에 이어집니다', async () => {
    await receive(bundle(1))
    await expect(receive(gone(2), {}, realIo({ unlink: (path) => { unlinkSync(path); throw new Error('죽음') } }))).rejects.toThrow('죽음')
    expect((await receive(gone(2))).kept).toEqual([])
    expect(existsSync(at(DOC)) || existsSync(at(LINK))).toBe(false)
  })
})

describe('.gitignore 가 뺀 저장소', () => {
  it('사람이 고쳐 덮지 않은 동안에는 전에 뺀 저장소도 표지에 남습니다', async () => {
    const ignored = () => readFolderMarker(dir)?.ignored
    await receive(bundle(1), { ignored: ['loan-api', 'loan-web'] })
    await receive(bundle(2), { ignored: ['loan-api'] })
    expect(ignored()).toEqual(['loan-api'])
    writeFileSync(at('.gitignore'), '/loan-api/\n/tmp/\n')
    await receive(bundle(3), { ignored: ['loan-web'] })
    expect(ignored()).toEqual(['loan-api', 'loan-web'])
  })
})

describe('도중에 죽음', () => {
  /** 이름 바꾸기 n 번째에서 죽습니다. after 면 바꾼 뒤에 죽습니다 */
  const dying = (n: number, after: boolean): FolderIo => {
    let count = 0
    return realIo({
      rename(from, to) {
        count += 1
        if (count === n && !after) throw new Error('죽음')
        renameSync(from, to)
        if (count === n) throw new Error('죽음')
      },
    })
  }
  /** 이름 바꾸기: 표지 · 파일 여섯 · 표지 */
  const STEPS = [1, 2, 3, 4, 5, 6, 7, 8]

  for (const after of [false, true]) {
    it(`첫 받기의 어느 걸음에서 죽어도 다시 받으면 끝납니다(${after ? '바꾼 뒤' : '바꾸기 앞'})`, async () => {
      for (const n of STEPS) {
        dir = join(base, `first-${n}`)
        await expect(receive(bundle(1), {}, dying(n, after))).rejects.toThrow('죽음')
        if (n === 1 && !after) {
          expect(readFolderMarker(dir)).toBeNull()
          expect(temps()).toHaveLength(1)
          expect(isEmptyFolder(dir)).toBe(true)
        } else expect(isEmptyFolder(dir)).toBe(false)
        // 죽은 뒤 글이 또 바뀌었어도 같습니다.
        expect((await receive(bundle(2))).kept).toEqual([])
        expectDone(2)
      }
    })

    it(`글을 바꾸며 두 번 잇달아 죽어도 끝납니다(${after ? '바꾼 뒤' : '바꾸기 앞'})`, async () => {
      // 다시 받을 때는 그대로인 AGENTS.md 를 쓰지 않아 걸음이 하나 적습니다.
      for (const n of STEPS.slice(0, -1)) {
        for (const m of STEPS) {
          dir = join(base, `twice-${n}-${m}`)
          await receive(bundle(1))
          await expect(receive(bundle(2), {}, dying(n, after))).rejects.toThrow('죽음')
          // 두 번째에는 이미 바뀐 파일만큼 이름 바꾸기가 줄 수 있어 끝까지 갈 수도 있습니다.
          await receive(bundle(3), {}, dying(m, after)).catch((error: Error) => expect(error.message).toBe('죽음'))
          expect((await receive(bundle(4))).kept).toEqual([])
          expectDone(4)
        }
      }
    }, 120_000)
  }

  it('쓰던 중의 표지에는 옛 코드 번호가 남고 판은 비어, 낡은 이음 파일을 믿지 않습니다', async () => {
    await receive(bundle(1))
    await expect(receive(bundle(2), {}, dying(2, false))).rejects.toThrow('죽음')
    const marker = readFolderMarker(dir) as FolderMarker
    expect(marker.state).toBe('writing')
    expect(get(LINK)).toBe('이음 1\n')
    expect(marker.files[LINK]).toEqual({ hash: [hashOf('이음 1\n'), hashOf('이음 2\n')], item: A, code: ['itm_code1', 'itm_code2'] })
  })

  it('죽기 전에 사라진 문서는 이미 지워져 있습니다', async () => {
    await receive(bundle(1))
    await expect(receive(without(bundle(2), DOC, LINK), { held: new Set([A]) }, dying(2, false))).rejects.toThrow('죽음')
    expect(existsSync(at(DOC)) || existsSync(at(LINK))).toBe(false)
  })
})

describe('잠긴 파일', () => {
  /** 그 파일로 이름을 바꿀 때만 잠겨 있습니다 */
  const lockedAt = (rel: string, meanwhile: () => void = () => undefined, times = Infinity): FolderIo => {
    let count = 0
    return realIo({
      rename(from, to) {
        if (to === at(rel) && count < times) {
          count += 1
          meanwhile()
          throw busy(count % 2 === 0 ? 'EPERM' : 'EBUSY')
        }
        renameSync(from, to)
      },
    })
  }

  it('잠깐 잠긴 것은 다시 해 봅니다', async () => {
    await receive(bundle(1))
    expect(await receive(bundle(2), {}, lockedAt(DOC, undefined, 3))).toMatchObject({ written: 5, kept: [] })
    expectDone(2)
  })

  it('잠긴 사이 바뀐 파일은 덮지 않습니다', async () => {
    await receive(bundle(1))
    expect((await receive(bundle(2), {}, lockedAt(DOC, () => put(DOC, '편집기가 저장함'), 1))).kept).toEqual([{ path: DOC, why: 'edited', behind: true }])
    expect(get(DOC)).toBe('편집기가 저장함')
    expect(temps()).toEqual([])
  })

  it('잠긴 사이 CLAUDE.md 의 구역 밖에 더한 줄도 남습니다', async () => {
    await receive(bundle(1))
    expect((await receive(bundle(2), {}, lockedAt('CLAUDE.md', () => put('CLAUDE.md', `${region('판 1')}\n방금 더한 줄\n`), 1))).map).toBe('ours')
    expect(get('CLAUDE.md')).toBe(`${region('판 2')}\n방금 더한 줄\n`)
  })

  it('끝내 잠긴 파일은 locked 이고 나머지는 씁니다. 다음에 받으면 이어집니다', async () => {
    await receive(bundle(1))
    expect(await receive(bundle(2), {}, lockedAt(DOC))).toMatchObject({ written: 4, kept: [{ path: DOC, why: 'locked', behind: false }] })
    expect(get(DOC)).toBe(bundle(1)[DOC]?.text)
    expect(readFolderMarker(dir)?.files[DOC]?.hash).toEqual([hashOf(bundle(1)[DOC]?.text as string)])
    expect(temps()).toEqual([])
    await receive(bundle(3))
    expectDone(3)
  })

  it('잠겨서 지우지 못한 파일은 알리고 다음에 지웁니다', async () => {
    await receive(bundle(1))
    const files = without(bundle(1), DOC, LINK)
    expect(await receive(files, { held: new Set([A]) }, realIo({ unlink: () => { throw busy() } }))).toMatchObject({ removed: 0, kept: [{ path: DOC, why: 'locked' }, { path: LINK, why: 'locked' }] })
    expect(await receive(files, { held: new Set([A]) })).toMatchObject({ removed: 2, kept: [] })
  })

  it('지우기를 기다리는 사이 고친 파일은 지우지 않습니다', async () => {
    await receive(bundle(1))
    const io = realIo({ unlink: (path) => { writeFileSync(path, '방금 고침'); throw busy() } })
    expect((await receive(without(bundle(1), DOC), {}, io)).kept).toEqual([{ path: DOC, why: 'gone', behind: false }])
    expect(get(DOC)).toBe('방금 고침')
  })
})

describe('표지와 폴더를 믿지 않음', () => {
  it('읽지 못하는 표지는 없음으로 치지 않습니다', async () => {
    await receive(bundle(1))
    const whole = get(MARKER)
    for (const text of [whole.slice(0, 200), '', 'null', '[]', '{}', whole.replace('"format": 1', '"format": 2'), whole.replace('"kind": "project"', '"kind": "index"')]) {
      put(MARKER, text)
      expect(() => readFolderMarker(dir)).toThrow(expect.objectContaining({ kind: 'conflict' }))
    }
    unlinkSync(at(MARKER))
    mkdirSync(at(MARKER))
    expect(() => readFolderMarker(dir)).toThrow(expect.objectContaining({ kind: 'conflict' }))
  })

  it('표지가 링크면 받지 않고 링크 너머도 그대로입니다', async (context) => {
    await receive(bundle(1))
    const beyond = join(base, '밖.json')
    renameSync(at(MARKER), beyond)
    try {
      symlinkSync(beyond, at(MARKER), 'file')
    } catch {
      context.skip('이 환경에서는 파일 링크를 만들 수 없습니다')
    }
    const text = readFileSync(beyond, 'utf8')
    expect(() => readFolderMarker(dir)).toThrow(expect.objectContaining({ kind: 'conflict' }))
    await expect(writeFolder(dir, null, nextOf(bundle(2)), clock)).rejects.toMatchObject({ kind: 'conflict' })
    expect(readFileSync(beyond, 'utf8')).toBe(text)
  })

  it('표지 자리에 정션이 있어도 받지 않습니다', async () => {
    const beyond = join(base, '너머')
    mkdirSync(beyond)
    mkdirSync(dir)
    symlinkSync(beyond, at(MARKER), 'junction')
    expect(() => readFolderMarker(dir)).toThrow(expect.objectContaining({ kind: 'conflict' }))
    await expect(writeFolder(dir, null, nextOf(bundle(1)), clock)).rejects.toMatchObject({ kind: 'conflict' })
    expect(readdirSync(beyond)).toEqual([])
    expect(existsSync(at('CLAUDE.md'))).toBe(false)
  })

  it('표지에 남의 파일을 적어 넣어도 지우거나 덮지 않습니다', async () => {
    await receive(bundle(1))
    writeFileSync(join(base, '밖.txt'), '밖')
    put('loan-api/README.md', '저장소')
    put('guide/내 글.md', '내 글')
    const marker = JSON.parse(get(MARKER)) as FolderMarker
    for (const [rel, text] of [['../밖.txt', '밖'], ['guide/../../밖.txt', '밖'], ['loan-api/README.md', '저장소'], ['guide/내 글.md', '내 글']] as const) marker.files[rel] = { hash: [hashOf(text)] }
    put(MARKER, JSON.stringify(marker))
    expect(Object.keys(readFolderMarker(dir)?.files ?? {}).sort()).toEqual(Object.keys(bundle(1)).sort())
    // 거르지 않은 표지를 바로 넘겨도 같습니다.
    expect(await writeFolder(dir, marker, nextOf(bundle(2)), clock)).toMatchObject({ removed: 0, written: 5 })
    expect(readFileSync(join(base, '밖.txt'), 'utf8')).toBe('밖')
    expect(get('loan-api/README.md')).toBe('저장소')
    expect(get('guide/내 글.md')).toBe('내 글')
  })

  it('guide 가 정션이면 받지 않고 너머에 아무것도 쓰거나 지우지 않습니다', async (context) => {
    await receive(bundle(1))
    const beyond = join(base, '너머')
    renameSync(at('guide'), beyond)
    try {
      symlinkSync(beyond, at('guide'), 'junction')
    } catch {
      context.skip('이 환경에서는 정션을 만들 수 없습니다')
    }
    const marker = get(MARKER)
    const list = readdirSync(beyond, { recursive: true })
    await expect(receive(bundle(2))).rejects.toMatchObject({ kind: 'conflict' })
    await expect(receive({}, { held: new Set([A]) })).rejects.toMatchObject({ kind: 'conflict' })
    expect(stateOf(dir, DOC, [hashOf(bundle(1)[DOC]?.text as string)], null).kind).toBe('foreign')
    expect(readdirSync(beyond, { recursive: true })).toEqual(list)
    expect(readFileSync(join(beyond, 'design/안내.md'), 'utf8')).toBe(bundle(1)[DOC]?.text)
    expect(get(MARKER)).toBe(marker)
  })

  it('하위 폴더가 git 저장소가 되었거나 파일이면 받지 않습니다', async () => {
    await receive(bundle(1))
    put('guide/design/.git', 'gitdir: x')
    await expect(receive(bundle(2))).rejects.toMatchObject({ kind: 'conflict' })
    expect(get(DOC)).toBe(bundle(1)[DOC]?.text)
    unlinkSync(at('guide/design/.git'))
    put('guide/api', '파일')
    await expect(receive(bundle(2, { 'guide/api/a.md': { text: 'a', item: B } }))).rejects.toMatchObject({ kind: 'conflict' })
    expect(get('guide/api')).toBe('파일')
  })

  it('이름만 비슷한 파일은 임시 파일로 보지 않습니다', async () => {
    for (const name of ['.ragdb-tmp-0123456789ab.txt', '.ragdb-tmp-XYZ']) put(name, '내 것')
    expect(isEmptyFolder(dir)).toBe(false)
    put('.ragdb-tmp-0123456789ab', '남은 것')
    await receive(bundle(1))
    expect(temps().sort()).toEqual(['.ragdb-tmp-0123456789ab.txt', '.ragdb-tmp-XYZ'])
  })
})
