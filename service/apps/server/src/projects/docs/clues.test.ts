/**
 * 문서 갈래의 단서 — 맞아야 할 것과 걸리지 않아야 할 것. 자료는 모두 지어낸 것(가상의 도서관 대출 업무)입니다.
 * 여기서 확실의 틀린 수가 0 이라는 것은 이 자료에서의 말입니다. 실제 자료의 적중률은 아닙니다.
 */
import { describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { cluesOf, isBoilerplate, isBundledPath, isClueless, isSpecCandidate, mailAddresses, mailboxOwnerDomain, mailDomainOf, mailSideOf, sameNameKey, shapeOf, specOf, type ClueInput } from './clues.ts'

const extensionOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''
const input = (path: string, over: Partial<ClueInput> = {}): ClueInput => ({ path, extension: extensionOf(path), repoName: 'loan-api', title: null, spec: null, shape: null, mail: null, echoed: false, ...over })
/** 권하는 것 한 줄: '확실 api spec-openapi' · '아마 flow name 절차' · '없음' */
const first = (path: string, over: Partial<ClueInput> = {}, type: v1.ProjectTypeKey = 'dev'): string => {
  const hint = cluesOf(input(path, over), type)[0]
  return hint === undefined ? '없음' : [hint.sure ? '확실' : '아마', hint.kind, hint.clue, hint.words.join('·')].filter((part) => part !== '').join(' ')
}
const outside = { repoName: null, mail: 'outside' } as const

const OPENAPI = 'openapi: 3.0.3\ninfo:\n  title: 대출\npaths:\n  /loans:\n    get: {}\n'
const PROTO = 'syntax = "proto3";\nservice LoanService {\n  rpc GetLoan (GetLoanRequest) returns (Loan) {}\n}\n'

describe('명세 파일', () => {
  it.each<[string, string, v1.DocSpec | null]>([
    ['openapi.yaml', OPENAPI, 'openapi'],
    ['openapi.yaml', `\uFEFF# 대출\r\n---\r\n${OPENAPI.replace(/\n/g, '\r\n')}`, 'openapi'],
    ['loans.yml', `"openapi": "3.1.0"\n'webhooks': {}\n`, 'openapi'],
    ['swagger.json', '{"swagger":"2.0","paths":{"/loans":{}}}', 'openapi'],
    ['components.json', '{"openapi":"3.0.0","components":{}}', 'openapi'],
    ['loan.proto', PROTO, 'proto'],
    ['loan.graphql', 'type Query {\n  loans: [Loan]\n}', 'graphql'],
    ['loan.gql', 'schema @link(url: "https://loan.example") {\n  query: Root\n}', 'graphql'],
    // 걸리지 않아야 하는 것
    ['tsconfig.json', '{"compilerOptions":{"paths":{"@/*":["src/*"]}}}', null],
    ['tsconfig.json', '{\n  // 주석\n  "compilerOptions": { "paths": {} }\n}', null],
    ['.github/workflows/ci.yml', 'on:\n  push:\n    paths:\n      - src/**\njobs: {}\n', null],
    ['paths.yaml', 'paths:\n  /loans: {}\n', null],
    ['config.yaml', 'openapi: true\npaths: {}\n', null],
    ['generator.yaml', 'openapi: 3.0.3\noutput: src\n', null],
    ['gateway.yaml', `spec:\n${OPENAPI.split('\n').map((line) => `  ${line}`).join('\n')}`, null],
    ['two.yaml', 'openapi: 3.0.0\n---\npaths: {}\n', null],
    ['old.json', '{"swagger":"1.2","paths":{}}', null],
    ['broken.json', '{"openapi":"3.0.0","paths":', null],
    ['nested.json', '{"docs":{"openapi":"3.0.0","paths":{}}}', null],
    ['list.json', '[{"openapi":"3.0.0","paths":{}}]', null],
    ['message.proto', 'message Loan { string id = 1; }', null],
    ['comment.proto', '// service A { rpc B (C) returns (D); }\nmessage Loan {}', null],
    ['empty.proto', 'service LoanService {}\nmessage rpc { string rpc = 1; }', null],
    ['query.graphql', 'query Loans { loans { id } }\nmutation Lend { lend { id } }', null],
    ['client.graphql', 'extend type Query {\n  isOpen: Boolean\n}', null],
    ['note.graphql', '# type Query\nfragment Loan on Loan { id }', null],
    ['vendor/loan.proto', PROTO, null],
    ['third_party/googleapis/loan.proto', PROTO, null],
    ['tests/openapi.yaml', OPENAPI, null],
    ['openapi.test.yaml', OPENAPI, null],
    ['openapi.md', OPENAPI, null],
    // 화면이 보내는 질의에도 schema 라는 칸이 있을 수 있습니다. 맨 바깥의 정의만 봅니다.
    ['field.graphql', 'query Loans {\n  library {\n    schema {\n      name\n    }\n  }\n}', null],
    ['named.graphql', 'query schema {\n  loans { id }\n}', null],
    ['bare.graphql', '{\n  schema { query: name }\n}', null],
    ['root.graphql', 'type Loan { id: ID }\nschema {\n  mutation: Root\n}', 'graphql'],
    ['only.graphql', 'extend schema { query: Root }', null],
    ['third-party/loan.proto', PROTO, null],
    ['thirdparty/loan.proto', PROTO, null],
    ['vendors/loan.proto', PROTO, null],
    ['grpc/loan.proto', PROTO, 'proto'],
  ])('%s → %#', (path, text, spec) => {
    expect(specOf(path, extensionOf(path), text)).toBe(spec)
  })

  it('안을 읽어 볼 파일만 고릅니다', () => {
    const at = (path: string, size = 100): boolean => isSpecCandidate(path, extensionOf(path), size)
    expect(['docs/api-spec.yaml', 'spec/openapi.yaml', 'tsconfig.json', 'loan.proto', 'loan.gql'].filter((path) => !at(path))).toEqual([])
    expect(['package.json', 'web/package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'fixtures/a.json', 'node_modules/x/openapi.json', 'README.md'].filter((path) => at(path))).toEqual([])
    expect(at('openapi.yaml', 5 * 1024 * 1024 + 1)).toBe(false)
    expect(isBundledPath('latest/contest.yaml')).toBe(false)
  })
})

describe('안의 꼴', () => {
  const terms = '# 용어\n\n| 용어 | 뜻 |\n|---|---|\n| 대출 | 책을 빌려 줌 |\n| 연체 | 돌려줄 날이 지남 |\n'
  const routes = (count: number): string => Array.from({ length: count }, (_, n) => `- \`GET /loans/${n}\``).join('\n')
  it.each<[string, string, v1.DocShape | null]>([
    ['용어 표', terms, 'terms-table'],
    ['영문 용어 표', '| Term | Definition |\n| --- | :---: |\n| loan | lending |\n| due | date |', 'terms-table'],
    ['표가 글의 절반이 안 됨', `${terms}\n${'이 글은 대출 업무를 길게 풀어 적은 글입니다. '.repeat(20)}`, null],
    ['설정 표', '| 항목 | 설명 |\n|---|---|\n| a | b |\n| c | d |', null],
    ['주소 다섯', routes(5), 'routes'],
    ['주소 넷', routes(4), null],
    ['같은 주소를 다섯 번', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => `${method} /loans`).join('\n'), null],
    ['표에 적은 주소', Array.from({ length: 5 }, (_, n) => `| GET | \`/loans/${n}\` | 조회 |`).join('\n'), 'routes'],
    ['순서도', '```mermaid\nflowchart TD\n  A --> B\n```', 'flow-chart'],
    ['차례 그림', '```mermaid\n%% 대출\nsequenceDiagram\n  A->>B: 대출\n```', 'flow-chart'],
    ['plantuml', '@startuml\nA -> B\n@enduml', 'flow-chart'],
    ['구조 그림', '```mermaid\nerDiagram\n  LOAN ||--o{ BOOK : has\n```', 'design-chart'],
    ['순서도와 구조 그림', '```mermaid\nclassDiagram\n```\n\n```mermaid\ngraph LR\n```', 'flow-chart'],
    ['다른 그림', '```mermaid\npie\n  "a": 1\n```', null],
    ['그냥 글', '# 대출\n\nflowchart 를 그립니다.', null],
  ])('%s', (_name, text, shape) => {
    expect(shapeOf(text)).toBe(shape)
    expect(shapeOf(text.replace(/\n/g, '\r\n'))).toBe(shape)
  })
})

describe('메일의 첨부', () => {
  it('주소를 읽습니다. 이름 자리에 적힌 주소는 치지 않습니다', () => {
    expect(mailAddresses('김대출 <Kim@Library.example>, "a@fake.example" <lee@partner.example>; park@library.example')).toEqual(['kim@library.example', 'lee@partner.example', 'park@library.example'])
    expect(mailDomainOf('"lee@library.example" <x@partner.example>')).toBe('partner.example')
    expect(mailDomainOf('보낸이 없음')).toBe('')
  })

  it('안과 바깥을 가립니다. 가리지 못하면 모름입니다', () => {
    expect(mailSideOf('partner.example', 'library.example')).toBe('outside')
    expect(mailSideOf('library.example', 'library.example')).toBe('ours')
    for (const [sender, owner] of [['', 'library.example'], ['partner.example', null], ['partner.example', 'gmail.com'], ['gmail.com', 'library.example'], ['mail.library.example', 'library.example'], ['a.library.co.kr', 'b.library.co.kr']] as const) expect([sender, mailSideOf(sender, owner)]).toEqual([sender, 'unknown'])
    expect(mailSideOf('partner.co.kr', 'library.co.kr')).toBe('outside')
  })

  it('메일함 주인은 10통 이상이고 6할 이상에 나오는 주소입니다', () => {
    const mails = (count: number, from: (n: number) => string, to: string): string[][] => Array.from({ length: count }, (_, n) => [from(n), to, ''])
    expect(mailboxOwnerDomain(mails(10, (n) => `a${n}@partner${n}.example`, 'me@library.example'))).toBe('library.example')
    expect(mailboxOwnerDomain(mails(9, (n) => `a${n}@partner${n}.example`, 'me@library.example'))).toBeNull()
    expect(mailboxOwnerDomain([...mails(10, (n) => `a${n}@p.example`, 'me@library.example'), ...mails(10, (n) => `b${n}@p.example`, 'team@library.example')])).toBeNull()
    // 한 사람하고만 주고받은 메일함은 누가 주인인지 모릅니다.
    expect(mailboxOwnerDomain(mails(12, () => 'lee@partner.example', 'me@library.example'))).toBeNull()
  })

  it('한 고객과 우리 직원 여럿이 주고받은 메일함에서 고객을 주인으로 잡지 않습니다', () => {
    const staff = (n: number): string => `staff${n % 6}@library.example`
    const shared = Array.from({ length: 12 }, (_, n) => (n % 2 === 0 ? [staff(n), 'lee@partner.example', ''] : ['lee@partner.example', staff(n), '']))
    expect(mailboxOwnerDomain(shared)).toBeNull()
    // 3할이 되지 않는 조직과 공용 메일은 막지 않습니다.
    const own = (other: (n: number) => string): string[][] => Array.from({ length: 20 }, (_, n) => [other(n), 'me@library.example', ''])
    expect(mailboxOwnerDomain(own((n) => (n < 5 ? 'lee@partner.example' : `a@p${n}.example`)))).toBe('library.example')
    expect(mailboxOwnerDomain(own((n) => (n < 6 ? 'lee@partner.example' : `a@p${n}.example`)))).toBeNull()
    expect(mailboxOwnerDomain(own((n) => `reader${n}@gmail.com`))).toBe('library.example')
  })

  it('메일링 리스트의 주소는 주인이 아니고, 주인을 가리지도 않습니다', () => {
    for (const list of ['loan@googlegroups.com', 'loan@lists.library.example', 'loan@groups.io']) {
      expect([list, mailboxOwnerDomain(Array.from({ length: 12 }, (_, n) => [`a@p${n}.example`, list, '']))]).toEqual([list, null])
    }
    expect(mailboxOwnerDomain(Array.from({ length: 12 }, (_, n) => [`a@p${n}.example`, 'me@library.example', 'loan@googlegroups.com']))).toBeNull()
  })

  it('되돌아온 우리 문서는 이름의 판 · 날짜 표지를 떼고 봅니다', () => {
    for (const name of ['대출_흐름.docx', '대출 흐름 v2.pdf', '대출 흐름_20260105.docx', '대출 흐름 (1).docx', '대출 흐름_최종_회신.docx']) expect([name, sameNameKey(name)]).toEqual([name, '대출 흐름'])
    expect(sameNameKey('v2.pdf')).toBe('v2')
  })
})

describe('그 밖의 문서', () => {
  it('상투 문서와 단서를 보지 않는 파일', () => {
    const plain = (name: string, inRepo = true): boolean => isBoilerplate(name, extensionOf(name), inRepo)
    expect(['LICENSE', 'LICENSE-MIT', 'license.txt', 'CHANGELOG.md', 'CHANGELOG.ko.md', 'CODE_OF_CONDUCT.md', 'contributing.md', 'NOTICE', 'SECURITY.md'].filter((name) => !plain(name))).toEqual([])
    expect(['security-design.md', 'notice-board.md', 'README.md', 'license.pdf'].filter((name) => plain(name))).toEqual([])
    expect(plain('notice.txt', false)).toBe(false)
    expect(plain('LICENSE.txt', false)).toBe(true)
    expect(['requirements.txt', 'requirements-dev.txt', 'CMakeLists.txt', 'robots.txt'].filter((name) => !isClueless(name))).toEqual([])
    expect(isClueless('requirements.md')).toBe(false)
  })
})

describe('단서 하나', () => {
  it.each<[string, string]>([
    ['docs/대출-흐름.md', '아마 flow name 흐름'],
    ['docs/loan-workflow.md', '아마 flow name workflow'],
    ['docs/LoanFlow.md', '아마 flow name flow'],
    ['docs/대출 워크플로우.md', '아마 flow name 워크플로우'],
    ['docs/loan-api-spec.md', '아마 api name api'],
    ['docs/API명세.docx', '아마 api name api'],
    ['docs/인터페이스_정의서.xlsx', '아마 api name 인터페이스 정의'],
    ['docs/용어집.md', '아마 terms name 용어'],
    ['docs/요구사항 명세서.docx', '아마 domain name 요구사항'],
    ['docs/API 연동 절차.md', '아마 flow name 절차'],
    ['docs/연체 절차 설계.md', '아마 design name 설계'],
    ['고객사_API_규격.pdf', '아마 received name-received 고객사_'],
    // 걸리지 않아야 하는 것
    ['docs/현금흐름.xlsx', '없음'],
    ['docs/현금_흐름.xlsx', '없음'],
    ['docs/구조조정.docx', '없음'],
    ['docs/거래명세서.pdf', '없음'],
    ['docs/요구불 예금.pdf', '없음'],
    ['docs/capital.md', '없음'],
    ['docs/redesigned.md', '없음'],
    ['docs/overflow.md', '없음'],
    ['docs/명세.md', '없음'],
    ['requirements.txt', '없음'],
    ['src/design/README.md', '없음'],
    ['packages/loan/design/button.md', '없음'],
    ['examples/api.md', '없음'],
    ['docs/fixtures/대출-흐름.md', '없음'],
  ])('%s → %s', (path, line) => {
    expect(first(path)).toBe(line)
  })

  it('설계 폴더는 저장소 안의 글 문서이고, 뿌리 바로 아래이거나 docs 아래일 때만 확실입니다', () => {
    for (const path of ['adr/0001-대출.md', 'services/loan/adrs/0002.adoc', 'design/대출.md', 'docs/architecture/대출.rst', 'packages/loan/문서/design/대출.mdx']) expect([path, first(path)]).toEqual([path, '확실 design folder-design'])
    expect(first('docs/design/대출.pdf')).toBe('없음')
    expect(first('docs/design/대출.md', { repoName: null })).toBe('없음')
    expect(first('vendor/lib/docs/adr/0001.md')).toBe('아마 design folder-design')
  })

  it('설계 폴더라도 남의 것일 수 있는 자리나 상투 이름이면 아마입니다', () => {
    for (const path of ['generated/docs/adr/0001.md', 'docs/samples/design/대출.md', 'docs/adr/README.md', 'docs/adr/index.md', 'docs/adr/0000-template.md', 'docs/design/템플릿.md', 'docs/design/할 일.md']) expect([path, first(path)]).toEqual([path, '아마 design folder-design'])
    for (const path of ['docs/adr/0003-template-engine.md', 'docs/design/indexing.md', 'docs/design/대출 요청 처리.md']) expect([path, first(path)]).toEqual([path, '확실 design folder-design'])
  })

  it('README 의 제목에서 저장소와 패키지의 이름을 뺍니다', () => {
    expect(first('README.md', { repoName: 'loan-flow', title: 'loan-flow' })).toBe('없음')
    expect(first('README.md', { repoName: 'loan flow', title: 'Loan Flow 안내' })).toBe('없음')
    expect(first('packages/loan-api/README.md', { title: 'Loan API 쓰는 법' })).toBe('없음')
    expect(first('README.md', { title: '@library/other-flow' })).toBe('없음')
    expect(first('README.md', { title: 'loan-api 연체 절차' })).toBe('아마 flow title 절차')
  })
})

describe('단서가 겹칠 때', () => {
  it('확실이 둘이면 받은 자료를 먼저 권하는 아마입니다', () => {
    expect(cluesOf(input('메일.eml!/첨부/openapi.yaml', { ...outside, spec: 'openapi' }), 'dev')).toEqual([
      { kind: 'received', clue: 'mail-outside', words: [], sure: false },
      { kind: 'api', clue: 'spec-openapi', words: [], sure: false },
    ])
  })

  it('명세와 바깥에서 받은 것은 이름이 무엇이든 확실이고, 설계 폴더는 다른 갈래를 가리키면 내립니다', () => {
    expect(first('docs/대출-흐름.yaml', { spec: 'openapi' })).toBe('확실 api spec-openapi')
    expect(first('메일.eml!/첨부/대출 절차.docx', outside)).toBe('확실 received mail-outside')
    expect(first('design/용어집.md')).toBe('아마 terms name 용어')
    expect(first('design/대출.md', { title: '대출 용어' })).toBe('아마 design folder-design')
    expect(first('design/대출 설계.md', { title: '대출 구조도', shape: 'design-chart' })).toBe('확실 design folder-design')
  })

  it('되돌아온 우리 문서, 가리지 못한 첨부, 남의 것일 수 있는 자리의 명세는 아마입니다', () => {
    expect(first('메일.eml!/첨부/대출.docx', { ...outside, echoed: true })).toBe('아마 received mail-outside')
    expect(first('메일.eml!/첨부/대출.docx', { repoName: null, mail: 'unknown' })).toBe('아마 received mail-unknown')
    expect(first('메일.eml!/첨부/대출.docx', { repoName: null, mail: 'ours' })).toBe('없음')
    for (const folder of ['dist', 'generated', 'external', 'clients', 'partners', 'out', 'target', 'client', 'partner', 'deps', 'sub-modules', 'samples', 'mocks', 'proto/google/api', 'proto/grpc/health/v1']) expect(first(`${folder}/openapi.yaml`, { spec: 'openapi' })).toBe('아마 api spec-openapi')
  })

  it('이름 → 첫 제목 → 안의 꼴 차례이고, 뒤의 갈래도 남아 있습니다', () => {
    expect(cluesOf(input('docs/대출 절차.md', { title: '대출 설계', shape: 'routes' }), 'dev').map((hint) => `${hint.kind} ${hint.clue}`)).toEqual(['flow name', 'design title', 'api shape-routes'])
  })

  it('기본 형식에는 그 형식의 갈래만 나옵니다', () => {
    expect(first('회의록 0105.docx', { repoName: null }, 'basic')).toBe('아마 decided name 회의록')
    expect(first('대출 정책.docx', { repoName: null }, 'basic')).toBe('아마 decided name 정책')
    expect(first('adr/0001.md', {}, 'basic')).toBe('아마 decided folder-design')
    expect(first('openapi.yaml', { spec: 'openapi' }, 'basic')).toBe('없음')
    expect(first('대출.md', { shape: 'design-chart' }, 'basic')).toBe('없음')
    expect(first('메일.eml!/첨부/대출.docx', outside, 'basic')).toBe('확실 received mail-outside')
  })
})

describe('지어낸 자료 100개 남짓', () => {
  // 알아서 나뉘면 안 되는 것: 이름 스물다섯에 자리 넷. 확실이 하나라도 나오면 그 단서를 아마로 내립니다.
  const names = ['대출', '연체 안내', 'README', 'index', '회의록', '현금흐름', '거래명세서', 'capital', 'loan-api', 'design', 'architecture', '용어집', 'openapi', 'adr', '정책', 'flow', '견적서', 'notes', '설계', 'todo', 'swagger', '인수인계', 'overview', 'faq', '절차']
  const places = ['docs', 'src/design', 'packages/ui/architecture', 'src/components/design/icons']
  it('확실이 하나도 나오지 않습니다', () => {
    const wrong = names.flatMap((name) => places.map((place) => `${place}/${name}.md`)).filter((path) => cluesOf(input(path, { title: `${path} 안내` }), 'dev').some((hint) => hint.sure))
    expect(names.length * places.length).toBe(100)
    expect(wrong).toEqual([])
  })
})
