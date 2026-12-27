/**
 * 메일 내보내기 파일 받기 — 실제 장부와 실제 일꾼으로 한 번 돌려 봅니다(포트는 열지 않음).
 * 넣는 자료는 운영체제 임시 폴더에 코드로 만든 가상의 도서관 메일(.example 주소)입니다.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { v1 } from '@ragdb/contract'
import { createTempDir, createTempHome, type TempDir, type TempHome } from '@ragdb/testkit'
import { buildApp } from './app.ts'
import { assembleServices, type Services } from './main.ts'

let temp: TempHome
let docs: TempDir
let services: Services | null = null
let app: FastifyInstance | null = null

beforeEach(async () => {
  temp = await createTempHome('ragdb-mail-')
  docs = createTempDir('ragdb-mail-docs-')
})

afterEach(async () => {
  await app?.close()
  await services?.close()
  app = null
  services = null
  docs.cleanup()
  await temp.cleanup()
})

async function call<T>(method: 'GET' | 'POST', url: string, body: unknown, status = 200): Promise<T> {
  const response = await (app as FastifyInstance).inject({ method, url, ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, payload: JSON.stringify(body ?? {}) } : {}) })
  expect([url, response.statusCode, response.body.slice(0, 300)]).toEqual([url, status, response.body.slice(0, 300)])
  return response.json() as T
}

async function receive(sourceId: string): Promise<string> {
  const started = await call<v1.ReceiveSourceResponse>('POST', `/api/v1/sources/${sourceId}/receive`, {})
  for (const begun = Date.now(); ; ) {
    const status = await call<v1.StatusResponse>('GET', '/api/v1/status', undefined)
    if (status.batches.length === 0) return started.batchId
    if (Date.now() - begun > 60_000) throw new Error('묶음이 끝나지 않았습니다')
    await sleep(40)
  }
}

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')

function mail(input: { subject: string; from: string; to: string; date: string; id: string; replyTo?: string; body: string; attachment?: { name: string; text: string } }): string {
  const head = [`From: ${input.from}`, `To: ${input.to}`, `Subject: =?UTF-8?B?${b64(input.subject)}?=`, `Date: ${input.date}`, `Message-ID: <${input.id}>`, ...(input.replyTo === undefined ? [] : [`In-Reply-To: <${input.replyTo}>`]), 'MIME-Version: 1.0']
  if (input.attachment === undefined) return [...head, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(input.body), ''].join('\r\n')
  return [
    ...head,
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(input.body),
    '--b1',
    `Content-Type: text/plain; name="${input.attachment.name}"`,
    `Content-Disposition: attachment; filename="${input.attachment.name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    b64(input.attachment.text),
    '--b1--',
    '',
  ].join('\r\n')
}

describe('메일 내보내기 파일', () => {
  it('.eml 한 통과 .mbox 의 메일이 자료가 되고, 머리가 목록에 보이고, 본문과 첨부를 낱말로 찾습니다. 다시 받아도 늘지 않습니다', async () => {
    writeFileSync(
      join(docs.path, '휴관 안내.eml'),
      mail({ subject: '설 연휴 휴관 안내', from: 'desk@library.example', to: 'all@library.example', date: 'Tue, 10 Feb 2026 09:00:00 +0900', id: 'a1@library.example', body: '설 연휴 동안 무인반납함만 운영합니다.', attachment: { name: 'holiday-hours.txt', text: '연휴 운영 시간표: 서고는 닫습니다.' } }),
    )
    const first = mail({ subject: '연체료 문의', from: 'member@reader.example', to: 'desk@library.example', date: 'Mon, 02 Mar 2026 09:15:00 +0900', id: 'q1@reader.example', body: '연체료 감면 신청은 어디서 하나요?' })
    const second = mail({ subject: 'Re: 연체료 문의', from: 'desk@library.example', to: 'member@reader.example', date: 'Mon, 02 Mar 2026 10:00:00 +0900', id: 'r1@library.example', replyTo: 'q1@reader.example', body: '안내 데스크에서 감면 신청서를 내시면 됩니다.' })
    writeFileSync(join(docs.path, '문의함.mbox'), `From member@reader.example Mon Mar  2 09:15:00 2026\r\n${first}\r\nFrom desk@library.example Mon Mar  2 10:00:00 2026\r\n${second}`)

    services = await assembleServices({ env: temp.env, init: true })
    app = await buildApp(services)
    const source = await call<v1.CreateSourceResponse>('POST', '/api/v1/sources', { path: docs.path })
    await receive(source.sourceId)

    const list = await call<v1.MailListResponse>('GET', '/api/v1/mail', undefined)
    expect(list.total).toBe(3)
    expect(list.rows.map((row) => `${row.subject} | ${row.from} | ${row.sentAt} | ${row.attachments}`)).toEqual([
      'Re: 연체료 문의 | desk@library.example | 2026-03-02T01:00:00.000Z | 0',
      '연체료 문의 | member@reader.example | 2026-03-02T00:15:00.000Z | 0',
      '설 연휴 휴관 안내 | desk@library.example | 2026-02-10T00:00:00.000Z | 1',
    ])
    expect((list.rows[0] as v1.MailRow).path).toMatch(/^문의함\.mbox!\/메일\/2026-03\/Re_ 연체료 문의 \[[0-9a-f]{8}\]\.eml$/)

    // 메일 하나: 첨부로 받은 자료, 답장으로 이어진 메일, 꺼낸 메일함
    const holiday = await call<v1.MailDetailResponse>('GET', `/api/v1/mail/${(list.rows[2] as v1.MailRow).itemId}`, undefined)
    expect(holiday.attachments.map((one) => one.fileName)).toEqual(['holiday-hours.txt'])
    expect(holiday.mailbox).toBeNull()
    const reply = await call<v1.MailDetailResponse>('GET', `/api/v1/mail/${(list.rows[0] as v1.MailRow).itemId}`, undefined)
    expect(reply.replyTo?.subject).toBe('연체료 문의')
    expect(reply.mailbox?.path).toBe('문의함.mbox')
    const question = await call<v1.MailDetailResponse>('GET', `/api/v1/mail/${(list.rows[1] as v1.MailRow).itemId}`, undefined)
    expect(question.replies.map((one) => one.subject)).toEqual(['Re: 연체료 문의'])

    // 본문과 첨부를 낱말로 찾습니다. 제목으로 메일 목록을 거릅니다.
    const hit = async (q: string): Promise<string[]> => (await call<v1.SearchResponse>('GET', `/api/v1/search?q=${encodeURIComponent(q)}`, undefined)).rows.map((row) => row.path)
    expect(await hit('감면 신청서')).toEqual([(list.rows[0] as v1.MailRow).path])
    expect(await hit('서고는 닫습니다')).toEqual(['휴관 안내.eml!/첨부/holiday-hours.txt'])
    expect(await hit('무인반납함만')).toEqual(['휴관 안내.eml'])
    expect((await call<v1.MailListResponse>('GET', `/api/v1/mail?q=${encodeURIComponent('휴관')}`, undefined)).rows.map((row) => row.subject)).toEqual(['설 연휴 휴관 안내'])

    // 다시 받아도 메일과 자료가 늘지 않습니다.
    const before = (await services.store.db.selectFrom('item').select('id').execute()).length
    await receive(source.sourceId)
    expect((await services.store.db.selectFrom('item').select('id').execute()).length).toBe(before)
    expect((await call<v1.MailListResponse>('GET', '/api/v1/mail', undefined)).total).toBe(3)
    await call('GET', '/api/v1/mail/itm_nothing', undefined, 404)
  }, 120_000)
})
