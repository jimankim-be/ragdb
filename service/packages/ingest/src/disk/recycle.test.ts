/**
 * 디스크 정리 — 휴지통 모듈(recycle.ts)의 꼴을 봅니다. 이 시험은 다른 프로그램을 띄우지 않고, 휴지통에 아무것도 보내지 않습니다.
 * (시험 러너 안에서는 모듈 자신이 띄우지 않습니다 — open() 이 쓸 수 없는 세션을 돌려줍니다.)
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { asciiJson, createRecycleBin, RECYCLE_ARGS, RECYCLE_SCRIPT, RECYCLE_TIMEOUTS, recycleProgram } from './recycle.ts'

describe('recycle — 휴지통 모듈', () => {
  it('스크립트는 끼워 넣기가 없는 상수 글 하나이고, 지키는 것들이 들어 있습니다', () => {
    expect(RECYCLE_SCRIPT.includes('${')).toBe(false)
    expect(RECYCLE_SCRIPT.includes('`')).toBe(false)
    expect(RECYCLE_SCRIPT.includes('\r')).toBe(false)
    // ASCII 뿐입니다(글자 꼴에 기대지 않게).
    expect([...RECYCLE_SCRIPT].every((char) => char.charCodeAt(0) < 0x80)).toBe(true)
    // 지키는 것: 재분석 지점을 따라가지 않고 여는 깃발 · 휴지통에 못 넣으면 지우지 않는 깃발 · 볼륨 뿌리 · 알려진 폴더.
    for (const word of ['0x00180654', '0x80u', 'GetVolumePathNameW', 'KnownFolder']) expect([word, RECYCLE_SCRIPT.includes(word)]).toEqual([word, true])
    // 스크립트 안에 경로 · 다른 명령을 지어 돌리는 것이 없습니다.
    for (const word of ['Invoke-Expression', 'iex ', 'Start-Process', 'Remove-Item', 'Clear-RecycleBin', 'DownloadString', 'Add-Type -Path']) expect([word, RECYCLE_SCRIPT.includes(word)]).toEqual([word, false])
  })

  it('인자는 상수 다섯과 스크립트를 싼 글 하나뿐이고, 명령 줄이 윈도우의 한도 안입니다', () => {
    expect(RECYCLE_ARGS.slice(0, 5)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Sta', '-EncodedCommand'])
    expect(RECYCLE_ARGS).toHaveLength(6)
    expect(Buffer.from(RECYCLE_ARGS[5], 'base64').toString('utf16le')).toBe(RECYCLE_SCRIPT)
    const program = recycleProgram('C:\\Windows')
    expect(program).toEqual({ exe: join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), sys32: join('C:\\Windows', 'System32') })
    expect(((program as { exe: string }).exe + ' ' + RECYCLE_ARGS.join(' ')).length).toBeLessThan(30_000)
  })

  it('실행 파일은 %SystemRoot% 아래의 절대 경로뿐입니다 — 꼴이 다른 SystemRoot 는 쓰지 않습니다', () => {
    for (const bad of [undefined, '', 'Windows', '\\\\server\\share\\Windows', 'C:\\', 'C:\\a\\Windows', '..\\Windows', '/usr/bin']) expect([bad, recycleProgram(bad)]).toEqual([bad, null])
  })

  it('시험 러너 안에서는 띄우지 않습니다: 쓸 수 없는 세션이고 probe · send 가 trash-unavailable 입니다', async () => {
    const session = await createRecycleBin().open()
    expect(session.ok).toBe(false)
    const item = { path: 'X:\\loan-fence\\work\\loan-api\\loan-export.csv', kind: 'file' as const, bytes: 10, mtimeMs: null }
    expect(await session.probe(item)).toEqual({ r: 'trash-unavailable', pre: 0, post: 0 })
    expect(await session.send(item, 1_000)).toEqual({ r: 'trash-unavailable', pre: 0, post: 0 })
    await session.close()
  })

  it('asciiJson: ASCII 가 아닌 글자를 \\uXXXX 로 적고, 풀면 같은 값입니다', () => {
    const value = { op: 'send', path: 'X:\\울타리\\대출규정 (1).txt', bytes: 2000 }
    const text = asciiJson(value)
    expect([...text].every((char) => char.charCodeAt(0) < 0x7f)).toBe(true)
    expect(JSON.parse(text)).toEqual(value)
    expect(text.includes('\n')).toBe(false)
  })

  it('기다리는 시간은 줄마다 정해져 있습니다', () => {
    expect(RECYCLE_TIMEOUTS).toEqual({ hello: 30_000, probe: 30_000, sendFile: 120_000, sendDir: 600_000 })
  })
})
