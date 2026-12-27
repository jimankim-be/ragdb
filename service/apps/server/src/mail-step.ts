/**
 * 메일 걸음 — 받은 메일 내보내기 파일(.eml · .mbox)을 풀어 메일 한 통을 자료 하나로, 첨부 파일을 따로 자료로 받습니다.
 *
 *   withMailExpansion(handlers, deps)  흐름의 처리기 모음에 이 걸음을 얹습니다(worker-assembly.ts 가 부릅니다).
 *     receive_files · expand_archive  원래 처리기가 끝난 뒤, 이 묶음에서 받은(또는 이미 있던) .eml · .mbox 자료마다 expand_mail 을 잇습니다
 *                                     (zip 안에 든 메일 파일도 같습니다).
 *     expand_mail
 *       .mbox  파일을 조각조각 읽으며 메일 한 통씩 잘라 '<메일함>!/메일/<연-월>/<제목> [<표지>].eml' 자료로 받습니다.
 *              표지는 Message-ID(없으면 내용)의 해시 앞 8자라서, 메일함을 다시 내보내 순서가 달라져도 같은 메일은 같은 자료입니다.
 *       .eml   머리(보낸이·받는이·날짜·제목)를 장부의 mail_message 에 적고, 첨부를 '<메일>!/첨부/<이름>' 자료로 받습니다.
 *              첨부가 zip 이면 압축 파일 걸음이, 메일(.eml)이면 이 걸음이 이어서 풉니다(깊이 한도까지).
 *
 * 꺼낸 자료의 장부 줄은 압축 파일에서 꺼낸 자료와 같은 길(수집 꾸러미의 createMemberReceiver · archive_member)로 적습니다.
 * 그래서 영수증의 등식, 기본 제외 규칙, 비밀 값·민감정보 검사, 되돌리기가 다른 자료와 똑같이 적용됩니다.
 *
 * 지키는 것
 *   - 디스크에 풀지 않습니다. 꺼낸 내용은 보관소(blob)에만 들어갑니다. 원본 파일은 고치지 않습니다.
 *   - 한도: 메일함 하나의 메일 수, 메일 한 통의 크기, 첨부 하나의 크기, 겹친 깊이. 넘는 것은 받지 않고 영수증에 까닭을 적습니다.
 *   - 위치만 기억한 파일은 받을 때의 해시와 같을 때만 풉니다.
 *   - 메일 안의 주소로 접속하지 않습니다(읽기만).
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { BatchId, ItemId, RevisionId } from '@ragdb/contract'
import { dedupeKeys, pipelineJob, type BlobStore, type Clock, type JobHandler, type JobOutcome, type NewJob, type Scope } from '@ragdb/core'
import { DEFAULT_LIMITS, MboxSplitter, parseMail, parseMailHead, safeAttachmentName, type ExtractLimits } from '@ragdb/extract'
import type { MemberInput, MemberReceiver, ReceivedMember } from '@ragdb/ingest'
import type { Store } from '@ragdb/store'
import { EXPAND_ARCHIVE_KIND } from './archive-step.ts'
import { derivedFileExists } from './pipeline.ts'

export const EXPAND_MAIL_KIND = 'expand_mail'
/** 메일함 하나에서 자료로 꺼내는 메일 수의 상한 */
export const MAILBOX_MAX_MESSAGES = 50_000
const MEMBER_CHUNK = 100
const KEY_CHUNK = 400
const MAIL_EXTENSIONS = ['eml', 'mbox']

export interface MailStepDeps {
  store: Store
  blobStore: BlobStore
  members: MemberReceiver
  clock: Clock
  limits?: Partial<ExtractLimits>
  mailboxMaxMessages?: number
}

function mailJob(batchId: BatchId, itemId: ItemId, revisionId: RevisionId): NewJob {
  return {
    kind: EXPAND_MAIL_KIND,
    payload: { batchId, itemId, revisionId },
    batchId,
    dedupeKey: `${EXPAND_MAIL_KIND}:${batchId}:${revisionId}`,
    priority: 5,
    executor: 'node',
    capability: null,
    grade: 'none',
    maxAttempts: 3,
    timeoutMs: 30 * 60_000,
  }
}

/** 압축 파일 걸음의 작업과 같은 모양(같은 겹침 방지 키) */
function archiveJob(batchId: BatchId, itemId: ItemId, revisionId: RevisionId): NewJob {
  return { ...mailJob(batchId, itemId, revisionId), kind: EXPAND_ARCHIVE_KIND, dedupeKey: `${EXPAND_ARCHIVE_KIND}:${batchId}:${revisionId}`, timeoutMs: 10 * 60_000 }
}

/** 안의 경로에 쓸 수 있게 제목을 다듬습니다 */
function subjectForPath(subject: string): string {
  const cleaned = safeAttachmentName(subject.replace(/\s+/g, ' '), '제목 없음').replace(/[!.]+$/g, '').trim()
  return (cleaned === '' ? '제목 없음' : cleaned).slice(0, 60).trim()
}

function monthOf(millis: number | null): string {
  return millis === null ? '날짜 없음' : new Date(millis).toISOString().slice(0, 7)
}

export function withMailExpansion(handlers: Record<string, JobHandler>, deps: MailStepDeps): Record<string, JobHandler> {
  const { store, blobStore, members, clock } = deps
  const limits: ExtractLimits = { ...DEFAULT_LIMITS, ...deps.limits }
  const maxMessages = deps.mailboxMaxMessages ?? MAILBOX_MAX_MESSAGES

  /** 이 묶음에서 받았거나 이미 있던 메일 파일(디스크의 파일, 그리고 parentItemId 를 주면 그 압축 파일에서 꺼낸 것)의 풀기 작업 */
  async function mailJobs(scope: Scope, batchId: BatchId, parentItemId: ItemId | null): Promise<NewJob[]> {
    let query = store.db
      .selectFrom('batch_entry as be')
      .innerJoin('item as i', (join) => join.onRef('i.id', '=', 'be.item_id').onRef('i.workspace_id', '=', 'be.workspace_id'))
      .select(['i.id as itemId', 'i.current_revision_id as revisionId'])
      .where('be.workspace_id', '=', scope.workspaceId)
      .where('be.batch_id', '=', batchId)
      .where('be.outcome', 'in', ['received', 'already_had'])
      .where('i.extension', 'in', MAIL_EXTENSIONS)
      .whereRef('be.revision_id', '=', 'i.current_revision_id')
    if (parentItemId === null) query = query.where('i.key_kind', '=', 'path')
    else query = query.where((eb) => eb.exists(eb.selectFrom('archive_member as m').select('m.item_id').whereRef('m.item_id', '=', 'i.id').where('m.workspace_id', '=', scope.workspaceId).where('m.parent_item_id', '=', parentItemId)))
    const rows = await query.execute()
    return rows.flatMap((row) => (row.revisionId === null ? [] : [mailJob(batchId, row.itemId, row.revisionId)]))
  }

  const wrap =
    (inner: JobHandler | undefined, parentOf: (payload: Record<string, unknown>) => ItemId | null): JobHandler =>
    async (context, job): Promise<JobOutcome> => {
      if (inner === undefined) return { status: 'failed', error: { kind: 'internal', message: `${job.kind} 처리기가 없습니다` }, retryable: false }
      const outcome = await inner(context, job)
      if (outcome.status !== 'done') return outcome
      const batchId = typeof job.payload.batchId === 'string' ? (job.payload.batchId as BatchId) : null
      if (batchId === null) return outcome
      const extra = await mailJobs(context.scope, batchId, parentOf(job.payload))
      return extra.length === 0 ? outcome : { ...outcome, next: [...extra, ...(outcome.next ?? [])] }
    }

  /** 받은 파일의 다음 걸음(압축 파일 걸음의 followUps 와 같은 규칙): 읽기 · 색인 · 메일 풀기 · 압축 풀기 */
  async function followUps(scope: Scope, batchId: BatchId, received: readonly ReceivedMember[], depth: number): Promise<NewJob[]> {
    const ws = scope.workspaceId
    const attempted = new Set<string>()
    const readable = new Set<string>()
    const again = new Set<string>()
    const shas = [...new Set(received.map((member) => member.sha256))]
    for (let at = 0; at < shas.length; at += KEY_CHUNK) {
      const found = await store.db.selectFrom('derivation').select(['input_key', 'status', 'method', 'output_path']).where('workspace_id', '=', ws).where('kind', '=', 'text').where('input_key', 'in', shas.slice(at, at + KEY_CHUNK)).execute()
      for (const line of found) {
        if (line.status === 'unrecoverable') again.add(line.input_key)
        else if (line.status === 'done' && line.output_path !== null && line.method !== 'metadata-only') {
          if (derivedFileExists(store, line.output_path)) {
            attempted.add(line.input_key)
            readable.add(line.input_key)
          } else again.add(line.input_key)
        } else attempted.add(line.input_key)
      }
    }
    const indexed = new Set<string>()
    const revisions = received.filter((member) => readable.has(member.sha256)).map((member) => member.revisionId)
    for (let at = 0; at < revisions.length; at += KEY_CHUNK) {
      const found = await store.db.selectFrom('derivation').select('input_key').where('workspace_id', '=', ws).where('kind', '=', 'fts').where('status', '=', 'done').where('input_key', 'in', revisions.slice(at, at + KEY_CHUNK)).execute()
      for (const line of found) indexed.add(line.input_key)
    }
    const jobs: NewJob[] = []
    const extracting = new Set<string>()
    for (const member of received) {
      if (depth < limits.archiveMaxDepth) {
        if (member.extension === 'zip') jobs.push(archiveJob(batchId, member.itemId, member.revisionId))
        if (MAIL_EXTENSIONS.includes(member.extension)) jobs.push(mailJob(batchId, member.itemId, member.revisionId))
      }
      if (!attempted.has(member.sha256)) {
        if (extracting.has(member.sha256)) continue
        extracting.add(member.sha256)
        jobs.push(
          pipelineJob(
            'extract_blob',
            { sha256: member.sha256, fileName: member.fileName, sizeBytes: member.sizeBytes, itemId: member.itemId, revisionId: member.revisionId },
            { batchId, dedupeKey: again.has(member.sha256) ? dedupeKeys.extractBlobAgain(member.sha256, batchId) : dedupeKeys.extractBlob(member.sha256) },
          ),
        )
      } else if (readable.has(member.sha256) && !indexed.has(member.revisionId)) {
        jobs.push(pipelineJob('index_text', { revisionId: member.revisionId }, { batchId, dedupeKey: dedupeKeys.indexText(member.revisionId) }))
      }
    }
    return jobs
  }

  /** 원본 파일의 자리. 위치만 기억한 파일은 크기와 해시가 받을 때와 같을 때만 냅니다. 안 되면 까닭 */
  async function pathOf(scope: Scope, revision: { sha256: string; size_bytes: number; origin_abs_path: string | null }): Promise<{ path: string } | string> {
    const blob = await store.db.selectFrom('blob').select('storage').where('workspace_id', '=', scope.workspaceId).where('sha256', '=', revision.sha256).executeTakeFirst()
    if (blob?.storage === 'copied') {
      const found = await blobStore.pathOf(scope, revision.sha256)
      return found.status === 'ok' ? { path: found.value } : '보관소에서 메일 파일을 찾지 못했습니다'
    }
    if (revision.origin_abs_path === null) return '메일 파일의 원래 자리를 모릅니다'
    try {
      const info = await stat(revision.origin_abs_path)
      if (!info.isFile() || info.size !== Number(revision.size_bytes)) return '원래 자리의 메일 파일이 받을 때와 다릅니다'
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(revision.origin_abs_path)) hash.update(chunk as Buffer)
      if (hash.digest('hex') !== revision.sha256) return '원래 자리의 메일 파일이 받을 때와 다릅니다'
      return { path: revision.origin_abs_path }
    } catch {
      return '원래 자리의 메일 파일을 읽지 못했습니다'
    }
  }

  async function receiveAll(scope: Scope, batchId: BatchId, itemId: ItemId, inputs: readonly MemberInput[], sum: { received: number; alreadyHad: number; skipped: number; got: ReceivedMember[] }): Promise<JobOutcome | null> {
    for (let at = 0; at < inputs.length; at += MEMBER_CHUNK) {
      const result = await members.receiveMembers(scope, { batchId, archiveItemId: itemId, members: inputs.slice(at, at + MEMBER_CHUNK) })
      if (result.status === 'blocked') return { status: 'blocked', reason: result.reason, needs: result.needs }
      if (result.status === 'failed') return { status: 'failed', error: result.error, retryable: result.error.kind !== 'not_found' && result.error.kind !== 'invalid_input' }
      sum.got.push(...result.value.members)
      sum.received += result.value.received
      sum.alreadyHad += result.value.alreadyHad
      sum.skipped += result.value.skipped
    }
    return null
  }

  async function expandMailbox(scope: Scope, batchId: BatchId, itemId: ItemId, path: string, depth: number): Promise<JobOutcome> {
    const sum = { received: 0, alreadyHad: 0, skipped: 0, got: [] as ReceivedMember[] }
    const next: NewJob[] = []
    const splitter = new MboxSplitter({ maxMessageBytes: limits.zipMaxEntryBytes })
    const used = new Set<string>()
    let pending: MemberInput[] = []
    let total = 0
    let over = 0

    const add = (bytes: Uint8Array): void => {
      total += 1
      if (total > maxMessages) {
        over += 1
        return
      }
      const head = parseMailHead(bytes)
      const mark = createHash('sha256').update(head.messageId ?? bytes).digest('hex').slice(0, 8)
      let innerPath = `메일/${monthOf(head.date)}/${subjectForPath(head.subject)} [${mark}].eml`
      // 같은 Message-ID 가 두 번 든 메일함: 뒤의 것에 차례를 붙입니다.
      for (let n = 2; used.has(innerPath.toLowerCase()); n += 1) innerPath = innerPath.replace(/( \(\d+\))?\.eml$/, ` (${n}).eml`)
      used.add(innerPath.toLowerCase())
      pending.push({ innerPath, sizeBytes: bytes.length, read: () => bytes })
    }
    const flush = async (): Promise<JobOutcome | null> => {
      if (pending.length === 0) return null
      const before = sum.got.length
      const failed = await receiveAll(scope, batchId, itemId, pending, sum)
      pending = []
      if (failed !== null) return failed
      next.push(...(await followUps(scope, batchId, sum.got.slice(before), depth)))
      // 이어지는 작업을 만들고 나면 받은 줄을 붙들고 있지 않습니다(메일 수만 통에서 메모리를 아낍니다).
      sum.got.length = 0
      return null
    }

    for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
      for (const message of splitter.push(chunk as Buffer)) add(message)
      if (pending.length >= MEMBER_CHUNK) {
        const failed = await flush()
        if (failed !== null) return failed
      }
    }
    for (const message of splitter.end()) add(message)
    if (over > 0) {
      pending.push({ innerPath: `(한도를 넘은 메일 ${over}통)`, sizeBytes: 0, skip: { outcome: 'not_received', reason: 'archive-limit', detail: `메일함 하나에서 받는 메일은 ${maxMessages}통까지입니다. 그 뒤의 ${over}통은 받지 않았습니다` } })
    }
    const failed = await flush()
    if (failed !== null) return failed
    const finished = await members.finishArchive(scope, { batchId, archiveItemId: itemId, complete: true })
    if (finished.status === 'failed') return { status: 'failed', error: finished.error, retryable: true }
    return { status: 'done', result: { expanded: true, kind: 'mailbox', messages: total, received: sum.received, alreadyHad: sum.alreadyHad, skipped: sum.skipped, vanished: finished.status === 'ok' ? finished.value.vanished : 0 }, next }
  }

  async function expandMessage(scope: Scope, batchId: BatchId, itemId: ItemId, revisionId: RevisionId, path: string, depth: number): Promise<JobOutcome> {
    const info = await stat(path)
    if (info.size > limits.zipMaxEntryBytes) return { status: 'done', result: { expanded: false, reason: '메일 파일이 너무 큽니다' } }
    const chunks: Buffer[] = []
    for await (const chunk of createReadStream(path)) chunks.push(chunk as Buffer)
    const mail = parseMail(Buffer.concat(chunks))
    const now = clock.now()
    const ws = scope.workspaceId
    await store.write(async (trx) => {
      const row = { revision_id: revisionId, message_id: mail.messageId, in_reply_to: mail.inReplyTo, subject: mail.subject, from_text: mail.from, to_text: mail.to, cc_text: mail.cc, sent_at: mail.date, attachment_count: mail.attachments.length, updated_at: now }
      const have = await trx.selectFrom('mail_message').select('item_id').where('workspace_id', '=', ws).where('item_id', '=', itemId).executeTakeFirst()
      if (have === undefined) await trx.insertInto('mail_message').values({ workspace_id: ws, item_id: itemId, created_at: now, ...row }).execute()
      else await trx.updateTable('mail_message').set(row).where('workspace_id', '=', ws).where('item_id', '=', itemId).execute()
    })

    const inputs: MemberInput[] = mail.attachments.map((attachment) => {
      const innerPath = `첨부/${attachment.fileName}`
      if (attachment.bytes.length > limits.zipMaxEntryBytes) return { innerPath, sizeBytes: attachment.bytes.length, skip: { outcome: 'not_received', reason: 'archive-limit', detail: '첨부 파일이 너무 큽니다' } }
      return { innerPath, sizeBytes: attachment.bytes.length, read: () => attachment.bytes }
    })
    const sum = { received: 0, alreadyHad: 0, skipped: 0, got: [] as ReceivedMember[] }
    const failed = await receiveAll(scope, batchId, itemId, inputs, sum)
    if (failed !== null) return failed
    const finished = await members.finishArchive(scope, { batchId, archiveItemId: itemId, complete: true })
    if (finished.status === 'failed') return { status: 'failed', error: finished.error, retryable: true }
    return {
      status: 'done',
      result: { expanded: true, kind: 'mail', attachments: mail.attachments.length, received: sum.received, alreadyHad: sum.alreadyHad, skipped: sum.skipped, vanished: finished.status === 'ok' ? finished.value.vanished : 0 },
      next: await followUps(scope, batchId, sum.got, depth),
    }
  }

  const expandMail: JobHandler = async (context, job): Promise<JobOutcome> => {
    const scope = context.scope
    const ws = scope.workspaceId
    const batchId = typeof job.payload.batchId === 'string' ? (job.payload.batchId as BatchId) : null
    const itemId = typeof job.payload.itemId === 'string' ? (job.payload.itemId as ItemId) : null
    const revisionId = typeof job.payload.revisionId === 'string' ? (job.payload.revisionId as RevisionId) : null
    if (batchId === null || itemId === null || revisionId === null) return { status: 'failed', error: { kind: 'invalid_input', message: 'expand_mail 의 내용이 올바르지 않습니다' }, retryable: false }
    const item = await store.db.selectFrom('item').select(['id', 'extension', 'current_revision_id', 'deleted_at']).where('workspace_id', '=', ws).where('id', '=', itemId).executeTakeFirst()
    if (item === undefined || item.deleted_at !== null || item.current_revision_id !== revisionId) return { status: 'done', result: { expanded: false, reason: 'stale' } }
    const revision = await store.db.selectFrom('item_revision').select(['sha256', 'size_bytes', 'origin_abs_path']).where('workspace_id', '=', ws).where('id', '=', revisionId).executeTakeFirst()
    if (revision === undefined) return { status: 'done', result: { expanded: false, reason: 'stale' } }
    const parent = await store.db.selectFrom('archive_member').select('depth').where('workspace_id', '=', ws).where('item_id', '=', itemId).executeTakeFirst()
    const depth = (parent?.depth ?? 0) + 1
    if (depth > limits.archiveMaxDepth + 1) return { status: 'done', result: { expanded: false, reason: 'too-deep' } }

    const located = await pathOf(scope, { sha256: revision.sha256, size_bytes: Number(revision.size_bytes), origin_abs_path: revision.origin_abs_path })
    if (typeof located === 'string') return { status: 'done', result: { expanded: false, reason: located } }
    return item.extension === 'mbox' ? expandMailbox(scope, batchId, itemId, located.path, depth) : expandMessage(scope, batchId, itemId, revisionId, located.path, depth)
  }

  return {
    ...handlers,
    receive_files: wrap(handlers.receive_files, () => null),
    ...(handlers[EXPAND_ARCHIVE_KIND] === undefined ? {} : { [EXPAND_ARCHIVE_KIND]: wrap(handlers[EXPAND_ARCHIVE_KIND], (payload) => (typeof payload.itemId === 'string' ? (payload.itemId as ItemId) : null)) }),
    [EXPAND_MAIL_KIND]: expandMail,
  }
}
