/** 글에서 첫 제목과 절 수 */
import { describe, expect, it } from 'vitest'
import { sectionsOf, titleOf } from './look.ts'

const of = (extension: string, text: string) => [titleOf(extension, text), sectionsOf(extension, text)]

describe('첫 제목과 절 수', () => {
  it.each<[string, string, string, string | null, number | null]>([
    ['맨 앞의 가장 큰 제목은 절로 세지 않습니다', 'md', '# 대출 연장\n\n글\n\n## 규칙\n\n## 예외 ##\n', '대출 연장', 2],
    ['가장 큰 제목이 여럿이면 모두 절입니다', 'md', '# 대출\n\n# 반납\n', '대출', 2],
    ['머리말과 코드 울타리의 안은 제목이 아닙니다', 'md', '---\ntitle: 대출\n# 주석\n---\n```sh\n# 설치\n```\n## 연장\n', '연장', 1],
    ['꾸밈과 링크를 걷습니다', 'md', '# ![배지](https://loan-api.example/b.svg) **[대출](https://loan-api.example)** `API`\n', '대출 API', 0],
    ['그림뿐인 제목은 건너뜁니다', 'md', '# ![로고](logo.png)\n\n## 대출 안내\n', '대출 안내', 1],
    ['밑줄로 적은 제목', 'markdown', '대출 규칙\n===\n\n연장\n---\n', '대출 규칙', 1],
    ['목록과 표의 줄은 제목이 아닙니다', 'md', '- 대출\n---\n\n| a |\n---\n', null, 0],
    ['HTML 로 적은 제목과 주석', 'md', '<!--\n# 숨긴 것\n-->\n<h1 align="center">대출 <b>API</b></h1>\n', '대출 API', 0],
    ['우물 정 뒤에 빈칸이 없으면 제목이 아닙니다', 'md', '#대출\n', null, 0],
    ['rst', 'rst', '=====\nLoans\n=====\n\nRenew\n-----\n\n글\n', 'Loans', 1],
    ['adoc', 'adoc', '= 대출\n\n== 연장\n----\n= 코드\n----\n', '대출', 1],
    ['제목이 없는 워드는 절을 모릅니다', 'docx', '대출 안내\n글\n', null, null],
    ['발표 자료의 메모는 절이 아닙니다', 'pptx', '## 대출 소개\n\n### 메모\n\n말할 것\n\n## 연장\n', '대출 소개', 2],
    ['글 파일의 우물 정은 주석일 수 있습니다', 'txt', '# 대출\n', null, null],
    ['표', 'xlsx', '## 시트1\n', null, null],
  ])('%s', (_name, extension, text, title, sections) => {
    expect(of(extension, text)).toEqual([title, sections])
  })

  it('긴 제목은 자르고, 긴 줄에서도 멈추지 않습니다', () => {
    expect((titleOf('md', `# ${'가'.repeat(500)}`) as string).length).toBeLessThanOrEqual(121)
    const started = performance.now()
    expect(titleOf('md', `# 연체료${' '.repeat(200_000)}안내`)).toMatch(/^연체료/)
    expect(performance.now() - started).toBeLessThan(2_000)
    const begun = performance.now()
    of('md', `# ${'<'.repeat(100_000)}\n${'['.repeat(100_000)}\n# ${'!['.repeat(50_000)}\n# ${'# '.repeat(50_000)}x`)
    expect(performance.now() - begun).toBeLessThan(3000)
  })
})
