import { describe, expect, it } from 'vitest'
import { codeText, definitionOf, wantedOf, type Definition, type Wanted } from './definition.ts'

const fn = (name: string, line: number | null = null): Wanted => wantedOf('function', name, name.toLowerCase(), line)
const cls = (name: string): Wanted => wantedOf('class', name, name.toLowerCase(), null)
const api = (name: string, line: number | null = null): Wanted => wantedOf('api', name, name.replace(/^[A-Z]+ /, ''), line)

/** 앞 판과 지금 판을 견준 결과 */
function compare(wanted: Wanted, before: string, after: string, path = 'src/fee.ts'): '같음' | '다름' | '없음' | '둘' {
  const now = definitionOf(codeText(path, after), wanted)
  const old = now === null ? null : definitionOf(codeText(path, before), now.same)
  if (now === null || old === null) return '없음'
  return now.dup || old.dup ? '둘' : now.key === old.key ? '같음' : '다름'
}

const base = 'export function calcLateFee(days: number): number {\n  return days * 100\n}\n'
const capped = 'export function calcLateFee(days: number): number {\n  return Math.min(3000, days * 100)\n}\n'
const sql = (where: string, tail: string): string => `export function loanSql(): string {\n  const q = \`\nselect * from loan${where}\n\`\n  return q + '${tail}'\n}\n`
const long = (value: string): string => `export function calcLateFee(days: number): number {\n${Array.from({ length: 70 }, (_, at) => `  step(${at})`).join('\n')}\n  return ${value}\n}\n`

describe('정의가 바뀌었다고 보지 않는 것', () => {
  it.each<[string, Wanted, string, string, string?]>([
    ['뒤에 최상위 문장이 붙음', fn('calcLateFee'), base, `${base}\nregisterJob("nightly", run)\n`],
    ['뒤에 상수가 붙음', fn('calcLateFee'), base, `${base}export const MAX_RENEWALS = 2\n`],
    ['앞에 다른 것이 붙어 줄이 밀림', fn('calcLateFee'), base, `import { a } from './a.ts'\n\n${base}`],
    ['세미콜론만', fn('calcLateFee'), base, base.replace('100\n', '100;\n')],
    ['따옴표의 종류만', fn('calcLateFee'), base.replace('days * 100', "rate('late')"), base.replace('days * 100', 'rate("late")')],
    ['주석과 들여쓰기만', fn('calcLateFee'), base, base.replace('  return', '    // 하루 100원\n    return')],
    ['줄바꿈 문자만', fn('calcLateFee'), base, base.replace(/\n/g, '\r\n')],
    ['정리기가 인자를 여러 줄로 나눔', fn('calcLateFee'), base, base.replace('(days: number)', '(\n  days: number,\n)')],
    ['옆의 상수가 바뀜', fn('MAX_RENEWALS'), 'export const MAX_RENEWALS = 2\nexport const MAX_HOLDS = 3\n', 'export const MAX_RENEWALS = 2\nexport const MAX_HOLDS = 5\n'],
    ['클래스의 메서드 몸통이 바뀜', cls('LoanService'), 'export class LoanService {\n  renew(): void {\n    a()\n  }\n}\n', 'export class LoanService {\n  renew(): void {\n    b()\n    c()\n  }\n}\n'],
    ['마지막 칸의 뒤에 다른 칸이 붙음', wantedOf('function', 'lateFee', 'latefee', 2), 'export interface LoanView {\n  lateFee: number\n}\n', 'export interface LoanView {\n  lateFee: number\n  dueAt: string\n}\n'],
    ['정리기가 화살표 함수의 인자를 괄호로 감쌈', fn('calcLateFee'), 'export const calcLateFee = days => days * 100\n', 'export const calcLateFee = (days) => days * 100\n'],
    ['async 화살표 함수의 인자를 괄호로 감쌈', fn('calcLateFee'), 'export const calcLateFee = async days => days * 100\n', 'export const calcLateFee = async (days) => days * 100\n'],
    ['앞에 export 만 더함', fn('calcLateFee'), base.replace('export ', ''), base],
    ['역따옴표가 정규식과 따옴표 안에만 있고 뒤에 다른 함수가 붙음', fn('calcLateFee'), "export function calcLateFee(text: string): string {\n  return text.replace(/`/g, '`')\n}\n", "export function calcLateFee(text: string): string {\n  return text.replace(/`/g, '`')\n}\nexport const NOTE = `a`\n"],
    ['주소의 옆에 다른 주소가 붙음', api('GET /loans'), "app.get('/loans', listLoans)\n", "app.get('/loans', listLoans)\napp.post('/loans', createLoan)\n"],
  ])('%s', (_name, wanted, before, after, path) => {
    expect(compare(wanted, before, after, path)).toBe('같음')
  })
})

describe('정의가 바뀌었다고 보는 것', () => {
  it.each<[string, Wanted, string, string, string?]>([
    ['몸통', fn('calcLateFee'), base, capped],
    ['60줄 뒤의 몸통', fn('calcLateFee'), long('days * 100'), long('Math.min(3000, days * 100)')],
    ['첫 칸에서 시작하는 여러 줄 글자열', fn('loanSql'), sql('', 'a'), sql(' where late = 1', 'a')],
    ['그런 글자열 뒤의 몸통', fn('loanSql'), sql('', 'a'), sql('', 'b')],
    ['인터페이스의 칸이 늘어남', cls('LoanView'), 'export interface LoanView {\n  loanId: string\n  dueAt: string\n}\n', 'export interface LoanView {\n  loanId: string\n  dueAt: string\n  fee: number\n}\n'],
    ['파이썬의 몸통', fn('calc_late_fee'), 'def calc_late_fee(days):\n    return days * 100\n\ndef other():\n    pass\n', 'def calc_late_fee(days):\n    return min(3000, days * 100)\n\ndef other():\n    pass\n', 'a.py'],
    ['여는 괄호가 다음 줄(C#)', fn('CalcLateFee'), 'class A\n{\n    public int CalcLateFee(int d)\n    {\n        return d * 100;\n    }\n}\n', 'class A\n{\n    public int CalcLateFee(int d)\n    {\n        return Math.Min(3000, d * 100);\n    }\n}\n', 'a.cs'],
    ['인자를 여러 줄로 적은 함수의 몸통', fn('calcLateFee'), base.replace('(days: number)', '(\n  days: number,\n)'), capped.replace('(days: number)', '(\n  days: number,\n)')],
    ['주소에 건 처리', api('GET /loans'), "app.get('/loans', async () => {\n  return all()\n})\n", "app.get('/loans', async () => {\n  return mine()\n})\n"],
    ['어노테이션 아래의 메서드', api('GET /loans'), '@RestController\nclass A {\n    @GetMapping("/loans")\n    public List<Loan> list() {\n        return all();\n    }\n}\n', '@RestController\nclass A {\n    @GetMapping("/loans")\n    public List<Loan> list() {\n        return mine();\n    }\n}\n', 'A.java'],
    ['파일의 자리가 주소인 것', api('GET /loans'), 'export async function GET() {\n  return all()\n}\n', 'export async function GET() {\n  return mine()\n}\n', 'app/loans/route.ts'],
  ])('%s', (_name, wanted, before, after, path) => {
    expect(compare(wanted, before, after, path)).toBe('다름')
  })
})

describe('정의를 가리지 못하는 것', () => {
  const two = 'export class LoanService {\n  cancelAll(id: string): void {\n    a()\n  }\n}\nexport class HoldService {\n  cancelAll(id: string): void {\n    b()\n  }\n}\n'

  it('한 파일에 같은 이름의 정의가 둘이면 줄을 알아도 dup 입니다', () => {
    expect(definitionOf(codeText('s.ts', two), fn('cancelAll', 7))).toMatchObject({ line: 7, dup: true })
  })

  it('없는 이름, 대소문자만 다른 이름, 부르기만 한 이름은 null 입니다', () => {
    const code = codeText('src/fee.ts', `${base}const total = roundFee(3)\n`)
    for (const name of ['noSuchFee', 'calclatefee', 'roundFee']) expect(definitionOf(code, fn(name))).toBeNull()
  })

  it('주석에만 적힌 것은 정의가 아닙니다', () => {
    expect(definitionOf(codeText('src/fee.ts', '// function calcLateFee(days) {}\nexport const x = 1\n'), fn('calcLateFee'))).toBeNull()
  })

  it('앞 판에 없던 주소는 없음입니다', () => {
    expect(compare(api('GET /loans'), "app.post('/loans', create)\n", "app.get('/loans', list)\n")).toBe('없음')
  })
})

it('이음의 줄에 있는 정의를 고르고, 옛 판에서는 같은 종류를 찾습니다', () => {
  const code = 'export interface Rules {\n  calcLateFee: (days: number) => number\n}\nexport function calcLateFee(days: number): number {\n  return days\n}\n'
  const found = definitionOf(codeText('src/fee.ts', code), fn('calcLateFee', 4)) as Definition
  expect(found).toMatchObject({ line: 4, dup: false, same: { by: 'name', kinds: ['function'] } })
  expect(definitionOf(codeText('src/fee.ts', 'export interface Rules {\n  calcLateFee: (days: number) => number\n}\n'), found.same)).toBeNull()
})

it('긴 줄과 이름이 되풀이되는 큰 파일에서 느려지지 않습니다', () => {
  const begun = performance.now()
  const wide = `export function calcLateFee(days: number): number {\n  const x = '${' '.repeat(300_000)}${'(,'.repeat(200_000)}'\n  return days\n}\n`
  expect(definitionOf(codeText('src/fee.ts', wide), fn('calcLateFee'))).not.toBeNull()
  expect(definitionOf(codeText('src/fee.ts', `${base}${'calcLateFee(1)\n'.repeat(50_000)}`), fn('calcLateFee'))).toBeNull()
  for (const many of [','.repeat(100_000), "\\'".repeat(50_000), '/('.repeat(50_000), '('.repeat(100_000)]) {
    expect(definitionOf(codeText('src/fee.ts', `export function calcLateFee(days: number): number {\n  x(${many}1\n}\n`), fn('calcLateFee'))).not.toBeNull()
  }
  expect(performance.now() - begun).toBeLessThan(3000)
})
