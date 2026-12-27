import { describe, expect, it } from 'vitest'
import { definitionsIn, tableTypes } from './lib/guide/code.ts'
import { renderIndex, renderLinks, titleOf, whenOf, WORKFLOWS } from './lib/guide/links.ts'
import { classify, isCheckedDoc, mentionsOf, missingLinks, missingScripts, refsOf, resolveRef, type CodeIndex, type Resolved } from './lib/guide/refs.ts'
import { GENERATED_NOTE, isGenerated, removeGuide, writeGuide } from './lib/guide/repo.ts'
import { callsIn, commentAbove, describedIn, matchCall, registeredAt, schemasIn } from './lib/guide/routes.ts'
import { headNote, typeNotes } from './lib/guide/tables.ts'

const SERVER = 'service/apps/server/src'
const files = [
  'CLAUDE.md',
  'guide/flow/ingest.md',
  'guide/links/flow/ingest.md',
  'service/README.md',
  'web/README.md',
  'service/package.json',
  `${SERVER}/egress.ts`,
  `${SERVER}/routes/v1/loans.ts`,
  `${SERVER}/routes/v1/index.ts`,
  'service/packages/contract/src/v1/loans.ts',
  'service/packages/store/src/schema.ts',
  'service/packages/store/src/migrations/0001-initial.ts',
  'service/fixtures/library-docs/config.json',
  'web/src/real/api/loans.ts',
]
const dirs = new Set(files.flatMap((file) => file.split('/').slice(0, -1).map((_, at, parts) => parts.slice(0, at + 1).join('/'))))
const defined = (file: string, exported = true, callable = true) => ({ file, exported, callable })
const index: CodeIndex = {
  files: new Set(files),
  dirs,
  ignored: ['web/dist-real'],
  definitions: new Map([
    ['createEgressGate', [defined(`${SERVER}/egress.ts`)]],
    ['LoanRow', [defined('service/packages/contract/src/v1/loans.ts', true, false), defined('web/src/real/api/loans.ts', true, false)]],
    ['helper', [defined(`${SERVER}/egress.ts`, false)]],
    ['shared', [defined(`${SERVER}/egress.ts`)]],
    ['localName', [defined(`${SERVER}/egress.ts`), defined('web/src/real/api/loans.ts', false)]],
    ['many_places', Array.from({ length: 7 }, (_, at) => defined(`service/apps/${at}.ts`))],
  ]),
  tables: new Map([
    ['item', 'service/packages/store/src/schema.ts'],
    ['batch_entry', 'service/packages/store/src/schema.ts'],
  ]),
  tools: new Map([['search_text', `${SERVER}/mcp/tools.ts`]]),
  routes: [
    { method: 'GET', url: '/api/v1/loans', file: `${SERVER}/routes/v1/loans.ts` },
    { method: 'POST', url: '/api/v1/loans', file: `${SERVER}/routes/v1/loans.ts` },
    { method: 'GET', url: '/api/v1/loans/:id', file: `${SERVER}/routes/v1/loans.ts` },
    { method: 'POST', url: '/api/v1/loans/:id/return', file: `${SERVER}/routes/v1/loans.ts` },
    { method: 'GET', url: '/api/v1/status', file: `${SERVER}/routes/v1/index.ts` },
  ],
}
const DOC = 'guide/flow/ingest.md'
const at = (text: string, lineFiles: string[] = []): Resolved => resolveRef(text, DOC, index, lineFiles)
/** [자리들, 확실한가] 또는 상태 */
const short = (text: string, lineFiles: string[] = []): unknown => {
  const found = at(text, lineFiles)
  return found.status === 'found' ? [found.places, found.sure] : found.status
}

describe('문서에 적힌 것 가려내기', () => {
  it('역따옴표 안의 글을 줄과 절과 함께 뽑고, 코드 블록 안은 보지 않습니다', () => {
    const text = ['# 받기', '', '`item`과 `item`, ``a`b``', '```ts', '`no`', '```', '## 둘째 `loan`', '- `egress.ts`'].join('\n')
    expect(mentionsOf(text)).toEqual([
      { line: 3, section: '받기', text: 'item' },
      { line: 3, section: '받기', text: 'a`b' },
      { line: 7, section: '둘째 loan', text: 'loan' },
      { line: 8, section: '둘째 loan', text: 'egress.ts' },
    ])
  })

  it.each([
    ['service/apps/server/src/egress.ts', 'path'],
    ['service/fixtures/library-docs/긴 경로/', 'path'],
    ['packages/store/src/schema.ts', 'path'],
    ['../api/overview.md', 'path'],
    ['egress.ts', 'path'],
    ['GET /api/v1/loans', 'api'],
    ['GET, POST /api/v1/loans', 'api'],
    ['/api/v1/loans/:id', 'api'],
    ['bodyVisibleItems', 'name'],
    ['v1.LoanRow', 'name'],
    ['startBatch(deps, scope)', 'name'],
    ['npm run check', 'other'],
    ['--allow-origin', 'other'],
    ['.pdf', 'other'],
    ['대출/연체 안내.md', 'other'],
    ['https://library.example/api', 'other'],
    ['127.0.0.1', 'other'],
    ['C:\\loans', 'other'],
  ])('%s → %s', (text, kind) => {
    expect(classify(text, DOC, index)).toBe(kind)
  })
})

describe('코드의 자리 찾기', () => {
  it('경로가 있으면 확실, 없으면 찾지 못함입니다. service 나 web 에서 본 경로도 받습니다', () => {
    expect(short(`${SERVER}/egress.ts`)).toEqual([[`${SERVER}/egress.ts`], true])
    expect(short('apps/server/src/egress.ts')).toEqual([[`${SERVER}/egress.ts`], true])
    expect(short('fixtures/')).toEqual([['service/fixtures/'], true])
    expect(short(`${SERVER}/routes/`)).toEqual([[`${SERVER}/routes/`], true])
    expect(short('../links/flow/ingest.md')).toEqual([['guide/links/flow/ingest.md'], true])
    expect(short(`${SERVER}/gone.ts`)).toBe('missing')
    expect(short('packages/store/src/gone.ts')).toBe('missing')
    // 대소문자가 다르면 다른 파일입니다(이 PC에서만 열리는 것을 있다고 하지 않게).
    expect(short(`${SERVER}/Egress.ts`)).toBe('missing')
  })

  it('꼴로 적은 경로는 맞는 파일이 있으면 됩니다. 빌드 결과의 자리는 넘어갑니다', () => {
    expect(short('service/packages/contract/src/v1/<영역>.ts')).toEqual([['service/packages/contract/src/v1/'], true])
    expect(short('service/packages/store/src/migrations/NNNN-<이름>.ts')).toEqual([['service/packages/store/src/migrations/'], true])
    expect(short('service/packages/store/src/triggers/*.ts')).toBe('missing')
    expect(short('web/dist-real/')).toBe('skip')
  })

  it('파일 이름만 적으면 한 곳일 때 확실, 여러 곳이면 아마입니다. 시험 자료의 이름은 보지 않습니다', () => {
    expect(short('egress.ts')).toEqual([[`${SERVER}/egress.ts`], true])
    expect(short('README.md')).toEqual([['service/README.md', 'web/README.md'], false])
    expect(short('config.json')).toBe('skip')
  })

  it('API 주소는 변수 자리의 이름이 달라도 맞추고, 없는 주소와 메서드는 찾지 못함입니다', () => {
    const loans = [`${SERVER}/routes/v1/loans.ts`]
    expect(short('GET /api/v1/loans?q=')).toEqual([loans, true])
    expect(short('GET /api/v1/loans/{loanId}')).toEqual([loans, true])
    expect(short('GET, POST /api/v1/loans')).toEqual([loans, true])
    expect(short('GET, DELETE /api/v1/loans')).toBe('missing')
    expect(short('GET /api/v1/loans/overdue')).toBe('missing')
    expect(short('POST /api/v1/loans/:id/renew')).toBe('missing')
    expect(short('GET /api/v1/*')).toEqual([[`${SERVER}/routes/v1/index.ts`, `${SERVER}/routes/v1/loans.ts`], false])
    expect(short('/api/v1/loans/:id/return')).toEqual([loans, true])
    expect(short('/api/v1/books')).toBe('missing')
  })

  it('정의가 한 곳이면 확실, 여러 곳이면 아마입니다. 같은 줄에 적힌 파일이나 v1. 이 하나를 고릅니다', () => {
    expect(short('createEgressGate')).toEqual([[`${SERVER}/egress.ts`], true])
    expect(short('LoanRow')).toEqual([['service/packages/contract/src/v1/loans.ts', 'web/src/real/api/loans.ts'], false])
    expect(short('LoanRow', ['web/src/real/api/loans.ts'])).toEqual([['web/src/real/api/loans.ts'], true])
    expect(short('v1.LoanRow')).toEqual([['service/packages/contract/src/v1/loans.ts'], true])
    expect(short('LoanRow.dueAt', ['web/src/real/'])).toEqual([['web/src/real/api/loans.ts'], true])
    // 내보낸 것이 있으면 내보내지 않은 것은 세지 않습니다.
    expect(short('localName')).toEqual([[`${SERVER}/egress.ts`], true])
    expect(at('many_places')).toMatchObject({ places: { length: 5 }, more: 2, sure: false })
    expect(short('noSuchName')).toBe('skip')
  })

  it('흔한 낱말은 확실이라 하지 않습니다', () => {
    expect(short('item')).toEqual([['service/packages/store/src/schema.ts'], false])
    expect(short('batch_entry')).toEqual([['service/packages/store/src/schema.ts'], true])
    expect(short('search_text')).toEqual([[`${SERVER}/mcp/tools.ts`], true])
    expect(short('shared')).toEqual([[`${SERVER}/egress.ts`], false])
    expect(short('shared()')).toEqual([[`${SERVER}/egress.ts`], true])
    expect(short('helper')).toBe('skip')
  })

  it('문서 하나의 이음과 찾지 못한 것을 가르고, 없는 npm 명령을 알립니다', () => {
    const text = '# 대출\n\n> 읽을 때: 대출을 볼 때\n\n`LoanRow`는 `web/src/real/api/loans.ts`에 있다.\n`service/gone.ts`와 `GET /api/v1/gone`, `npm run guide`, `npm run gone`\n'
    const refs = refsOf(text, DOC, index)
    expect(refs.links.map((one) => [one.line, one.text, one.sure])).toEqual([
      [5, 'LoanRow', true],
      [5, 'web/src/real/api/loans.ts', true],
    ])
    expect(refs.missing.map((one) => one.text)).toEqual(['service/gone.ts', 'GET /api/v1/gone'])
    expect(missingScripts(text, new Set(['guide'])).map((one) => one.text)).toEqual(['npm run gone'])

    const links = renderLinks({ path: DOC, title: titleOf(text), when: whenOf(text), refs })
    expect(links).toContain(GENERATED_NOTE)
    expect(links).toContain('| 5 | 대출 | `LoanRow` | `web/src/real/api/loans.ts` | 확실 | 같은 줄에 적힌 자리에 정의가 있음 |')
    expect(links).toContain('## 코드에서 찾지 못함')
    const listed = renderIndex([{ path: DOC, title: '대출', when: whenOf(text), refs }], false)
    expect(listed).toContain(`| \`${DOC}\` | 대출 | 대출을 볼 때 | 2 |`)
    expect(listed).not.toContain(WORKFLOWS)
    // 업무 흐름 문서가 있으면 목록의 맨 끝에서 가리킵니다.
    expect(renderIndex([], true).trimEnd().split('\n').at(-1)).toContain(`\`${WORKFLOWS}\``)
  })

  it('가리키는 것이 없는 상대 링크만 알립니다', () => {
    const text = [
      '[있음](../flow/ingest.md) [절](ingest.md#받기) [폴더](../links/) [뿌리에서](/service/README.md) [저장소](../../)',
      '[바깥](https://library.example/a.md) [메일](mailto:desk@library.example) [같은 문서](#받기) `[예시](gone.md)`',
      '```md',
      '[코드 블록](gone.md)',
      '```',
      '[없음](gone.md) [`이름`](../gone/a.md#절 "제목") ![그림](<긴 이름.png>) [밖](../../../x.md) [대소문자](Ingest.md)',
      '[글자 바꿈](%EC%97%86%EC%9D%8C.md) [뿌리 기준으로 적음](guide/flow/ingest.md)',
    ].join('\n')
    expect(missingLinks(text, DOC, index).map((one) => [one.line, one.text])).toEqual([
      [6, 'gone.md'],
      [6, '../gone/a.md#절'],
      [6, '긴 이름.png'],
      [6, '../../../x.md'],
      [6, 'Ingest.md'],
      [7, '%EC%97%86%EC%9D%8C.md'],
      [7, 'guide/flow/ingest.md'],
    ])
  })

  it('guide/ 밖에서는 CLAUDE.md, AGENTS.md, .claude/, docs/workflows/ 를 점검합니다', () => {
    const checked = ['CLAUDE.md', 'web/CLAUDE.md', 'service/AGENTS.md', '.claude/skills/add-api/SKILL.md', 'docs/workflows/01-ingest.md', WORKFLOWS]
    expect([...checked, 'README.md', 'service/README.md', 'service/fixtures/CLAUDE.md', 'docs/other.md', 'docs/workflows/a.png'].filter(isCheckedDoc)).toEqual(checked)
  })
})

describe('코드에서 읽는 것', () => {
  it('줄 머리의 선언과 표의 형식을 읽습니다', () => {
    const text = 'export async function lend() {}\nexport const renew = (id: string) => id\nexport const MAX = 5\ninterface Row {}\n  const inner = 1\n'
    expect(definitionsIn('a.ts', text).map((one) => [one.name, one.exported, one.callable])).toEqual([
      ['lend', true, true],
      ['renew', true, true],
      ['MAX', true, false],
      ['Row', false, false],
    ])
    expect([...tableTypes('export interface Database {\n  loan: LoanTable\n  book: BookTable\n}\n')]).toEqual([
      ['loan', 'LoanTable'],
      ['book', 'BookTable'],
    ])
  })

  it('요청의 뜻을 머리말의 표와 한 줄 주석에서 읽습니다', () => {
    const said = describedIn(
      [
        '/**',
        ' *   GET  /api/v1/loans              대출 목록 · POST 만들기 · DELETE …/:id 지우기',
        ' *   POST /api/v1/loans/:id/hold · release   잠시 멈추기',
        ' *                                 다음 줄로 이어짐',
        ' *   POST /api/v1/loans/:id/answer 답하기 · POST …/undo 되돌리기',
        ' */',
        '/** 연체료 셈.  GET /api/v1/fees/:loanId */',
      ].join('\n'),
    )
    expect(said.get('GET /api/v1/loans')).toBe('대출 목록')
    expect(said.get('POST /api/v1/loans')).toBe('만들기')
    expect(said.get('DELETE /api/v1/loans/:')).toBe('지우기')
    expect(said.get('POST /api/v1/loans/:/release')).toBe('잠시 멈추기 다음 줄로 이어짐')
    expect(said.get('POST /api/v1/loans/:/undo')).toBe('되돌리기')
    expect(said.get('GET /api/v1/fees/:')).toBe('연체료 셈.')
  })

  it('등록한 자리, 위의 주석, 스키마를 읽습니다', () => {
    expect(registeredAt('Error\n    at x (D:\\w\\service\\node_modules\\fastify\\route.js:1:2)\n    at y (file:///D:/w/service/apps/server/src/routes/v1/loans.ts:35:7)')).toEqual({ file: `${SERVER}/routes/v1/loans.ts`, line: 35 })
    expect(commentAbove(['  // ───── 대출 ─────', '', "  app.get('/a')"], 3)).toBe('(구역) 대출')
    expect(commentAbove(['  // 반납하기', "  app.post('/a')"], 2)).toBe('반납하기')
    expect(schemasIn("async (request): Promise<v1.LoanRow> => { parseInput(v1.LoanBody, request.body, '') }")).toEqual({ input: ['v1.LoanBody'], output: ['v1.LoanRow'] })
  })

  it('화면이 부르는 주소를 읽어 등록된 요청에 맞춥니다', () => {
    const text = [
      "const pathOf = (id: string) => `/v1/loans/${encodeURIComponent(id)}`",
      "api.get<{ rows: Row[] }>(`/v1/loans${toQueryString({ q })}`)",
      'api.get<Row>(pathOf(id))',
      'api.post<Row>(`${pathOf(id)}/return`, { at: 1 })',
      "api.get<Row>(all ? '/v1/loans' : '/v1/status?part=1')",
      'api.post<Row>(`/v1/loans/${id}/${action}`, {})',
      "type Action = 'return'",
    ].join('\n')
    const calls = callsIn(text)
    expect(calls.map((one) => `${one.method} ${one.path}`)).toEqual(['GET /api/v1/loans', 'GET /api/v1/loans/:', 'POST /api/v1/loans/:/return', 'GET /api/v1/loans', 'GET /api/v1/status', 'POST /api/v1/loans/:/:'])
    expect(matchCall(calls[5] as { method: string; path: string }, text, index.routes).map((route) => route.url)).toEqual(['/api/v1/loans/:id/return'])
    expect(matchCall(calls[5] as { method: string; path: string }, '', index.routes)).toEqual([])
  })

  it('표와 칸의 뜻을 주석에서 읽습니다', () => {
    const notes = typeNotes("/** 대출 한 건 */\nexport interface LoanTable {\n  id: string\n  /** 돌려줄 날.\n   * 없으면 null */\n  due_at: number | null\n}\n\nexport interface BookTable {\n  id: string\n}\n")
    expect(notes.get('LoanTable')?.what).toBe('대출 한 건')
    expect(notes.get('LoanTable')?.columns.get('due_at')).toBe('돌려줄 날. 없으면 null')
    expect(notes.get('BookTable')?.what).toBe('')
    expect(headNote('/**\n * 이주\n *\n *   loan     대출.\n *            이어지는 말\n *   book     책\n */', 'loan')).toBe('대출. 이어지는 말')
  })
})

describe('쓰는 자리', () => {
  it('생성물의 머리가 있는 .md 만 이 도구가 쓴 것으로 봅니다', () => {
    expect(isGenerated('guide/links/flow/gone.md', `# 이음\n\n${GENERATED_NOTE}\n`)).toBe(true)
    expect(isGenerated('guide/links/flow/memo.md', '# 손으로 쓴 글\n')).toBe(false)
    expect(isGenerated('guide/links/memo.txt', GENERATED_NOTE)).toBe(false)
  })

  it('guide/ 아래의 .md 말고는 쓰지도 지우지도 않습니다', () => {
    for (const path of ['CLAUDE.md', 'guide/../CLAUDE.md', 'service/x.md', 'guide/x.ts', '../guide/x.md']) {
      expect(() => writeGuide(path, '')).toThrow('guide/ 아래의 .md 만 씁니다')
      expect(() => removeGuide(path)).toThrow('guide/ 아래의 .md 만 씁니다')
    }
  })
})
