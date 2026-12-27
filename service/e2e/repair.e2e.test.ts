/**
 * 끝에서 끝까지(파생물 되살리기 · 색인 대조 · 글 전체의 비밀 의심 · 자기 묶음만 기다리기).
 *
 * 명령줄 도구를 프로세스 안에서 부릅니다(runCli). 일꾼 스레드는 실제로 뜹니다. serve 는 운영체제가 고른 빈 포트(0)로
 * 127.0.0.1 에 잠깐 떴다가 내려갑니다. 데이터 폴더와 시험 자료는 운영체제 임시 폴더에 만들고 끝나면 지웁니다.
 * 시험 자료는 전부 지어낸 것입니다(가상의 도서관 대출 관리 시스템). 키처럼 보이는 값에는 EXAMPLE 을 넣었습니다.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EXIT, runCli, type CliIo } from '@ragdb/cli'
import { DERIVATION_ORIGIN_LOST, type Scope } from '@ragdb/core'
import { assembleServices } from '@ragdb/server'
import { openStore } from '@ragdb/store'
import { buildDocx, createTempDir, createTempHome, sha256Hex, type TempHome } from '@ragdb/testkit'

let temp: TempHome
let out: string[]
let err: string[]
let io: CliIo
const cleanups: Array<() => void> = []

beforeEach(async () => {
  temp = await createTempHome('ragdb-e2e-repair-')
  out = []
  err = []
  io = { env: temp.env, out: (line) => out.push(line), err: (line) => err.push(line), waitForStop: async () => {} }
  expect(await runCli(['init'], io)).toBe(EXIT.ok)
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  await temp.cleanup()
})

/** 명령 하나를 돌리고 [끝 번호, 표준 출력, 표준 오류]를 돌려줍니다 */
async function run(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  out.length = 0
  err.length = 0
  const code = await runCli(argv, io)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

async function ok(...argv: string[]): Promise<string> {
  const result = await run(...argv)
  expect([argv.join(' '), result.code, result.err]).toEqual([argv.join(' '), EXIT.ok, ''])
  return result.out
}

const DOCS: Record<string, string> = {
  '대출 안내.md': '# 대출 안내\n\n대출 기간은 14일이고 한 번 연장할 수 있습니다.\n',
  '규정/연체료 규정.md': '# 연체료 규정\n\n반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.\n',
  '규정/회원 등급.md': '# 회원 등급\n\n대출 50권을 넘기면 우수 회원이 됩니다.\n',
  '점검/check.md': '# 반납함 점검\n\n무인반납기 점검은 매주 월요일 아침에 합니다.\n',
  'late_fee_rule.py': 'def late_fee_rule(days: int) -> int:\n    """연체 일수로 연체료를 계산합니다."""\n    return days * 100\n',
}

/** 작은 도서관 폴더를 임시 폴더에 만듭니다 */
function library(files: Record<string, string | Uint8Array> = DOCS): string {
  const dir = createTempDir('ragdb-e2e-lib-')
  cleanups.push(() => dir.cleanup())
  const root = join(dir.path, 'library-notes')
  for (const [path, content] of Object.entries(files)) {
    const abs = join(root, ...path.split('/'))
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, content)
  }
  return root
}

function derivedFiles(): string[] {
  const found: string[] = []
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name))
      else found.push(join(dir, entry.name))
    }
  }
  walk(temp.home.derivedDir)
  return found.sort()
}

function removeSearchDb(): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${temp.home.searchDb}${suffix}`, { force: true, maxRetries: 10, retryDelay: 100 })
}

function hitCount(listing: string): number {
  return Number(/— (\d+)건/.exec(listing)?.[1] ?? -1)
}

async function withStore<T>(use: (store: Awaited<ReturnType<typeof openStore>>) => Promise<T>): Promise<T> {
  const store = await openStore(temp.home)
  try {
    return await use(store)
  } finally {
    await store.close()
  }
}

describe('읽어 낸 글(derived)을 잃어도 원본에서 다시 만듭니다', () => {
  it('derived 폴더와 search.db 를 지운 뒤 reindex 하면 글과 색인이 되살아납니다', async () => {
    const root = library()
    const first = await ok('ingest', root)
    expect(first).toContain('읽기: 글을 읽음 5 · 파일 정보만 0 · 읽기 실패 0')
    expect(hitCount(await ok('search', '연체료'))).toBe(2)
    expect(derivedFiles()).toHaveLength(5)

    rmSync(temp.home.derivedDir, { recursive: true, force: true })
    removeSearchDb()
    expect(hitCount(await ok('search', '연체료'))).toBe(0)
    const doctor = await run('doctor')
    expect(doctor.out).toMatch(/\[주의\] 낱말 색인 대조: 색인에 든 단위 0개 · 장부에는 있는데 색인에 없는 것 5개 · 낡은 것 0개 · 읽어 낸 글의 파일이 없는 원본 5개/)

    const reindexed = await ok('reindex')
    expect(reindexed).toContain('읽어 낸 글의 파일이 없는 원본 5개 가운데 5개를 원본에서 다시 읽습니다.')
    expect(reindexed).toContain('낱말 색인을 다시 만들었습니다: 단위 5개')
    expect(derivedFiles()).toHaveLength(5)
    const found = await ok('search', '연체료')
    expect(hitCount(found)).toBe(2)
    expect(found).toContain('하루에 100원의 연체료')
    expect((await run('doctor')).out).toMatch(/\[확인\] 낱말 색인 대조: 색인에 든 단위 5개 · 장부에는 있는데 색인에 없는 것 0개 · 낡은 것 0개 · 읽어 낸 글의 파일이 없는 원본 0개/)
  })

  it('derived 폴더와 search.db 를 지운 뒤 같은 폴더를 다시 넣어도 되살아나고, 영수증이 사실과 같습니다', async () => {
    const root = library()
    await ok('ingest', root)
    rmSync(temp.home.derivedDir, { recursive: true, force: true })
    removeSearchDb()

    const again = await ok('ingest', root)
    expect(again).toContain('훑음 5 = 받음 0 + 이미 있음 5 + 제외 0 + 받지 않음 0')
    expect(again).toContain('읽기: 글을 읽음 5 · 파일 정보만 0 · 읽기 실패 0')
    expect(again).toContain('색인: 낱말 색인에 든 자료 5')
    expect(derivedFiles()).toHaveLength(5)
    expect(hitCount(await ok('search', '연체료'))).toBe(2)
    expect(hitCount(await ok('search', '무인반납기'))).toBe(1)
  })

  it('글 파일 하나만 없어져도 다시 넣으면 그 자료가 색인에 돌아옵니다', async () => {
    const root = library()
    await ok('ingest', root)
    const target = await withStore(async (store) => (await store.db.selectFrom('derivation').select('output_path').where('kind', '=', 'text').where('input_key', '=', sha256Hex(DOCS['점검/check.md'] as string)).executeTakeFirstOrThrow()).output_path as string)
    rmSync(join(temp.home.root, ...target.split('/')))
    // 색인에는 아직 있지만 발췌를 만들 글이 없습니다.
    expect(await ok('search', '무인반납기')).not.toContain('매주 월요일')

    const again = await ok('ingest', root)
    expect(again).toContain('읽기: 글을 읽음 5')
    expect(existsSync(join(temp.home.root, ...target.split('/')))).toBe(true)
    expect(await ok('search', '무인반납기')).toContain('매주 월요일')
  })
})

describe('위치만 기억한 원본이 사라졌다가 돌아오면 다시 읽습니다', () => {
  it('원본이 없어 읽지 못한 내용은 reindex 가 실패로 알리고, 제자리로 돌아온 뒤 다시 넣으면 읽고 색인합니다', async () => {
    const root = library()
    const first = await ok('ingest', root, '--storage', 'reference')
    expect(first).toContain('위치만 기억 5')
    expect(hitCount(await ok('search', '무인반납기'))).toBe(1)
    const sha = sha256Hex(DOCS['점검/check.md'] as string)

    // 읽어 낸 글과 원본을 함께 잃습니다: 다시 읽으려 해도 원본이 제자리에 없습니다.
    const target = await withStore(async (store) => (await store.db.selectFrom('derivation').select('output_path').where('kind', '=', 'text').where('input_key', '=', sha).executeTakeFirstOrThrow()).output_path as string)
    rmSync(join(temp.home.root, ...target.split('/')))
    rmSync(join(root, '점검', 'check.md'))
    const failedReindex = await run('reindex')
    expect(failedReindex.code).toBe(EXIT.failed)
    expect(failedReindex.err).toContain('원본이 제자리에 없어 다시 읽지 못한 원본 1개')
    expect(hitCount(await ok('search', '무인반납기'))).toBe(0)
    await withStore(async (store) => {
      expect(await store.db.selectFrom('derivation').select('status').where('kind', '=', 'text').where('input_key', '=', sha).execute()).toEqual([{ status: 'unrecoverable' }])
      // 처음 읽기의 작업 줄이 끝난 채 남아 있습니다(같은 키로는 다시 들어가지 않는 까닭).
      expect(await store.db.selectFrom('job').select('status').where('dedupe_key', '=', `extract_blob:${sha}`).execute()).toEqual([{ status: 'done' }])
    })

    // 같은 내용으로 되돌린 뒤 다시 넣습니다.
    writeFileSync(join(root, '점검', 'check.md'), DOCS['점검/check.md'] as string)
    const again = await ok('ingest', root, '--storage', 'reference')
    expect(again).toContain('읽기: 글을 읽음 5 · 파일 정보만 0 · 읽기 실패 0')
    expect(again).not.toContain('원본을 다시 읽을 수 없음')
    const found = await ok('search', '무인반납기')
    expect(hitCount(found)).toBe(1)
    expect(found).toContain('매주 월요일')
    await withStore(async (store) => {
      expect(await store.db.selectFrom('derivation').select('status').where('kind', '=', 'text').where('input_key', '=', sha).execute()).toEqual([{ status: 'done' }])
    })
  })

  it("위치만 기억한 원본이 덮어써지면 옛 내용을 읽어 낸 글의 줄에 '원본 없음'을 적고, 같은 내용이 돌아오면 지웁니다", async () => {
    const root = library()
    await ok('ingest', root, '--storage', 'reference')
    const oldSha = sha256Hex(DOCS['대출 안내.md'] as string)
    const detailOf = (sha: string) =>
      withStore(async (store) => store.db.selectFrom('derivation').select(['status', 'failure_detail']).where('kind', '=', 'text').where('input_key', '=', sha).execute())
    expect(await detailOf(oldSha)).toEqual([{ status: 'done', failure_detail: null }])

    const changed = '# 대출 안내\n\n대출 기간이 21일로 늘었습니다.\n'
    writeFileSync(join(root, '대출 안내.md'), changed)
    expect(await ok('ingest', root, '--storage', 'reference')).toContain('훑음 5 = 받음 1 + 이미 있음 4')
    expect(await detailOf(oldSha)).toEqual([{ status: 'done', failure_detail: DERIVATION_ORIGIN_LOST }])
    expect(await detailOf(sha256Hex(changed))).toEqual([{ status: 'done', failure_detail: null }])
    // 다른 자료의 글에는 적지 않습니다.
    expect(await detailOf(sha256Hex(DOCS['규정/회원 등급.md'] as string))).toEqual([{ status: 'done', failure_detail: null }])

    // 파일이 사라진 경우도 같습니다.
    rmSync(join(root, '규정', '회원 등급.md'))
    expect(await ok('ingest', root, '--storage', 'reference')).toContain('원본에서 사라짐 1')
    expect(await detailOf(sha256Hex(DOCS['규정/회원 등급.md'] as string))).toEqual([{ status: 'done', failure_detail: DERIVATION_ORIGIN_LOST }])

    // 옛 내용이 돌아오면 덧말을 지웁니다.
    writeFileSync(join(root, '대출 안내.md'), DOCS['대출 안내.md'] as string)
    writeFileSync(join(root, '규정', '회원 등급.md'), DOCS['규정/회원 등급.md'] as string)
    await ok('ingest', root, '--storage', 'reference')
    expect(await detailOf(oldSha)).toEqual([{ status: 'done', failure_detail: null }])
    expect(await detailOf(sha256Hex(DOCS['규정/회원 등급.md'] as string))).toEqual([{ status: 'done', failure_detail: null }])
  })
})

describe('낱말 색인을 장부와 대조합니다', () => {
  it('search.db 가 없어진 뒤 ingest 를 돌리면 빠진 것을 채우고, 영수증의 색인 건수가 실제와 같습니다', async () => {
    const root = library()
    await ok('ingest', root)
    expect(hitCount(await ok('search', '연체료'))).toBe(2)
    removeSearchDb()
    expect(hitCount(await ok('search', '연체료'))).toBe(0)

    // 다른 작은 폴더를 넣습니다: 일꾼을 돌리기 전에 색인을 대조해 앞의 5건을 채웁니다.
    const other = library({ '예약 안내.md': '# 예약 안내\n\n예약한 책은 3일 동안 보관합니다.\n' })
    const ingested = await ok('ingest', other)
    expect(ingested).toContain('낱말 색인에 빠진 자료가 5건 있어 다시 채웠습니다: 채움 5')
    expect(ingested).toContain('색인: 낱말 색인에 든 자료 1')
    expect(hitCount(await ok('search', '연체료'))).toBe(2)
    expect(hitCount(await ok('search', '예약'))).toBe(1)
  })

  it('search.db 가 없어진 뒤 serve 를 켜면 켤 때 대조해 채웁니다', async () => {
    const root = library()
    await ok('ingest', root)
    removeSearchDb()

    let searched: unknown = null
    const code = await runCli(['serve', '--port', '0'], {
      ...io,
      waitForStop: async (url) => {
        // 서버는 잠겨서 뜹니다. 스크립트처럼 데이터 폴더의 열쇠를 실어 보냅니다.
        const key = readFileSync(join(temp.home.root, 'access-key'), 'utf8').trim()
        const response = await fetch(`${url}/api/v1/search?q=${encodeURIComponent('연체료')}`, { headers: { authorization: `Bearer ${key}` } })
        searched = await response.json()
      },
    })
    expect([code, err.join(' / ')]).toEqual([EXIT.ok, ''])
    expect(out.join('\n')).toContain('낱말 색인에 빠진 자료가 5건 있어 다시 채웠습니다: 채움 5')
    expect(searched).toMatchObject({ total: 2 })
    expect(hitCount(await ok('search', '연체료'))).toBe(2)
  })
})

describe("읽어 낸 글 전체에 '비밀 의심' 규칙을 댑니다", () => {
  it('원본의 4MB 뒤쪽에 있는 키와 docx 안의 키도 찾아, 색인에 넣지 않고 발췌를 내지 않습니다', async () => {
    const key = '-----BEGIN RSA PRIVATE KEY-----\nEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE 금서목록열쇠\n-----END RSA PRIVATE KEY-----\n'
    // 앞 4MB 남짓을 주석 줄로 채우고 끝에 키를 둡니다(받을 때는 앞 4MB 만 봅니다).
    const line = '# 서고 배치 기록: 3층 인문 서가를 다시 정리했습니다\n'
    const filler = line.repeat(Math.ceil((4 * 1024 * 1024 + 4096) / Buffer.byteLength(line)))
    expect(Buffer.byteLength(filler)).toBeGreaterThan(4 * 1024 * 1024)
    const root = library({
      'deploy-notes.txt': `${filler}${key}`,
      '서명 설정.docx': buildDocx([
        { type: 'heading', level: 1, text: '서명 설정' },
        { type: 'paragraph', text: '봉인서고열쇠 보관 절차' },
        { type: 'paragraph', text: '-----BEGIN RSA PRIVATE KEY-----' },
        { type: 'paragraph', text: 'EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE' },
      ]),
      '대출 안내.md': DOCS['대출 안내.md'] as string,
    })

    const ingested = await ok('ingest', root)
    expect(ingested).toContain('훑음 3 = 받음 3 + 이미 있음 0')
    expect(ingested).toContain('비밀 의심 2')
    expect(ingested).toContain('색인: 낱말 색인에 든 자료 1')
    for (const word of ['금서목록열쇠', '봉인서고열쇠', '서고 배치 기록', 'EXAMPLEEXAMPLE']) expect([word, hitCount(await ok('search', word))]).toEqual([word, 0])
    expect(hitCount(await ok('search', '대출'))).toBe(1)

    await withStore(async (store) => {
      const items = await store.db.selectFrom('item').select(['display_path', 'secret_suspect', 'quarantine_reason', 'sensitivity_decision']).orderBy('display_path').execute()
      expect(items).toEqual([
        { display_path: 'deploy-notes.txt', secret_suspect: 1, quarantine_reason: 'secret', sensitivity_decision: 'pending' },
        { display_path: '대출 안내.md', secret_suspect: 0, quarantine_reason: null, sensitivity_decision: null },
        { display_path: '서명 설정.docx', secret_suspect: 1, quarantine_reason: 'secret', sensitivity_decision: 'pending' },
      ])
      // 찾은 값 자체는 적지 않습니다(규칙 이름과 건수만).
      const findings = await store.db.selectFrom('item_revision').select('secret_findings_json').where('secret_findings_json', 'is not', null).execute()
      expect(findings.map((row) => row.secret_findings_json)).toEqual(['[{"ruleId":"pem-private-key","type":"api-key","count":1}]', '[{"ruleId":"pem-private-key","type":"api-key","count":1}]'])
    })

    // 다시 넣거나 색인을 다시 만들어도 들어가지 않습니다.
    await ok('ingest', root, '--rehash')
    await ok('reindex')
    for (const word of ['금서목록열쇠', '봉인서고열쇠']) expect([word, hitCount(await ok('search', word))]).toEqual([word, 0])
  })
})

describe('ingest 는 자기 묶음이 끝나면 돌아옵니다', () => {
  it('다른 프로세스가 처리 중인 다른 묶음의 작업이 남아 있어도 기다리지 않고, 그 사실을 한 줄로 알립니다', async () => {
    // 다른 프로세스가 빌려 가 일하는 중인 작업 한 줄을 흉내 냅니다(살아 있음 알림이 계속 갱신됩니다).
    const services = await assembleServices({ env: temp.env })
    let scope: Scope
    let jobId: string
    try {
      const resolved = await services.auth.resolve()
      if (resolved.status !== 'ok') throw new Error('작업 공간을 찾지 못했습니다')
      scope = resolved.value
      const enqueued = await services.jobs.queue.enqueue(scope, [{ kind: 'receive_files', payload: { batchId: 'bat_other' }, dedupeKey: 'other-process-job' }])
      if (enqueued.status !== 'ok') throw new Error('작업을 넣지 못했습니다')
      jobId = enqueued.value.ids[0] as string
    } finally {
      await services.close()
    }
    const beat = await openStore(temp.home)
    const touch = async (): Promise<void> => {
      const now = Date.now()
      await beat.write((trx) =>
        trx.updateTable('job').set({ status: 'leased', lease_owner: '다른-프로세스', lease_expires_at: now + 60_000, heartbeat_at: now, updated_at: now }).where('id', '=', jobId as never).execute(),
      )
    }
    await touch()
    const timer = setInterval(() => void touch().catch(() => {}), 300)
    try {
      const started = Date.now()
      const ingested = await ok('ingest', library())
      const elapsed = Date.now() - started
      expect(ingested).toContain('훑음 5 = 받음 5 + 이미 있음 0')
      expect(ingested).toContain('색인: 낱말 색인에 든 자료 5')
      expect(ingested).toContain('다른 묶음의 작업 1개가 남아 있습니다.')
      expect(ingested).toContain('다른 프로세스(서버나 다른 ingest)가 처리하고 있어 기다리지 않고 돌아갑니다.')
      // 남의 빌림이 끝나기(60초)를 기다리지 않았습니다.
      expect(elapsed).toBeLessThan(40_000)
    } finally {
      clearInterval(timer)
    }
    try {
      expect(await beat.db.selectFrom('job').select(['status', 'lease_owner']).where('id', '=', jobId as never).execute()).toEqual([{ status: 'leased', lease_owner: '다른-프로세스' }])
    } finally {
      await beat.close()
    }
  })
})
