/**
 * vectors.db — 벡터를 두는 파일(장부 곁의 따로 둔 파일). 지워도 원본과 읽어 낸 글에서 다시 만듭니다.
 *
 *   vec_doc     글 하나(원본의 내용 해시 하나)에 한 줄. 같은 내용의 자료가 여럿이어도 벡터는 한 벌입니다.
 *               어느 자료가 이 글을 가졌는지는 여기에 적지 않고, 찾을 때마다 장부에서 봅니다
 *               (자료가 격리되거나 지워지면 그 순간부터 결과에 나오지 않습니다).
 *   vec_chunk   조각 하나에 한 줄: 조각이 시작하는 줄·글자 위치, 앞부분(발췌), Float32 벡터(길이 1 로 맞춘 것).
 *
 * 표와 판 올리기는 vector-schema.ts 에 있습니다.
 *
 * 세트(vec_set)는 벡터 한 벌입니다. 만드는 세트(build)와 찾는 세트(search)를 나눠, 모델을 바꾸는 동안에도 앞의 벡터로 찾습니다.
 *   - 벡터 · 만들다 만 조각 · 못 만든 글은 그 세트가 아직 build 일 때만 적습니다. 갈아탄 뒤에 늦게 온 답은 버립니다.
 *   - 세트를 지우면 vec_set 의 줄부터 한 거래로 지우고, 글의 줄은 나눠서 지웁니다(purge). 중간에 꺼지면 vec_set 에 없는 줄이
 *     남을 뿐이고 다음 purge 가 마저 지웁니다. 찾기와 셈은 vec_set 에 있는 세트만 봅니다.
 *
 * 여기는 적고 지우는 쪽입니다. 찾기와 셈은 일꾼 스레드가 읽기 전용 연결로 합니다(finder-entry.ts).
 */
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { v1 } from '@ragdb/contract'
import type { DataHome } from '@ragdb/core'
import { DEFAULT_BUSY_TIMEOUT_MS } from '@ragdb/store'
import { sql, type Transaction } from 'kysely'
import { prefixesFor } from './prefix.ts'
import { knownShas, loadFails, loadSetState, type SetFail, type SetState } from './targets.ts'
import {
  metaKey,
  modelKeyOf,
  nextSetId,
  openVectorFile,
  orphanModelKeys,
  readMeta,
  readSet,
  readSets,
  RULE_NOW,
  RULE_REDO,
  writeMeta,
  type EnsureVectorSchemaOptions,
  type ModelIdentity,
  type SetInfo,
  type SetPair,
  type TextSigTable,
  type VectorDatabase,
} from './vector-schema.ts'

export const VECTOR_DB_FILE = 'vectors.db'
/** 발췌로 남기는 글자 수 */
export const PREVIEW_CHARS = 240
/** 한 거래에서 지우는 글의 수. 사이마다 사건 순환에 자리를 내줍니다. 지운 자리를 0 으로 덮으므로(secure_delete) 200개면 0.25초쯤 붙듭니다(잼) */
const PURGE_DOCS = 40

export interface NewChunk {
  line: number
  start: number
  preview: string
  vector: Float32Array
}

export interface NewDoc {
  sha256: string
  chars: number
  truncated: boolean
  /** 빠진 조각 수 */
  skipped: number
  embeddedAt: number
}

export interface Part {
  seq: number
  textHash: string
  /** null 이면 뺀 조각 */
  vector: Float32Array | null
}

export interface NewFail {
  sha256: string
  reason: v1.EmbeddingFailReason
  code: v1.EmbedErrorCode | null
  at: number
  retryAt: number | null
}

export interface VectorStore {
  filePath: string
  // ── 계산이 적는 것: 세트가 그새 build 가 아니게 됐으면 적지 않고 false ──
  /** 다 만든 글. 만들다 만 조각과 못 만든 글의 기록은 지웁니다 */
  putDoc(set: SetInfo, doc: NewDoc, chunks: readonly NewChunk[]): Promise<boolean>
  /** 긴 글의 한 만큼. 다 되면 putDoc 이 지웁니다 */
  putParts(set: SetInfo, sha256: string, parts: readonly Part[]): Promise<boolean>
  parts(set: SetInfo, sha256: string): Promise<Part[]>
  dropParts(set: SetInfo, sha256: string): Promise<void>
  putFail(set: SetInfo, fail: NewFail): Promise<boolean>

  // ── 세트 ──
  /** 만드는 세트와 찾는 세트 */
  sets(workspaceId: string): Promise<SetPair>
  /** 만드는 세트를 지금 설정에 맞춥니다. 맞는 세트가 있으면 그것을, 없으면 새로 만들어 가리킵니다 */
  align(workspaceId: string, want: { identity: ModelIdentity; local: boolean; now: number }): Promise<SetPair>
  /** 같은 모델의 새 세트를 만들어 가리킵니다(앞말이 붙거나 모델의 내용이 바뀐 때) */
  startSet(workspaceId: string, want: { identity: ModelIdentity; now: number; digest?: string; probe?: Float32Array }): Promise<SetInfo | null>
  /** 확인 문장의 벡터. 없으면 null */
  probeOf(set: SetInfo): Promise<Float32Array | null>
  setDigest(set: SetInfo, digest: string, probe: Float32Array | null): Promise<void>
  /** 찾는 세트를 만드는 세트로 옮깁니다(앞의 모델을 더 쓸 수 없을 때) */
  searchWithBuild(workspaceId: string): Promise<void>
  /** 다 만든 세트로 갈아타고 나머지 세트를 버립니다 */
  completeSwitch(set: SetInfo, now: number): Promise<boolean>
  hasDocs(set: SetInfo): Promise<boolean>
  stateOf(set: SetInfo): Promise<SetState>
  /** 이 글들의 못 만든 기록 */
  failsOf(set: SetInfo, shas: readonly string[]): Promise<Map<string, SetFail>>
  /** 다시 만들라는 표시를 합니다. 새것으로 바꿀 때까지 옛 벡터를 씁니다 */
  markRedo(set: SetInfo, which: 'skipped' | readonly string[]): Promise<void>
  dropFails(set: SetInfo): Promise<void>

  // ── 지우기 ──
  /** 이 파일이 아는 글 전부 */
  knownShas(workspaceId: string): Promise<Set<string>>
  /** vec_set 에 없는 줄을 마저 지웁니다 */
  purge(): Promise<{ removed: number }>
  /** 이 글들의 줄을 모든 세트에서 지웁니다 */
  removeShas(workspaceId: string, shas: readonly string[]): Promise<{ removed: number }>
  /** 이 작업 공간의 벡터를 모두 지웁니다. 멈춤 표시와 text_sig 는 남깁니다 */
  clear(workspaceId: string): Promise<{ removed: number }>

  // ── 글의 서명(sign.ts) ──
  hasSignatures(workspaceId: string): Promise<boolean>
  /** 글마다 어느 규칙으로, 몇 글자일 때 서명했는가 */
  signatures(workspaceId: string): Promise<Map<string, Pick<TextSigTable, 'version' | 'chars'>>>
  putSignatures(workspaceId: string, rows: ReadonlyArray<Omit<TextSigTable, 'workspace_id'>>): Promise<void>

  // ── 표시 ──
  meta(key: string): Promise<string | null>
  setMeta(key: string, value: string | null): Promise<void>
  /** 빈 쪽을 뺀 크기 */
  usedBytes(): Promise<number>
  /** 최근에 만든 글: since 뒤로 몇 개를, 언제부터 */
  recent(set: SetInfo, since: number): Promise<{ docs: number; first: number | null }>
  close(): Promise<void>
}

export function vectorDbPath(home: DataHome): string {
  return join(home.root, VECTOR_DB_FILE)
}

/** vectors.db 의 크기(WAL 포함). 파일이 없으면 0. 파일을 열지 않습니다 */
export function vectorFileBytes(home: DataHome): number {
  let total = 0
  for (const path of [vectorDbPath(home), `${vectorDbPath(home)}-wal`]) if (existsSync(path)) total += statSync(path).size
  return total
}

function toBuffer(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength)
}

/** Buffer 의 자리가 4의 배수가 아닐 수 있어 바이트를 옮겨 담습니다 */
function toVector(bytes: Buffer): Float32Array {
  const out = new Float32Array(bytes.byteLength >> 2)
  new Uint8Array(out.buffer).set(bytes.subarray(0, out.byteLength))
  return out
}

const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** vectors.db 를 엽니다(없으면 만들고, 옛 꼴이면 올립니다). 모르는 판이면 VectorSchemaError */
export async function openVectorStore(home: DataHome, options: EnsureVectorSchemaOptions = {}): Promise<VectorStore> {
  const filePath = vectorDbPath(home)
  const handle = await openVectorFile(filePath, options)
  const { db } = handle

  type Trx = Transaction<VectorDatabase>

  /** 세트가 아직 build 일 때만 run 을 합니다. 같은 거래 안에서 봅니다 */
  function asBuild(set: SetInfo, run: (trx: Trx) => Promise<void>): Promise<boolean> {
    return handle.write(async (trx) => {
      if ((await readMeta(trx, metaKey.build(set.workspaceId))) !== String(set.id) || (await readSet(trx, set.workspaceId, set.id)) === null) return false
      await run(trx)
      return true
    })
  }

  /** 조각을 지울 때는 늘 workspace_id 와 model_key 를 함께 겁니다(색인이 그 둘로 시작합니다) */
  async function dropDocs(trx: Trx, workspaceId: string, modelKey: string, shas: readonly string[] | null): Promise<number> {
    let query = trx.selectFrom('vec_doc').select('id').where('workspace_id', '=', workspaceId).where('model_key', '=', modelKey)
    query = shas === null ? query.limit(PURGE_DOCS) : query.where('sha256', 'in', shas)
    const ids = (await query.execute()).map((row) => row.id)
    if (ids.length === 0) return 0
    await trx.deleteFrom('vec_chunk').where('workspace_id', '=', workspaceId).where('model_key', '=', modelKey).where('doc_id', 'in', ids).execute()
    await trx.deleteFrom('vec_doc').where('id', 'in', ids).execute()
    return ids.length
  }

  const setIdOf = async (trx: Trx, workspaceId: string, modelKey: string): Promise<number | null> =>
    (await trx.selectFrom('vec_set').select('id').where('workspace_id', '=', workspaceId).where('model_key', '=', modelKey).executeTakeFirst())?.id ?? null

  async function hasRows(from: typeof db | Trx, workspaceId: string, modelKey: string): Promise<boolean> {
    return (await from.selectFrom('vec_doc').select('id').where('workspace_id', '=', workspaceId).where('model_key', '=', modelKey).limit(1).executeTakeFirst()) !== undefined
  }

  /** vec_set 에 없는 열쇠의 줄을 나눠서 지웁니다. 그새 같은 열쇠의 세트가 생겼으면 그만둡니다 */
  async function purgeKey(workspaceId: string, modelKey: string): Promise<number> {
    for (let removed = 0; ; ) {
      const some = await handle.write(async (trx) => {
        if ((await setIdOf(trx, workspaceId, modelKey)) !== null) return 0
        const gone = await dropDocs(trx, workspaceId, modelKey, null)
        if (gone < PURGE_DOCS) await writeMeta(trx, metaKey.dropped(workspaceId, modelKey), null)
        return gone
      })
      removed += some
      if (some < PURGE_DOCS) return removed
      await breathe()
    }
  }

  /** 세트를 만듭니다. 이미 있으면 그것. 지우다 끊긴 같은 열쇠의 줄이 있으면 먼저 지웁니다 — 새 세트의 것으로 보이지 않게 */
  async function createSet(workspaceId: string, modelKey: string, want: { identity: ModelIdentity; now: number; digest?: string; probe?: Float32Array }): Promise<{ id: number }> {
    const prefixes = prefixesFor(want.identity.model)
    for (;;) {
      await purgeKey(workspaceId, modelKey)
      const id = await handle.write(async (trx) => {
        const have = await setIdOf(trx, workspaceId, modelKey)
        if (have !== null) return have
        if (await hasRows(trx, workspaceId, modelKey)) return null
        const setId = await nextSetId(trx)
        await trx
          .insertInto('vec_set')
          .values({
            id: setId,
            workspace_id: workspaceId,
            model_key: modelKey,
            ...want.identity,
            digest: want.digest ?? null,
            dims: null,
            query_prefix: prefixes.query,
            doc_prefix: prefixes.doc,
            probe: want.probe === undefined ? null : toBuffer(want.probe),
            created_at: want.now,
            completed_at: null,
          })
          .execute()
        return setId
      })
      if (id !== null) return { id }
    }
  }

  /** 세트의 정체와 딸린 기록만 지웁니다. 글의 줄은 purge 가 지웁니다 */
  async function dropSetsBut(trx: Trx, workspaceId: string, keep: readonly number[]): Promise<void> {
    const sets = await trx.selectFrom('vec_set').select(['id', 'model_key']).where('workspace_id', '=', workspaceId).execute()
    for (const set of sets) {
      if (keep.includes(Number(set.id))) continue
      await trx.deleteFrom('vec_part').where('set_id', '=', set.id).execute()
      await trx.deleteFrom('vec_fail').where('workspace_id', '=', workspaceId).where('model_key', '=', set.model_key).execute()
      await trx.deleteFrom('vec_set').where('id', '=', set.id).execute()
      // 줄을 다 지우기 전에 꺼져도, 옛 판이 만든 줄로 보고 되살리지 않게 합니다.
      if (await hasRows(trx, workspaceId, set.model_key)) await writeMeta(trx, metaKey.dropped(workspaceId, set.model_key), '1')
    }
  }

  /** 만드는 세트를 가리킵니다. 찾는 세트는 쓸 벡터가 있는 동안 그대로 두고, 둘 다 아닌 세트는 버립니다 */
  async function point(workspaceId: string, setId: number): Promise<void> {
    await handle.write(async (trx) => {
      if ((await readSet(trx, workspaceId, setId)) === null) return
      const pair = await readSets(trx, workspaceId)
      const keepSearch = pair.search !== null && (await hasRows(trx, workspaceId, pair.search.modelKey))
      const search = keepSearch && pair.search !== null ? pair.search.id : setId
      if (pair.build?.id !== setId) for (const key of [metaKey.retry, metaKey.batch, metaKey.trying, metaKey.stall]) await writeMeta(trx, key(workspaceId), null)
      await writeMeta(trx, metaKey.build(workspaceId), String(setId))
      await writeMeta(trx, metaKey.search(workspaceId), String(search))
      await dropSetsBut(trx, workspaceId, [setId, search])
    })
  }

  /** 빈자리를 파일에서 돌려받습니다. 다른 연결이 읽고 있으면 기다리지 않고 넘어갑니다 */
  async function vacuum(): Promise<void> {
    await sql.raw('pragma busy_timeout = 0').execute(db)
    try {
      await sql.raw('vacuum').execute(db)
    } catch {
      // 다음에 벡터를 만들 때 빈자리를 다시 씁니다.
    } finally {
      await sql.raw(`pragma busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS}`).execute(db)
    }
  }

  return {
    filePath,

    putDoc: (set, doc, chunks) =>
      asBuild(set, async (trx) => {
        const dims = chunks[0]?.vector.length ?? 0
        await dropDocs(trx, set.workspaceId, set.modelKey, [doc.sha256])
        const inserted = await trx
          .insertInto('vec_doc')
          .values({
            workspace_id: set.workspaceId,
            sha256: doc.sha256,
            model_key: set.modelKey,
            dims,
            chunks: chunks.length,
            chars: doc.chars,
            truncated: doc.truncated ? 1 : 0,
            embedded_at: doc.embeddedAt,
            skipped: doc.skipped,
            rule: RULE_NOW,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
        for (let at = 0; at < chunks.length; at += 50) {
          await trx
            .insertInto('vec_chunk')
            .values(
              chunks.slice(at, at + 50).map((chunk, index) => ({
                doc_id: inserted.id,
                workspace_id: set.workspaceId,
                model_key: set.modelKey,
                seq: at + index,
                line: chunk.line,
                start: chunk.start,
                preview: chunk.preview,
                vector: toBuffer(chunk.vector),
              })),
            )
            .execute()
        }
        await trx.deleteFrom('vec_part').where('set_id', '=', set.id).where('sha256', '=', doc.sha256).execute()
        await trx.deleteFrom('vec_fail').where('workspace_id', '=', set.workspaceId).where('model_key', '=', set.modelKey).where('sha256', '=', doc.sha256).execute()
        await trx.updateTable('vec_set').set({ dims }).where('id', '=', set.id).where('dims', 'is', null).execute()
      }),

    putParts: (set, sha256, parts) =>
      asBuild(set, async (trx) => {
        for (const part of parts) {
          const values = { text_hash: part.textHash, vector: part.vector === null ? null : toBuffer(part.vector) }
          await trx
            .insertInto('vec_part')
            .values({ set_id: set.id, sha256, seq: part.seq, ...values })
            .onConflict((oc) => oc.columns(['set_id', 'sha256', 'seq']).doUpdateSet(values))
            .execute()
        }
        const dims = parts.find((part) => part.vector !== null)?.vector?.length
        if (dims !== undefined) await trx.updateTable('vec_set').set({ dims }).where('id', '=', set.id).where('dims', 'is', null).execute()
      }),

    async parts(set, sha256) {
      const rows = await db.selectFrom('vec_part').select(['seq', 'text_hash', 'vector']).where('set_id', '=', set.id).where('sha256', '=', sha256).orderBy('seq').execute()
      return rows.map((row) => ({ seq: Number(row.seq), textHash: row.text_hash, vector: row.vector === null ? null : toVector(row.vector) }))
    },

    async dropParts(set, sha256) {
      await handle.write(async (trx) => {
        await trx.deleteFrom('vec_part').where('set_id', '=', set.id).where('sha256', '=', sha256).execute()
      })
    },

    putFail: (set, fail) =>
      asBuild(set, async (trx) => {
        const values = { reason: fail.reason, code: fail.code, at: fail.at, retry_at: fail.retryAt }
        await trx
          .insertInto('vec_fail')
          .values({ workspace_id: set.workspaceId, model_key: set.modelKey, sha256: fail.sha256, times: 1, ...values })
          .onConflict((oc) => oc.columns(['workspace_id', 'model_key', 'sha256']).doUpdateSet((eb) => ({ ...values, times: eb('vec_fail.times', '+', 1) })))
          .execute()
        await trx.deleteFrom('vec_part').where('set_id', '=', set.id).where('sha256', '=', fail.sha256).execute()
      }),

    sets: (workspaceId) => readSets(db, workspaceId),

    async align(workspaceId, want) {
      const pair = await readSets(db, workspaceId)
      const docPrefix = prefixesFor(want.identity.model).doc
      // 문서 앞말이 빠진 옛 세트: 이 PC의 모델이면 새로 만들고, 바깥 API 면 사용자가 다시 계산하라고 할 때까지 그대로 씁니다.
      const fits = (set: SetInfo): boolean =>
        set.provider === want.identity.provider && set.host === want.identity.host && set.model === want.identity.model && (!want.local || set.docPrefix === docPrefix)
      if (pair.search !== null && pair.build !== null && fits(pair.build)) return pair
      let chosen: Pick<SetInfo, 'id'> | null = [pair.build, pair.search].find((set) => set !== null && fits(set)) ?? null
      if (chosen === null) {
        const ids = await db.selectFrom('vec_set').select('id').where('workspace_id', '=', workspaceId).orderBy('id', 'desc').execute()
        for (const { id } of ids) {
          const set = await readSet(db, workspaceId, Number(id))
          if (set !== null && fits(set)) {
            chosen = set
            break
          }
        }
      }
      chosen ??= await createSet(workspaceId, modelKeyOf(want.identity, { docPrefix }), want)
      await point(workspaceId, chosen.id)
      return readSets(db, workspaceId)
    },

    async startSet(workspaceId, want) {
      const docPrefix = prefixesFor(want.identity.model).doc
      const set = await createSet(workspaceId, modelKeyOf(want.identity, { docPrefix, ...(want.digest === undefined ? {} : { digest: want.digest }) }), want)
      await point(workspaceId, set.id)
      return readSet(db, workspaceId, set.id)
    },

    async probeOf(set) {
      const row = await db.selectFrom('vec_set').select('probe').where('id', '=', set.id).executeTakeFirst()
      return row === undefined || row.probe === null ? null : toVector(row.probe)
    },

    async setDigest(set, digest, probe) {
      await handle.write(async (trx) => {
        await trx.updateTable('vec_set').set({ digest, ...(probe === null ? {} : { probe: toBuffer(probe) }) }).where('id', '=', set.id).execute()
      })
    },

    async searchWithBuild(workspaceId) {
      await handle.write(async (trx) => {
        const build = await readMeta(trx, metaKey.build(workspaceId))
        if (build !== null) await writeMeta(trx, metaKey.search(workspaceId), build)
      })
    },

    completeSwitch: (set, now) =>
      asBuild(set, async (trx) => {
        await writeMeta(trx, metaKey.search(set.workspaceId), String(set.id))
        await trx.updateTable('vec_set').set({ completed_at: now }).where('id', '=', set.id).where('completed_at', 'is', null).execute()
        await dropSetsBut(trx, set.workspaceId, [set.id])
      }),

    hasDocs: (set) => hasRows(db, set.workspaceId, set.modelKey),

    stateOf: (set) => loadSetState(db, set),

    failsOf: (set, shas) => loadFails(db, set, shas),

    async markRedo(set, which) {
      const base = (trx: Transaction<VectorDatabase>) => trx.updateTable('vec_doc').set({ rule: RULE_REDO }).where('workspace_id', '=', set.workspaceId).where('model_key', '=', set.modelKey)
      await handle.write(async (trx) => {
        if (which === 'skipped') await base(trx).where('skipped', '>', 0).execute()
        else for (let at = 0; at < which.length; at += 400) await base(trx).where('sha256', 'in', which.slice(at, at + 400)).execute()
      })
    },

    async dropFails(set) {
      await handle.write(async (trx) => {
        await trx.deleteFrom('vec_fail').where('workspace_id', '=', set.workspaceId).where('model_key', '=', set.modelKey).execute()
      })
    },

    knownShas: (workspaceId) => knownShas(db, workspaceId),

    async purge() {
      let removed = 0
      for (const one of await orphanModelKeys(db)) removed += await purgeKey(one.workspaceId, one.modelKey)
      return { removed }
    },

    async removeShas(workspaceId, shas) {
      let removed = 0
      for (let at = 0; at < shas.length; at += PURGE_DOCS) {
        const some = shas.slice(at, at + PURGE_DOCS)
        removed += await handle.write(async (trx) => {
          const keys = await trx.selectFrom('vec_doc').select('model_key').distinct().where('workspace_id', '=', workspaceId).where('sha256', 'in', some).execute()
          let gone = 0
          for (const { model_key } of keys) gone += await dropDocs(trx, workspaceId, model_key, some)
          await trx.deleteFrom('vec_fail').where('workspace_id', '=', workspaceId).where('sha256', 'in', some).execute()
          await trx
            .deleteFrom('vec_part')
            .where('set_id', 'in', trx.selectFrom('vec_set').select('id').where('workspace_id', '=', workspaceId))
            .where('sha256', 'in', some)
            .execute()
          await trx.deleteFrom('text_sig').where('workspace_id', '=', workspaceId).where('sha256', 'in', some).execute()
          return gone
        })
        await breathe()
      }
      return { removed }
    },

    async clear(workspaceId) {
      const before = await db.selectFrom('vec_doc').select((eb) => eb.fn.countAll<number>().as('n')).where('workspace_id', '=', workspaceId).executeTakeFirst()
      await handle.write(async (trx) => {
        await dropSetsBut(trx, workspaceId, [])
        await trx.deleteFrom('vec_fail').where('workspace_id', '=', workspaceId).execute()
        for (const key of [metaKey.build, metaKey.search, metaKey.retry, metaKey.batch, metaKey.trying, metaKey.stall]) await writeMeta(trx, key(workspaceId), null)
      })
      for (const one of await orphanModelKeys(db)) if (one.workspaceId === workspaceId) await purgeKey(workspaceId, one.modelKey)
      await vacuum()
      return { removed: Number(before?.n ?? 0) }
    },

    async hasSignatures(workspaceId) {
      return (await db.selectFrom('text_sig').select('sha256').where('workspace_id', '=', workspaceId).limit(1).executeTakeFirst()) !== undefined
    },

    async signatures(workspaceId) {
      const rows = await db.selectFrom('text_sig').select(['sha256', 'version', 'chars']).where('workspace_id', '=', workspaceId).execute()
      return new Map(rows.map(({ sha256, version, chars }) => [sha256, { version, chars }]))
    },

    async putSignatures(workspaceId, rows) {
      if (rows.length === 0) return
      await handle.write(async (trx) => {
        for (const { sha256, ...values } of rows) {
          await trx
            .insertInto('text_sig')
            .values({ workspace_id: workspaceId, sha256, ...values })
            .onConflict((oc) => oc.columns(['workspace_id', 'sha256']).doUpdateSet(values))
            .execute()
        }
      })
    },

    meta: (key) => readMeta(db, key),

    async setMeta(key, value) {
      await handle.write((trx) => writeMeta(trx, key, value))
    },

    async usedBytes() {
      const row = (
        await sql<{ bytes: number }>`
          select ((select page_count from pragma_page_count) - (select freelist_count from pragma_freelist_count)) * (select page_size from pragma_page_size) as bytes
        `.execute(db)
      ).rows[0]
      return Number(row?.bytes ?? 0)
    },

    async recent(set, since) {
      const row = await db
        .selectFrom('vec_doc')
        .select((eb) => [eb.fn.countAll<number>().as('n'), eb.fn.min<number | null>('embedded_at').as('first')])
        .where('workspace_id', '=', set.workspaceId)
        .where('model_key', '=', set.modelKey)
        .where('embedded_at', '>=', since)
        .executeTakeFirst()
      return { docs: Number(row?.n ?? 0), first: row === undefined || row.first === null ? null : Number(row.first) }
    },

    close: () => handle.close(),
  }
}
