/**
 * finder 의 일꾼 — 찾기와 셈을 하는 스레드. finder.ts 가 띄웁니다.
 *
 * 장부와 vectors.db 를 자기 읽기 전용 연결로 엽니다. 쓰지 않고, 임베딩 요청도 보내지 않습니다.
 * 벡터는 들고 있지 않고 찾을 때마다 읽습니다. 들고 있는 것은 셋이고, 모두 바뀐 것을 알면 버립니다:
 *   볼 수 있는 글     범위(구성원까지)와 거르개마다. 장부의 data_version 이 그대로인 동안
 *   글마다의 평균     비슷한 자료와 거의 같은 문서가 씁니다. vectors.db 의 gen 이 그대로인 동안
 *   견준 결과         거의 같은 문서 · 글이 거의 같은 문서 · 자리와 갈래의 짐작마다 마지막에 셈한 것 하나.
 *                    위 둘과 받은 값이 그대로인 동안. 겹친 요청은 차례를 세웁니다(turns.ts)
 *
 * vectors.db 의 연결은 둘입니다. 찾기는 점수와 발췌를 한 읽기 거래에서 읽으므로 그동안 연결을 놓지 않고, 평균 셈과 세기는 다른 연결을 씁니다.
 */
import { existsSync } from 'node:fs'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { parentPort, workerData } from 'node:worker_threads'
import { v1 } from '@ragdb/contract'
import { dataHomeAt } from '@ragdb/core'
import { openDatabase, type Database, type SqliteHandle } from '@ragdb/store'
import { sql } from 'kysely'
import { selectRows } from '../export/datasets.ts'
import { loadExportRows } from '../export/rows.ts'
import { dot, groupNear, groupSignatures, nearestRows, normalizeRow, notablyClose, SIG_SLOTS, type DocMeans } from './finder-core.ts'
import { fromScopeWire, scopeKey, type FinderCall, type FinderErrorCode, type FinderHit, type FinderHits, type FinderNear, type FinderNearText, type FinderOp, type FinderReply, type FinderRequest, type FinderValues, type NearKind, type NearPlace, type ScopeWire } from './finder-protocol.ts'
import { isSigned } from './sign.ts'
import { guessCategories, guessKinds, type Nearest } from './suggest.ts'
import { countTargets, goneShas, knownShas, loadSetState, sortTargets, targetDocs, workspaceScope, type ItemFilter, type TargetDoc } from './targets.ts'
import { createTurns } from './turns.ts'
import { readMeta, readSet, vectorSchemaState, type SetInfo, type VectorDatabase, type VectorDb } from './vector-schema.ts'
import { vectorDbPath } from './vector-store.ts'

/** 한 번에 읽는 조각 */
const PAGE_CHUNKS = 1_000
/** 이보다 적은 글이면 파일을 훑지 않고 그 글의 조각만 읽습니다 */
const PICK_DOCS = 4_000
const PICK_PAGE_DOCS = 200
/** 이만큼 셈했으면 다른 메시지를 받습니다 */
const BREATH_MS = 50
const KEPT_TARGETS = 4

class Refused extends Error {
  readonly code: FinderErrorCode
  constructor(code: FinderErrorCode) {
    super(code)
    this.code = code
  }
}
class Stopped extends Error {}

const port = parentPort
if (port === null) throw new Error('일꾼 스레드에서만 돕니다')
const home = dataHomeAt((workerData as { homeRoot: string }).homeRoot)
const vectorPath = vectorDbPath(home)

let stopping = false
let breathedAt = performance.now()
async function breathe(): Promise<void> {
  if (stopping) throw new Stopped()
  if (performance.now() - breathedAt < BREATH_MS) return
  await nextTurn()
  breathedAt = performance.now()
  if (stopping) throw new Stopped()
}

// ───────────────────────────── 연결 ─────────────────────────────

let ledger: SqliteHandle<Database> | null = null
const ledgerDb = (): SqliteHandle<Database>['db'] => (ledger ??= openDatabase<Database>(home.workspaceDb, { readonly: true })).db

const vectorHandles: { scan: SqliteHandle<VectorDatabase> | null; side: SqliteHandle<VectorDatabase> | null } = { scan: null, side: null }

/** 읽기 거래 하나 안에서 vectors.db 를 봅니다. 파일이 없거나 읽을 수 있는 판이 아니면 no-set */
async function reading<T>(which: 'scan' | 'side', run: (db: VectorDb) => Promise<T>): Promise<T> {
  if (vectorHandles[which] === null) {
    if (!existsSync(vectorPath)) throw new Refused('no-set')
    vectorHandles[which] = openDatabase<VectorDatabase>(vectorPath, { readonly: true })
  }
  return (vectorHandles[which] as SqliteHandle<VectorDatabase>).db.connection().execute(async (db) => {
    // 쓰는 거래(begin immediate)는 읽기 전용 연결에서 열리지 않습니다.
    await sql`begin`.execute(db)
    try {
      if ((await vectorSchemaState(db)) !== 'ready') throw new Refused('no-set')
      return await run(db)
    } finally {
      await sql`commit`.execute(db)
    }
  })
}

async function setOf(db: VectorDb, scope: ScopeWire, setId: number): Promise<SetInfo> {
  const set = await readSet(db, scope.workspaceId, setId)
  if (set === null) throw new Refused('no-set')
  return set
}

// ───────────────────────────── 볼 수 있는 글 ─────────────────────────────

type Targets = Map<string, TargetDoc>
const targetCache = new Map<string, { version: number; docs: Targets }>()

async function ledgerVersion(): Promise<number> {
  return Number((await sql<{ data_version: number }>`pragma data_version`.execute(ledgerDb())).rows[0]?.data_version ?? 0)
}

/** version 은 조회보다 먼저 봅니다. 그 사이에 바뀌면 다음 요청이 다시 읽습니다 */
async function targetsOf(scope: ScopeWire, filter?: ItemFilter): Promise<{ key: string; docs: Targets }> {
  const name = scopeKey(scope, filter)
  const version = await ledgerVersion()
  const key = `${version}|${name}`
  const kept = targetCache.get(name)
  if (kept?.version === version) return { key, docs: kept.docs }
  const docs = await targetDocs(ledgerDb(), fromScopeWire(scope), filter)
  targetCache.delete(name)
  targetCache.set(name, { version, docs })
  for (const old of targetCache.keys()) {
    if (targetCache.size <= KEPT_TARGETS) break
    targetCache.delete(old)
  }
  return { key, docs }
}

const wholeOf = (scope: ScopeWire): ScopeWire => ({ ...scope, projectId: null })

// ───────────────────────────── 벡터 읽기 ─────────────────────────────

interface DocRow {
  id: number
  sha256: string
  dims: number
  chunks: number
  chars: number
}

async function docsOf(db: VectorDb, set: SetInfo): Promise<DocRow[]> {
  return db.selectFrom('vec_doc').select(['id', 'sha256', 'dims', 'chunks', 'chars']).where('workspace_id', '=', set.workspaceId).where('model_key', '=', set.modelKey).orderBy('id').execute()
}

/** docs 의 조각을 차례로 봅니다. 길이가 다른 벡터는 넘깁니다. each 가 받는 벡터는 그 부름 동안만 씁니다 */
async function eachChunk(db: VectorDb, set: SetInfo, dims: number, docs: readonly DocRow[], each: (index: number, chunkId: number, vector: Float32Array) => void): Promise<void> {
  const indexOf = new Map(docs.map((doc, index) => [doc.id, index]))
  const copy = new Float32Array(dims)
  const bytes = new Uint8Array(copy.buffer)
  const take = (rows: ReadonlyArray<{ id: number; doc_id: number; vector: Buffer }>): void => {
    for (const row of rows) {
      const index = indexOf.get(row.doc_id)
      if (index === undefined || row.vector.byteLength !== dims * 4) continue
      bytes.set(row.vector)
      each(index, row.id, copy)
    }
  }
  if (docs.length < PICK_DOCS) {
    for (let at = 0; at < docs.length; ) {
      const ids: number[] = []
      for (let chunks = 0; at < docs.length && ids.length < PICK_PAGE_DOCS && chunks < PAGE_CHUNKS; at += 1) {
        const doc = docs[at] as DocRow
        ids.push(doc.id)
        chunks += doc.chunks
      }
      take(
        await db
          .selectFrom('vec_chunk')
          .select(['id', 'doc_id', 'vector'])
          .where('workspace_id', '=', set.workspaceId)
          .where('model_key', '=', set.modelKey)
          .where('doc_id', 'in', ids)
          .orderBy('doc_id')
          .orderBy('seq')
          .execute(),
      )
      await breathe()
    }
    return
  }
  for (let after = 0; ; ) {
    // 단항 + 는 색인을 쓰지 않게 합니다. 파일의 차례대로 읽는 것이 빠릅니다.
    const { rows } = await sql<{ id: number; doc_id: number; vector: Buffer }>`
      select id, doc_id, vector from vec_chunk
      where id > ${after} and +workspace_id = ${set.workspaceId} and +model_key = ${set.modelKey}
      order by id limit ${sql.lit(PAGE_CHUNKS)}
    `.execute(db)
    const last = rows.at(-1)
    if (last === undefined) return
    take(rows)
    after = last.id
    await breathe()
  }
}

let kept: { key: string; means: DocMeans } | null = null

/** 세트의 글마다의 평균. 한 연결로만 셈하므로 같은 것을 둘이 함께 셈하지 않습니다 */
async function meansOf(scope: ScopeWire, setId: number): Promise<{ key: string; model: string; means: DocMeans }> {
  return reading('side', async (db) => {
    const set = await setOf(db, scope, setId)
    const key = `${set.id}|${set.modelKey}|${set.workspaceId}|${await readMeta(db, 'gen')}`
    if (kept?.key === key) return { key, model: set.model, means: kept.means }
    kept = null
    const docs = await docsOf(db, set)
    const dims = set.dims ?? docs[0]?.dims ?? 0
    const data = new Float32Array(docs.length * dims)
    const seen = new Uint8Array(docs.length)
    if (dims > 0) {
      await eachChunk(db, set, dims, docs, (index, _chunk, vector) => {
        seen[index] = 1
        const at = index * dims
        for (let i = 0; i < dims; i += 1) data[at + i] = (data[at + i] as number) + (vector[i] as number)
      })
    }
    // 읽을 수 있는 조각이 하나도 없는 글은 빼고 당겨 둡니다.
    const means: DocMeans = { dims, shas: [], data }
    docs.forEach((doc, index) => {
      if (seen[index] === 0) return
      const row = means.shas.length
      if (row !== index) data.copyWithin(row * dims, index * dims, (index + 1) * dims)
      normalizeRow(data, row, dims)
      means.shas.push(doc.sha256)
    })
    kept = { key, means }
    return { key, model: set.model, means }
  })
}

// ───────────────────────────── 요청 ─────────────────────────────

const hitOf = (doc: TargetDoc, similarity: number, place: { line: number; start: number; preview: string }): FinderHit => ({
  sha256: doc.sha256,
  itemId: doc.itemIds[0] as string,
  copies: doc.itemIds.length - 1,
  similarity,
  ...place,
})

async function search(call: Extract<FinderCall, { op: 'search' }>): Promise<FinderHits> {
  const { docs: targets } = await targetsOf(call.scope, call.filter)
  return reading('scan', async (db) => {
    const set = await setOf(db, call.scope, call.setId)
    const dims = call.vector.length
    if (set.dims !== null && set.dims !== dims) throw new Refused('dims')
    const docs = (await docsOf(db, set)).filter((doc) => targets.has(doc.sha256))
    const best = new Float64Array(docs.length).fill(-2)
    const bestChunk = new Float64Array(docs.length)
    await eachChunk(db, set, dims, docs, (index, chunkId, vector) => {
      const score = dot(call.vector, 0, vector, 0, dims)
      if (score <= (best[index] as number)) return
      best[index] = score
      bestChunk[index] = chunkId
    })
    const ranked = docs
      .map((doc, index) => ({ doc, score: best[index] as number, chunk: bestChunk[index] as number }))
      .filter((one) => one.score > -2)
      .sort((a, b) => b.score - a.score || a.doc.id - b.doc.id)
    const found = notablyClose(ranked)
    const top = found.slice(0, call.limit)
    // 점수를 낸 거래 안에서 읽습니다. 나눠 읽으면 그 사이에 바뀐 글의 새 조각이 옛 글의 것으로 읽힙니다.
    const places = top.length === 0 ? [] : await db.selectFrom('vec_chunk').select(['id', 'line', 'start', 'preview']).where('id', 'in', top.map((one) => one.chunk)).execute()
    const placeOf = new Map(places.map(({ id, ...place }) => [id, place]))
    return {
      model: set.model,
      hits: top.map((one) => hitOf(targets.get(one.doc.sha256) as TargetDoc, one.score, placeOf.get(one.chunk) ?? { line: 1, start: 0, preview: '' })),
      compared: ranked.length,
      total: found.length,
    }
  })
}

async function similar(call: Extract<FinderCall, { op: 'similar' }>): Promise<FinderHits> {
  const { docs: targets } = await targetsOf(call.scope)
  const { means, model } = await meansOf(call.scope, call.setId)
  const self = targets.has(call.sha256) ? means.shas.indexOf(call.sha256) : -1
  if (self === -1) throw new Refused('no-doc')
  const { dims, data } = means
  const ranked: Array<{ doc: TargetDoc; score: number }> = []
  means.shas.forEach((sha, row) => {
    const doc = row === self ? undefined : targets.get(sha)
    if (doc !== undefined) ranked.push({ doc, score: dot(data, self * dims, data, row * dims, dims) })
  })
  ranked.sort((a, b) => b.score - a.score || (a.doc.sha256 < b.doc.sha256 ? -1 : 1))
  const found = notablyClose(ranked)
  return { model, hits: found.slice(0, call.limit).map((one) => hitOf(one.doc, one.score, { line: 1, start: 0, preview: '' })), compared: ranked.length, total: found.length }
}

const { once } = createTurns<FinderOp>()

async function near(call: Extract<FinderCall, { op: 'near' }>): Promise<FinderNear> {
  return once('near', `${call.threshold}|${call.setId}|${scopeKey(call.scope)}`, async () => {
    const { key: targetKey, docs: targets } = await targetsOf(call.scope)
    const { key: meansKey, means, model } = await meansOf(call.scope, call.setId)
    return { key: `${call.threshold}|${meansKey}|${targetKey}`, run: () => nearOf(targets, means, model, call.threshold) }
  })
}

async function nearOf(targets: Targets, means: DocMeans, model: string, threshold: number): Promise<FinderNear> {
  const rows = means.shas.flatMap((sha, row) => (targets.has(sha) ? [row] : []))
  const { capped, groups } = await groupNear(means, rows, threshold, breathe)
  // 글자 수는 장부의 것입니다. 계산할 때 센 것은 빈칸까지 세어, 같은 글이 '글이 거의 같음' 목록과 다른 수로 보입니다.
  const memberOf = (row: number): { sha256: string; chars: number } => {
    const sha256 = means.shas[row] as string
    return { sha256, chars: targets.get(sha256)?.chars ?? 0 }
  }
  return { model, docs: rows.length, capped, groups: groups.map((group) => ({ ...group, members: group.members.map(memberOf) })) }
}

// ───────────────────────────── 글이 거의 같은 문서 ─────────────────────────────

/** 한 번에 읽는 서명 */
const PAGE_SIGS = 2_000

interface Signed {
  /** 서명을 마친 대상(짧은 글도) */
  ready: number
  docs: TargetDoc[]
  /** docs 의 서명을 이어 붙인 것 */
  sigs: Uint32Array
}

async function signedOf(db: VectorDb, workspaceId: string, targets: Targets): Promise<Signed> {
  const docs: TargetDoc[] = []
  const sigs = new Uint32Array(targets.size * SIG_SLOTS)
  const bytes = new Uint8Array(sigs.buffer)
  let ready = 0
  for (let after = ''; ; ) {
    const rows = await db.selectFrom('text_sig').select(['sha256', 'version', 'chars', 'sig']).where('workspace_id', '=', workspaceId).where('sha256', '>', after).orderBy('sha256').limit(PAGE_SIGS).execute()
    for (const row of rows) {
      const doc = targets.get(row.sha256)
      if (doc === undefined || !isSigned(row, doc)) continue
      ready += 1
      // 짧은 글인지는 화면에 보이는 글자 수(장부의 것, 빈칸을 세지 않음)로 봅니다. 서명은 빈칸까지 세어 더 넉넉히 만듭니다.
      if (doc.chars < v1.NEAR_TEXT.minChars || row.sig === null || row.sig.byteLength !== SIG_SLOTS * 4) continue
      bytes.set(row.sig, docs.length * SIG_SLOTS * 4)
      docs.push(doc)
    }
    const last = rows.at(-1)
    if (last === undefined) return { ready, docs, sigs: sigs.subarray(0, docs.length * SIG_SLOTS) }
    after = last.sha256
    await breathe()
  }
}

async function nearText(call: Extract<FinderCall, { op: 'near-text' }>): Promise<FinderNearText> {
  try {
    return await once('near-text', `${call.threshold}|${scopeKey(call.scope)}`, async () => {
      const { key: targetKey, docs: targets } = await targetsOf(call.scope)
      // 서명은 gen 을 올리지 않으므로 다른 연결이 적은 것을 data_version 으로 봅니다. 읽기보다 먼저 봅니다.
      const version = await reading('side', async (db) => (await sql<{ data_version: number }>`pragma data_version`.execute(db)).rows[0]?.data_version ?? 0)
      return {
        key: `${call.threshold}|${version}|${targetKey}`,
        async run(): Promise<FinderNearText> {
          const { ready, docs, sigs } = await reading('side', (db) => signedOf(db, call.scope.workspaceId, targets))
          const { capped, groups } = await groupSignatures(sigs, call.threshold, breathe)
          return {
            total: targets.size,
            ready,
            docs: docs.length,
            capped,
            groups: groups.map((group) => ({ ...group, members: group.members.map((at) => ({ sha256: (docs[at] as TargetDoc).sha256, chars: (docs[at] as TargetDoc).chars })) })),
          }
        },
      }
    })
  } catch (error) {
    // 벡터 파일이 없거나 올리기 전의 꼴이면 아직 아무것도 서명하지 않은 것입니다. 모르는 판이면 견주지 못한 것입니다.
    if (error instanceof Refused && (vectorHandles.side === null || ['new', 'old'].includes(await vectorSchemaState(vectorHandles.side.db)))) {
      return { total: (await targetsOf(call.scope)).docs.size, ready: 0, docs: 0, capped: false, groups: [] }
    }
    throw error
  }
}

// ───────────────────────────── 자리와 갈래의 짐작 ─────────────────────────────

/** 볼 수 있는 글 안에서 가까운 글을 찾는 함수와, 그 글들이 그대로인 동안의 열쇠 */
async function nearestIn(scope: ScopeWire, setId: number): Promise<{ key: string; nearest: Nearest }> {
  const { key: targetKey, docs: targets } = await targetsOf(scope)
  const { key: meansKey, means } = await meansOf(scope, setId)
  return {
    key: `${meansKey}|${targetKey}`,
    async nearest(shas, among) {
      const all: number[] = []
      const rowOf = new Map<string, number>()
      means.shas.forEach((sha, row) => {
        if (!targets.has(sha)) return
        all.push(row)
        rowOf.set(sha, row)
      })
      const rowsOf = (list: Iterable<string>): number[] => [...new Set(list)].flatMap((sha) => rowOf.get(sha) ?? [])
      const queries = rowsOf(shas)
      const found = await nearestRows(means, queries, rowsOf(among), all, v1.NEAR_VOTE.of, breathe)
      return new Map(queries.map((row, at) => [means.shas[row] as string, (found[at] ?? []).map((one) => ({ sha256: means.shas[one.row] as string, similarity: one.score }))]))
    },
  }
}

async function nearCategories(call: Extract<FinderCall, { op: 'near-categories' }>): Promise<NearPlace[]> {
  return once('near-categories', `${call.limit}|${call.setId}|${scopeKey(call.scope)}`, async () => {
    const { key, nearest } = await nearestIn(call.scope, call.setId)
    return { key: `${call.limit}|${key}`, run: () => guessCategories(ledgerDb(), fromScopeWire(call.scope), call.limit, nearest) }
  })
}

async function nearDocs(call: Extract<FinderCall, { op: 'near-docs' }>): Promise<NearKind[]> {
  return once('near-docs', `${call.setId}|${scopeKey(call.scope)}`, async () => {
    const { key, nearest } = await nearestIn(call.scope, call.setId)
    return { key, run: () => guessKinds(ledgerDb(), fromScopeWire(call.scope), nearest) }
  })
}

/** 이 조건의 데이터세트에 실제로 실릴 글 */
async function datasetShas(scope: ScopeWire, recipe: v1.DatasetRecipe): Promise<string[]> {
  return selectRows((await loadExportRows(ledgerDb(), fromScopeWire(scope))).rows, recipe).usable.map((row) => row.sha256)
}

const stateOf = (scope: ScopeWire, setId: number) => reading('side', async (db) => loadSetState(db, await setOf(db, scope, setId)))

async function answer(call: FinderCall): Promise<FinderValues[FinderOp]> {
  switch (call.op) {
    case 'search':
      return search(call)
    case 'similar':
      return similar(call)
    case 'near':
      return near(call)
    case 'counts': {
      const state = call.setId === null ? null : await stateOf(call.scope, call.setId)
      return countTargets((await targetsOf(wholeOf(call.scope))).docs, state, call.now)
    }
    case 'coverage': {
      const state = call.setId === null ? null : await stateOf(call.scope, call.setId)
      const { docs } = await targetsOf(call.scope, call.filter)
      const wanted = call.recipe === undefined ? call.sha256s : await datasetShas(call.scope, call.recipe)
      const shas = wanted === undefined ? [...docs.keys()] : [...new Set(wanted)].filter((sha) => docs.has(sha))
      const sorted = sortTargets(shas, state, call.now)
      return { ready: sorted.embedded.length, total: shas.length, failed: sorted.failed.length }
    }
    case 'pick':
      return sortTargets((await targetsOf(wholeOf(call.scope))).docs.keys(), await stateOf(call.scope, call.setId), call.now)[call.which]
    case 'gone':
      return goneShas(ledgerDb(), workspaceScope(fromScopeWire(call.scope)), await reading('side', (db) => knownShas(db, call.scope.workspaceId)))
    case 'near-text':
      return nearText(call)
    case 'near-categories':
      return nearCategories(call)
    case 'near-docs':
      return nearDocs(call)
    // close 는 여기로 오지 않습니다.
    default:
      throw new Refused('internal')
  }
}

const working = new Set<Promise<void>>()

async function handle({ id, ...call }: FinderRequest): Promise<void> {
  let reply: FinderReply
  try {
    reply = { id, ok: true, value: await answer(call as FinderCall) }
  } catch (error) {
    // 오류의 글에는 경로가 들어 있을 수 있어 코드만 보냅니다.
    reply = { id, ok: false, code: error instanceof Refused ? error.code : 'internal' }
  }
  if (!stopping) port?.postMessage(reply)
}

async function close(): Promise<void> {
  stopping = true
  await Promise.all(working)
  for (const open of [vectorHandles.scan, vectorHandles.side, ledger]) await open?.close()
  port?.close()
}

port.on('message', (request: FinderRequest) => {
  if (request.op === 'close') {
    void close()
    return
  }
  const work = handle(request)
  working.add(work)
  void work.finally(() => working.delete(work))
})
