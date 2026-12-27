/** 메일 읽기 — 가상의 도서관 메일(.example 주소)로 머리 풀기, 본문 고르기, 첨부, mbox 자르기를 봅니다 */
import { describe, expect, it } from 'vitest'
import { decodeHeaderValue, mailToText, MboxSplitter, parseMail, parseMailHead, splitMbox } from './mail.ts'

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')
const bytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'latin1'))

function sampleMail(): string {
  return [
    'From: =?UTF-8?B?' + b64('김사서') + '?= <kim@library.example>',
    'To: loans@library.example, =?UTF-8?Q?=EB=B0=95?= <park@library.example>',
    'Cc: desk@library.example',
    'Subject: =?UTF-8?B?' + b64('연체료 규정 ') + '?=',
    ' =?UTF-8?B?' + b64('개정 안내') + '?=',
    'Date: Mon, 02 Mar 2026 09:15:00 +0900',
    'Message-ID: <m1@library.example>',
    'In-Reply-To: <m0@library.example>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="outer"',
    '',
    '머리말은 버립니다',
    '--outer',
    'Content-Type: multipart/alternative; boundary="inner"',
    '',
    '--inner',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64('연체료는 하루 100원입니다.\n무인반납함은 24시간 엽니다.'),
    '--inner',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>HTML 쪽 글</p>',
    '--inner--',
    '--outer',
    "Content-Type: application/pdf; name*=UTF-8''%EA%B7%9C%EC%A0%95.pdf",
    'Content-Disposition: attachment',
    'Content-Transfer-Encoding: base64',
    '',
    b64('%PDF-1.4 가짜 내용'),
    '--outer',
    'Content-Type: text/plain; charset="euc-kr"',
    'Content-Disposition: attachment; filename="..\\..\\memo.txt"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '=B5=B5=BC=AD=B0=FC',
    '--outer--',
    '꼬리말',
  ].join('\r\n')
}

describe('parseMail', () => {
  it('머리의 인코딩을 풀고, 글 본문을 고르고, 첨부를 이름과 함께 꺼냅니다', () => {
    const mail = parseMail(new Uint8Array(Buffer.from(sampleMail(), 'utf8')))
    expect(mail.subject).toBe('연체료 규정 개정 안내')
    expect(mail.from).toBe('김사서 <kim@library.example>')
    expect(mail.to).toBe('loans@library.example, 박 <park@library.example>')
    expect(mail.cc).toBe('desk@library.example')
    expect(mail.date).toBe(Date.parse('2026-03-02T00:15:00Z'))
    expect(mail.messageId).toBe('m1@library.example')
    expect(mail.inReplyTo).toBe('m0@library.example')
    expect(mail.body).toBe('연체료는 하루 100원입니다.\n무인반납함은 24시간 엽니다.')
    expect(mail.attachments.map((one) => one.fileName)).toEqual(['규정.pdf', 'memo.txt'])
    expect(Buffer.from((mail.attachments[1] as { bytes: Uint8Array }).bytes).toString('hex')).toBe('b5b5bcadb0fc')
    const text = mailToText(mail)
    expect(text.split('\n').slice(0, 6)).toEqual(['제목: 연체료 규정 개정 안내', '보낸이: 김사서 <kim@library.example>', '받는이: loans@library.example, 박 <park@library.example>', '참조: desk@library.example', '날짜: 2026-03-02 00:15 UTC', '첨부: 규정.pdf, memo.txt'])
    expect(text).toContain('무인반납함')
  })

  it('HTML 만 있는 메일은 글만 뽑고, 빈 줄이 없는 글은 본문 없이 읽습니다(실패하지 않음)', () => {
    const html = parseMail(bytes('Subject: hi\r\nContent-Type: text/html\r\n\r\n<html><body><p>first</p><script>x()</script><p>second</p></body></html>'))
    expect(html.body).toBe('first\n\nsecond')
    expect(parseMail(bytes('just text')).body).toBe('')
    expect(decodeHeaderValue('=?euc-kr?B?tbW8rbD8?=')).toBe('도서관')
  })
})

describe('mbox', () => {
  const box = ['From a@library.example Mon Mar  2 09:15:00 2026', 'Subject: one', 'Message-ID: <1@library.example>', '', 'first body', '>From the desk', '', 'From b@library.example Mon Mar  2 10:00:00 2026', 'Subject: two', '', 'second body', ''].join('\n')

  it('빈 줄 다음의 From 줄에서 자르고, 감춘 줄(>From)을 되돌립니다', () => {
    const parts = splitMbox(bytes(box))
    expect(parts).toHaveLength(2)
    expect(Buffer.from(parts[0] as Uint8Array).toString()).toBe('Subject: one\nMessage-ID: <1@library.example>\n\nfirst body\nFrom the desk\n\n')
    expect(parseMailHead(parts[0] as Uint8Array)).toEqual({ subject: 'one', date: null, messageId: '1@library.example' })
    expect(parseMail(parts[1] as Uint8Array).body).toBe('second body')
  })

  it('조각조각 넣어도 같은 결과가 나옵니다', () => {
    const splitter = new MboxSplitter()
    const out: Uint8Array[] = []
    const raw = bytes(box)
    for (let at = 0; at < raw.length; at += 7) out.push(...splitter.push(raw.subarray(at, at + 7)))
    out.push(...splitter.end())
    expect(out.map((one) => Buffer.from(one).toString())).toEqual(splitMbox(raw).map((one) => Buffer.from(one).toString()))
  })
})
