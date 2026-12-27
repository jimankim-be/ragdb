/**
 * /api/v1/mail — 받은 메일(내보내기 파일 .eml · .mbox 에서 꺼낸 것). 메일 한 통이 자료 하나입니다.
 *
 *   GET /api/v1/mail            메일 목록(새것부터). q 는 제목·보낸이·받는이에 든 글자
 *   GET /api/v1/mail/:id        메일 하나의 머리, 첨부로 받은 자료, 이 메일이 답한 메일과 이 메일에 답한 메일
 *
 * 주소는 메일에 적힌 그대로 냅니다. 본문은 다른 자료와 같은 길(자료 상세 · 찾기)로 보며, 격리 규칙도 같습니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const isoTime = z.string()

export const MailQuery = z
  .object({
    q: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()

export const MailRow = z.object({
  itemId: z.string(),
  subject: z.string(),
  from: z.string(),
  to: z.string(),
  cc: z.string(),
  /** 보낸 때. 날짜를 읽지 못했으면 null */
  sentAt: isoTime.nullable(),
  attachments: count,
  /** 자료의 경로(메일함에서 꺼낸 것은 '<메일함>!/메일/…') */
  path: z.string(),
  /** 본문이 격리돼 가려져 있으면 true */
  held: z.boolean(),
})
export type MailRow = z.infer<typeof MailRow>

export const MailListResponse = z.object({ total: count, limit: count, offset: count, rows: z.array(MailRow) })
export type MailListResponse = z.infer<typeof MailListResponse>

export const MailParam = z.object({ id: z.string().regex(/^itm_[0-9a-z_]+$/, 'itm_ 로 시작하는 ID 여야 합니다') }).strict()

const MailLink = z.object({ itemId: z.string(), subject: z.string(), from: z.string(), sentAt: isoTime.nullable() })

export const MailDetailResponse = z.object({
  mail: MailRow,
  /** 이 메일을 꺼낸 메일함 자료. 낱개 .eml 이면 null */
  mailbox: z.object({ itemId: z.string(), path: z.string() }).nullable(),
  /** 첨부로 받은 자료 */
  attachments: z.array(z.object({ itemId: z.string(), fileName: z.string(), sizeBytes: count, vanished: z.boolean() })),
  /** 이 메일이 답한 메일(받은 것 가운데 있으면) */
  replyTo: MailLink.nullable(),
  /** 이 메일에 답한 메일들 */
  replies: z.array(MailLink),
})
export type MailDetailResponse = z.infer<typeof MailDetailResponse>
