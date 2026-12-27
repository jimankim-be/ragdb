/**
 * 문서 어긋남 찾기 — 이름 뽑기 규칙(단위)과, 실제 장부·실제 일꾼으로 한 번 돌려 보기(포트는 열지 않음).
 * 넣는 자료는 운영체제 임시 폴더에 코드로 만든 가상의 도서관 대출 서비스입니다.
 */
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ItemId, ProductProjectId, v1 } from '@ragdb/contract'
import { unwrap, withProject } from '@ragdb/core'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, type Services } from '../main.ts'
import { driftNotice } from '../projects/guide.ts'
import { createDrift, sameApi } from './drift.ts'
import { extractMentions } from './mentions.ts'
import { apiKey, extractCodeNames } from './names.ts'

describe('코드에서 이름 뽑기', () => {
  it('함수·클래스·API 주소·환경 변수·상수를 줄 번호와 함께 뽑습니다', () => {
    const names = extractCodeNames(
      'src/loan/fee.ts',
      [
        'export const MAX_RENEWALS = 2',
        'export function calcLateFee(days: number): number {',
        '  return days * Number(process.env.LATE_FEE_PER_DAY)',
        '}',
        'export class LoanService {',
        '  async renewLoan(id: string): Promise<void> {',
        '  }',
        '}',
        "router.get('/api/v1/loans/:id', handler)",
        'const pick = (a: number) => a',
      ].join('\n'),
    )
    const of = (kind: string): string[] => names.filter((one) => one.kind === kind).map((one) => `${one.name}@${one.line}`)
    expect(of('function')).toEqual(['calcLateFee@2', 'renewLoan@6', 'pick@10'])
    expect(of('class')).toEqual(['LoanService@5'])
    expect(of('const')).toEqual(['MAX_RENEWALS@1'])
    expect(of('env')).toEqual(['LATE_FEE_PER_DAY@3'])
    expect(of('api')).toEqual(['GET /api/v1/loans/:id@9'])
  })

  it('파이썬·SQL·설정 파일·환경 변수 본보기 파일에서도 뽑고, 잠금 파일은 건너뜁니다', () => {
    expect(extractCodeNames('app/fee.py', "class FeeRule:\n    def late_fee(self, days):\n        return os.environ['FEE_RATE']\n").map((one) => `${one.kind}:${one.name}`)).toEqual(['class:FeeRule', 'function:late_fee', 'env:FEE_RATE'])
    expect(extractCodeNames('db/schema.sql', 'CREATE TABLE IF NOT EXISTS loan_history (id int);').map((one) => `${one.kind}:${one.name}`)).toEqual(['table:loan_history'])
    expect(extractCodeNames('config/app.yaml', 'server:\n  port: 8080\n  host: x\nloan:\n  max_days: 14\n').map((one) => one.name)).toEqual(['server', 'server.port', 'server.host', 'loan', 'loan.max_days'])
    expect(extractCodeNames('.env.example', 'LOAN_DB_URL=\n# SMTP_HOST=\n').map((one) => `${one.kind}:${one.name}`)).toEqual(['env:LOAN_DB_URL', 'env:SMTP_HOST'])
    expect(extractCodeNames('package-lock.json', '{"name":"x"}')).toEqual([])
  })

  it('API 주소는 변수 자리를 하나로 보고, 앞머리를 한쪽만 적어도 같은 길로 봅니다', () => {
    expect(apiKey('/api/v1/Loans/{loanId}/')).toBe('/api/v1/loans/:')
    expect(apiKey('loans/:id?x=1')).toBe('/loans/:')
    expect(sameApi('/api/v1/loans/:', '/loans/:')).toBe(true)
    expect(sameApi('/api/v1/loans/:', '/api/v1/members/:')).toBe(false)
    expect(sameApi('/api/v1/loans/:', '/:')).toBe(false)
  })
})

describe('문서에 적힌 이름 뽑기', () => {
  it('경로·API 주소·대문자 이름은 어디서든, 함수·클래스·설정 열쇠는 코드 표시 안에서 뽑습니다', () => {
    const mentions = extractMentions(
      [
        '# 대출 서비스 안내',
        '연체료는 `calcLateFee()` 가 계산하고 `LoanService.renewLoan()` 이 연장합니다.',
        '설정은 `server.port` 와 LATE_FEE_PER_DAY 를 봅니다. 자세한 것은 src/loan/fee.ts 참고.',
        'GET /api/v1/loans/{id} 로 조회합니다. https://docs.library.example/a/b.md 는 주소라 뺍니다.',
        '```',
        'const x = unrelatedCall() // config/app.yaml',
        '```',
        'LoanController 가 받습니다. GitHub 과 JavaScript 는 이름이 아닙니다.',
      ].join('\n'),
    )
    expect(mentions.map((one) => `${one.kind}:${one.name}@${one.line}${one.inCode ? '*' : ''}`)).toEqual([
      'function:calcLateFee@2*',
      'class:LoanService@2*',
      'function:renewLoan@2*',
      'config:server.port@3*',
      'file:src/loan/fee.ts@3',
      'env:LATE_FEE_PER_DAY@3',
      'api:GET /api/v1/loans/{id}@4',
      'file:config/app.yaml@6*',
      'class:LoanController@8',
    ])
  })
})

// ───────────────────────────── 한 번 돌려 보기 ─────────────────────────────

let temp: TempHome
let work: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-drift-')
  work = createTempDir('ragdb-drift-work-')
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  work.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body: unknown, status = 200): Promise<T> {
  const response = await (app as FastifyInstance).inject({ method, url, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}

function put(rel: string, text: string, mtime?: Date): void {
  const path = join(work.path, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  if (mtime !== undefined) utimesSync(path, mtime, mtime)
}

async function receive(sourceId: string): Promise<void> {
  await call<v1.ReceiveSourceResponse>('POST', `/api/v1/sources/${sourceId}/receive`, {})
  for (const begun = Date.now(); ; ) {
    const status = await call<v1.StatusResponse>('GET', '/api/v1/status', undefined)
    if (status.batches.length === 0) return
    if (Date.now() - begun > 60_000) throw new Error('묶음이 끝나지 않았습니다')
    await sleep(40)
  }
}

/** 받기가 이어 둔 뒤의 견주기(drift_sync)가 끝난 다음에 견줍니다. 겹쳐 돌면 '남은 것'이 잠깐 다시 생길 수 있습니다 */
async function syncAll(): Promise<void> {
  const db = (services as Services).store.db
  for (const begun = Date.now(); ; ) {
    if ((await db.selectFrom('job').select('id').where('kind', 'in', ['finish_batch', 'drift_sync']).where('status', 'in', ['queued', 'leased']).limit(1).execute()).length === 0) break
    if (Date.now() - begun > 60_000) throw new Error('뒤에서 도는 견주기가 끝나지 않았습니다')
    await sleep(40)
  }
  for (let round = 0; round < 50; round += 1) {
    const result = await call<v1.DriftSyncResponse>('POST', '/api/v1/drift/sync', {})
    if (result.pending === 0) return
  }
  throw new Error('살피기가 끝나지 않았습니다')
}

describe('어긋남 찾기(끝에서 끝까지)', () => {
  it('문서에 적힌 이름이 코드에 없으면 후보로, 코드에서 없어지면 마지막으로 보인 곳과 함께 알리고, 무시하면 빠집니다', async () => {
    const old = new Date('2025-01-10T00:00:00Z')
    put('loans/src/fee.ts', 'export function calcLateFee(days: number): number {\n  return days * Number(process.env.LATE_FEE_PER_DAY)\n}\nexport function waiveFee(): void {}\n')
    put('loans/src/routes.ts', "router.get('/api/v1/loans/:id', show)\nrouter.post('/api/v1/loans/:id/renew', renew)\n")
    put('loans/config/app.yaml', 'server:\n  port: 8080\n')
    put(
      'loans/docs/연체료 안내.md',
      ['# 연체료 안내', '', '연체료는 `calcLateFee()` 로 계산하고 `waiveFee()` 로 면제합니다.', '`refundDeposit()` 은 보증금을 돌려줍니다.', '설정은 src/fee.ts 와 src/policy.ts, 환경 변수 LATE_FEE_PER_DAY 와 `LOAN_GRACE_DAYS` 를 봅니다.', 'GET /api/v1/loans/{id} · POST /api/v1/loans/{id}/cancel', '`server.port` 를 바꿀 수 있습니다.'].join('\n'),
      old,
    )
    put('메모/장보기.md', '`buyMilk()` 와 src/none.ts 는 코드와 상관없는 메모입니다.\n')

    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })
    await receive(source.sourceId)
    await syncAll()

    const first = await call<v1.DriftResponse>('GET', '/api/v1/drift', undefined)
    expect(first.state.pending).toBe(0)
    expect(first.state.codeFiles).toBe(3)
    expect(first.docs.map((doc) => doc.fileName)).toEqual(['연체료 안내.md'])
    const doc = first.docs[0] as v1.DriftDoc
    expect(doc.findings.map((one) => `${one.kind}:${one.name}:${one.status}:${one.confidence}@${one.line}`).sort()).toEqual(
      ['api:POST /api/v1/loans/{id}/cancel:absent:low@6', 'env:LOAN_GRACE_DAYS:absent:low@5', 'file:src/policy.ts:absent:low@5', 'function:refundDeposit:absent:low@4'].sort(),
    )
    expect(doc.findings.every((one) => one.decidedBy === 'rule' && one.evidence !== '')).toBe(true)
    expect(doc.findings.find((one) => one.name === 'refundDeposit')?.lineText).toContain('보증금')
    // 찾지 못했을 뿐 틀렸다는 근거가 없으니 확실한 것은 하나도 없습니다.
    expect(first.summary).toMatchObject({ findings: 4, sure: 0, unsure: 4, sureDocs: 0, unsureDocs: 1, stale: 1, sureStale: 0 })
    expect(doc).toMatchObject({ sure: 0, unsure: 4 })
    expect(doc.present).toBe(6)
    // 문서는 2025-01, 가리키는 코드는 방금 만든 파일 → 오래됐을 수 있음
    expect(doc.stale?.gapDays).toBeGreaterThan(90)
    expect(doc.stale?.sure).toBe(false)
    expect(doc.stale?.codePath).toContain('loans/')
    expect(doc.stale?.docAt).toBe('2025-01-10T00:00:00.000Z')

    // 코드에서 함수 하나와 파일 하나를 없애고 다시 받습니다.
    put('loans/src/fee.ts', 'export function calcLateFee(days: number): number {\n  return days * Number(process.env.LATE_FEE_PER_DAY)\n}\n')
    rmSync(join(work.path, 'loans/config/app.yaml'))
    await receive(source.sourceId)
    await syncAll()
    const second = await call<v1.DriftResponse>('GET', '/api/v1/drift', undefined)
    const gone = (second.docs[0] as v1.DriftDoc).findings.filter((one) => one.status === 'gone')
    expect(gone.map((one) => `${one.kind}:${one.name}:${one.confidence}`).sort()).toEqual(['config:server.port:high', 'function:waiveFee:high'])
    const waive = gone.find((one) => one.name === 'waiveFee') as v1.DriftFinding
    expect(waive.lastSeen?.path).toContain('src/fee.ts')
    expect(waive.lastSeen?.line).toBe(4)
    expect(waive.lastSeen?.goneAt).not.toBeNull()
    expect(second.summary).toMatchObject({ high: 2, sure: 2, unsure: 4, sureDocs: 1 })
    expect(gone.every((one) => one.sure)).toBe(true)
    // 첫 화면은 확실한 것만, '확인 안 됨'은 따로 부를 수 있습니다.
    const only = async (show: string): Promise<string[]> => ((await call<v1.DriftResponse>('GET', `/api/v1/drift?show=${show}`, undefined)).docs[0] as v1.DriftDoc).findings.map((one) => one.name).sort()
    expect(await only('sure')).toEqual(['server.port', 'waiveFee'])
    expect(await only('unsure')).toEqual(['LOAN_GRACE_DAYS', 'POST /api/v1/loans/{id}/cancel', 'refundDeposit', 'src/policy.ts'])

    // 무시: 하나는 이 문서에서, 하나는 모든 문서에서
    await call('POST', '/api/v1/drift/ignore', { itemId: doc.itemId, kind: 'function', nameKey: waive.nameKey, name: waive.name, ignored: true })
    await call('POST', '/api/v1/drift/ignore', { itemId: null, kind: 'env', nameKey: 'loan_grace_days', name: 'LOAN_GRACE_DAYS', ignored: true })
    const third = await call<v1.DriftResponse>('GET', '/api/v1/drift', undefined)
    expect((third.docs[0] as v1.DriftDoc).findings.map((one) => one.name)).not.toContain('waiveFee')
    expect((third.docs[0] as v1.DriftDoc).findings.map((one) => one.name)).not.toContain('LOAN_GRACE_DAYS')
    expect(third.summary.ignored).toBe(2)
    const ignored = await call<v1.DriftResponse>('GET', '/api/v1/drift?show=ignored', undefined)
    expect((ignored.docs[0] as v1.DriftDoc).findings.map((one) => `${one.name}:${one.ignored}`).sort()).toEqual(['LOAN_GRACE_DAYS:all', 'waiveFee:doc'])
    // 되돌리기
    await call('POST', '/api/v1/drift/ignore', { itemId: doc.itemId, kind: 'function', nameKey: waive.nameKey, name: waive.name, ignored: false })
    const fourth = await call<v1.DriftResponse>('GET', '/api/v1/drift', undefined)
    expect((fourth.docs[0] as v1.DriftDoc).findings.map((one) => one.name)).toContain('waiveFee')
    await call('POST', '/api/v1/drift/ignore', { itemId: 'itm_nothing', kind: 'function', nameKey: 'x', name: 'x', ignored: true }, 404)
  }, 120_000)
})

describe('프로젝트 하나의 간추림(digest)', () => {
  it('밖에서 없어진 이름은 본 적 없는 이름과 똑같이 나오고, 밖의 코드로만 이어지는 문서와 옛 판의 오래됨은 나오지 않습니다', async () => {
    const old = new Date('2025-01-10T00:00:00Z')
    put('loan-work/src/fee.ts', 'export function calcLateFee(): number {\n  return 1\n}\n')
    // 짝마다 앞은 밖(hold-work)에서 없어질 이름, 뒤는 어디에도 없던 이름입니다.
    const pairs = [
      ['`zebra-old.ts`', '`never-was.ts`'],
      ['`src/zebra-old.ts`', '`src/never-was.ts`'],
      ['`hold.queue.size`', '`hold.never.size`'],
      ['`outsideGone()`', '`outsideNever()`'],
      ['looseGone() 를 부릅니다', 'looseNever() 를 부릅니다'],
      ['HOLD_OLD_KEY 를 봅니다', 'HOLD_NEVER_KEY 를 봅니다'],
      ['`GET /holds/old`', '`GET /holds/never`'],
    ] as const
    put('loan-work/견줌.md', ['`calcLateFee()` 를 봅니다.', ...pairs.flat()].join('\n'))
    put('loan-work/메모.md', '`zebraQueue()` 와 `nothingHere()`\n')
    put('loan-work/메모둘.md', '`absentOne()` 과 `nothingHere()`\n')
    put('loan-work/낡음.md', '`calcLateFee()` 안내\n', old)
    put('hold-work/src/zebra.ts', "export function zebraQueue(): void {}\nexport function outsideGone(): void {}\nexport function looseGone(): void {}\nconst key = process.env.HOLD_OLD_KEY\nrouter.get('/holds/old', zebraQueue)\n")
    put('hold-work/src/zebra-old.ts', 'export const nothing = 1\n')
    put('hold-work/app.yml', 'hold:\n  queue:\n    size: 3\n')
    const live = await assembleServices({ env: temp.env, init: true })
    services = live
    app = await buildApp(live)
    const sources: string[] = []
    for (const name of ['loan-work', 'hold-work']) {
      sources.push((await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: join(work.path, name) })).sourceId)
      await receive(sources.at(-1) as string)
    }
    await syncAll()
    put('hold-work/src/zebra.ts', 'export function zebraQueue(): void {}\n')
    put('hold-work/app.yml', 'hold:\n  other: 1\n')
    rmSync(join(work.path, 'hold-work/src/zebra-old.ts'))
    await receive(sources[1] as string)
    // 문서에 적힌 함수의 정의를 고칩니다: 오래된 문서의 '오래됨'은 이때만 확실한 것입니다.
    put('loan-work/src/fee.ts', 'export function calcLateFee(): number {\n  return 200\n}\n')
    await receive(sources[0] as string)
    await syncAll()

    const projectId = (await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: '대출 관리' })).id
    const items = await live.store.db.selectFrom('item').select(['id', 'file_name']).where('source_id', '=', sources[0] as never).execute()
    await call('POST', `/api/v1/projects/${projectId}/items`, { action: 'link', itemIds: items.map((row) => row.id) })
    const idOf = (name: string): ItemId => items.find((row) => row.file_name === name)?.id as ItemId
    const scope = withProject(unwrap(await live.auth.resolve()), projectId as ProductProjectId)
    const drift = createDrift({ store: live.store, extractor: live.extractor, search: live.search, clock: live.clock })
    const rowOf = async (name: string) => (await drift.digest(scope, { itemId: idOf(name) })).rows[0]

    // 장부에는 밖에서 없어졌다고 적혀 있습니다(이 시험이 가리는 것을 보고 있다는 확인).
    const stored = await live.store.db.selectFrom('doc_mention').select(['line', 'status']).where('item_id', '=', idOf('견줌.md')).orderBy('line').execute()
    expect(stored.map((row) => row.status)).toEqual(['present', ...pairs.flatMap((_, at) => [at === 1 ? 'absent' : 'gone', 'absent'])])
    const lines = driftNotice(await rowOf('견줌.md'))
    expect(lines).not.toContain('전에는 코드에 있었는데')
    const findings = (await rowOf('견줌.md'))?.findings ?? []
    const shapeAt = (line: number) => {
      const one = findings.find((finding) => finding.line === line)
      return [one?.kind, one?.status, one?.confidence]
    }
    for (let at = 0; at < pairs.length; at += 1) expect([pairs[at], shapeAt(2 + at * 2)]).toEqual([pairs[at], shapeAt(3 + at * 2)])
    // 확실한 것은 이 문서 곁의 src/ 에 없는 파일 둘뿐입니다. 나머지는 밖에서 없어졌든 본 적이 없든 똑같이 '확인 안 된 이름'의 수로만 셉니다.
    expect(findings.map((one) => [one.name, one.status, one.confidence])).toEqual([
      ['src/zebra-old.ts', 'absent', 'high'],
      ['src/never-was.ts', 'absent', 'high'],
    ])
    expect((await drift.digest(scope, { itemId: idOf('견줌.md') })).unsure).toBe(pairs.length * 2 - 2)

    // 밖의 코드에만 이어지는 문서는, 아무 코드에도 이어지지 않는 문서와 똑같이 아무것도 내지 않습니다.
    expect((await live.store.db.selectFrom('doc_mention').select('status').where('item_id', '=', idOf('메모.md')).orderBy('seq').execute()).map((row) => row.status)).toEqual(['present', 'absent'])
    expect([await rowOf('메모.md'), await rowOf('메모둘.md')]).toEqual([undefined, undefined])

    // 문서의 새 판을 받고 아직 견주지 않은 동안에는 옛 판의 '오래됨'을 새 글에 붙이지 않습니다.
    // 받기는 뒤에서 견주기까지 이어 돌리므로(drift-step.ts), 그 사이의 장부 모양을 직접 만듭니다.
    expect((await rowOf('낡음.md'))?.staleDays).toBeGreaterThan(90)
    await live.store.write((trx) => trx.updateTable('item').set({ current_revision_id: 'rev_next' as never }).where('id', '=', idOf('낡음.md')).execute())
    expect(await live.store.db.selectFrom('doc_stale').select('item_id').where('item_id', '=', idOf('낡음.md')).executeTakeFirst()).toBeDefined()
    expect(await rowOf('낡음.md')).toBeUndefined()
    expect((await drift.digest(scope)).stale).toBe(0)
  }, 120_000)
})
