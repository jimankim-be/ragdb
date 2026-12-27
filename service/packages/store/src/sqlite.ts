/**
 * SQLite 열기 — better-sqlite3 를 가져오는 곳은 이 파일 하나입니다.
 *
 * 다른 꾸러미는 여기서 건네는 kysely 연결(SqliteHandle.db)과 쓰기 도우미(SqliteHandle.write)만 씁니다.
 * 낱말 색인(search.db)처럼 장부가 아닌 SQLite 파일도 openDatabase 로 엽니다.
 *
 * 엔진: better-sqlite3 (미리 지은 바이너리를 받으므로 컴파일러가 필요 없습니다).
 * node:sqlite 로 물러설 일이 생기면 이 파일의 dialect 만 바꿉니다(SqliteDatabase 모양의 어댑터를 kysely 에 건넵니다).
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import BetterSqlite3 from 'better-sqlite3'
import { CompiledQuery, Kysely, SqliteDialect, SqliteDriver, type DatabaseConnection, type Driver, type SqliteDialectConfig, type Transaction } from 'kysely'
import { RagdbError } from '@ragdb/core'
import { isBusyError, withWriteTx, type WriteTxOptions } from './write-tx.ts'

export const SQLITE_ENGINE = 'better-sqlite3'
export const DEFAULT_BUSY_TIMEOUT_MS = 5_000
const ANALYSIS_LIMIT = 300

/**
 * 트랜잭션을 `begin immediate` 로 여는 드라이버. 쓰기 잠금을 처음에 잡아 중간에 SQLITE_BUSY 가 나지 않게 합니다.
 *
 * 잠금을 잡는 순간에만 busy_timeout 을 0 으로 둡니다. 다른 연결이 쓰는 중이면 SQLite 안에서 자며 기다리지 않고
 * 곧바로 SQLITE_BUSY 를 받아, 쓰기 트랜잭션 도우미(write-tx.ts)가 다시 시도합니다. SQLite 의 기다림은 운영체제의
 * 잠자기 단위(Windows 에서 약 15밀리초)로 끊겨, 일꾼 여럿이 짧은 트랜잭션을 번갈아 쓸 때 대부분의 시간을 자는 데 썼습니다
 * (규모 측정에서 일꾼을 늘려도 빨라지지 않던 까닭). 그 밖의 문장은 연결의 busy_timeout 을 그대로 씁니다.
 */
class ImmediateSqliteDriver extends SqliteDriver {
  readonly #busyTimeoutMs: number

  constructor(config: SqliteDialectConfig, busyTimeoutMs: number) {
    super(config)
    this.#busyTimeoutMs = busyTimeoutMs
  }

  override async beginTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw('pragma busy_timeout = 0'))
    try {
      await connection.executeQuery(CompiledQuery.raw('begin immediate'))
    } finally {
      await connection.executeQuery(CompiledQuery.raw(`pragma busy_timeout = ${this.#busyTimeoutMs}`))
    }
  }
}

class ImmediateSqliteDialect extends SqliteDialect {
  readonly #config: SqliteDialectConfig
  readonly #busyTimeoutMs: number

  constructor(config: SqliteDialectConfig, busyTimeoutMs: number) {
    super(config)
    this.#config = config
    this.#busyTimeoutMs = busyTimeoutMs
  }

  override createDriver(): Driver {
    return new ImmediateSqliteDriver(this.#config, this.#busyTimeoutMs)
  }
}

export interface OpenDatabaseOptions {
  /** true 면 파일이 없을 때 만들지 않고 not_found 오류를 던집니다 */
  mustExist?: boolean
  readonly?: boolean
  /** 다른 스레드·프로세스의 쓰기를 기다리는 시간(밀리초). 기본 5초 */
  busyTimeoutMs?: number
}

export interface SqliteInfo {
  engine: string
  engineVersion: string
  sqliteVersion: string
  fts5: boolean
  journalMode: string
  busyTimeoutMs: number
}

export interface SqliteHandle<DB> {
  /** kysely 연결. 읽기는 이것으로, 쓰기는 write 로 합니다 */
  db: Kysely<DB>
  /** 파일의 절대 경로 */
  filePath: string
  /** 쓰기 대기 줄의 열쇠 */
  lockKey: string
  /** 쓰기 트랜잭션 도우미(write-tx.ts 의 withWriteTx) */
  write<T>(fn: (trx: Transaction<DB>) => Promise<T>, options?: WriteTxOptions): Promise<T>
  info(): SqliteInfo
  /**
   * 질의가 색인을 고를 때 보는 통계를 고칩니다. 표가 크게 달라졌을 때만 일하고, 색인마다 앞의 몇백 줄만 봅니다(수십 밀리초).
   * 다른 연결이 쓰는 중이면 기다리지 않고 그만둡니다 — 통계가 없어도 답은 같고 느릴 뿐입니다.
   */
  optimize(): void
  /** WAL 을 본 파일로 옮기고 연결을 닫습니다 */
  close(): Promise<void>
}

function engineVersion(): string {
  try {
    const require = createRequire(import.meta.url)
    return (JSON.parse(readFileSync(require.resolve('better-sqlite3/package.json'), 'utf8')) as { version: string }).version
  } catch {
    return 'unknown'
  }
}

/** SQLite 파일 하나를 엽니다(WAL, busy_timeout, foreign_keys) */
export function openDatabase<DB>(filePath: string, options: OpenDatabaseOptions = {}): SqliteHandle<DB> {
  const abs = resolve(filePath)
  const busyTimeoutMs = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS
  if (options.mustExist !== true && options.readonly !== true) mkdirSync(dirname(abs), { recursive: true })

  let raw: BetterSqlite3.Database
  try {
    raw = new BetterSqlite3(abs, {
      readonly: options.readonly === true,
      fileMustExist: options.mustExist === true || options.readonly === true,
      timeout: busyTimeoutMs,
    })
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'SQLITE_CANTOPEN') throw new RagdbError('not_found', `데이터베이스 파일을 열지 못했습니다: ${abs}`, { cause: error })
    throw error
  }
  if (options.readonly !== true) {
    try {
      raw.pragma('journal_mode = WAL')
    } catch (error) {
      // 새 파일을 여럿이 함께 열면 여기서 잠깐 잠길 수 있습니다. 부른 쪽이 다시 열 수 있게 닫고 넘깁니다.
      raw.close()
      throw error
    }
  }
  raw.pragma('synchronous = NORMAL')
  raw.pragma('foreign_keys = ON')
  raw.pragma(`busy_timeout = ${Math.trunc(busyTimeoutMs)}`)

  const db = new Kysely<DB>({ dialect: new ImmediateSqliteDialect({ database: raw }, Math.trunc(busyTimeoutMs)) })
  const lockKey = abs.replace(/\\/g, '/').toLowerCase()
  let closed = false

  return {
    db,
    filePath: abs,
    lockKey,
    write: (fn, writeOptions) => withWriteTx({ db, lockKey }, fn, writeOptions),
    info(): SqliteInfo {
      const version = (raw.prepare('select sqlite_version() as v').get() as { v: string }).v
      const compileOptions = raw.pragma('compile_options') as Array<{ compile_options: string }>
      return {
        engine: SQLITE_ENGINE,
        engineVersion: engineVersion(),
        sqliteVersion: version,
        fts5: compileOptions.some((row) => row.compile_options === 'ENABLE_FTS5'),
        journalMode: String(raw.pragma('journal_mode', { simple: true })),
        busyTimeoutMs,
      }
    },
    optimize(): void {
      if (closed || options.readonly === true || !raw.open || raw.inTransaction) return
      try {
        raw.pragma('busy_timeout = 0')
        raw.pragma(`analysis_limit = ${ANALYSIS_LIMIT}`)
        raw.pragma('optimize = 0x10002')
      } catch {
        // 다른 연결이 쓰는 중입니다. 다음에 다시 합니다.
      } finally {
        raw.pragma(`busy_timeout = ${Math.trunc(busyTimeoutMs)}`)
      }
    },
    async close(): Promise<void> {
      if (closed) return
      closed = true
      // kysely 의 destroy 는 첫 질의 뒤에만 연결을 닫으므로, 직접 닫습니다.
      try {
        if (options.readonly !== true && raw.open) raw.pragma('wal_checkpoint(TRUNCATE)')
      } catch {
        // 다른 연결이 쓰는 중이면 옮기지 못할 수 있습니다. 닫는 데는 지장이 없습니다.
      }
      await db.destroy().catch(() => {})
      if (raw.open) raw.close()
    },
  }
}

/** 파일 없이 엔진의 사실만 봅니다(doctor 용) */
export function probeSqlite(): Omit<SqliteInfo, 'journalMode' | 'busyTimeoutMs'> {
  const raw = new BetterSqlite3(':memory:')
  try {
    const version = (raw.prepare('select sqlite_version() as v').get() as { v: string }).v
    let fts5 = false
    try {
      raw.exec('create virtual table probe using fts5(x)')
      fts5 = true
    } catch {
      fts5 = false
    }
    return { engine: SQLITE_ENGINE, engineVersion: engineVersion(), sqliteVersion: version, fts5 }
  } finally {
    raw.close()
  }
}

/**
 * 여럿이 함께 처음 열 수 있는 파일(낱말 색인, 벡터)을 엽니다.
 * 새 파일을 여러 스레드가 함께 열면 WAL 로 바꾸는 순간에 SQLITE_BUSY 가 기다림 없이 나므로, 그때는 다시 엽니다.
 */
export async function openSharedDatabase<DB>(filePath: string, open: (filePath: string) => SqliteHandle<DB> = openDatabase): Promise<SqliteHandle<DB>> {
  for (const begun = performance.now(); ; ) {
    try {
      return open(filePath)
    } catch (error) {
      if (!isBusyError(error) || performance.now() - begun > DEFAULT_BUSY_TIMEOUT_MS) throw error
      await sleep(20)
    }
  }
}
