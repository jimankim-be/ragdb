/**
 * 토큰화 · 질의 변환 · 발췌의 단위 시험(데이터베이스 없이).
 */
import { describe, expect, it } from 'vitest'
import { parseQuery } from './query.ts'
import { MAX_SNIPPET_CHARS, buildSnippets } from './snippet.ts'
import { MAX_TERM_LENGTH, normalizeText, toIndexStream, tokenize } from './tokenizer.ts'

const terms = (text: string): string[] => tokenize(normalizeText(text)).map((token) => token.term)

describe('토큰화', () => {
  it('한글은 2글자씩 겹쳐 자르고 마지막 글자를 꼬리로 더 넣습니다', () => {
    expect(terms('연체료정책')).toEqual(['연체', '체료', '료정', '정책', '책'])
    expect(terms('대출')).toEqual(['대출', '출'])
  })

  it('한 글자 낱말은 그 글자 하나가 토큰입니다', () => {
    const tokens = tokenize('이 책')
    expect(tokens.map((token) => [token.term, token.kind])).toEqual([
      ['이', 'single'],
      ['책', 'single'],
    ])
  })

  it('토큰의 자리는 원문의 글자 위치입니다', () => {
    const text = '  반납을 했다'
    const tokens = tokenize(text)
    expect(tokens.map((token) => [token.term, text.slice(token.start, token.end), token.kind])).toEqual([
      ['반납', '반납', 'bigram'],
      ['납을', '납을', 'bigram'],
      ['을', '을', 'tail'],
      ['했다', '했다', 'bigram'],
      ['다', '다', 'tail'],
    ])
  })

  it('camelCase 를 풀고 원래 모양도 넣습니다', () => {
    expect(terms('LoanCancelService')).toEqual(['loan', 'cancel', 'service', 'loancancelservice'])
    expect(terms('loanCancel')).toEqual(['loan', 'cancel', 'loancancel'])
    expect(terms('HTMLParser')).toEqual(['html', 'parser', 'htmlparser'])
  })

  it('snake_case 를 풀고 원래 모양도 넣습니다', () => {
    expect(terms('late_fee_rule')).toEqual(['late', 'fee', 'rule', 'late_fee_rule'])
    expect(terms('member_grade')).toEqual(['member', 'grade', 'member_grade'])
    // 앞뒤 밑줄은 조각도 원래 모양도 만들지 않습니다.
    expect(terms('__init__')).toEqual(['init'])
    expect(terms('___')).toEqual([])
  })

  it('점과 경로는 가르는 글자입니다', () => {
    expect(terms('src/loan/late_fee_rule.ts')).toEqual(['src', 'loan', 'late', 'fee', 'rule', 'late_fee_rule', 'ts'])
    expect(terms('member.grade')).toEqual(['member', 'grade'])
    expect(terms('C:\\자료\\대출 규정.pdf')).toEqual(['c', '자료', '료', '대출', '출', '규정', '정', 'pdf'])
  })

  it('글자와 숫자 사이는 가르지 않고, 조각이 하나면 원래 모양을 또 넣지 않습니다', () => {
    expect(terms('sha256 utf8 2026년')).toEqual(['sha256', 'utf8', '2026', '년'])
    expect(terms('sha256Hex')).toEqual(['sha256', 'hex', 'sha256hex'])
  })

  it('모든 토큰은 소문자입니다(ASCII 가 아닌 글자도)', () => {
    expect(terms('README LOAN Émile ΔΟΚΙΜΗ')).toEqual(['readme', 'loan', 'émile', 'δοκιμη'])
  })

  it('한글과 영문이 붙어 있으면 덩어리를 나눕니다', () => {
    expect(terms('회원등급v2')).toEqual(['회원', '원등', '등급', '급', 'v2'])
  })

  it('NFD 로 적힌 한글은 NFC 로 바꾼 뒤 자릅니다', () => {
    const nfd = '연체료'.normalize('NFD')
    expect(nfd).not.toBe('연체료')
    expect(nfd.length).toBeGreaterThan(3)
    expect(terms(nfd)).toEqual(['연체', '체료', '료'])
    expect(toIndexStream(nfd).stream).toBe('연체 체료 료')
  })

  it('문장 부호와 기호는 토큰이 되지 않습니다', () => {
    expect(terms('연체료: 하루 100원!! (최대 5,000원)')).toEqual(['연체', '체료', '료', '하루', '루', '100', '원', '최대', '대', '5', '000', '원'])
  })

  it('아주 긴 토큰은 앞부분만 씁니다', () => {
    const long = 'a'.repeat(300)
    expect(terms(long)).toEqual(['a'.repeat(MAX_TERM_LENGTH)])
  })

  it('색인에 넣는 토큰 열은 빈칸 하나로 이은 글입니다', () => {
    expect(toIndexStream('late_fee_rule 은 연체료 규칙')).toEqual({ stream: 'late fee rule late_fee_rule 은 연체 체료 료 규칙 칙', tokens: 10 })
  })
})

describe('질의 변환', () => {
  it('한글 낱말은 2글자 조각의 구가 됩니다(꼬리 없이)', () => {
    expect(parseQuery('대출').match).toBe('"대출"')
    expect(parseQuery('연체료').match).toBe('"연체 체료"')
  })

  it('한 글자 한글은 앞부분 일치입니다', () => {
    expect(parseQuery('책').match).toBe('"책" *')
  })

  it('빈칸으로 나눈 낱말은 모두 있어야 합니다', () => {
    expect(parseQuery('대출  반납').match).toBe('"대출" AND "반납"')
  })

  it('큰따옴표 안은 이어진 구입니다(가운데 덩어리는 색인과 똑같이 자릅니다)', () => {
    expect(parseQuery('"연체료 정책"').match).toBe('"연체 체료 료 정책"')
    expect(parseQuery('\u201c연체료 정책\u201d').match).toBe('"연체 체료 료 정책"')
  })

  it('식별자 하나는 조각의 구이고, camelCase 면 붙여 쓴 모양도 찾습니다', () => {
    expect(parseQuery('late_fee_rule').match).toBe('"late fee rule"')
    expect(parseQuery('LoanCancelService').match).toBe('("loan cancel service" OR "loancancelservice")')
    expect(parseQuery('fee').match).toBe('"fee"')
  })

  it('경로는 이어진 구입니다', () => {
    expect(parseQuery('src/loan/late_fee_rule.ts').match).toBe('"src loan late fee rule late_fee_rule ts"')
  })

  it('끝의 * 는 앞부분 일치입니다', () => {
    expect(parseQuery('loan*').match).toBe('"loan" *')
  })

  it('NFD 질의는 NFC 질의와 같아집니다', () => {
    expect(parseQuery('연체료'.normalize('NFD')).match).toBe(parseQuery('연체료').match)
  })

  it('찾을 토큰이 없으면 MATCH 문이 없습니다', () => {
    expect(parseQuery('').match).toBeNull()
    expect(parseQuery('  !!! ... ').match).toBeNull()
  })

  it('FTS5 의 문법 글자는 질의에 그대로 들어가지 않습니다', () => {
    expect(parseQuery('대출" OR body:x NEAR(').match).toBe('"대출" AND "or" AND "body x" AND "near"')
  })
})

describe('발췌', () => {
  const text = ['# 연체료 정책', '', '반납이 늦으면 연체료를 냅니다.', '    const rule = late_fee_rule(loan)', '예약은 회원만 할 수 있습니다.'].join('\n')

  it('맞은 줄을 원문 그대로 잘라 위치와 줄 번호를 붙입니다', () => {
    const snippets = buildSnippets(text, parseQuery('반납').terms)
    expect(snippets).toEqual([{ text: '반납이 늦으면 연체료를 냅니다.', matches: [[0, 2]], start: text.indexOf('반납이'), line: 3 }])
  })

  it('맞은 자리는 발췌 안의 글자 위치이고 원문과 맞습니다', () => {
    const snippets = buildSnippets(text, parseQuery('연체료').terms)
    expect(snippets.map((snippet) => snippet.line)).toEqual([1, 3])
    for (const snippet of snippets) {
      expect(text.slice(snippet.start, snippet.start + snippet.text.length)).toBe(snippet.text)
      for (const [start, end] of snippet.matches) expect(snippet.text.slice(start, end)).toBe('연체료')
    }
  })

  it('식별자 안의 조각이 맞은 자리를 가리키고 들여쓰기는 뗍니다', () => {
    const [snippet] = buildSnippets(text, parseQuery('fee').terms)
    expect(snippet?.line).toBe(4)
    expect(snippet?.text).toBe('const rule = late_fee_rule(loan)')
    expect(snippet?.matches.map(([start, end]) => snippet.text.slice(start, end))).toEqual(['fee'])
  })

  it('낱말이 여럿이면 낱말마다 맞은 줄이 하나씩은 나옵니다', () => {
    const many = [...Array.from({ length: 10 }, (_, at) => `대출 기록 ${at}`), '예약 대기'].join('\n')
    const snippets = buildSnippets(many, parseQuery('대출 예약').terms)
    expect(snippets).toHaveLength(3)
    expect(snippets.some((snippet) => snippet.text === '예약 대기')).toBe(true)
    expect(snippets.at(-1)?.line).toBe(11)
  })

  it('긴 줄은 맞은 자리 둘레만 자릅니다', () => {
    const long = `${'가나다라 '.repeat(100)}연체료 ${'마바사아 '.repeat(100)}`
    const [snippet] = buildSnippets(long, parseQuery('연체료').terms)
    expect(snippet?.text.length).toBeLessThanOrEqual(MAX_SNIPPET_CHARS)
    expect(snippet?.matches.map(([start, end]) => snippet.text.slice(start, end))).toEqual(['연체료'])
    expect(long.slice(snippet?.start, (snippet?.start ?? 0) + (snippet?.text.length ?? 0))).toBe(snippet?.text)
  })

  it('한 글자 질의는 그 한 글자만 맞은 자리로 칩니다', () => {
    const [snippet] = buildSnippets('책상 위의 서책', parseQuery('책').terms)
    expect(snippet?.matches).toEqual([
      [0, 1],
      [7, 8],
    ])
  })

  it('본문에 없는 낱말이면 발췌가 없습니다', () => {
    expect(buildSnippets(text, parseQuery('환불').terms)).toEqual([])
  })
})
