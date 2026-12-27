/**
 * /api/v1/mail — 받은 메일. 입력과 응답의 원본은 @ragdb/contract 의 v1/mail.ts 입니다.
 *
 *   GET /api/v1/mail        메일 목록(장부의 mail_message — 메일 걸음이 적은 머리)
 *   GET /api/v1/mail/:id    메일 하나: 머리, 첨부로 받은 자료, 답장으로 이어진 메일
 *
 * 볼 수 있는 자료만 답합니다(store 의 visibleItems). 조회만 합니다.
 */
import type { FastifyInstance } from 'fastify'
import { v1, type ItemId } from '@ragdb/contract'
import { num, visibleItems } from '@ragdb/store'
import { checkOutput, notFound, parseInput, scopeOf, type RouteContext } from '../context.ts'

const iso = (ms: unknown): string | null => (ms === null || ms === undefined || num(ms) <= 0 ? null : new Date(num(ms)).toISOString())
const likeEscape = (text: string): string => text.replace(/[\\%_]/g, (ch) => `\\${ch}`)

export async function registerMailRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  const { services } = ctx
  const db = services.store.db

  const mails = (scope: Parameters<typeof visibleItems>[1]) =>
    visibleItems(db, scope)
      .innerJoin('mail_message as m', (join) => join.onRef('m.item_id', '=', 'i.id').onRef('m.workspace_id', '=', 'i.workspace_id'))
      .where('i.vanished_at', 'is', null)

  const columns = ['i.id', 'i.display_path', 'i.secret_suspect', 'i.quarantine_reason', 'm.subject', 'm.from_text', 'm.to_text', 'm.cc_text', 'm.sent_at', 'm.attachment_count'] as const
  const rowOf = (row: { id: string; display_path: string; secret_suspect: number; quarantine_reason: string | null; subject: string; from_text: string; to_text: string; cc_text: string; sent_at: unknown; attachment_count: number }): v1.MailRow => ({
    itemId: row.id,
    subject: row.subject,
    from: row.from_text,
    to: row.to_text,
    cc: row.cc_text,
    sentAt: iso(row.sent_at),
    attachments: num(row.attachment_count),
    path: row.display_path,
    held: row.secret_suspect === 1 || row.quarantine_reason !== null,
  })

  app.get('/api/v1/mail', async (request): Promise<v1.MailListResponse> => {
    const scope = await scopeOf(ctx, request)
    const query = parseInput(v1.MailQuery, request.query ?? {}, '조회 조건')
    const q = query.q?.trim() ?? ''
    const filtered = () => {
      const base = mails(scope)
      if (q === '') return base
      const like = `%${likeEscape(q)}%`
      return base.where((eb) => eb.or([eb('m.subject', 'like', like), eb('m.from_text', 'like', like), eb('m.to_text', 'like', like), eb('m.cc_text', 'like', like)]))
    }
    const total = num((await filtered().select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirst())?.n)
    const rows = await filtered().select(columns).orderBy('m.sent_at', 'desc').orderBy('i.id').limit(query.limit).offset(query.offset).execute()
    return checkOutput(v1.MailListResponse, { total, limit: query.limit, offset: query.offset, rows: rows.map(rowOf) })
  })

  app.get('/api/v1/mail/:id', async (request): Promise<v1.MailDetailResponse> => {
    const scope = await scopeOf(ctx, request)
    const { id } = parseInput(v1.MailParam, request.params, '자료 ID')
    const ws = scope.workspaceId
    const row = await mails(scope).select([...columns, 'm.message_id', 'm.in_reply_to']).where('i.id', '=', id as ItemId).executeTakeFirst()
    if (row === undefined) throw notFound(`메일을 찾지 못했습니다: ${id}`)

    const from = await db.selectFrom('archive_member').select('parent_item_id').where('workspace_id', '=', ws).where('item_id', '=', id as ItemId).executeTakeFirst()
    const parent = from === undefined ? undefined : await visibleItems(db, scope).select(['i.id', 'i.display_path']).where('i.id', '=', from.parent_item_id).executeTakeFirst()

    const attached = await visibleItems(db, scope)
      .innerJoin('archive_member as am', (join) => join.onRef('am.item_id', '=', 'i.id').onRef('am.workspace_id', '=', 'i.workspace_id'))
      .leftJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
      .select(['i.id', 'i.file_name', 'r.size_bytes', 'i.vanished_at'])
      .where('am.parent_item_id', '=', id as ItemId)
      .orderBy('am.inner_path')
      .limit(200)
      .execute()

    const link = (one: { id: string; subject: string; from_text: string; sent_at: unknown }) => ({ itemId: one.id, subject: one.subject, from: one.from_text, sentAt: iso(one.sent_at) })
    const linkColumns = ['i.id', 'm.subject', 'm.from_text', 'm.sent_at'] as const
    const replyTo = row.in_reply_to === null ? undefined : await mails(scope).select(linkColumns).where('m.message_id', '=', row.in_reply_to).where('i.id', '!=', id as ItemId).orderBy('m.sent_at').executeTakeFirst()
    const replies = row.message_id === null ? [] : await mails(scope).select(linkColumns).where('m.in_reply_to', '=', row.message_id).where('i.id', '!=', id as ItemId).orderBy('m.sent_at').limit(50).execute()

    return checkOutput(v1.MailDetailResponse, {
      mail: rowOf(row),
      mailbox: parent === undefined ? null : { itemId: parent.id, path: parent.display_path },
      attachments: attached.map((one) => ({ itemId: one.id, fileName: one.file_name, sizeBytes: num(one.size_bytes), vanished: one.vanished_at !== null })),
      replyTo: replyTo === undefined ? null : link(replyTo),
      replies: replies.map(link),
    })
  })
}
