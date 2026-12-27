/** 파일 기록 명령의 경로 인자와 출력 풀이(저장소를 실제로 읽는 시험은 apps/server 의 repos-formats.test.ts) */
import { describe, expect, it } from 'vitest'
import { FILE_LOG_COMMAND, fileLogPathArg, parseFileLog } from './git.ts'

describe('파일의 최근 커밋', () => {
  it('명령은 정해진 읽기 명령이고, 경로는 저장소 안의 상대 경로만 글자 그대로(:(literal)) 붙습니다', () => {
    expect(FILE_LOG_COMMAND[0]).toBe('log')
    expect(FILE_LOG_COMMAND.some((arg) => /^--(exec|output|ext-diff|textconv)/.test(arg) || arg === '-p')).toBe(false)
    expect(fileLogPathArg('docs/반납 절차.md')).toBe(':(literal)docs/반납 절차.md')
    expect(fileLogPathArg('--output=x')).toBe(':(literal)--output=x')
    for (const bad of ['', '../밖.md', 'a/../../b', '/etc/passwd', 'C:/x', 'a\\b', 'a//b', 'a\nb', './a']) expect(fileLogPathArg(bad), bad).toBeNull()
  })

  it('출력을 커밋 목록으로 풉니다(모양이 다른 줄은 버립니다)', () => {
    const hash = 'a'.repeat(40)
    const out = Buffer.from(`${hash}\0${1767571200}\0도서관 시험\0첫 커밋\x1e\n엉뚱한 줄\x1e\n${'b'.repeat(40)}\0x\0\0\x1e\n`, 'utf8')
    expect(parseFileLog(out)).toEqual([
      { hash, at: 1767571200000, author: '도서관 시험', subject: '첫 커밋' },
      { hash: 'b'.repeat(40), at: 0, author: '', subject: '' },
    ])
  })
})
