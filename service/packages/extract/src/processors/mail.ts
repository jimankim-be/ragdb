/**
 * 메일 처리기 — 내보내기 파일을 글로 읽습니다(읽은 방법 mail). 푸는 일은 ../mail.ts 가 합니다.
 *
 *   mail      .eml 한 통: 머리(제목·보낸이·받는이·참조·날짜·첨부 이름) 몇 줄과 본문.
 *   mailbox   .mbox: '메일함'이라는 표지와 든 메일의 목록(날짜 · 보낸이 · 제목). 메일 하나하나는 서버의 메일 걸음
 *             (apps/server/src/mail-step.ts)이 자료로 꺼내므로, 여기서는 본문을 옮기지 않습니다.
 * 첨부 파일을 자료로 받는 일도 메일 걸음이 합니다.
 */
import { mailDateText, mailToText, parseMail, splitMbox } from '../mail.ts'
import type { ExtractProcessor } from './types.ts'

/** 메일함의 목록에 적는 줄 수의 상한 */
const MAILBOX_LIST_MAX = 2000

export const mailProcessor: ExtractProcessor = {
  info: { name: 'mail', version: '1', formats: ['mail'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxEntryBytes,
  config: () => ({ body: 'plain-first', quotes: 'kept' }),
  async read(input) {
    const mail = parseMail(input.bytes)
    return { text: mailToText(mail), method: 'mail', pages: null, ...(mail.truncated ? { truncated: true } : {}) }
  },
}

export const mailboxProcessor: ExtractProcessor = {
  info: { name: 'mailbox', version: '1', formats: ['mailbox'], grade: 'none' },
  maxBytes: (limits) => limits.zipMaxFileBytes,
  config: () => ({ listMax: MAILBOX_LIST_MAX }),
  async read(input) {
    const messages = splitMbox(input.bytes)
    const lines = ['메일함', `메일 ${messages.length}통`, '']
    for (const [index, bytes] of messages.slice(0, MAILBOX_LIST_MAX).entries()) {
      const mail = parseMail(bytes)
      lines.push(`${index + 1}. ${mail.date === null ? '날짜 없음' : mailDateText(mail.date)} · ${mail.from === '' ? '보낸이 없음' : mail.from} · ${mail.subject === '' ? '(제목 없음)' : mail.subject}`)
    }
    const truncated = messages.length > MAILBOX_LIST_MAX
    if (truncated) lines.push(`… 그 밖에 ${messages.length - MAILBOX_LIST_MAX}통`)
    return { text: lines.join('\n'), method: 'mail', pages: null, ...(truncated ? { truncated: true } : {}) }
  },
}
