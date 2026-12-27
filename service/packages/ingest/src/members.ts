/**
 * 압축 파일에서 꺼낸 파일 받기 — 꺼낸 바이트를 보관소에 넣고 batch_entry · blob · item · item_revision · archive_member 를 적습니다.
 *
 * 압축을 푸는 일은 여기서 하지 않습니다(읽기 꾸러미의 openArchive 가 하고, 서버의 풀기 걸음이 둘을 잇습니다).
 * 이 파일은 '안의 경로 하나와 그 내용'을 받아 장부에 적는 것만 합니다.
 *
 * 자료의 정체성: (작업 공간, 수집 경로, 열쇠 종류 'archive', '<압축 파일의 열쇠>!/<안의 경로 열쇠>').
 *   - 디스크의 파일과 열쇠 종류가 달라 묶음 마무리의 '사라짐' 판정(path 만 봄)이 건드리지 않습니다.
 *     꺼낸 자료의 사라짐은 finishArchive 가 정합니다: 이번에 푼 압축 파일에 더는 없는 것.
 *   - 꺼낸 내용은 언제나 보관소에 복사합니다(디스크에 그 파일의 자리가 없습니다).
 *   - 기본 제외 규칙(이름 규칙: .env, 키 파일, node_modules …)을 안의 경로에도 댑니다. 내용의 '비밀 의심'도 같은 규칙으로 봅니다.
 *
 * 영수증: 꺼낸 파일마다 batch_entry 한 줄을 더합니다(받음 · 이미 있음 · 제외 · 받지 않음). 등식(훑음 = 받음 + …)은 그대로 맞고,
 * 묶음의 활동 기록 한 줄을 새 숫자로 고쳐 적습니다. 같은 묶음에서 같은 압축 파일을 두 번 풀어도 줄은 한 번만 적힙니다.
 */
import { createHash } from 'node:crypto'
import { ARCHIVE_PATH_MARK, type BatchId, type EntryReason, type IdFactory, type ItemId, type RevisionId } from '@ragdb/contract'
import { extensionOf, failed, fileNameOf, matchPathExclusion, ok, SECRET_SCAN_LIMIT_BYTES, toPathKey, type BlobStore, type Clock, type PortResult, type Scope } from '@ragdb/core'
import { loadExclusionRules, type BatchEntryTable, type Bool, type ItemRevisionTable, type ItemTable, type Store } from '@ragdb/store'
import { secretFindingsOf } from './digest.ts'
import { detectItemKind } from './item-kind.ts'
import { activityLine, countEntries, loadBatch } from './ledger.ts'

export interface MemberSkip {
  outcome: 'excluded' | 'not_received'
  reason: EntryReason
  detail: string | null
}

export interface MemberInput {
  /** 압축 파일 안의 경로(구분자 /). 부르는 쪽이 안전한 모양인지 이미 확인한 것 */
  innerPath: string
  sizeBytes: number
  /** 꺼내지 않기로 이미 정한 것(한도 등) */
  skip?: MemberSkip
  /** 내용을 꺼냅니다. 꺼내다 안 되면 까닭을 돌려줍니다. 제외 규칙에 걸린 것은 부르지 않습니다 */
  read?: () => Uint8Array | MemberSkip
}

export interface ReceivedMember {
  itemId: ItemId
  revisionId: RevisionId
  sha256: string
  sizeBytes: number
  fileName: string
  extension: string
  outcome: 'received' | 'already_had'
}

export interface MemberReceiveResult {
  received: number
  alreadyHad: number
  skipped: number
  /** 받았거나 이미 있던 자료(이번 부름의 것) */
  members: ReceivedMember[]
}

export interface MemberReceiver {
  receiveMembers(scope: Scope, input: { batchId: BatchId; archiveItemId: ItemId; members: readonly MemberInput[] }): Promise<PortResult<MemberReceiveResult>>
  /** 압축 파일 하나를 다 푼 뒤: 이번에 나오지 않은 옛 자료를 '사라짐'으로 적고 활동 기록의 숫자를 고칩니다 */
  finishArchive(scope: Scope, input: { batchId: BatchId; archiveItemId: ItemId; complete: boolean }): Promise<PortResult<{ vanished: number }>>
}

interface Prepared {
  member: MemberInput
  relPath: string
  pathKey: string
  skip: MemberSkip | null
  content: { sha256: string; sizeBytes: number; suspect: Bool; findingsJson: string | null; kind: ItemTable['kind'] } | null
}

export function createMemberReceiver(ctx: { store: Store; blobStore: BlobStore; clock: Clock; ids: IdFactory }): MemberReceiver {
  const { store, blobStore, clock, ids } = ctx

  async function loadArchive(scope: Scope, archiveItemId: ItemId) {
    const item = await store.db.selectFrom('item').selectAll().where('workspace_id', '=', scope.workspaceId).where('id', '=', archiveItemId).executeTakeFirst()
    if (item === undefined) return null
    const parent = await store.db.selectFrom('archive_member').select('depth').where('workspace_id', '=', scope.workspaceId).where('item_id', '=', archiveItemId).executeTakeFirst()
    return { item, depth: (parent?.depth ?? 0) + 1 }
  }

  async function receiveMembers(scope: Scope, input: { batchId: BatchId; archiveItemId: ItemId; members: readonly MemberInput[] }): Promise<PortResult<MemberReceiveResult>> {
    const batch = await loadBatch(store.db, scope, input.batchId)
    if (batch === undefined) return failed('not_found', `없는 묶음입니다: ${input.batchId}`)
    const archive = await loadArchive(scope, input.archiveItemId)
    if (archive === null) return failed('not_found', `없는 자료입니다: ${input.archiveItemId}`)
    const rules = await loadExclusionRules(store.db, scope)
    const ws = scope.workspaceId

    // 준비(트랜잭션 밖): 제외 판정, 내용 꺼내기, 해시, 보관소에 넣기.
    const prepared: Prepared[] = []
    for (const member of input.members) {
      const relPath = `${archive.item.display_path}${ARCHIVE_PATH_MARK}${member.innerPath}`
      const pathKey = `${archive.item.item_key}${ARCHIVE_PATH_MARK}${toPathKey(member.innerPath)}`
      const one: Prepared = { member, relPath, pathKey, skip: member.skip ?? null, content: null }
      prepared.push(one)
      if (one.skip !== null) continue
      const excluded = matchPathExclusion(rules, { relPath: member.innerPath })
      if (excluded !== null) {
        one.skip = { outcome: 'excluded', reason: excluded.rule.reason, detail: `압축 파일 안의 ${excluded.matchedPath}` }
        continue
      }
      if (member.read === undefined) {
        one.skip = { outcome: 'not_received', reason: 'unreadable', detail: '내용을 꺼낼 수 없습니다' }
        continue
      }
      let got: Uint8Array | MemberSkip
      try {
        got = member.read()
      } catch (error) {
        got = { outcome: 'not_received', reason: 'unreadable', detail: error instanceof Error ? error.message.slice(0, 300) : '꺼내다 실패' }
      }
      if (!(got instanceof Uint8Array)) {
        one.skip = got
        continue
      }
      if (got.length === 0) {
        one.skip = { outcome: 'excluded', reason: 'empty-file', detail: null }
        continue
      }
      const put = await blobStore.putBytes(scope, got)
      if (put.status !== 'ok') return put
      const head = Buffer.from(got.buffer, got.byteOffset, Math.min(got.length, SECRET_SCAN_LIMIT_BYTES))
      const findings = secretFindingsOf(head)
      const kind = await detectItemKind({ pathKey: toPathKey(member.innerPath), extension: extensionOf(member.innerPath), inRepo: false, head: head.subarray(0, 4100) })
      one.content = {
        sha256: put.value.sha256 === '' ? createHash('sha256').update(got).digest('hex') : put.value.sha256,
        sizeBytes: got.length,
        suspect: findings.length > 0 ? 1 : 0,
        findingsJson: findings.length > 0 ? JSON.stringify(findings) : null,
        kind,
      }
    }

    // 적기(쓰기 트랜잭션 하나)
    const result = await store.write(async (trx) => {
      const now = clock.now()
      const out: MemberReceiveResult = { received: 0, alreadyHad: 0, skipped: 0, members: [] }
      const top = await trx.selectFrom('batch_entry').select((eb) => eb.fn.max('seq').as('seq')).where('workspace_id', '=', ws).where('batch_id', '=', batch.id).executeTakeFirst()
      let seq = Number(top?.seq ?? -1) + 1

      for (const one of prepared) {
        // 같은 묶음에서 이미 적은 줄이면(다시 시도) 그 줄의 결과를 그대로 돌려줍니다.
        const have = await trx.selectFrom('batch_entry').select(['outcome', 'item_id', 'revision_id', 'sha256', 'size_bytes']).where('workspace_id', '=', ws).where('batch_id', '=', batch.id).where('path_key', '=', one.pathKey).executeTakeFirst()
        if (have !== undefined) {
          if ((have.outcome === 'received' || have.outcome === 'already_had') && have.item_id !== null && have.revision_id !== null && have.sha256 !== null) {
            out.members.push({ itemId: have.item_id, revisionId: have.revision_id, sha256: have.sha256, sizeBytes: Number(have.size_bytes ?? 0), fileName: fileNameOf(one.member.innerPath), extension: extensionOf(one.member.innerPath), outcome: have.outcome })
          }
          continue
        }
        const entry: BatchEntryTable = {
          id: ids.newId('batchEntry'),
          workspace_id: ws,
          batch_id: batch.id,
          source_id: archive.item.source_id,
          seq,
          rel_path: one.relPath,
          path_key: one.pathKey,
          is_dir: 0,
          size_bytes: one.member.sizeBytes,
          mtime_ms: null,
          outcome: 'not_received',
          reason: null,
          rule_id: null,
          detail: null,
          sha256: null,
          blob_reused: null,
          storage: null,
          repo_id: null,
          git_tracked: null,
          git_blob_id: null,
          item_id: null,
          revision_id: null,
          prev_revision_id: null,
          decided_at: now,
        }
        seq += 1

        if (one.skip !== null || one.content === null) {
          const skip = one.skip ?? { outcome: 'not_received' as const, reason: 'unreadable' as const, detail: null }
          await trx.insertInto('batch_entry').values({ ...entry, outcome: skip.outcome, reason: skip.reason, detail: skip.detail }).execute()
          out.skipped += 1
          continue
        }
        const { sha256, sizeBytes, suspect, findingsJson, kind } = one.content

        const blob = await trx.selectFrom('blob').select('storage').where('workspace_id', '=', ws).where('sha256', '=', sha256).executeTakeFirst()
        let blobReused: Bool = 1
        if (blob === undefined) {
          await trx.insertInto('blob').values({ workspace_id: ws, sha256, size_bytes: sizeBytes, storage: 'copied', created_at: now }).execute()
          blobReused = 0
        } else if (blob.storage !== 'copied') {
          // 위치만 기억하던 같은 내용이 복사로 들어왔습니다.
          await trx.updateTable('blob').set({ storage: 'copied' }).where('workspace_id', '=', ws).where('sha256', '=', sha256).execute()
          await trx.updateTable('item_revision').set({ recoverable: 1 }).where('workspace_id', '=', ws).where('sha256', '=', sha256).execute()
        }

        const item: ItemTable | undefined = await trx.selectFrom('item').selectAll().where('workspace_id', '=', ws).where('source_id', '=', archive.item.source_id).where('key_kind', '=', 'archive').where('item_key', '=', one.pathKey).executeTakeFirst()
        const current: ItemRevisionTable | undefined = item === undefined || item.current_revision_id === null ? undefined : await trx.selectFrom('item_revision').selectAll().where('id', '=', item.current_revision_id).executeTakeFirst()

        if (item !== undefined && current !== undefined && current.sha256 === sha256) {
          await trx.updateTable('item_revision').set({ seen_at: now }).where('id', '=', current.id).execute()
          if (item.vanished_at !== null || item.deleted_at !== null || item.display_path !== one.relPath) {
            await trx.updateTable('item').set({ vanished_at: null, vanished_batch_id: null, deleted_at: null, display_path: one.relPath, file_name: fileNameOf(one.member.innerPath), updated_at: now }).where('id', '=', item.id).execute()
          }
          await trx.insertInto('batch_entry').values({ ...entry, outcome: 'already_had', sha256, blob_reused: 1, storage: 'copied', item_id: item.id, revision_id: current.id, size_bytes: sizeBytes }).execute()
          out.alreadyHad += 1
          out.members.push({ itemId: item.id, revisionId: current.id, sha256, sizeBytes, fileName: item.file_name, extension: item.extension, outcome: 'already_had' })
          continue
        }

        const revisionId = ids.newId('revision')
        let itemId: ItemId
        let revisionSeq = 1
        if (item === undefined) {
          itemId = ids.newId('item')
          await trx
            .insertInto('item')
            .values({
              id: itemId,
              workspace_id: ws,
              source_id: archive.item.source_id,
              key_kind: 'archive',
              item_key: one.pathKey,
              display_path: one.relPath,
              file_name: fileNameOf(one.member.innerPath),
              extension: extensionOf(one.member.innerPath),
              kind,
              repo_id: null,
              current_revision_id: null,
              owner_member_id: scope.memberId,
              visibility: 'private',
              secret_suspect: suspect,
              sensitivity_decision: suspect === 1 ? 'pending' : null,
              quarantine_reason: suspect === 1 ? 'secret' : null,
              quarantined_at: suspect === 1 ? now : null,
              first_batch_id: batch.id,
              received_at: now,
              vanished_at: null,
              vanished_batch_id: null,
              deleted_at: null,
              updated_at: now,
            })
            .execute()
          await trx.insertInto('archive_member').values({ workspace_id: ws, item_id: itemId, parent_item_id: archive.item.id, inner_path: one.member.innerPath, depth: archive.depth, created_at: now }).execute()
          if (scope.projectId !== null) {
            await trx
              .insertInto('project_item')
              .values({ workspace_id: ws, project_id: scope.projectId, item_id: itemId, status: 'included', link_kind: 'batch', link_ref_id: batch.id, linked_by_member_id: scope.memberId, linked_at: now, excluded_rule_id: null, excluded_at: null })
              .execute()
          }
        } else {
          itemId = item.id
          const last = await trx.selectFrom('item_revision').select((eb) => eb.fn.max('seq').as('seq')).where('item_id', '=', item.id).executeTakeFirst()
          revisionSeq = Number(last?.seq ?? 0) + 1
        }
        await trx
          .insertInto('item_revision')
          .values({
            id: revisionId,
            workspace_id: ws,
            item_id: itemId,
            seq: revisionSeq,
            sha256,
            size_bytes: sizeBytes,
            mtime_ms: null,
            storage: 'copied',
            batch_id: batch.id,
            seen_at: now,
            git_tracked: null,
            git_blob_id: null,
            git_commit: null,
            git_path: null,
            origin_abs_path: null,
            recoverable: 1,
            secret_findings_json: findingsJson,
          })
          .execute()
        if (item === undefined) {
          await trx.updateTable('item').set({ current_revision_id: revisionId }).where('id', '=', itemId).execute()
        } else {
          const patch: Partial<ItemTable> = { current_revision_id: revisionId, secret_suspect: suspect, vanished_at: null, vanished_batch_id: null, display_path: one.relPath, updated_at: now }
          // 되돌리기·수집 경로 떼기로 물린 자료(지움 표시)를 다시 받으면 같은 자료로 되살립니다(receive.ts 의 touchItem 과 같은 규칙).
          if (item.deleted_at !== null) {
            patch.deleted_at = null
            patch.first_batch_id = batch.id
            patch.received_at = now
          }
          if (suspect === 1 && item.quarantine_reason === null && item.sensitivity_decision === null) {
            patch.quarantine_reason = 'secret'
            patch.quarantined_at = now
            patch.sensitivity_decision = 'pending'
          }
          if (suspect === 0 && item.quarantine_reason === 'secret') {
            patch.quarantine_reason = null
            patch.quarantined_at = null
            if (item.sensitivity_decision === 'pending') patch.sensitivity_decision = null
          }
          await trx.updateTable('item').set(patch).where('id', '=', itemId).execute()
        }
        await trx
          .insertInto('batch_entry')
          .values({ ...entry, outcome: 'received', sha256, blob_reused: blobReused, storage: 'copied', item_id: itemId, revision_id: revisionId, prev_revision_id: current?.id ?? null, size_bytes: sizeBytes })
          .execute()
        out.received += 1
        out.members.push({ itemId, revisionId, sha256, sizeBytes, fileName: fileNameOf(one.member.innerPath), extension: extensionOf(one.member.innerPath), outcome: 'received' })
      }
      return out
    })
    return ok(result)
  }

  async function finishArchive(scope: Scope, input: { batchId: BatchId; archiveItemId: ItemId; complete: boolean }): Promise<PortResult<{ vanished: number }>> {
    const batch = await loadBatch(store.db, scope, input.batchId)
    if (batch === undefined) return failed('not_found', `없는 묶음입니다: ${input.batchId}`)
    const ws = scope.workspaceId
    const vanished = await store.write(async (trx) => {
      const now = clock.now()
      let count = 0
      if (input.complete) {
        // 이 압축 파일에서 전에 꺼냈지만 이번 묶음의 줄에 없는 자료 → 사라짐. 그 자료가 압축 파일이었다면 그 안에서 꺼낸 것도 함께.
        let parents: ItemId[] = [input.archiveItemId]
        let first = true
        while (parents.length > 0) {
          const next: ItemId[] = []
          for (const parentId of parents) {
            let query = trx
              .selectFrom('archive_member as m')
              .innerJoin('item as i', (join) => join.onRef('i.id', '=', 'm.item_id').onRef('i.workspace_id', '=', 'm.workspace_id'))
              .select('i.id')
              .where('m.workspace_id', '=', ws)
              .where('m.parent_item_id', '=', parentId)
              .where('i.vanished_at', 'is', null)
              .where('i.deleted_at', 'is', null)
            if (first) query = query.where((eb) => eb.not(eb.exists(eb.selectFrom('batch_entry as e').select('e.id').where('e.batch_id', '=', batch.id).whereRef('e.item_id', '=', 'i.id'))))
            const gone = await query.execute()
            for (const row of gone) {
              await trx.updateTable('item').set({ vanished_at: now, vanished_batch_id: batch.id, updated_at: now }).where('workspace_id', '=', ws).where('id', '=', row.id).execute()
              next.push(row.id)
              count += 1
            }
          }
          parents = next
          first = false
        }
      }
      // 묶음의 활동 기록 한 줄을 새 숫자로 고칩니다(받기가 끝날 때 적은 줄에는 꺼낸 파일이 들어 있지 않습니다).
      const counts = await countEntries(trx, scope, batch.id)
      await trx
        .updateTable('activity')
        .set({ text: `묶음 #${batch.no} ${batch.label}: ${activityLine(counts)}`, item_count: counts.received })
        .where('workspace_id', '=', ws)
        .where('batch_id', '=', batch.id)
        .where('kind', '=', 'ingest')
        .where('text', 'like', `묶음 #${batch.no} %`)
        .execute()
      return count
    })
    return ok({ vanished })
  }

  return { receiveMembers, finishArchive }
}
