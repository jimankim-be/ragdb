/**
 * 명령줄 도구 ragdb — 명령 틀.
 *
 *   ragdb init                      데이터 폴더와 장부를 만들고 첫 실행 씨앗을 넣습니다(몇 번 돌려도 같습니다)
 *   ragdb doctor                    Node · git · SQLite 판, FTS5 유무, 데이터 폴더, 부품의 구현 여부를 적습니다
 *   ragdb ingest <경로>             폴더(또는 파일 하나)를 훑고 받습니다
 *   ragdb items                     받은 자료 목록
 *   ragdb search <말>               본문에서 찾기. 뜻으로 찾기가 켜져 있으면 낱말과 뜻을 섞습니다(search.ts)
 *   ragdb eval-search <파일>        답을 아는 질문으로 찾기의 품질을 잽니다
 *   ragdb reindex                   낱말 색인을 장부에서 다시 만듭니다
 *   ragdb serve                     HTTP 서버를 띄웁니다(127.0.0.1). --allow-origin 으로 화면 개발 서버의 출처를 허용합니다
 *
 * 끝 번호: 0 됨 · 1 실패 · 2 쓰는 법이 틀림 · 3 막힘(아직 구현되지 않은 부품)
 *
 * ingest 는 훑기를 끝낸 뒤 받기 작업을 대기열에 넣고, **자기 묶음이** 비워질 때까지 이 프로세스 안에서 일꾼을 돌립니다
 * (받기 → 읽기 → 색인 → 묶음 닫기, apps/server/src/pipeline.ts). 서버가 떠 있지 않아도 됩니다.
 * 결과를 적은 뒤 다른 묶음의 작업이 남아 있으면 한 줄로 알립니다. 그 작업을 다른 프로세스(서버, 다른 ingest)가
 * 처리하고 있으면 기다리지 않고, 처리하는 프로세스가 없으면(앞 실행이 끊기며 남긴 것) 이어서 끝냅니다.
 * 포트가 '막힘'을 내면 그 까닭을 적고 3 으로 끝납니다.
 *
 * 파생물 대조(apps/server/src/repair.ts): serve 는 켤 때, ingest 는 일꾼을 돌리기 전에 낱말 색인을 장부와 대조해
 * 빠진 것을 채웁니다. reindex 는 읽어 낸 글의 파일이 없는 원본을 다시 읽은 뒤 색인을 다시 만듭니다.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { ENTRY_OUTCOME_LABEL, entryReasonLabel, SOURCE_KIND_CHOICES, STORAGE_CHOICES, type SourceKindChoice, type StorageChoice } from '@ragdb/contract'
import { setTimeout as sleep } from 'node:timers/promises'
import { isIdOf, type BatchId, type ProductProjectId, type v1 } from '@ragdb/contract'
import { HEARTBEAT_INTERVAL_MS, resolveDataHome, toErrorInfo, type Blocked, type DataHome, type DrainSummary, type PortResult, type Scope } from '@ragdb/core'
import {
  assembleServices,
  batchReadSummary,
  DEFAULT_HOST,
  DEFAULT_PORT,
  diskStartupLine,
  enqueueRereads,
  KIND_GROUPS,
  findMissingTexts,
  PARTS,
  readIndexStatus,
  reconcileDerived,
  repairIndex,
  serve,
  startBatch,
  type Services,
} from '@ragdb/server'
import { appliedMigrations, MIGRATIONS, openDatabase, probeSqlite, type Database } from '@ragdb/store'
import { announceServeAccess, cmdMcp, prepareServeAccess } from './access.ts'
import { cmdDatasetExport, cmdExportIndex } from './export.ts'
import { projectScopeOf, runEval, runSearch } from './search.ts'

export const EXIT = { ok: 0, failed: 1, usage: 2, blocked: 3 } as const

export interface CliIo {
  env: Record<string, string | undefined>
  out(line: string): void
  err(line: string): void
  /** serve 가 멈춤 신호를 기다릴 때 씁니다(서버 주소를 받습니다). 시험에서는 요청을 보내 보고 풀리는 것을 줍니다 */
  waitForStop?(url: string): Promise<void>
  /** true 면 오래 걸리는 명령이 몇 초마다 진행을 한 줄씩 적습니다(실제 명령줄에서만 켭니다) */
  progress?: boolean
  /** mcp 가 읽고 쓰는 흐름(기본: 표준 입출력). 시험에서 바꿔 끼웁니다 */
  stdin?: import('node:stream').Readable
  stdout?: import('node:stream').Writable
}

export const USAGE = `쓰는 법: ragdb <명령> [선택]

명령
  init                       데이터 폴더와 장부를 만듭니다(몇 번 돌려도 같습니다)
  doctor                     실행 환경과 데이터 폴더를 살핍니다
  ingest <경로>              폴더나 파일 하나를 넣습니다
      --kind auto|folder|git|sync   수집 경로의 종류(기본 auto: 뿌리에 .git 이 있으면 git)
      --storage copy|reference      보관 방식(기본: folder 는 copy, git·sync 는 reference)
      --name <이름>                 보일 이름(기본: 폴더 이름)
      --rehash                      크기와 고친 시각이 같아도 해시를 다시 계산
  items [--q <낱말>] [--limit <수>]   받은 자료 목록(제목·파일 이름·경로 일치)
  search <말> [--limit <수>]          본문에서 찾기
      --mode words|mixed            낱말로만 | 낱말과 뜻으로(기본: 뜻으로 찾기가 켜져 있으면 mixed)
      --project <이름|ID>           그 프로젝트의 자료만
      --kind code|document          코드와 설정만 | 문서 · 표 · 발표 자료만
      --path <글>                   파일 이름·경로에 이 글이 든 자료만
  eval-search <질문.jsonl>   답을 아는 질문으로 찾기의 품질을 잽니다. 한 줄에 {"q":"…","want":["파일 이름.md"]}
      --project <이름|ID>           그 프로젝트의 자료만
      --yes                         바깥 API 로 질문을 보내도 된다는 뜻
  reindex                    낱말 색인을 다시 만듭니다
  export-index [--out <폴더>]         LLM 이 읽기 쉬운 .md 색인을 씁니다(AGENTS.md · index.md · 자료 글). 다시 쓰면 바뀐 것만
  dataset-export [이름] [--out <폴더>]  데이터세트를 조각 jsonl 로 내보냅니다(이름 없이 부르면 목록)
  serve [--port <번호>]      HTTP 서버를 띄웁니다(${DEFAULT_HOST}, 기본 포트 ${DEFAULT_PORT})
      --allow-origin <출처>         화면 개발 서버의 출처를 허용 목록에 넣습니다(여러 번 줄 수 있음).
                                    이 PC의 주소만 받습니다. 예: http://localhost:5174
      --web-dir <폴더>              화면 빌드 결과물의 자리(기본: web/dist-real)
                                    띄우면 처음 열 주소(열쇠가 든 주소)를 적어 줍니다. 그 주소로 한 번 열면 됩니다
  mcp                        읽기 전용 MCP 서버를 표준 입출력으로 돌립니다(내 Claude 가 띄워 씁니다)
      --project <프로젝트 ID>       그 프로젝트(prj_…)의 자료만 내줍니다. 없으면 기본 프로젝트의 자료를 내줍니다

데이터 폴더: 환경 변수 RAGDB_HOME, 없으면 <사용자 홈>/.ragdb`

class UsageError extends Error {}

function describeHome(home: DataHome): string {
  const from = home.from === 'env' ? '환경 변수 RAGDB_HOME' : home.from === 'default' ? '기본값(<사용자 홈>/.ragdb)' : '직접 준 경로'
  return `${home.root} — ${from}`
}

function reportBlocked(io: CliIo, result: Blocked): number {
  io.err(`막힘: ${result.reason}`)
  io.err(`  필요한 것: ${result.needs}`)
  return EXIT.blocked
}

/** ok 면 값을, 아니면 끝 번호를 돌려줍니다 */
function settle<T>(io: CliIo, result: PortResult<T>): { value: T } | { exit: number } {
  if (result.status === 'ok') return { value: result.value }
  if (result.status === 'blocked') return { exit: reportBlocked(io, result) }
  io.err(`실패(${result.error.kind}): ${result.error.message}`)
  return { exit: EXIT.failed }
}

async function withServices(io: CliIo, run: (services: Services, scope: Scope) => Promise<number>): Promise<number> {
  const services = await assembleServices({ env: io.env })
  try {
    const scope = await services.auth.resolve()
    if (scope.status !== 'ok') return 'exit' in settle(io, scope) ? EXIT.failed : EXIT.failed
    return await run(services, scope.value)
  } finally {
    await services.close()
  }
}

// ───────────────────────────── init ─────────────────────────────

async function cmdInit(io: CliIo): Promise<number> {
  const services = await assembleServices({ env: io.env, init: true })
  try {
    const first = services.firstRun
    io.out(`데이터 폴더: ${describeHome(services.home)}`)
    io.out(`장부: ${services.home.workspaceDb}`)
    if (first !== null) {
      io.out(first.created ? '작업 공간을 새로 만들었습니다.' : '이미 있는 작업 공간을 그대로 씁니다.')
      io.out(`  작업 공간 ${first.workspaceId} · 소유자 ${first.ownerId} · 기본 프로젝트 ${first.projectId}`)
      io.out(`  기본 제외 규칙: 이번에 ${first.rulesAdded}개를 넣었습니다.`)
    }
    return EXIT.ok
  } finally {
    await services.close()
  }
}

// ───────────────────────────── doctor ─────────────────────────────

function gitVersion(): string | null {
  // 셸 없이, 인자 배열로 부릅니다. 저장소를 건드리지 않는 명령입니다.
  const result = spawnSync('git', ['--version'], { encoding: 'utf8', shell: false, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } })
  if (result.error !== undefined || result.status !== 0) return null
  return result.stdout.trim().replace(/^git version\s+/, '')
}

function atLeast(version: string, wanted: [number, number, number]): boolean {
  const parts = version.replace(/^v/, '').split('.').map((part) => Number.parseInt(part, 10))
  for (let at = 0; at < 3; at += 1) {
    const have = parts[at] ?? 0
    const need = wanted[at] as number
    if (have !== need) return have > need
  }
  return true
}

async function cmdDoctor(io: CliIo): Promise<number> {
  let problems = 0
  const line = (mark: '확인' | '주의' | '문제', text: string): void => {
    if (mark === '문제') problems += 1
    io.out(`[${mark}] ${text}`)
  }

  const node = process.version
  line(atLeast(node, [22, 17, 0]) ? '확인' : '문제', `Node ${node} (22.17.0 이상이 필요합니다)`)

  const git = gitVersion()
  if (git === null) line('주의', 'git 을 찾지 못했습니다. 저장소도 폴더 걷기로 훑습니다.')
  else line('확인', `git ${git}`)

  try {
    const sqlite = probeSqlite()
    line('확인', `SQLite ${sqlite.sqliteVersion} (${sqlite.engine} ${sqlite.engineVersion})`)
    line(sqlite.fts5 ? '확인' : '문제', sqlite.fts5 ? 'FTS5 를 쓸 수 있습니다.' : 'FTS5 가 없습니다. 낱말 검색을 쓸 수 없습니다.')
  } catch (error) {
    line('문제', `SQLite 를 불러오지 못했습니다: ${toErrorInfo(error).message}`)
  }

  const home = resolveDataHome(io.env)
  io.out(`데이터 폴더: ${describeHome(home)}`)
  if (!existsSync(home.root)) {
    line('주의', '데이터 폴더가 아직 없습니다. `ragdb init` 을 돌리면 만듭니다.')
  } else if (!existsSync(home.workspaceDb)) {
    line('주의', '장부(workspace.db)가 아직 없습니다. `ragdb init` 을 돌리면 만듭니다.')
  } else {
    let ledgerReady = false
    try {
      // 읽기 전용으로 엽니다. doctor 는 아무것도 만들거나 고치지 않습니다.
      const handle = openDatabase<Database>(home.workspaceDb, { readonly: true })
      try {
        const applied = await appliedMigrations(handle)
        const pending = MIGRATIONS.filter((migration) => !applied.includes(migration.name)).map((migration) => migration.name)
        line(pending.length === 0 ? '확인' : '주의', `장부: 이주 ${applied.length}개 적용${pending.length === 0 ? '' : `, 아직 ${pending.length}개 남음(${pending.join(', ')})`} · 기록 방식 ${handle.info().journalMode}`)
        if (pending.length === 0) {
          ledgerReady = true
          const workspaces = await handle.db.selectFrom('workspace').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
          const sources = await handle.db.selectFrom('source').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
          const items = await handle.db.selectFrom('item').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()
          io.out(`  작업 공간 ${workspaces.n}개 · 수집 경로 ${sources.n}개 · 자료 ${items.n}건`)
        }
      } finally {
        await handle.close()
      }
    } catch (error) {
      line('문제', `장부를 열지 못했습니다: ${toErrorInfo(error).message}`)
    }
    line(existsSync(home.searchDb) ? '확인' : '주의', existsSync(home.searchDb) ? '낱말 색인(search.db)이 있습니다.' : '낱말 색인(search.db)이 아직 없습니다.')
    if (ledgerReady) {
      // 색인과 읽어 낸 글을 장부와 대조합니다(읽기만 합니다).
      const index = await readIndexStatus(home)
      if (index.status === 'ok') {
        const off = index.value.missing > 0 || index.value.stale > 0 || index.value.missingTexts > 0
        line(
          off ? '주의' : '확인',
          `낱말 색인 대조: 색인에 든 단위 ${index.value.units}개 · 장부에는 있는데 색인에 없는 것 ${index.value.missing}개 · 낡은 것 ${index.value.stale}개 · 읽어 낸 글의 파일이 없는 원본 ${index.value.missingTexts}개` +
            (off ? ' — `ragdb reindex` 로 다시 만듭니다.' : ''),
        )
      } else {
        line('주의', `낱말 색인을 장부와 대조하지 못했습니다: ${index.status === 'blocked' ? index.reason : index.error.message}`)
      }
    }
  }

  io.out('부품')
  for (const part of PARTS) io.out(`  ${part.implemented ? '구현됨          ' : '아직 구현되지 않음'}  ${part.name} — ${part.label}`)
  io.out(problems === 0 ? '문제를 찾지 못했습니다.' : `문제 ${problems}건을 찾았습니다.`)
  return problems === 0 ? EXIT.ok : EXIT.failed
}

// ───────────────────────────── ingest ─────────────────────────────

function choice<T extends string>(value: string | undefined, allowed: readonly T[], flag: string): T | undefined {
  if (value === undefined) return undefined
  if (!(allowed as readonly string[]).includes(value)) throw new UsageError(`${flag} 의 값은 ${allowed.join(' | ')} 가운데 하나입니다: ${value}`)
  return value as T
}

function positiveInt(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) throw new UsageError(`${flag} 의 값은 1 이상의 정수입니다: ${value}`)
  return parsed
}

async function cmdIngest(io: CliIo, args: string[]): Promise<number> {
  const parsed = parseArgs({
    args,
    allowPositionals: true,
    options: { kind: { type: 'string' }, storage: { type: 'string' }, name: { type: 'string' }, rehash: { type: 'boolean' } },
  })
  const path = parsed.positionals[0]
  if (path === undefined || parsed.positionals.length !== 1) throw new UsageError('ingest 에는 경로 하나를 줍니다: ragdb ingest <경로>')
  const kind: SourceKindChoice | undefined = choice(parsed.values.kind, SOURCE_KIND_CHOICES, '--kind')
  const storage: StorageChoice | undefined = choice(parsed.values.storage, STORAGE_CHOICES, '--storage')

  return withServices(io, async (services, scope) => {
    const registered = settle(io, await services.ingest.registerSource(scope, { path, name: parsed.values.name, kind, storage }))
    if ('exit' in registered) return registered.exit
    const source = registered.value
    io.out(`수집 경로 ${source.sourceId} (${source.created ? '새로 만듦' : '이미 있음'}): ${source.rootPath}`)

    const scanned = settle(
      io,
      await startBatch({ ingest: services.ingest, queue: services.jobs.queue }, scope, source.sourceId, {
        ...(storage === undefined ? {} : { storage }),
        rehash: parsed.values.rehash === true,
        scopePath: source.scopePath,
      }),
    )
    if ('exit' in scanned) return scanned.exit
    const batchId = scanned.value.batchId
    io.out(`묶음 #${scanned.value.batchNo}: ${scanned.value.scanned}줄을 훑었습니다(${scanned.value.scanMode}${scanned.value.repos > 0 ? `, 저장소 ${scanned.value.repos}개` : ''}).`)

    // 낱말 색인을 장부와 대조합니다. 색인 파일이 없어졌거나 앞 실행이 색인 전에 끊겼으면 빠진 것을 먼저 채웁니다.
    reportIndexRepair(io, await repairIndex(services.search, scope))

    // 받기 · 읽기 · 색인: 자기 묶음이 비워질 때까지 이 프로세스 안에서 일꾼을 돌립니다(서버가 없어도 됩니다).
    const stopProgress = io.progress === true ? reportProgress(io, services, scope, batchId) : null
    let drained
    try {
      drained = await services.jobs.runner.drain(scope, { batchId })
    } finally {
      stopProgress?.()
    }

    const receipt = settle(io, await services.ingest.receipt(scope, batchId))
    if ('exit' in receipt) return receipt.exit
    const counts = receipt.value.counts
    io.out(
      `훑음 ${counts.scanned} = ${ENTRY_OUTCOME_LABEL.received} ${counts.received} + ${ENTRY_OUTCOME_LABEL.already_had} ${counts.alreadyHad} + ${ENTRY_OUTCOME_LABEL.excluded} ${counts.excluded} + ${ENTRY_OUTCOME_LABEL.not_received} ${counts.notReceived}`,
    )
    for (const [reason, count] of Object.entries({ ...counts.excludedByReason, ...counts.notReceivedByReason })) io.out(`  ${entryReasonLabel(reason)}: ${count}`)
    const extras: string[] = []
    if (receipt.value.referenced > 0) extras.push(`위치만 기억 ${receipt.value.referenced}`)
    if (receipt.value.unrecoverable > 0) extras.push(`되살릴 수 없음 ${receipt.value.unrecoverable}`)
    if (receipt.value.vanished > 0) extras.push(`원본에서 사라짐 ${receipt.value.vanished}`)
    if (receipt.value.secretSuspects > 0) extras.push(`비밀 의심 ${receipt.value.secretSuspects}`)
    if (extras.length > 0) io.out(`  ${extras.join(' · ')}`)

    if (drained.status === 'blocked') {
      io.err(`읽기와 색인이 막혔습니다: ${drained.reason}`)
      return EXIT.blocked
    }
    if (drained.status === 'failed') {
      io.err(`실패(${drained.error.kind}): ${drained.error.message}`)
      return EXIT.failed
    }
    if (counts.pending > 0) {
      io.err(`받지 못한 줄이 ${counts.pending}개 남았습니다. 같은 명령을 다시 돌리면 이어서 받습니다.`)
      return EXIT.failed
    }

    const read = await batchReadSummary(services.store, scope, batchId)
    const failedReads = Object.entries(read.failed)
    io.out(
      `읽기: 글을 읽음 ${read.read} · 파일 정보만 ${read.metadataOnly} · 읽기 실패 ${failedReads.reduce((sum, [, count]) => sum + count, 0)}` +
        `${read.unrecoverable > 0 ? ` · 원본을 다시 읽을 수 없음 ${read.unrecoverable}` : ''}${read.notRead > 0 ? ` · 아직 읽지 않음 ${read.notRead}` : ''}`,
    )
    for (const [reason, count] of failedReads) io.out(`  ${READ_FAILURE_LABEL[reason] ?? reason}: ${count}`)
    io.out(`색인: 낱말 색인에 든 자료 ${read.indexed}`)
    let exit: number = EXIT.ok
    if (drained.value.failed > 0 || drained.value.blocked > 0) {
      io.err(`끝내지 못한 작업이 있습니다: 실패 ${drained.value.failed} · 막힘 ${drained.value.blocked}`)
      exit = drained.value.blocked > 0 && drained.value.failed === 0 ? EXIT.blocked : EXIT.failed
    }

    // 자기 묶음은 끝났습니다. 다른 묶음의 작업이 남아 있으면 알리고, 처리하는 프로세스가 없을 때만 이어서 끝냅니다.
    const rest = await finishLeftovers(io, services, scope, batchId)
    return exit !== EXIT.ok ? exit : rest
  })
}

/** 색인 대조의 결과를 적습니다(어긋난 것이 없으면 아무것도 적지 않습니다) */
function reportIndexRepair(io: CliIo, repaired: Awaited<ReturnType<typeof repairIndex>>): void {
  if (repaired.status === 'blocked') return
  if (repaired.status === 'failed') {
    io.err(`낱말 색인을 장부와 대조하지 못했습니다(${repaired.error.kind}): ${repaired.error.message}`)
    return
  }
  if (repaired.value.status.missing === 0) return
  io.out(`낱말 색인에 빠진 자료가 ${repaired.value.status.missing}건 있어 다시 채웠습니다: 채움 ${repaired.value.indexed}${repaired.value.unreadable > 0 ? ` · 읽어 낸 글의 파일이 없어 채우지 못함 ${repaired.value.unreadable}(\`ragdb reindex\` 가 원본에서 다시 읽습니다)` : ''}`)
}

interface OtherWork {
  /** 대기 + 빌림 */
  open: number
  leased: number
  /** 가장 늦게 끝나는 빌림의 만료 시각 */
  leaseEndsAt: number | null
  /** 다른 프로세스가 움직이고 있는지 보는 데 쓰는 지문 */
  fingerprint: string
  /** open 가운데 이 묶음이 닫히며 뒤에 이어 둔 일(문서 어긋남 살피기, 벡터 계산 — 묶음에 묶이지 않은 작업) */
  followUps: number
}

/** 이 묶음이 아닌 작업의 지금 모습 */
async function otherWork(services: Services, scope: Scope, ownBatchId: BatchId): Promise<OtherWork> {
  const rows = await services.store.db
    .selectFrom('job')
    .select(['status', (eb) => eb.fn.countAll<number>().as('n'), (eb) => eb.fn.max('heartbeat_at').as('beat'), (eb) => eb.fn.max('updated_at').as('updated'), (eb) => eb.fn.max('lease_expires_at').as('lease')])
    .where('workspace_id', '=', scope.workspaceId)
    .where((eb) => eb.or([eb('batch_id', 'is', null), eb('batch_id', '!=', ownBatchId)]))
    .groupBy('status')
    .orderBy('status')
    .execute()
  // 이 묶음의 finish_batch 가 이어 둔 일은 payload 의 seed 가 이 묶음입니다(drift-step.ts, embedding/step.ts).
  const own = await services.store.db
    .selectFrom('job')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('workspace_id', '=', scope.workspaceId)
    .where('batch_id', 'is', null)
    .where('status', '=', 'queued')
    .where('payload_json', 'like', `%"seed":"${ownBatchId}"%`)
    .executeTakeFirst()
  const of = (status: string) => rows.find((row) => row.status === status)
  const leased = Number(of('leased')?.n ?? 0)
  const lease = of('leased')?.lease
  return {
    open: Number(of('queued')?.n ?? 0) + leased,
    leased,
    leaseEndsAt: lease === null || lease === undefined ? null : Number(lease),
    fingerprint: JSON.stringify(rows.map((row) => [row.status, Number(row.n), row.beat === null ? null : Number(row.beat), row.updated === null ? null : Number(row.updated)])),
    followUps: Number(own?.n ?? 0),
  }
}

/** 다른 프로세스가 살아서 일하는지 보는 시간: 살아 있음 알림 간격의 한 배 반 */
const LIVENESS_WAIT_MS = Math.round(HEARTBEAT_INTERVAL_MS * 1.5)

/**
 * 다른 묶음의 남은 작업을 다룹니다. 돌려주는 값은 끝 번호입니다.
 *   - 남은 것이 없으면 아무것도 적지 않습니다.
 *   - 다른 프로세스가 처리하고 있으면(잠깐 지켜보는 동안 작업 표가 움직이면) 알리기만 하고 돌아옵니다.
 *   - 아무도 처리하지 않으면 이어서 끝냅니다. 끊긴 프로세스가 빌려 간 작업은 빌림이 끝나야 이어지므로 그 시간을 적습니다.
 */
async function finishLeftovers(io: CliIo, services: Services, scope: Scope, ownBatchId: BatchId): Promise<number> {
  const before = await otherWork(services, scope, ownBatchId)
  if (before.open === 0) return EXIT.ok
  const foreign = before.open - before.followUps
  if (foreign <= 0) {
    // 남은 것이 이 묶음이 이어 둔 뒷일뿐입니다. 남의 작업이 아니므로 알리지 않고 여기서 끝냅니다(서버가 떠 있지 않아도 어긋남 살피기가 되게).
    const tail = await services.jobs.runner.drain(scope)
    if (tail.status !== 'ok') io.err(`묶음 뒤에 잇는 일을 끝내지 못했습니다: ${tail.status === 'blocked' ? tail.reason : tail.error.message}`)
    else if (tail.value.failed > 0 || tail.value.blocked > 0) io.err(`묶음 뒤에 잇는 일 가운데 끝내지 못한 것이 있습니다: 실패 ${tail.value.failed} · 막힘 ${tail.value.blocked}`)
    return EXIT.ok
  }
  io.out(`다른 묶음의 작업 ${foreign}개가 남아 있습니다.`)
  let now = before
  for (let waited = 0; waited < LIVENESS_WAIT_MS && now.fingerprint === before.fingerprint; waited += 250) {
    await sleep(250)
    now = await otherWork(services, scope, ownBatchId)
  }
  if (now.fingerprint !== before.fingerprint) {
    io.out('  다른 프로세스(서버나 다른 ingest)가 처리하고 있어 기다리지 않고 돌아갑니다.')
    return EXIT.ok
  }
  const leaseSeconds = now.leaseEndsAt === null ? 0 : Math.max(0, Math.ceil((now.leaseEndsAt - services.clock.now()) / 1000))
  io.out(
    '  처리하는 프로세스가 없습니다(앞 실행이 끊기며 남긴 작업). 이어서 끝냅니다.' +
      (now.leased > 0 ? ` 끊긴 프로세스가 빌려 간 작업 ${now.leased}개는 빌림이 끝나는 약 ${leaseSeconds}초 뒤에 이어집니다.` : ''),
  )
  const stopProgress = io.progress === true ? reportProgress(io, services, scope) : null
  let drained: PortResult<DrainSummary>
  try {
    drained = await services.jobs.runner.drain(scope)
  } finally {
    stopProgress?.()
  }
  if (drained.status === 'blocked') {
    io.err(`남은 작업이 막혔습니다: ${drained.reason}`)
    return EXIT.blocked
  }
  if (drained.status === 'failed') {
    io.err(`남은 작업을 끝내지 못했습니다(${drained.error.kind}): ${drained.error.message}`)
    return EXIT.failed
  }
  io.out(`  남은 작업을 끝냈습니다: 끝남 ${drained.value.done} · 실패 ${drained.value.failed} · 막힘 ${drained.value.blocked}`)
  if (drained.value.failed > 0 || drained.value.blocked > 0) {
    io.err(`끝내지 못한 작업이 있습니다: 실패 ${drained.value.failed} · 막힘 ${drained.value.blocked}`)
    return drained.value.blocked > 0 && drained.value.failed === 0 ? EXIT.blocked : EXIT.failed
  }
  return EXIT.ok
}

const READ_FAILURE_LABEL: Record<string, string> = { password: '암호가 걸림', corrupt: '손상됨', unsupported: '지원하지 않는 형식', 'too-large': '너무 큼' }

/** 몇 초마다 남은 작업 수를 한 줄 적습니다(batchId 를 주면 그 묶음만). 돌려주는 함수를 부르면 멈춥니다 */
function reportProgress(io: CliIo, services: Services, scope: Scope, batchId?: BatchId): () => void {
  let busy = false
  const timer = setInterval(() => {
    if (busy) return
    busy = true
    void services.jobs.queue
      .progress(scope, batchId)
      .then((progress) => {
        if (progress.status === 'ok') io.out(`  … ${batchId === undefined ? '남은 작업' : '이 묶음의 작업'}: 끝남 ${progress.value.done} · 남음 ${progress.value.queued + progress.value.leased} · 실패 ${progress.value.failed}`)
      })
      .catch(() => {})
      .finally(() => {
        busy = false
      })
  }, 5_000)
  timer.unref()
  return () => clearInterval(timer)
}

// ───────────────────────────── items · search · reindex ─────────────────────────────

async function cmdItems(io: CliIo, args: string[]): Promise<number> {
  const parsed = parseArgs({ args, options: { q: { type: 'string' }, limit: { type: 'string' } } })
  const limit = positiveInt(parsed.values.limit, '--limit') ?? 50
  return withServices(io, async (services, scope) => {
    const listed = settle(io, await services.queries.listItems(scope, { q: parsed.values.q, page: 1, pageSize: limit }))
    if ('exit' in listed) return listed.exit
    io.out(`자료 ${listed.value.total}건${listed.value.rows.length < listed.value.total ? ` (앞의 ${listed.value.rows.length}건)` : ''}`)
    for (const row of listed.value.rows) io.out(`${row.id}  ${row.kind}  ${row.path}`)
    return EXIT.ok
  })
}

async function cmdSearch(io: CliIo, args: string[]): Promise<number> {
  const parsed = parseArgs({
    args,
    allowPositionals: true,
    options: { limit: { type: 'string' }, mode: { type: 'string' }, project: { type: 'string' }, kind: { type: 'string' }, path: { type: 'string' } },
  })
  const q = parsed.positionals.join(' ').trim()
  if (q === '') throw new UsageError('search 에는 찾을 낱말을 줍니다: ragdb search <낱말>')
  const limit = positiveInt(parsed.values.limit, '--limit') ?? 20
  const mode = choice(parsed.values.mode, ['words', 'mixed'] as const, '--mode')
  const kind = choice(parsed.values.kind, Object.keys(KIND_GROUPS), '--kind')
  const path = parsed.values.path?.trim()
  if (path === '') throw new UsageError('--path 의 값이 비어 있습니다.')
  const filter =
    kind === undefined && path === undefined
      ? undefined
      : { ...(kind === undefined ? {} : { kinds: [...(KIND_GROUPS[kind] as readonly string[])] as v1.TypeGroup[] }), ...(path === undefined ? {} : { pathHas: path }) }
  return withServices(io, async (services, scope) => {
    const inProject = settle(io, await projectScopeOf(services, scope, parsed.values.project))
    if ('exit' in inProject) return inProject.exit
    const done = settle(io, await runSearch(io, services, inProject.value, { q, limit, mode, filter }))
    return 'exit' in done ? done.exit : EXIT.ok
  })
}

async function cmdEvalSearch(io: CliIo, args: string[]): Promise<number> {
  const parsed = parseArgs({ args, allowPositionals: true, options: { project: { type: 'string' }, yes: { type: 'boolean' } } })
  const [file] = parsed.positionals
  if (file === undefined || parsed.positionals.length !== 1) throw new UsageError('eval-search 에는 질문 파일 하나를 줍니다: ragdb eval-search <질문.jsonl>')
  if (!existsSync(file)) throw new UsageError(`질문 파일이 없습니다: ${file}`)
  return withServices(io, async (services, scope) => {
    const inProject = settle(io, await projectScopeOf(services, scope, parsed.values.project))
    if ('exit' in inProject) return inProject.exit
    return (await runEval(io, services, inProject.value, { file, yes: parsed.values.yes === true })) ? EXIT.ok : EXIT.usage
  })
}

async function cmdReindex(io: CliIo): Promise<number> {
  return withServices(io, async (services, scope) => {
    let lost = 0
    // 읽어 낸 글의 파일이 없는 원본은 먼저 원본에서 다시 읽습니다(색인은 읽어 낸 글에서 만듭니다).
    const missing = await findMissingTexts(services.store, scope)
    if (missing.length > 0) {
      const enqueued = settle(io, await enqueueRereads({ store: services.store, queue: services.jobs.queue }, scope, missing, `reindex-${services.clock.now()}`))
      if ('exit' in enqueued) return enqueued.exit
      io.out(`읽어 낸 글의 파일이 없는 원본 ${missing.length}개 가운데 ${enqueued.value.enqueued}개를 원본에서 다시 읽습니다${enqueued.value.skipped > 0 ? `(지금 판이 아닌 ${enqueued.value.skipped}개는 건너뜀)` : ''}.`)
      const stopProgress = io.progress === true ? reportProgress(io, services, scope) : null
      let drained
      try {
        drained = await services.jobs.runner.drain(scope)
      } finally {
        stopProgress?.()
      }
      if (drained.status === 'blocked') return reportBlocked(io, drained)
      if (drained.status === 'failed') {
        io.err(`다시 읽지 못했습니다(${drained.error.kind}): ${drained.error.message}`)
        return EXIT.failed
      }
      // 다시 읽으려 했지만 원본이 제자리에 없던 것(읽기 걸음이 장부에 '다시 만들 수 없음'으로 적었습니다)
      for (let at = 0; at < missing.length; at += 400) {
        const rows = await services.store.db
          .selectFrom('derivation')
          .select('input_key')
          .where('workspace_id', '=', scope.workspaceId)
          .where('kind', '=', 'text')
          .where('status', '=', 'unrecoverable')
          .where('input_key', 'in', missing.slice(at, at + 400))
          .execute()
        lost += new Set(rows.map((row) => row.input_key)).size
      }
    }

    const done = settle(io, await services.search.reindex(scope))
    if ('exit' in done) return done.exit
    io.out(`낱말 색인을 다시 만들었습니다: 단위 ${done.value.units}개(지운 것 ${done.value.removed}개)`)

    // 다시 만든 뒤에도 장부와 어긋나면(읽어 낸 글을 되살리지 못한 판) 성공으로 끝내지 않습니다.
    const status = settle(io, await services.search.status(scope))
    if ('exit' in status) return status.exit
    if (status.value.missing > 0 || lost > 0) {
      io.err(
        `읽어 낸 글을 되살리지 못해 색인하지 못한 것이 있습니다: 원본이 제자리에 없어 다시 읽지 못한 원본 ${lost}개 · 색인에 빠진 판 ${status.value.missing}개. ` +
          '위치만 기억한 원본을 되돌린 뒤 `ragdb ingest` 로 다시 넣으면 다시 읽습니다.',
      )
      return EXIT.failed
    }
    return EXIT.ok
  })
}

// ───────────────────────────── serve ─────────────────────────────

/**
 * --allow-origin 의 값 하나를 검사합니다. 받는 것은 이 PC의 주소뿐입니다: http://localhost:<포트> 또는 http://127.0.0.1:<포트>.
 * 다른 호스트 이름, https, 포트 없음, 경로가 붙은 값, '*' 는 쓰는 법 오류입니다(서버를 띄우기 전에 봅니다).
 */
export function localOriginOf(value: string): string {
  const matched = /^http:\/\/(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(value)
  const port = matched === null ? Number.NaN : Number(matched[2])
  if (matched === null || port < 1 || port > 65535) throw new UsageError(`--allow-origin 은 이 PC의 주소만 받습니다(예: http://localhost:5174): ${value}`)
  return `http://${matched[1]}:${port}`
}

async function cmdServe(io: CliIo, args: string[]): Promise<number> {
  const parsed = parseArgs({ args, options: { port: { type: 'string' }, 'allow-origin': { type: 'string', multiple: true }, 'web-dir': { type: 'string' } } })
  const port = parsed.values.port === undefined ? DEFAULT_PORT : Number(parsed.values.port)
  // 0 은 '운영체제가 고르는 빈 포트'입니다(시험용).
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`--port 의 값은 0~65535 의 정수입니다: ${parsed.values.port}`)
  // 허용할 화면 출처. 주지 않으면 허용한 출처가 없습니다(지금까지와 같음).
  const allowedOrigins = [...new Set((parsed.values['allow-origin'] ?? []).map(localOriginOf))]
  const services = await assembleServices({ env: io.env, init: true })
  try {
    // 잠금 열쇠(데이터 폴더의 access-key)와 화면 빌드의 자리. 잠금은 늘 켭니다.
    const ready = prepareServeAccess(services, io, parsed.values['web-dir'])
    const running = await serve(services, { port, logger: false, lock: { key: ready.access.key }, webDir: ready.webDir, ...(allowedOrigins.length === 0 ? {} : { allowedOrigins }) })
    io.out(`서버가 떴습니다: ${running.url} (이 컴퓨터에서만 접속됩니다)`)
    if (allowedOrigins.length > 0) io.out(`허용한 화면 출처: ${allowedOrigins.join(', ')}`)
    // 디스크 정리가 무엇을 훑게 되는지(시험용 울타리인지 실제 드라이브인지) 한 줄로 알립니다.
    io.out(diskStartupLine(io.env))
    announceServeAccess(io, running.url, ready, allowedOrigins)
    // 일꾼을 띄워 둡니다. 앞 실행이 남긴 작업이 있으면 이어서 끝내고, 받기 요청이 오면 곧바로 돕니다.
    const scope = await services.auth.resolve()
    if (scope.status === 'ok') {
      // 켤 때 파생물을 장부와 대조합니다: 글 파일이 없는 원본은 다시 읽기 작업을 넣고, 색인에 빠진 것은 채웁니다.
      const reconciled = await reconcileDerived({ store: services.store, queue: services.jobs.queue, search: services.search, clock: services.clock }, scope.value)
      if (reconciled.status === 'ok') {
        if (reconciled.value.missingTexts > 0) io.out(`읽어 낸 글의 파일이 없는 원본이 ${reconciled.value.missingTexts}개 있습니다. ${reconciled.value.rereads}개를 원본에서 다시 읽습니다.`)
        reportIndexRepair(io, reconciled)
      } else {
        io.err(`파생물을 장부와 대조하지 못했습니다: ${reconciled.status === 'blocked' ? reconciled.reason : reconciled.error.message}`)
      }
      const started = await services.jobs.runner.start(scope.value)
      if (started.status !== 'ok') io.err(`일꾼을 띄우지 못했습니다: ${started.status === 'blocked' ? started.reason : started.error.message}`)
    }
    io.out('멈추려면 Ctrl+C 를 누릅니다.')
    try {
      await (io.waitForStop ?? waitForSignal)(running.url)
    } finally {
      await running.close()
    }
    io.out('서버를 멈췄습니다.')
    return EXIT.ok
  } finally {
    await services.close()
  }
}

/**
 * mcp 의 --project 값. 주지 않으면 undefined. 장부를 열기 전에 봅니다.
 * 모르는 선택 · 남는 인자 · 빈 값 · 두 번 준 것 · ID 꼴이 아닌 값은 쓰는 법 오류입니다(말없이 전체를 내주지 않게).
 */
function mcpProjectOf(args: string[]): ProductProjectId | undefined {
  const given = parseArgs({ args, strict: true, allowPositionals: false, options: { project: { type: 'string', multiple: true } } }).values.project
  if (given === undefined) return undefined
  const [id] = given
  if (given.length !== 1) throw new UsageError('--project 는 한 번만 줍니다.')
  if (!isIdOf('project', id)) throw new UsageError(`--project 의 값은 prj_ 로 시작하는 프로젝트 ID 입니다: ${id}`)
  return id
}

function waitForSignal(): Promise<void> {
  return new Promise((resolve) => {
    process.once('SIGINT', () => resolve())
    process.once('SIGTERM', () => resolve())
  })
}

// ───────────────────────────── 들머리 ─────────────────────────────

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv
  try {
    if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
      io.out(USAGE)
      return command === undefined ? EXIT.usage : EXIT.ok
    }
    if (command === 'init') return await cmdInit(io)
    if (command === 'doctor') return await cmdDoctor(io)
    if (command === 'ingest') return await cmdIngest(io, rest)
    if (command === 'items') return await cmdItems(io, rest)
    if (command === 'search') return await cmdSearch(io, rest)
    if (command === 'eval-search') return await cmdEvalSearch(io, rest)
    if (command === 'reindex') return await cmdReindex(io)
    if (command === 'export-index') return await cmdExportIndex(io, rest)
    if (command === 'dataset-export') return await cmdDatasetExport(io, rest)
    if (command === 'serve') return await cmdServe(io, rest)
    if (command === 'mcp') return await cmdMcp(io, mcpProjectOf(rest))
    throw new UsageError(`모르는 명령입니다: ${command}`)
  } catch (error) {
    if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') === true) {
      io.err((error as Error).message)
      io.err('')
      io.err(USAGE)
      return EXIT.usage
    }
    const info = toErrorInfo(error)
    io.err(`실패(${info.kind}): ${info.message}`)
    return EXIT.failed
  }
}
