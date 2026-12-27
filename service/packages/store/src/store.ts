/**
 * 장부(workspace.db) 열기.
 *
 *   initStore(home)   데이터 폴더를 만들고, 장부를 열어 이주하고, 첫 실행 씨앗을 넣습니다(`ragdb init`). 몇 번 돌려도 같습니다.
 *   openStore(home)   있는 장부를 엽니다. 없으면 not_found 오류. 이주는 돌립니다(새 판으로 올린 뒤 처음 켤 때).
 */
import { existsSync, mkdirSync } from 'node:fs'
import { RagdbError, type DataHome } from '@ragdb/core'
import { ensureFirstRun, type FirstRunOptions, type FirstRunResult } from './first-run.ts'
import { migrate, type MigrateResult } from './migrate.ts'
import type { Database } from './schema.ts'
import { openDatabase, type OpenDatabaseOptions, type SqliteHandle } from './sqlite.ts'

export interface Store extends SqliteHandle<Database> {
  home: DataHome
}

export interface InitStoreResult {
  store: Store
  migration: MigrateResult
  firstRun: FirstRunResult
}

/** 데이터 폴더의 하위 폴더를 만듭니다(있으면 그대로) */
export function ensureDataDirs(home: DataHome): void {
  for (const dir of [home.root, home.blobsDir, home.derivedDir, home.logsDir, home.tmpDir]) mkdirSync(dir, { recursive: true })
}

export async function initStore(home: DataHome, options: FirstRunOptions & Pick<OpenDatabaseOptions, 'busyTimeoutMs'> = {}): Promise<InitStoreResult> {
  ensureDataDirs(home)
  const handle = openDatabase<Database>(home.workspaceDb, { busyTimeoutMs: options.busyTimeoutMs })
  try {
    const clock = options.clock
    const migration = await migrate(handle, clock === undefined ? {} : { now: () => clock.now() })
    const firstRun = await ensureFirstRun(handle, options)
    handle.optimize()
    return { store: { ...handle, home }, migration, firstRun }
  } catch (error) {
    await handle.close()
    throw error
  }
}

export async function openStore(home: DataHome, options: Pick<OpenDatabaseOptions, 'busyTimeoutMs' | 'readonly'> = {}): Promise<Store> {
  if (!existsSync(home.workspaceDb)) {
    throw new RagdbError('not_found', `장부가 없습니다: ${home.workspaceDb} — 먼저 \`ragdb init\` 을 돌립니다.`)
  }
  const handle = openDatabase<Database>(home.workspaceDb, { ...options, mustExist: true })
  try {
    if (options.readonly !== true) await migrate(handle)
    handle.optimize()
    return { ...handle, home }
  } catch (error) {
    await handle.close()
    throw error
  }
}
