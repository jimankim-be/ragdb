/** 이음의 규칙. 확실이 되면 안 되는 것을 함께 봅니다. */
import { describe, expect, it } from 'vitest'
import type { ItemId } from '@ragdb/contract'
import { toPathKey } from '@ragdb/core'
import { extractMentions } from '../../drift/mentions.ts'
import { partsOf } from '../../drift/routes.ts'
import { isDistinctName, isTestFile, judgeApi, judgeFile, judgeHere, judgeName, ownerOf, tellsMock, type CodeFile, type CodeRepo, type DocPlace, type RouteRow } from './rules.ts'

const repo = (id: string, root: string, name = id): CodeRepo => ({ id, name, label: name, root, older: false })
const API = repo('loan-api', 'loan-api')
const WEB = repo('loan-web', 'loan-web')
/** 'loan-api/src/fee.ts' → 수집 경로 하나에 든 저장소의 파일 */
const file = (path: string, repoId: string | null = path.split('/')[0] as string): CodeFile => ({ itemId: path as ItemId, sourceId: 'work', repoId, key: toPathKey(path), path, kind: 'code/code', sha256: path })
const doc = (path: string, repoId: string | null = path.split('/')[0] as string, sourceId = 'work'): DocPlace => ({ itemId: path as ItemId, sourceId, repoId, key: toPathKey(path) })
const outside = doc('대출-안내.md', null, 'docs')

const fileOf = (from: DocPlace, written: string, files: CodeFile[], repos = [API, WEB]) => {
  const one = extractMentions(written.startsWith('[') ? written : `\`${written}\``)[0]
  if (one === undefined) throw new Error(written)
  const judged = judgeFile(from, one, files, repos)
  return judged === null ? null : [judged.why, ...judged.at.map((at) => at.path)]
}

describe('파일', () => {
  const late = file('loan-api/src/fee/late.ts')

  it('문서의 폴더나 저장소의 뿌리에서 풀어 그대로 맞으면 확실합니다', () => {
    const others = [late, file('loan-web/src/fee/late.ts')]
    expect(fileOf(doc('loan-api/docs/흐름.md'), 'src/fee/late.ts', others)).toEqual(['path', late.path])
    expect(fileOf(doc('loan-api/docs/흐름.md'), '../src/fee/late.ts', others)).toEqual(['path', late.path])
    expect(fileOf(doc('loan-api/README.md'), '[계산](src/fee/late.ts)', others)).toEqual(['path', late.path])
  })

  it('끝만 맞는 경로는 아마입니다: 남의 폴더의 같은 이름일 수 있습니다', () => {
    expect(fileOf(doc('loan-api/batch/README.md'), 'src/fee/late.ts', [file('loan-api/server/src/fee/late.ts')])).toEqual(['path-end', 'loan-api/server/src/fee/late.ts'])
    expect(fileOf(doc('loan-api/docs/흐름.md'), './fee/late.ts', [late])).toEqual(['path-end', late.path])
  })

  it('문서의 폴더에도 뿌리에도 있으면 하나로 정하지 않습니다', () => {
    const files = [file('loan-api/src/fee.ts'), file('loan-api/batch/src/fee.ts')]
    expect(fileOf(doc('loan-api/batch/README.md'), 'src/fee.ts', files)?.[0]).toBe('many')
  })

  it('다른 저장소의 것은 아마입니다', () => {
    expect(fileOf(doc('loan-web/README.md'), 'src/fee/late.ts', [late])).toEqual(['other-repo', late.path])
    expect(fileOf(doc('loan-web/README.md'), '../loan-api/src/fee/late.ts', [late])).toEqual(['other-repo', late.path])
    expect(fileOf(doc('loan-web/README.md'), 'late.ts', [late])).toEqual(['other-repo', late.path])
  })

  it('저장소 밖 문서는 저장소 이름으로 시작하거나 저장소가 하나뿐일 때만 확실합니다', () => {
    expect(fileOf(outside, 'loan-api/src/fee/late.ts', [late])).toEqual(['path', late.path])
    expect(fileOf(outside, 'src/fee/late.ts', [late])).toEqual(['path-end', late.path])
    expect(fileOf(outside, 'src/fee/late.ts', [late], [API])).toEqual(['path', late.path])
    // 이름이 같은 저장소가 둘이면 어느 것인지 모릅니다.
    expect(fileOf(outside, 'loan-api/src/fee/late.ts', [late], [API, repo('old', 'old/loan-api', 'loan-api')])?.[0]).toBe('path-end')
    // 다른 수집 경로의 문서 폴더에서 푼 경로는 맞는 것이 아닙니다.
    expect(fileOf(doc('loan-api/안내.md', null, 'docs'), 'src/fee/late.ts', [late])?.[0]).toBe('path-end')
  })

  it('파일 이름은 하나뿐일 때만 확실하고, 흔한 이름과 시험 · 배포 폴더의 것은 아마입니다', () => {
    const readme = doc('loan-api/README.md')
    expect(fileOf(readme, 'late.ts', [late, file('loan-web/src/late.ts')])).toEqual(['file-name', late.path])
    expect(fileOf(readme, 'late.ts', [late, file('loan-api/src/old/late.ts')])?.[0]).toBe('many')
    for (const path of ['loan-api/app/settings.json', 'loan-api/deploy/loan-chart.yaml', 'loan-api/tests/loan-seed.ts', 'loan-api/test-data/loans.json', 'loan-api/src/late.test.ts']) {
      expect(fileOf(readme, path.split('/').at(-1) as string, [file(path)])).toEqual(['name-only', path])
    }
    expect(fileOf(doc('loan-web/README.md'), 'settings.json', [file('loan-api/app/settings.json')])).toBeNull()
  })

  it('다섯 곳까지 적고, 넘으면 적지 않습니다. 폴더와 자기 자신도 적지 않습니다', () => {
    const copies = (count: number) => Array.from({ length: count }, (_, at) => file(`loan-api/p${at}/src/fee/late.ts`))
    expect(fileOf(doc('loan-api/README.md'), 'src/fee/late.ts', copies(5))).toHaveLength(6)
    expect(fileOf(doc('loan-api/README.md'), 'src/fee/late.ts', copies(6))).toBeNull()
    expect(fileOf(doc('loan-api/README.md'), 'src/fee/', [late])).toBeNull()
    expect(fileOf(doc('loan-api/src/fee/late.ts'), 'late.ts', [late])).toBeNull()
  })
})

describe('주소', () => {
  const route = (path: string, methods: string, key: string): RouteRow => ({ file: file(path), key, parts: partsOf(key), methods: methods === 'ANY' ? [] : methods.split(',') })
  const apiOf = (from: DocPlace, written: string, rows: RouteRow[], prefixes: string[] = [], here: string[] = [], mocked = false) => {
    const judged = judgeApi(from, { name: written, key: extractMentions(`\`${written}\``)[0]?.key as string }, rows, () => prefixes.map(partsOf), new Set(here as ItemId[]), mocked)
    return judged === null ? null : [judged.why, ...judged.at.map((at) => at.file.path)]
  }
  const inApi = doc('loan-api/docs/api.md')
  const list = route('loan-api/src/loans.ts', 'GET', '/loans')

  it('메서드까지 맞는 등록이 한 파일에만 있으면 확실합니다', () => {
    expect(apiOf(inApi, 'GET /loans', [list, route('loan-web/src/loans.ts', 'GET', '/loans')])).toEqual(['api', list.file.path])
    expect(apiOf(inApi, 'GET /api/v1/loans/{id}', [route('loan-api/src/loans.ts', 'GET,PUT', '/api/v1/loans/:')])).toEqual(['api', 'loan-api/src/loans.ts'])
    expect(apiOf(inApi, 'POST /loans', [list])).toBeNull()
    expect(apiOf(inApi, 'GET /loans/overdue', [route('loan-api/src/loans.ts', 'GET', '/loans/:')])).toBeNull()
    expect(apiOf(inApi, 'GET /loans', [list, route('loan-api/src/old-loans.ts', 'GET', '/loans')])?.[0]).toBe('many')
  })

  it('메서드가 없거나 앞머리를 다른 곳에서 붙이는 주소는 아마입니다', () => {
    expect(apiOf(inApi, '/api/loans', [route('loan-api/src/loans.ts', 'GET', '/api/loans')])).toEqual(['name-only', list.file.path])
    const stats = route('loan-api/src/admin.ts', 'GET', '/stats')
    expect(apiOf(inApi, 'GET /holds/stats', [stats], ['/holds', '/admin'])).toEqual(['path-end', stats.file.path])
    expect(apiOf(inApi, 'GET /holds/stats', [stats])).toBeNull()
    expect(apiOf(inApi, 'GET /api/loans', [list], ['/api'])).toEqual(['api', list.file.path])
    expect(apiOf(inApi, 'GET /holds', [route('loan-api/src/holds.ts', 'GET', '/')], ['/holds'])).toBeNull()
  })

  it('가짜 서버를 말하는 글의 주소는 이어진 파일이 가짜 서버의 것일 때만 확실합니다', () => {
    expect(apiOf(inApi, 'GET /loans', [list], [], [], true)).toEqual(['name-only', list.file.path])
    const mock = route('loan-api/src/mocks/handlers.ts', 'GET', '/loans')
    expect(apiOf(inApi, 'GET /loans', [mock], [], [], true)).toEqual(['api', mock.file.path])
    for (const text of ['web/src/mocks/README.md', '가짜 서버의 주소', '5. 가짜 데이터 계층', 'MSW 가 가로챕니다', 'test fixtures']) expect([text, tellsMock(text)]).toEqual([text, true])
    for (const text of ['docs/대출-흐름.md', '대출 목록', 'mockingbird', 'hammock/README.md']) expect([text, tellsMock(text)]).toEqual([text, false])
  })

  it('저장소 밖 문서의 짧은 주소는 같은 절에 그 파일이 있을 때만 적습니다', () => {
    const projects = route('loan-api/src/projects.ts', 'GET', '/projects')
    expect(apiOf(outside, 'GET /projects', [projects])).toBeNull()
    expect(apiOf(outside, 'GET /projects', [projects], [], [projects.file.path])).toEqual(['api', projects.file.path])
    expect(apiOf(outside, 'GET /api/projects', [route('loan-api/src/projects.ts', 'GET', '/api/projects')])).toEqual(['api', projects.file.path])
  })
})

describe('이름', () => {
  const at = (...paths: string[]) => paths.map((path) => ({ file: file(path), line: 3 }))

  it('같은 절의 파일 안에 있으면 확실하고, 두 파일에 있으면 아마입니다', () => {
    expect(judgeHere(at('loan-api/src/fee.ts'))?.why).toBe('name-in-file')
    expect(judgeHere(at('loan-api/src/fee.ts', 'loan-api/src/old.ts'))?.why).toBe('many')
    expect(judgeHere([])).toBeNull()
    // 같은 절에 끝만 맞은 다른 파일에도 정의가 있으면 어느 것인지 모릅니다.
    expect(judgeHere(at('loan-api/src/fee.ts'), at('loan-api/src/store/rows.ts'))).toMatchObject({ why: 'many', at: [{}, {}] })
    expect(judgeHere([], at('loan-api/src/store/rows.ts'))).toBeNull()
  })

  it('이름 하나만 맞은 것은 늘 아마입니다', () => {
    const readme = doc('loan-api/README.md')
    expect(judgeName(readme, 'calcLateFee', at('loan-api/src/fee.ts', 'loan-web/src/fee.ts'))).toMatchObject({ why: 'name-only', at: [{ file: { path: 'loan-api/src/fee.ts' } }] })
    expect(judgeName(readme, 'calcLateFee', at('loan-web/src/fee.ts'))?.why).toBe('other-repo')
    expect(judgeName(readme, 'calcLateFee', at('loan-api/a.ts', 'loan-api/b.ts'))?.why).toBe('many')
    expect(judgeName(readme, 'calcLateFee', at('loan-api/tests/helpers.ts'))).toBeNull()
    expect(judgeName(readme, 'cancel', at('loan-api/src/fee.ts'))).toBeNull()
    expect(judgeName(readme, 'calcLateFee', at(...Array.from({ length: 6 }, (_, no) => `loan-api/${no}.ts`)))).toBeNull()
  })

  it('짧거나 한 낱말인 이름, 시험 파일, 함께 적은 클래스를 가립니다', () => {
    expect(['calcLateFee', 'late_fee', 'LoanService', 'loans', 'dueAt', 'Renewal'].map(isDistinctName)).toEqual([true, true, true, false, false, false])
    expect(['src/FeeTest.java', 'src/fee.spec.ts', 'tests/fee.ts', 'test_fee.py', 'src/latest.ts', 'src/contest/fee.ts'].map((path) => isTestFile({ path, kind: 'code/code' }))).toEqual([true, true, true, true, false, false])
    expect(ownerOf('`HoldService.cancelHold()` 를 부릅니다', 'cancelHold')).toBe('HoldService')
    expect(ownerOf('`holds.cancelHold()` 를 부릅니다', 'cancelHold')).toBeNull()
    expect(ownerOf('`cancelHold`', 'cancelHold')).toBeNull()
  })
})
