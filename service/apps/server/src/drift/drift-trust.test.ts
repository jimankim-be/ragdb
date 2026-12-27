/**
 * 어긋남을 믿을 수 있는가 — 확실한 것만 확실하다고 하는지.
 * 앞쪽은 이름 뽑기 규칙(단위), 뒤쪽은 지어낸 도서관 저장소 여럿을 실제로 받아 견준 결과입니다(포트는 열지 않음).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ItemId, ProductProjectId, v1 } from '@ragdb/contract'
import { unwrap, withProject, type JobContext, type LeasedJob, type NewJob, type Scope } from '@ragdb/core'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from '../app.ts'
import { assembleServices, type Services } from '../main.ts'
import { projectGuide } from '../projects/guide.ts'
import { DRIFT_SYNC_KIND, resumeDrift, withDriftSync } from './drift-step.ts'
import { createDrift, type Drift } from './drift.ts'
import { closeWords } from './judge.ts'
import { extractMentions, isPastOrPlan } from './mentions.ts'
import { extractCodeNames } from './names.ts'

const said = (text: string): string[] => extractMentions(text).map((one) => one.name)
const routesIn = (path: string, text: string): string[] => extractCodeNames(path, text).filter((one) => one.kind === 'api').map((one) => one.name)

describe('문서에서 읽을 이름 고르기', () => {
  it('바뀐 내역 · 회의록 · 계획 문서와, 없앴거나 앞으로 할 일을 적은 줄은 읽지 않습니다', () => {
    for (const path of ['CHANGELOG.md', 'docs/변경 이력.md', 'docs/3월 회의록.md', 'docs/2026 하반기 계획.md', 'docs/adr/0001-queue.md']) expect([path, isPastOrPlan(path, '# 제목')]).toEqual([path, true])
    for (const path of ['README.md', 'docs/연체료 안내.md', 'docs/좌석 배치 구조.md', 'docs/요금 계획 API.md']) expect([path, isPastOrPlan(path, '# 안내\n')]).toEqual([path, false])
    expect(said('`oldFee()` 는 삭제했습니다.\n`newFee()` 를 추가할 예정입니다.\n~~`struckFee()`~~ `keptFee()` 를 씁니다.')).toEqual(['keptFee'])
    expect(said('# 안내\n## 향후 계획\n`laterFee()`\n### 더\n`laterRule()`\n## 지금\n`currentFee()`')).toEqual(['currentFee'])
  })

  it('Node.js · res.json 은 파일이 아닙니다', () => {
    expect(said('`Node.js` 와 `Next.js` 로 만들고 `res.json` 으로 답합니다. 설정은 `loan.json` 입니다.')).toEqual(['loan.json'])
  })

  it('이름 짓기 본보기는 빼고, $ 로 시작하는 셸 경로에서 잘린 조각을 만들지 않습니다', () => {
    expect(said('컴포넌트는 `PascalCase.tsx`, 훅은 `useFooBar` 처럼 짓습니다.')).toEqual([])
    expect(said('`$HOME/loan/run.sh` 를 돌립니다.')).not.toContain('loan/run.sh')
  })

  it('한글 이름의 경로와, 메서드 없이 적은 /api 밖의 주소도 읽습니다', () => {
    expect(said('자세한 것은 docs/연체료 와 `docs/연체료-정책.md`, [설계](./설계서.md#3장) 를 봅니다.')).toEqual(expect.arrayContaining(['docs/연체료-정책.md', './설계서.md']))
    expect(said('`/members/{memberId}` 로 조회합니다.')).toEqual(['/members/{memberId}'])
    expect(said('| GET | `/api/shelves/{id}/` | 서가 |')).toEqual(['GET /api/shelves/{id}/'])
    expect(said('`/etc/loan/app.conf` 는 서버의 파일입니다.')).toEqual([])
  })

  it('본보기를 드는 줄에 있어도 링크가 가리키는 문서는 읽습니다', () => {
    expect(said('요청 예시는 [API 문서](docs/API.md)를 봅니다.')).toEqual(['./docs/API.md'])
  })
})

describe('코드에서 뽑는 이름', () => {
  it('앞머리를 나눠 등록한 주소를 이어 붙입니다', () => {
    expect(routesIn('app/loans.py', "router = APIRouter(prefix='/loans')\n@router.get('/{loan_id}')\ndef show(loan_id): ...\n")).toEqual(['GET /loans/{loan_id}'])
    expect(routesIn('src/HoldController.java', '@RestController\n@RequestMapping("/holds")\npublic class HoldController {\n  @PostMapping("/{id}/cancel")\n  public void cancel() {}\n}\n')).toEqual(['POST /holds/{id}/cancel'])
  })

  it('주석 안의 이름은 뽑지 않습니다', () => {
    expect(extractCodeNames('src/a.ts', '// export function oldFee() {}\n/* export class OldRule {} */\nexport function fee() {}\n').map((one) => one.name)).toEqual(['fee'])
  })

  it('네 단계보다 깊은 yaml 설정 열쇠도 뽑습니다', () => {
    expect(extractCodeNames('app.yml', 'a:\n  b:\n    c:\n      d:\n        e:\n          max-days: 3\n').map((one) => one.name)).toContain('a.b.c.d.e.max-days')
  })

  it('한 낱말만 살짝 다른 이름을 가리되, 뜻이 반대인 짝은 비슷하다고 하지 않습니다', () => {
    expect([closeWords('calc', 'calculate'), closeWords('request', 'requests'), closeWords('include', 'exclude'), closeWords('open', 'close'), closeWords('v1', 'v2')]).toEqual([true, true, false, false, false])
  })
})

// ───────────────────────────── 실제로 받아 견주기 ─────────────────────────────

let temp: TempHome
let work: TempDir
let services: Services
let app: FastifyInstance
let scope: Scope
let drift: Drift
let sourceId: string

function put(rel: string, text: string): void {
  const path = join(work.path, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** 받기가 알아볼 만큼만 있는 저장소. 커밋은 없습니다 */
function repo(name: string, remote?: string): void {
  put(`${name}/.git/HEAD`, 'ref: refs/heads/main\n')
  put(`${name}/.git/config`, `[core]\n\trepositoryformatversion = 0\n${remote === undefined ? '' : `[remote "origin"]\n\turl = ${remote}\n`}`)
  mkdirSync(join(work.path, name, '.git/objects'), { recursive: true })
  mkdirSync(join(work.path, name, '.git/refs/heads'), { recursive: true })
}

async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
  const response = await app.inject({ method, url, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}) })
  expect([url, response.statusCode < 300 ? 'ok' : response.body.slice(0, 300)]).toEqual([url, 'ok'])
  return response.json() as T
}

async function idle(): Promise<void> {
  for (const begun = Date.now(); ; ) {
    if ((await services.store.db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).limit(1).execute()).length === 0) return
    if (Date.now() - begun > 60_000) throw new Error('뒤의 일이 끝나지 않았습니다')
    await sleep(40)
  }
}

async function receive(): Promise<void> {
  await call('POST', `/api/v1/sources/${sourceId}/receive`)
  await idle()
  for (let round = 0; round < 50; round += 1) if ((await drift.sync(scope)).pending === 0) return
  throw new Error('견주기가 끝나지 않았습니다')
}

const idOf = async (path: string): Promise<ItemId> => (await services.store.db.selectFrom('item').select('id').where('display_path', '=', path).executeTakeFirstOrThrow()).id

/** 문서 하나의 판정: 이름 → '있음' · '확실' · '확인 안 됨' · '견주지 않음' */
async function verdicts(path: string): Promise<Record<string, string>> {
  const rows = await services.store.db.selectFrom('doc_mention').select(['name', 'status', 'confidence']).where('item_id', '=', await idOf(path)).orderBy('seq').execute()
  return Object.fromEntries(rows.map((row) => [row.name, row.status === 'present' ? '있음' : row.status === 'unlinked' ? '견주지 않음' : row.confidence === 'high' ? '확실' : '확인 안 됨']))
}

const REMOTE = 'https://git.library.example/loan/loan-api.git'
const FEE = 'export function calcLateFee(days: number): number {\n  return days * 100\n}\nexport function waiveFee(): void {}\nexport enum LoanState {\n  Open = 1,\n  HOLD_WAITING = 2,\n}\n'

beforeAll(async () => {
  temp = await createTempHome('ragdb-drift-trust-')
  work = createTempDir('ragdb-drift-trust-work-')

  repo('loan-api', REMOTE)
  put('loan-api/.gitignore', 'dist/\nstamps/\n')
  put('loan-api/package.json', '{ "name": "loan-api" }\n')
  put('loan-api/src/fee.ts', FEE)
  put('loan-api/src/alarm.ts', "const kind = 'NOTICE_SOON'\nexport function sendNotice(): string {\n  return kind\n}\n// legacyNotice() 는 예전 것\n" + Array.from({ length: 300 }, (_, n) => `export const shelfLabel${n} = '서가 ${n}번 자리의 이름표'\n`).join(''))
  put('loan-api/src/unrelated.ts', 'export function paintShelf(): void {}\n')
  put('loan-api/src/routes.ts', "router.get('/api/v1/loans', list)\nrouter.get('/api/v1/loans/:id', show)\nrouter.post('/api/v1/loans/:id/renew', renew)\nrouter.get('/:slug', page)\n")
  put('loan-api/openapi.yaml', 'openapi: 3.0.0\npaths:\n  /api/v1/loans/{id}/stamp:\n    post:\n      summary: 도장\n')
  put('loan-api/docs/안내.md', ['# 안내', '`calcLateFee()` 와 `waiveFee()`, 상태는 `HOLD_WAITING` 입니다.'].join('\n'))
  put('loan-api/docs/딴것.md', '`paintShelf()` 로 칠합니다.\n')
  put('loan-api/docs/빌드.md', '`sendNotice()` 를 `dist/app.js` 로 묶고 `stamps/card-rules.json` 을 읽습니다. `NODE_ENV` 와 `useState()` 는 밖의 것입니다.\n')
  put('loan-api/docs/주소.md', ['- `GET /api/v1/loans`', '- `PUT /api/v1/loans/{id}`', '- `GET /api/v1/loans/L-2026-001`', '- `POST /api/v1/loans/{id}/refund`', '- `POST /api/v1/loans/{id}/stamp`', '- `GET /stats`'].join('\n'))
  put('loan-api/docs/알림.md', '`sendNotice()` 는 `NOTICE_SOON` 을 보냅니다. `legacyNotice()`, `zebraQueue()` 도 있습니다.\n')
  put('loan-api/docs/변경 이력.md', '# 변경 이력\n\n- 1.4: `sendNotice()` 와 `sendPostcard()`, `src/postcard.ts`\n')
  for (let n = 0; n < 45; n += 1) put(`loan-api/docs/묶음/${n}.md`, `${n}번째 글. \`NOTICE_SOON\` 이면 \`sendNotice()\` 를 부릅니다.\n`)

  // 같은 저장소의 옛 사본. 지금 코드에서 없어진 이름이 여기에는 남습니다.
  repo('옛것/loan-api', REMOTE)
  put('옛것/loan-api/src/fee.ts', FEE)

  repo('hold-api')
  put('hold-api/src/zebra.ts', 'export function zebraQueue(): void {}\n')

  repo('member-py')
  put('member-py/app/main.py', "from app import members\napp = FastAPI()\napp.include_router(members.router, prefix='/v2')\n")
  put('member-py/app/members.py', "router = APIRouter(prefix='/members')\n@router.get('/{member_id}')\ndef show(member_id): ...\n@router.post('')\ndef create(): ...\n")
  put('member-py/app/settings.py', "class Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix='MEMBER_')\n    card_limit: int = 3\n")
  put('member-py/README.md', '`GET /v2/members/{member_id}` 로 봅니다. `MEMBER_CARD_LIMIT` 로 장수를 정하고 `DELETE /v2/members/{member_id}` 로 지웁니다.\n')

  repo('hold-java')
  put('hold-java/src/main/java/Hold.java', '@Getter\npublic class Hold {\n  private LocalDate dueDate;\n}\n')
  put('hold-java/docs/예약.md', '`Hold.getDueDate()` 는 돌려줄 날입니다.\n')

  // 문서만 있는 저장소: 다른 시스템의 이름이 적혀 있습니다.
  repo('loan-docs')
  put('loan-docs/정산.md', '정산 시스템의 `SettlementLedger` 와 `closeLedger()` 를 부릅니다.\n')

  services = await assembleServices({ env: temp.env, init: true })
  app = await buildApp(services)
  scope = withProject(unwrap(await services.auth.resolve()), null)
  drift = createDrift({ store: services.store, extractor: services.extractor, search: services.search, clock: services.clock })
  sourceId = (await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: work.path })).sourceId
  await receive()
}, 120_000)

afterAll(async () => {
  await app?.close()
  await services?.close()
  work?.cleanup()
  await temp?.cleanup()
})

describe('확실한 것만 확실하다고 하기', () => {
  it('문서 45개에 되풀이되는, 코드에 글자로만 있는 이름을 모두 있는 것으로 봅니다', async () => {
    const rows = await services.store.db.selectFrom('doc_mention').select(['status', (eb) => eb.fn.countAll<number>().as('n')]).where('name_key', '=', 'notice_soon').groupBy('status').execute()
    expect(rows.map((row) => [row.status, Number(row.n)])).toEqual([['present', 46]])
  })

  it('변경 이력에 적힌 이름은 견주지 않습니다', async () => {
    expect(await verdicts('loan-api/docs/변경 이력.md')).toEqual({})
  })

  it('커밋하지 않는 파일 · 라이브러리 · 표준 환경 변수 · Lombok 이 만드는 이름은 알리지 않습니다', async () => {
    expect(Object.values(await verdicts('loan-api/docs/빌드.md')).filter((one) => one === '확실' || one === '확인 안 됨')).toEqual([])
    expect(await verdicts('hold-java/docs/예약.md')).toMatchObject({ getDueDate: '있음' })
  })

  it('다른 파일에서 붙인 앞머리와, 접두어로 만드는 환경 변수를 알아봅니다. 메서드가 다른 것은 확실합니다', async () => {
    expect(await verdicts('member-py/README.md')).toEqual({ 'GET /v2/members/{member_id}': '있음', MEMBER_CARD_LIMIT: '있음', 'DELETE /v2/members/{member_id}': '확실' })
  })

  it('메서드가 틀린 것과 같은 갈래에 없는 주소는 확실, 예시 값은 있음, openapi 에만 있거나 변수 자리에 걸린 것은 있음이 아닙니다', async () => {
    const got = await verdicts('loan-api/docs/주소.md')
    expect(got).toMatchObject({ 'GET /api/v1/loans': '있음', 'PUT /api/v1/loans/{id}': '확실', 'GET /api/v1/loans/L-2026-001': '있음', 'POST /api/v1/loans/{id}/refund': '확실' })
    expect(got['POST /api/v1/loans/{id}/stamp']).not.toBe('있음')
    expect(got['GET /stats']).toBe('확인 안 됨')
  })

  it('주석이나 남의 저장소에만 있는 이름은 있음도 확실도 아닙니다', async () => {
    expect(await verdicts('loan-api/docs/알림.md')).toEqual({ sendNotice: '있음', NOTICE_SOON: '있음', legacyNotice: '확인 안 됨', zebraQueue: '확인 안 됨' })
  })

  it('문서만 있는 저장소에 적힌 다른 시스템의 이름은 확실하다고 하지 않습니다', async () => {
    expect(Object.values(await verdicts('loan-docs/정산.md'))).not.toContain('확실')
  })

  it('프로젝트를 골라 견주어도 판정이 같고, 수는 그 프로젝트의 것입니다', async () => {
    const projectId = (await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: '안내만' })).id as ProductProjectId
    const doc = await idOf('loan-api/docs/안내.md')
    await call('POST', `/api/v1/projects/${projectId}/items`, { action: 'link', itemIds: [doc] })
    // 프로젝트 밖의 코드(fee.ts)를 아직 살피지 않은 때로 돌려놓습니다. 프로젝트의 것만 살피고 견주면 그 이름들이 '없음'이 됩니다.
    const fee = await idOf('loan-api/src/fee.ts')
    await services.store.write(async (trx) => {
      await trx.deleteFrom('drift_scan').where('item_id', 'in', [doc, fee]).execute()
      await trx.deleteFrom('code_name').where('item_id', '=', fee).execute()
    })
    const picked = withProject(scope, projectId)
    for (let round = 0; round < 20; round += 1) if ((await drift.sync(picked)).pending === 0) break
    expect(await verdicts('loan-api/docs/안내.md')).toEqual({ calcLateFee: '있음', waiveFee: '있음', HOLD_WAITING: '있음' })
    expect((await drift.list(picked)).state).toMatchObject({ codeFiles: 0, names: 0, docs: 1, pending: 0 })
    expect((await drift.list(scope)).state.docs).toBeGreaterThan(40)
  })
})

describe('코드가 바뀐 뒤', () => {
  it('없어진 이름은 옛 사본에 남아 있어도 확실한 어긋남이고, 그 이름을 적은 문서만 다시 견줍니다', async () => {
    const stamps = async (): Promise<Map<string, number>> => new Map((await services.store.db.selectFrom('drift_scan as s').innerJoin('item as i', 'i.id', 's.item_id').select(['i.display_path', 's.scanned_at']).where('s.role', '=', 'resolve').execute()).map((row) => [row.display_path, Number(row.scanned_at)]))
    const before = await stamps()
    put('loan-api/src/fee.ts', 'export function calcLateFee(days: number): number {\n  return days * 100\n}\nexport enum LoanState {\n  Open = 1,\n}\n')
    rmSync(join(work.path, 'loan-api/src/unrelated.ts'))
    await receive()

    expect(await verdicts('loan-api/docs/안내.md')).toEqual({ calcLateFee: '있음', waiveFee: '확실', HOLD_WAITING: '확실' })
    expect(await verdicts('loan-api/docs/딴것.md')).toEqual({ paintShelf: '확실' })
    const after = await stamps()
    // 옛 사본을 같은 프로젝트에 함께 담아도 사본은 근거가 되지 않습니다.
    const both = (await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: '사본까지' })).id as ProductProjectId
    const copies = await services.store.db.selectFrom('item').select('id').where((eb) => eb.or([eb('display_path', 'like', '옛것/%'), eb('display_path', '=', 'loan-api/docs/안내.md')])).execute()
    await call('POST', `/api/v1/projects/${both}/items`, { action: 'link', itemIds: copies.map((row) => row.id) })
    await services.store.write((trx) => trx.deleteFrom('drift_scan').where('item_id', 'in', copies.map((row) => row.id)).where('role', '=', 'resolve').execute())
    await drift.sync(scope)
    expect(await verdicts('loan-api/docs/안내.md')).toEqual({ calcLateFee: '있음', waiveFee: '확실', HOLD_WAITING: '확실' })
    // 이름 셋이 없어졌지만 관계없는 묶음 글 45개는 다시 견주지 않습니다.
    expect([...after].filter(([path, at]) => path.includes('/묶음/') && at !== before.get(path))).toEqual([])

    // 설명의 날짜는 한국 시각입니다: UTC 로 그 전날 15시 이후에 없어진 것은 다음 날로 적습니다.
    const at = Date.parse('2026-03-01T16:30:00Z')
    const doc = await idOf('loan-api/docs/안내.md')
    await services.store.write(async (trx) => {
      await trx.updateTable('code_name').set({ gone_at: at }).where('name_key', '=', 'waivefee').where('gone_at', 'is not', null).execute()
      await trx.deleteFrom('drift_scan').where('item_id', '=', doc).where('role', '=', 'resolve').execute()
    })
    await drift.sync(scope)
    const finding = (await drift.list(scope, { show: 'sure' })).docs.find((one) => one.itemId === doc)?.findings.find((one) => one.name === 'waiveFee')
    expect(finding?.evidence).toContain('2026-03-02')

    // 안내문은 어긋난 문서가 어느 것인지 ID 와 경로로 말하고, 확인 안 된 이름은 수만 말합니다.
    const projectId = (await call<v1.ProjectRow>('POST', '/api/v1/projects', { name: '대출 관리' })).id as ProductProjectId
    const ids = await services.store.db.selectFrom('item').select('id').where('display_path', 'like', 'loan-api/%').execute()
    await call('POST', `/api/v1/projects/${projectId}/items`, { action: 'link', itemIds: ids.map((row) => row.id) })
    const guide = await projectGuide({ db: services.store.db, drift }, withProject(scope, projectId), '대출 관리')
    expect(guide).toContain(`${doc} loan-api/docs/안내.md — 2곳`)
    expect(guide).toMatch(/- 코드에서 확인 안 된 이름 \d+개/)
    expect(guide).not.toMatch(/zebraQueue|legacyNotice|알림\.md/)
    expect(guide).not.toContain(work.path)
    expect(guide.split('\n').length).toBeLessThanOrEqual(40)
  }, 120_000)

  it('견줄 것이 남았는데 맡은 작업이 없으면 하나만 넣고, 다 견줬으면 넣지 않습니다', async () => {
    const doc = await idOf('loan-api/docs/안내.md')
    const waiting = async (): Promise<number> => (await services.store.db.selectFrom('job').select('id').where('kind', '=', DRIFT_SYNC_KIND).where('status', '=', 'queued').execute()).length
    const deps = { drift, queue: services.jobs.queue, clock: services.clock }
    for (let round = 0; round < 20 && (await drift.sync(scope)).pending > 0; round += 1);
    expect(await resumeDrift(deps, scope)).toBe(false)
    await services.jobs.runner.stop()
    await services.store.write((trx) => trx.deleteFrom('drift_scan').where('item_id', '=', doc).execute())
    expect(await resumeDrift(deps, scope)).toBe(true)
    expect(await resumeDrift(deps, scope)).toBe(false)
    expect(await waiting()).toBe(1)
  })
})

describe('뒤에서 도는 견주기', () => {
  const clock = { now: () => 1_000_000 }
  const context = { scope: { projectId: null } } as unknown as JobContext
  const job = (payload: Record<string, unknown>): LeasedJob => ({ id: 'job_a', payload }) as unknown as LeasedJob
  const run = (one: { sync?: Drift['sync']; strand?: 'running' | 'queued' | 'none' }) =>
    withDriftSync({}, { clock, drift: { sync: one.sync ?? (async () => ({ code: 0, docs: 1, resolved: 1, pending: 5 })), strand: async () => one.strand ?? 'none' } })[DRIFT_SYNC_KIND] as NonNullable<ReturnType<typeof withDriftSync>[string]>
  const nextOf = (outcome: { next?: NewJob[] } | object): NewJob[] => ('next' in outcome ? (outcome.next ?? []) : [])

  it('오류가 나면 쉬었다 다시 잇고, 예전 판이 넣은 작업({ seed, round })도 받습니다', async () => {
    const broken = run({ sync: async () => { throw new Error('장부가 잠겨 있습니다') } })
    const first = await broken(context, job({ seed: 'bat_x', round: 3 }))
    expect(first.status).toBe('done')
    expect(nextOf(first)).toMatchObject([{ kind: DRIFT_SYNC_KIND, payload: { seed: 'bat_x', round: 4, failures: 1 }, runAfter: 1_030_000 }])
    // 되풀이해도 안 되면 '확인 필요'로 남도록 오류를 그대로 냅니다.
    await expect(broken(context, job({ seed: 'bat_x', round: 9, failures: 4 }))).rejects.toThrow('장부가 잠겨 있습니다')
  })

  it('작업 공간마다 한 줄기만 돕니다', async () => {
    expect(nextOf(await run({ strand: 'queued' })(context, job({ seed: 'a', round: 0 })))).toEqual([])
    expect(nextOf(await run({ strand: 'running' })(context, job({ seed: 'a', round: 0 })))).toMatchObject([{ payload: { seed: 'a', round: 1 }, runAfter: 1_003_000 }])
    expect(nextOf(await run({})(context, job({ seed: 'a', round: 0 })))).toMatchObject([{ payload: { seed: 'a', round: 1 } }])
  })
})
