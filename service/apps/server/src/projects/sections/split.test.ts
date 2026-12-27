/** 절 나누기와 절마다의 이름 뽑기. 지어낸 도서관 문서를 씁니다. */
import { describe, expect, it } from 'vitest'
import { extractMentions } from '../../drift/mentions.ts'
import { sectionOf } from '../section.ts'
import { cutSections, mentionsIn, splitSections } from './split.ts'

const shape = (text: string, extension = 'md') => splitSections(extension, text).map((one) => [one.title, one.level, one.from, one.to])
const names = (text: string) => cutSections('md', text).map((cut) => [cut.title, mentionsIn(cut).map((one) => `${one.line}:${one.name}`)])
const keyOf = (text: string, title: string | null) => splitSections('md', text).find((one) => one.title === title)?.bodyKey

const HARD = [
  '---',
  'title: 대출 흐름',
  '---',
  '머리의 글',
  '',
  '# 대출 `흐름` ##',
  '',
  '```sh',
  '# 울타리 안의 주석',
  '```',
  '',
  '연체료 계산',
  '===',
  '글',
  '',
  '예약 **취소**',
  '---',
  '| 표 |',
  '---',
  '## [연장](renew.md)',
  '~~~',
  '## 안',
  '```',
  '~~~',
  '### 연장',
  '#태그는 제목이 아님',
  '## 연장',
  '끝',
].join('\n')

describe('절 나누기', () => {
  it('제목 하나부터 다음 제목 앞까지이고, 머리말 · 울타리 · 밑줄 제목 · 같은 제목을 가립니다', () => {
    expect(shape(HARD)).toEqual([
      [null, 0, 1, 5],
      ['대출 흐름', 1, 6, 11],
      ['연체료 계산', 1, 12, 15],
      ['예약 취소', 2, 16, 19],
      ['연장', 2, 20, 24],
      ['연장', 3, 25, 26],
      ['연장', 2, 27, 28],
    ])
    expect(splitSections('md', HARD).map((one) => one.trail)).toEqual(['', '대출 흐름', '연체료 계산', '연체료 계산 > 예약 취소', '연체료 계산 > 연장', '연체료 계산 > 연장 > 연장', '연체료 계산 > 연장'])
  })

  it('줄마다의 제목이 ../section.ts 와 같습니다', () => {
    for (const text of [HARD, HARD.replace(/\n/g, '\r\n'), `\uFEFF${HARD}`, '제목 없는 글\n둘째 줄', '# \n\n## 대출\n\n---\n\n글\n---\n']) {
      const sections = splitSections('md', text)
      const lines = text.split(/\r?\n/)
      for (let line = 1; line <= lines.length; line += 1) {
        const mine = sections.find((one) => one.from <= line && line <= one.to)
        if (mine !== undefined) expect([line, mine.title]).toEqual([line, sectionOf(text, line)])
        else expect(sectionOf(text, line)).toBeNull()
      }
    }
  })

  it('제목이 없거나 제목을 알 수 없는 꼴은 전체가 한 절이고, 빈 글에는 절이 없습니다', () => {
    expect(shape('첫 줄\n둘째 줄')).toEqual([[null, 0, 1, 2]])
    expect(shape('# 대출\n## 반납\n글', 'docx')).toEqual([[null, 0, 1, 3]])
    expect(shape('\n\n')).toEqual([])
  })
})

describe('절의 표지', () => {
  const body = '연체료는 하루 100원이고 상한은 없습니다. 반납한 날까지 셉니다. 휴관일은 빼지 않습니다.'

  it('빈칸 · 줄바꿈 · 자리 · 이름이 없는 제목이 바뀌어도 그대로이고, 글이 바뀌면 달라집니다', () => {
    const key = keyOf(`# 흐름\n\n## 연체료\n\n${body}\n`, '연체료')
    expect(keyOf(`# 흐름\r\n\r\n새 글\r\n\r\n## 연체료\r\n${body.replace('. 반납', '.\r\n  반납')}\r\n`, '연체료')).toBe(key)
    expect(keyOf(`# 흐름\n\n## 연체료 계산\n\n${body}\n`, '연체료 계산')).toBe(key)
    expect(keyOf(`# 흐름\n\n## 연체료\n\n${body.replace('없습니다', '3,000원입니다')}\n`, '연체료')).not.toBe(key)
  })

  it('제목에 적힌 이름이 바뀌면 달라집니다', () => {
    const key = (title: string) => splitSections('md', `### ${title}\n\n${body}\n`)[0]?.bodyKey
    expect(key('`calcLateFee(days)`')).not.toBe(key('`calcLateFee(days, grade)`'))
    expect(key('calcLateFee(days, grade)')).not.toBe(key('calcLateFee(days, rate)'))
  })

  it('짧은 절은 제목의 길까지 봅니다', () => {
    const [, first, , second] = splitSections('md', '# 대출\n## 주소\n표를 봅니다.\n# 반납\n## 주소\n표를 봅니다.\n')
    expect(first?.bodyKey).not.toBe(second?.bodyKey)
  })
})

describe('절마다의 이름', () => {
  it('앞으로 할 것 아래의 작은 절에서는 이름이 나오지 않고, 다음 절에서는 나옵니다', () => {
    const text = '# 대출\n\n## 앞으로 할 것\n\n### 연장\n\n`renewLoan` 을 만듭니다.\n\n표\n---\n`sendNotice`\n\n## 지금\n\n`calcLateFee`\n'
    expect(names(text)).toEqual([['대출', []], ['앞으로 할 것', []], ['연장', []], ['표', []], ['지금', ['15:calcLateFee']]])
    // 절의 글만 떼어 넣으면 되살아납니다.
    expect(extractMentions('### 연장\n\n`renewLoan` 을 만듭니다.').map((one) => one.name)).toEqual(['renewLoan'])
  })

  it('같은 이름이 여러 절에 적혀 있으면 절마다 나오고, 윗 제목에 적힌 이름이 아래 절의 것을 가리지 않습니다', () => {
    expect(names('## `calcLateFee` · GET /api/loans · FeeService\n\n글\n\n### 인자\n\n`calcLateFee` 와 GET /api/loans, FeeService 를 봅니다.\n')).toEqual([
      ['calcLateFee · GET /api/loans · FeeService', ['1:GET /api/loans', '1:calcLateFee', '1:FeeService']],
      ['인자', ['7:GET /api/loans', '7:calcLateFee', '7:FeeService']],
    ].map(([title, list]) => [title, expect.arrayContaining(list as string[])]))
  })

  it('다른 절에서 열린 주석 안의 이름은 나오지 않습니다', () => {
    expect(names('# 대출\n<!--\n## 옛 절\n`oldLoanFee`\n-->\n## 반납\n`returnLoan`\n').at(-1)).toEqual(['반납', ['7:returnLoan']])
    expect(names('# 대출\n<!--\n## 옛 절\n`oldLoanFee`\n-->\n')[1]).toEqual(['옛 절', []])
  })

  it('빈칸이 길게 이어지고 줄바꿈 글자가 섞인 제목에서 느려지지 않고, 제목인지는 전과 같게 봅니다', () => {
    const begun = performance.now()
    for (const mark of ['\r', '\u2028']) cutSections('md', `#${' '.repeat(100_000)}가${mark}나\n\n글\n`)
    expect(performance.now() - begun).toBeLessThan(500)
    expect(splitSections('md', '## 연체료\u2028계산\n글\n').map((one) => one.title)).toEqual([null])
    expect(splitSections('md', '##   연체료  \n글\n').map((one) => [one.title, one.level])).toEqual([['연체료', 2]])
  })

  it('긴 줄과 절이 많은 글에서 느려지지 않습니다', () => {
    const begun = performance.now()
    for (const cut of cutSections('md', `# ${'<!--'.repeat(40_000)}\n\n${'<!--'.repeat(40_000)}\n`)) expect(mentionsIn(cut)).toEqual([])
    cutSections('md', `# ${'['.repeat(50_000)}\n${'<!--'.repeat(20_000)}\n${' '.repeat(100_000)}#\n`)
    for (const cut of cutSections('md', Array.from({ length: 3000 }, (_, at) => `## 절 ${at}\n\n\`loanStep${at}\` 을 부릅니다.\n`).join('\n'))) expect(mentionsIn(cut)).toHaveLength(1)
    expect(performance.now() - begun).toBeLessThan(3000)
  })
})
