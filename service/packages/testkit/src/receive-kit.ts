/**
 * 실제 받기로 여러 판을 만드는 도우미 — 임시 폴더에 파일을 쓰고, 수집 경로로 넣고, 고쳐서 다시 받습니다.
 *
 *   const kit = await createReceiveKit({ assemble: assembleServices, build: buildApp })
 *   kit.repo('loan-api')                                  // 저장소로 보이는 폴더(git 은 부르지 않습니다)
 *   kit.put('loan-api/src/fee.ts', '…')
 *   const source = await kit.addSource('loan-api')        // 넣고 처음 받기
 *   kit.put('loan-api/src/fee.ts', '…'); kit.advance(DAY); await kit.receive(source)
 *   const projectId = await kit.project('대출 관리', [source])
 *   await kit.close()
 *
 * 포트를 열지 않습니다. testkit 은 서버를 모르므로 만드는 함수는 부르는 쪽이 줍니다.
 * 시계는 실제보다 daysAgo 일 앞에서 시작해 실제처럼 흐르고, advance 로 더 갑니다. 지금을 넘게는 가지 않습니다(일꾼은 실제 시계를 씁니다).
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ItemId, SourceId } from '@ragdb/contract'
import { unwrap, type AuthContext, type Clock, type Extractor, type Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { createTempHome } from '@ragdb/store/testing'
import { createFencedServer } from './fenced-server.ts'
import { createTempDir } from './temp.ts'

const DAY = 86_400_000
const WAIT_MS = 60_000

interface KitServices {
  store: Store
  extractor: Extractor
  auth: AuthContext
  close(): Promise<void>
}
interface KitAnswer {
  statusCode: number
  body: string
}
interface KitApp {
  inject(options: { method: 'GET' | 'POST'; url: string; headers?: Record<string, string>; payload?: string }): Promise<KitAnswer>
  close(): Promise<unknown>
}

export interface ReceiveKitOptions<S extends KitServices, A extends KitApp> {
  assemble(options: { env: Record<string, string>; init: true; workers: number; clock: Clock }): Promise<S>
  build(services: S): Promise<A>
  /** 시계가 실제보다 며칠 앞에서 시작하나(기본 60) */
  daysAgo?: number
}

export interface ReceivedDoc {
  itemId: ItemId
  revisionId: string
  path: string
  extension: string
  sourceId: string
  repoId: string | null
  text: string
}

export interface ReceivedRevision {
  sha256: string
  /** 판이 처음 생긴 묶음의 번호와 시작 */
  no: number
  at: number
  sourceId: string
  text: string | null
}

export interface ReceiveKit<S, A> {
  services: S
  app: A
  /** 프로젝트를 고르지 않은 범위. 프로젝트의 범위는 withProject(scope, projectId) */
  scope: Scope
  clock: Clock
  put(path: string, text: string | Uint8Array): void
  /** 임시 폴더 안의 파일이나 폴더를 지웁니다 */
  remove(path: string): void
  /** 저장소로 보이는 폴더로 만듭니다. remote 를 주면 원격 주소도 적습니다 */
  repo(path: string, remote?: string): void
  call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T>
  addSource(path: string): Promise<SourceId>
  /** 다시 받고 뒤의 일과 어긋남 견주기까지 기다립니다. 받은 묶음의 ID 를 돌려줍니다 */
  receive(sourceId: SourceId): Promise<string>
  /** 묶음을 되돌리고 뒤의 일을 기다립니다 */
  revert(batchId: string): Promise<void>
  /** 프로젝트를 만들고 그 수집 경로들의 지금 자료를 모두 잇습니다. ID 를 돌려줍니다 */
  project(name: string, sourceIds: readonly SourceId[]): Promise<string>
  /** 새로 받은 자료까지 다시 잇습니다 */
  link(projectId: string, sourceIds: readonly SourceId[]): Promise<void>
  /** 뒤의 일과 어긋남 견주기가 끝나기를 기다립니다 */
  settle(): Promise<void>
  /** 시계를 앞으로 돌립니다(밀리초) */
  advance(ms: number): void
  itemId(path: string, sourceId?: SourceId): Promise<ItemId>
  /** 자료의 지금 판과 읽어 낸 글 */
  doc(path: string, sourceId?: SourceId): Promise<ReceivedDoc>
  /** 자료의 판을 오래된 것부터 */
  revisions(path: string, sourceId?: SourceId): Promise<ReceivedRevision[]>
  close(): Promise<void>
}

export async function createReceiveKit<S extends KitServices, A extends KitApp>(options: ReceiveKitOptions<S, A>): Promise<ReceiveKit<S, A>> {
  const temp = await createTempHome('ragdb-receive-kit-')
  const work = createTempDir('ragdb-receive-kit-work-')
  const fence = createTempDir('ragdb-receive-kit-fence-')
  const dropFolders = async (): Promise<void> => {
    work.cleanup()
    fence.cleanup()
    await temp.cleanup()
  }

  let behind = (options.daysAgo ?? 60) * DAY
  const clock: Clock = { now: () => Date.now() - behind }

  const server = await createFencedServer({
    fence: fence.path,
    assemble: () => options.assemble({ env: { ...temp.env, RAGDB_SURVEY_SANDBOX: fence.path }, init: true, workers: 1, clock }),
    build: options.build,
  }).catch(async (error: unknown) => {
    await dropFolders()
    throw error
  })
  const { services, app } = server
  const db = services.store.db
  const close = async (): Promise<void> => {
    try {
      await server.close()
    } finally {
      await dropFolders()
    }
  }

  async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    const answer = await app.inject({ method, url, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) }) })
    if (answer.statusCode !== 200) throw new Error(`${method} ${url} → ${answer.statusCode} ${answer.body.slice(0, 300)}`)
    return JSON.parse(answer.body) as T
  }

  async function settle(): Promise<void> {
    for (const begun = Date.now(); ; await sleep(20)) {
      const { batches } = await call<{ batches: unknown[] }>('GET', '/api/v1/status')
      const job = await db.selectFrom('job').select('id').where('status', 'in', ['queued', 'leased']).limit(1).executeTakeFirst()
      if (batches.length === 0 && job === undefined) break
      if (Date.now() - begun > WAIT_MS) throw new Error('뒤의 일이 끝나지 않았습니다')
    }
    for (let round = 0; round < 50; round += 1) if ((await call<{ pending: number }>('POST', '/api/v1/drift/sync')).pending === 0) return
    throw new Error('어긋남 견주기가 끝나지 않았습니다')
  }

  async function receive(sourceId: SourceId): Promise<string> {
    const { batchId } = await call<{ batchId: string }>('POST', `/api/v1/sources/${sourceId}/receive`)
    await settle()
    return batchId
  }

  async function link(projectId: string, sourceIds: readonly SourceId[]): Promise<void> {
    const rows = await db.selectFrom('item').select('id').where('source_id', 'in', [...sourceIds]).orderBy('id').execute()
    for (let at = 0; at < rows.length; at += 100) await call('POST', `/api/v1/projects/${projectId}/items`, { action: 'link', itemIds: rows.slice(at, at + 100).map((row) => row.id) })
    await settle()
  }

  async function itemOf(path: string, sourceId?: SourceId) {
    let query = db.selectFrom('item').select(['id', 'display_path', 'extension', 'source_id', 'repo_id', 'current_revision_id']).where('display_path', '=', path)
    if (sourceId !== undefined) query = query.where('source_id', '=', sourceId)
    const rows = await query.execute()
    if (rows.length !== 1) throw new Error(`자료가 하나가 아닙니다(${rows.length}): ${path}`)
    return rows[0] as (typeof rows)[number]
  }

  async function revisions(path: string, sourceId?: SourceId): Promise<ReceivedRevision[]> {
    const item = await itemOf(path, sourceId)
    const rows = await db.selectFrom('item_revision as r').innerJoin('batch as b', 'b.id', 'r.batch_id').select(['r.sha256', 'b.no', 'b.started_at', 'b.source_id']).where('r.item_id', '=', item.id).orderBy('r.seq').execute()
    const out: ReceivedRevision[] = []
    for (const row of rows) {
      const read = await services.extractor.readText(scope, row.sha256)
      out.push({ sha256: row.sha256, no: Number(row.no), at: Number(row.started_at), sourceId: row.source_id, text: read.status === 'ok' ? read.value.text : null })
    }
    return out
  }

  const put = (path: string, text: string | Uint8Array): void => {
    const file = join(work.path, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }

  let scope: Scope
  try {
    scope = unwrap(await services.auth.resolve())
  } catch (error) {
    await close()
    throw error
  }

  return {
    services,
    app,
    scope,
    clock,
    put,
    remove: (path) => rmSync(join(work.path, path), { recursive: true }),
    repo: (path, remote) => {
      put(`${path}/.git/HEAD`, 'ref: refs/heads/main\n')
      put(`${path}/.git/config`, `[core]\n\trepositoryformatversion = 0\n${remote === undefined ? '' : `[remote "origin"]\n\turl = ${remote}\n`}`)
      for (const folder of ['objects', 'refs/heads']) mkdirSync(join(work.path, path, '.git', folder), { recursive: true })
    },
    call,
    addSource: async (path) => {
      const { sourceId } = await call<{ sourceId: SourceId }>('POST', '/api/v1/sources', { path: join(work.path, path) })
      await receive(sourceId)
      return sourceId
    },
    receive,
    revert: async (batchId) => {
      await call('POST', `/api/v1/batches/${batchId}/revert`)
      await settle()
    },
    project: async (name, sourceIds) => {
      const { id } = await call<{ id: string }>('POST', '/api/v1/projects', { name })
      await link(id, sourceIds)
      return id
    },
    link,
    settle,
    advance: (ms) => {
      if (ms < 0 || ms > behind) throw new Error('시계는 앞으로만, 지금까지만 돌립니다(daysAgo 를 늘리세요)')
      behind -= ms
    },
    itemId: async (path, sourceId) => (await itemOf(path, sourceId)).id,
    doc: async (path, sourceId) => {
      const item = await itemOf(path, sourceId)
      const revision = await db.selectFrom('item_revision').select(['id', 'sha256']).where('id', '=', item.current_revision_id).executeTakeFirstOrThrow()
      return { itemId: item.id, revisionId: revision.id, path: item.display_path, extension: item.extension, sourceId: item.source_id, repoId: item.repo_id, text: unwrap(await services.extractor.readText(scope, revision.sha256)).text }
    },
    revisions,
    close,
  }
}
