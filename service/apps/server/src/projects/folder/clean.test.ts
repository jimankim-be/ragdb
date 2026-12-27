import { describe, expect, it } from 'vitest'
import { isTalk, maskText, publicRemote } from './clean.ts'

const ROOTS = ['D:/work', 'D:/work/사내 자료/대출', 'C:/Users/hong', 'D:/', '/home/hong']
const P = '(이 PC의 경로)'
const masked = (text: string, roots: readonly string[] = ROOTS): string => {
  const first = maskText(text, roots)
  // 두 번 돌리면 같은 글이고 센 수가 0 입니다.
  expect(maskText(first.text, roots)).toEqual({ text: first.text, paths: 0, logins: 0 })
  expect(first.text.split('\n')).toHaveLength(text.split('\n').length)
  expect(first.text === text).toBe(first.paths + first.logins === 0)
  return first.text
}

describe('maskText', () => {
  it('뿌리만 가리고 뒤의 길은 남깁니다(구분자와 대소문자를 가리지 않음)', () => {
    expect(masked('D:\\work\\loan-api\\a.ts')).toBe(`${P}\\loan-api\\a.ts`)
    expect(masked('d:/WORK/loan-api')).toBe(`${P}/loan-api`)
    expect(masked('"D:\\\\work\\\\loan-api"')).toBe(`"${P}\\\\loan-api"`)
    expect(masked('D:/work/사내 자료/대출/안내.md')).toBe(`${P}/안내.md`)
    expect(masked('D:/work/사내 자료/대출/안내.md'.normalize('NFD'))).toBe(`${P}/${'안내.md'.normalize('NFD')}`)
    expect(masked('자리는 D:/work.\n다음 줄')).toBe(`자리는 ${P}.\n다음 줄`)
    expect(masked('cd /home/hong/loan && ls')).toBe(`cd ${P}/loan && ls`)
  })

  it('뿌리와 앞만 같은 이름은 잘못 자르지 않습니다', () => {
    // 뿌리로는 맞지 않고, 드라이브 규칙이 첫 조각까지 통째로 가립니다.
    expect(masked('D:/workshop/a')).toBe(`${P}/a`)
    expect(masked('/home/hongkong/a')).toBe('/home/hongkong/a')
  })

  it('모르는 드라이브의 경로와 사용자 이름도 가립니다', () => {
    expect(masked('E:\\temp\\a')).toBe(`${P}\\a`)
    expect(masked('file:///E:/temp/a')).toBe(`file:///${P}/a`)
    expect(masked('C:\\Users\\Kim Loan\\Documents')).toBe(`${P}\\Documents`)
    expect(masked('`C:\\Users\\Kim Loan`')).toBe(`\`${P}\``)
    expect(masked('C:\\Users\\kim 폴더를 엽니다.')).toBe(`${P} 폴더를 엽니다.`)
    expect(masked('/c/Users/kim/a · /mnt/c/Users/kim/b')).toBe(`${P}/a · ${P}/b`)
    expect(masked('- D:/work/a\n- E:/b/c, F:\\d')).toBe(`- ${P}/a\n- ${P}/c, ${P}`)
  })

  it('Git Bash · WSL · Cygwin 꼴과 주소로 바꾼 꼴로 적힌 이 PC의 자리도 가립니다', () => {
    expect(masked('cd /d/work/loan-api && ls /mnt/d/work/loan-api/src')).toBe(`cd ${P}/loan-api && ls ${P}/loan-api/src`)
    expect(masked('/cygdrive/c/Users/hong/a · /cygdrive/c/Users/kim/b')).toBe(`${P}/a · ${P}/b`)
    expect(masked('/D/work/사내 자료/대출/안내.md')).toBe(`${P}/안내.md`)
    expect(masked('file:///d%3A/work/a · file:///e%3a/temp/a')).toBe(`file:///${P}/a · file:///${P}/a`)
    for (const text of ['/d/workshop/a', '/mnt/d/other', '/e/work', 'https://web.library.example/d/work', 'src/d/work']) expect(masked(text)).toBe(text)
  })

  it('이 PC의 것이 아닌 글은 그대로 둡니다', () => {
    for (const text of [
      '/users/:id', 'GET /users/42/loans', 'src/home/page.ts', '/home/other/a', 'ssh://git@git.library.example/g/r.git', 'git@git.library.example:g/r.git',
      'https://host.example:8080/a', 'http://localhost:4873/@scope/pkg', 'http://[::1]:3000/@vite/client', 'C:\\Program Files\\Git', 'C:/Program Files (x86)/a', 'C:\\Windows\\System32', 'C:\\ProgramData\\a',
      'https://docs.library.example/a', '비율은 3:4/5', '드라이브 D:/ 자체', 'hong@library.example', 'https://web.library.example/c/Users/kim',
    ]) expect(masked(text)).toBe(text)
  })

  it('주소 안의 로그인 정보를 가립니다', () => {
    expect(masked('postgres://loan:EXAMPLE@db.library.example/loan')).toBe('postgres://(가림)@db.library.example/loan')
    expect(masked('https://EXAMPLETOKEN@git.library.example/g/r')).toBe('https://(가림)@git.library.example/g/r')
    expect(masked('https://loan:EX/AM/PLE@git.library.example/g')).toBe('https://(가림)@git.library.example/g')
    expect(masked('https://loan:EX/A@M@PLE@git.library.example/g')).toBe('https://(가림)@git.library.example/g')
    expect(masked('redis://:EXAMPLE@cache.library.example:6379')).toBe('redis://(가림)@cache.library.example:6379')
    expect(masked('"https:\\/\\/loan:EXAMPLE@git.library.example\\/g"')).toBe('"https:\\/\\/(가림)@git.library.example\\/g"')
    expect(maskText('ftp://u:p@h ssh://u:p@h D:/work E:/x', ROOTS)).toMatchObject({ logins: 2, paths: 2 })
  })

  it('이상한 글에서도 두 번째에 센 수가 0 이고, 긴 한 줄에서 멈추지 않습니다', () => {
    for (const text of ['D:/D:/work/x', 'D:/work/D:/work', 'x://D:/a@b', 'https://(가림)@x:y/z@w', 'C:/Users/C:/Users/a', 'https://a:b?u=https://c:d@h/', 'https://u:p@https://u:p@h', 'D:/(공유)/a', 'https://a@h:b/c@d']) masked(text)
    const pieces = ['D:/', 'work', 'C:\\', 'Users', '\\', '/', ' ', '@', '://', ':', 'git', 'a', '(가림)', P, '"', '1', '\n', 's']
    let seed = 7
    for (let round = 0; round < 5000; round += 1) {
      let text = ''
      for (let at = 0; at < 12; at += 1) {
        seed = (seed * 48271) % 2147483647
        text += pieces[seed % pieces.length] as string
      }
      masked(text)
    }
    const started = performance.now()
    for (const unit of ['a', 'D:/', 'https://a:b/', 'C:\\Users\\a ', '://', 'https://x.example/y ']) maskText(unit.repeat(Math.ceil(1_000_000 / unit.length)), ROOTS)
    expect(performance.now() - started).toBeLessThan(20_000)
  })
})

describe('publicRemote', () => {
  it('로그인 정보와 물음표 뒤를 뗍니다', () => {
    expect(publicRemote('https://loan:EXAMPLE@git.library.example/g/r.git?token=EXAMPLE#x')).toBe('https://git.library.example/g/r.git')
    expect(publicRemote('git@git.library.example:g/r.git')).toBe('git@git.library.example:g/r.git')
    expect(publicRemote('git@git.library.example:g/r.git?token=EXAMPLE')).toBe('git@git.library.example:g/r.git')
    expect(publicRemote('loan@git.library.example:g/r.git')).toBe('git.library.example:g/r.git')
    expect(publicRemote('ssh://git@git.library.example/g/r.git')).toBe('ssh://git@git.library.example/g/r.git')
    expect(publicRemote('ssh://loan:EXAMPLE@git.library.example:2222/g/r.git')).toBe('ssh://git.library.example:2222/g/r.git')
  })

  it('다 떼었는지 알 수 없거나 이 PC의 길이면 적지 않습니다', () => {
    for (const url of [
      'https://user:1234/ab@git.library.example/g/r.git', 'https://tok/en@git.library.example/g/r.git', 'https://user:EXAMPLE/ab@git.library.example/g/r.git',
      'file:///D:/x/y', 'D:/x/y', 'D:\\x\\y', '/srv/git/r.git', '../r.git', '', 'https://git.library.example/r.git', 'ftp://git.library.example/g/r.git', 'nas:D:/work/r.git', 'git@h:g/r|x.git',
    ]) expect([url, publicRemote(url)]).toEqual([url, null])
  })

  it('돌려준 주소는 마지막 그물에 걸리지 않습니다', () => {
    for (const url of ['https://a:EXAMPLE@h.example:8443/g/r.git', 'ssh://git@h.example/g/r.git', 'git@h.example:g/r.git']) {
      expect(maskText(`| ${publicRemote(url) as string} |`, ROOTS)).toMatchObject({ paths: 0, logins: 0 })
    }
  })
})

describe('isTalk', () => {
  it('이름 · 폴더 · 제목 가운데 하나라도 맞으면 참입니다', () => {
    for (const part of ['주간 회의록.md', '회의', '고객 통화 정리', '회의실 회의', 'meeting-notes.md', 'weekly_meeting_notes.md', 'Call log', '회의록'.normalize('NFD')]) expect([part, isTalk('안내.md', part)]).toEqual([part, true])
    for (const part of ['회의실 예약.md', '연체료 안내', 'interviewer.ts', 'callback.md', '']) expect([part, isTalk(part)]).toEqual([part, false])
  })
})
