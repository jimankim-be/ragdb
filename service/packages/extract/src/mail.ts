/**
 * 메일 읽기 — 내보내기 파일(.eml 한 통, .mbox 여러 통)을 풉니다. 라이브러리 없이 직접 읽습니다.
 *
 *   parseMail(bytes)        메일 한 통의 머리(제목·보낸이·받는이·참조·날짜·Message-ID)와 본문 글, 첨부 파일.
 *   mailToText(mail)        읽어 낸 글의 모양(머리 몇 줄 + 빈 줄 + 본문). 다른 부품이 머리를 다시 읽지 않도록 모양을 여기서 정합니다.
 *   MboxSplitter            mbox 를 조각조각 받아 메일 한 통씩 잘라 냅니다(큰 파일을 통째로 메모리에 올리지 않기 위해).
 *
 * 읽는 것
 *   - 머리: 접힌 줄 잇기, =?charset?B|Q?…?= 풀기(RFC 2047), filename*=UTF-8''… 풀기(RFC 2231).
 *   - 본문: multipart 를 따라 내려가 text/plain 을 고르고, 없으면 text/html 에서 글만 뽑습니다.
 *     base64 · quoted-printable 을 풀고, charset(utf-8 · euc-kr · ks_c_5601-1987 · iso-8859-1 …)으로 읽습니다.
 *   - 첨부: 이름이 있거나 첨부로 표시된 조각. 메일 안의 메일(message/rfc822)은 .eml 첨부로 냅니다.
 * 하지 않는 것: 주소를 따라가 받아 오기, 본문의 그림 내려받기, 서명(S/MIME · PGP) 확인, 답장에 딸린 인용문 걷어 내기.
 * 내용은 데이터입니다 — 실행하지 않습니다.
 */
import { decodeText } from './encoding.ts'
import { htmlToText } from './processors/html.ts'

export const MAIL_EXTENSIONS: ReadonlySet<string> = new Set(['eml'])
export const MAILBOX_EXTENSIONS: ReadonlySet<string> = new Set(['mbox'])

/** 조각을 따라 내려가는 깊이와 조각 수의 상한(일부러 깊게 만든 메일을 막습니다) */
const MAX_DEPTH = 8
const MAX_PARTS = 500
const HEADER_MAX = 2000

export interface MailAttachment {
  /** 파일 이름(경로 글자를 걷어 낸 것). 이름이 없던 조각은 '첨부-N.<확장자>' */
  fileName: string
  contentType: string
  bytes: Uint8Array
}

export interface ParsedMail {
  subject: string
  /** 적힌 그대로(이름 <주소>) */
  from: string
  to: string
  cc: string
  /** 보낸 때(UTC 밀리초). 읽지 못했으면 null */
  date: number | null
  messageId: string | null
  inReplyTo: string | null
  /** 본문 글 */
  body: string
  attachments: MailAttachment[]
  /** 상한 때문에 다 읽지 못했으면 true */
  truncated: boolean
}

type Headers = Map<string, string[]>

function latin1(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
}

function bytesOfLatin1(text: string): Uint8Array {
  const buffer = Buffer.from(text, 'latin1')
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
}

/** 글자 집합의 이름으로 바이트를 글로. 모르는 이름이거나 이름이 없으면 UTF-8 → CP949 순서로 읽어 봅니다 */
export function decodeCharset(bytes: Uint8Array, charset: string | null): string {
  const label = (charset ?? '').trim().toLowerCase().replace(/^"|"$/g, '')
  if (label !== '' && label !== 'us-ascii' && label !== 'ascii' && label !== 'unknown-8bit') {
    try {
      // cp949 는 WHATWG 이름이 아니라 euc-kr(windows-949 와 같은 표)로 읽습니다.
      return new TextDecoder(label === 'cp949' || label === 'ms949' || label === 'x-windows-949' ? 'euc-kr' : label).decode(bytes)
    } catch {
      // 모르는 이름이면 아래로
    }
  }
  return decodeText(bytes, { allowLossy: true })?.text ?? latin1(bytes)
}

function decodeQuotedPrintable(text: string, header: boolean): Uint8Array {
  const source = header ? text.replace(/_/g, ' ') : text.replace(/=\r?\n/g, '')
  const out = Buffer.alloc(source.length)
  let at = 0
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i)
    if (code === 61 /* = */ && i + 2 < source.length && /^[0-9A-Fa-f]{2}$/.test(source.slice(i + 1, i + 3))) {
      out[at] = Number.parseInt(source.slice(i + 1, i + 3), 16)
      i += 2
    } else {
      out[at] = code & 0xff
    }
    at += 1
  }
  return new Uint8Array(out.buffer, out.byteOffset, at)
}

function decodeBase64(text: string): Uint8Array {
  const buffer = Buffer.from(text.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64')
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
}

/** 머리 값의 =?charset?B|Q?…?= 를 풉니다. 이어진 조각 사이의 빈칸은 걷습니다 */
export function decodeHeaderValue(raw: string): string {
  // 표시가 없는 8비트 머리(옛 메일 프로그램): 바이트로 되돌려 UTF-8 → CP949 로 읽어 봅니다.
  // eslint-disable-next-line no-control-regex
  const base = /[\u0080-\u00ff]/.test(raw) ? decodeCharset(bytesOfLatin1(raw), null) : raw
  const joined = base.replace(/(\?=)\s+(=\?)/g, '$1$2')
  return joined
    .replace(/=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g, (_whole, charset: string, mode: string, body: string) => {
      const bytes = mode.toLowerCase() === 'b' ? decodeBase64(body) : decodeQuotedPrintable(body, true)
      return decodeCharset(bytes, charset.split('*')[0] ?? charset)
    })
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function splitHead(text: string): { head: string; body: string } {
  const match = /\r?\n\r?\n/.exec(text)
  if (match === null) return { head: text, body: '' }
  return { head: text.slice(0, match.index), body: text.slice(match.index + match[0].length) }
}

function parseHeaders(head: string): Headers {
  const headers: Headers = new Map()
  const lines = head.split(/\r?\n/)
  let current: { name: string; value: string } | null = null
  const push = (): void => {
    if (current === null) return
    const list = headers.get(current.name) ?? []
    list.push(current.value)
    headers.set(current.name, list)
  }
  for (const line of lines) {
    if (/^[ \t]/.test(line) && current !== null) {
      current.value += ` ${line.trim()}`
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    push()
    current = { name: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim() }
  }
  push()
  return headers
}

const first = (headers: Headers, name: string): string => headers.get(name)?.[0] ?? ''

/** 'text/plain; charset="utf-8"; name*=UTF-8''a.txt' → 값과 매개 변수(RFC 2231 의 * 와 이어 쓰기 포함) */
function parseParams(raw: string): { value: string; params: Map<string, string> } {
  const parts: string[] = []
  let piece = ''
  let quoted = false
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] as string
    if (ch === '"') quoted = !quoted
    if (ch === ';' && !quoted) {
      parts.push(piece)
      piece = ''
    } else piece += ch
  }
  parts.push(piece)
  const value = (parts.shift() ?? '').trim().toLowerCase()
  const plain = new Map<string, string>()
  const extended = new Map<string, Array<{ index: number; text: string; encoded: boolean }>>()
  for (const part of parts) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const key = part.slice(0, eq).trim().toLowerCase()
    let text = part.slice(eq + 1).trim()
    if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) text = text.slice(1, -1).replace(/\\(.)/g, '$1')
    const star = /^([^*]+)\*(?:(\d+)(\*)?)?$/.exec(key)
    if (star === null) {
      plain.set(key, text)
      continue
    }
    const name = star[1] as string
    const list = extended.get(name) ?? []
    list.push({ index: star[2] === undefined ? 0 : Number(star[2]), text, encoded: star[2] === undefined || star[3] === '*' })
    extended.set(name, list)
  }
  const params = new Map<string, string>()
  for (const [key, text] of plain) params.set(key, decodeHeaderValue(text))
  for (const [name, list] of extended) {
    list.sort((a, b) => a.index - b.index)
    let charset: string | null = null
    let bytes = ''
    for (const [order, one] of list.entries()) {
      let text = one.text
      if (one.encoded) {
        if (order === 0) {
          const marks = /^([^']*)'[^']*'(.*)$/.exec(text)
          if (marks !== null) {
            charset = marks[1] === '' ? null : (marks[1] as string)
            text = marks[2] as string
          }
        }
        text = text.replace(/%([0-9A-Fa-f]{2})/g, (_whole, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
      }
      bytes += text
    }
    params.set(name, decodeCharset(bytesOfLatin1(bytes), charset))
  }
  return { value, params }
}

function decodeTransfer(body: string, encoding: string): Uint8Array {
  const mode = encoding.trim().toLowerCase()
  if (mode === 'base64') return decodeBase64(body)
  if (mode === 'quoted-printable') return decodeQuotedPrintable(body, false)
  return bytesOfLatin1(body)
}

/** 첨부 이름에서 경로 글자와 제어 글자를 걷습니다(이름은 보여 주기만 하고 경로로 쓰지 않지만, 안의 경로 모양을 지킵니다) */
export function safeAttachmentName(raw: string, fallback: string): string {
  const base = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split(/[\\/]/)
    .pop()
  const cleaned = (base ?? '').replace(/[<>:"|?*]/g, '_').replace(/^\.+/, '').trim().slice(0, 150)
  return cleaned === '' ? fallback : cleaned
}

const EXT_BY_TYPE: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'text/plain': 'txt',
  'text/html': 'html',
  'text/csv': 'csv',
  'text/calendar': 'ics',
  'application/zip': 'zip',
  'message/rfc822': 'eml',
}

interface Walk {
  plain: string[]
  html: string[]
  attachments: MailAttachment[]
  parts: number
  truncated: boolean
}

function walk(headers: Headers, body: string, depth: number, out: Walk): void {
  out.parts += 1
  if (out.parts > MAX_PARTS || depth > MAX_DEPTH) {
    out.truncated = true
    return
  }
  const type = parseParams(first(headers, 'content-type') || 'text/plain')
  const disposition = parseParams(first(headers, 'content-disposition'))
  const encoding = first(headers, 'content-transfer-encoding')
  const givenName = disposition.params.get('filename') ?? type.params.get('name') ?? ''

  if (type.value.startsWith('multipart/')) {
    const boundary = type.params.get('boundary')
    if (boundary === undefined || boundary === '') return
    const pieces = body.split(new RegExp(`(?:^|\\r?\\n)--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(--)?[ \\t]*(?:\\r?\\n|$)`))
    // split 이 잡은 묶음(닫는 표시 '--')이 조각 사이에 끼어 나옵니다: [머리말, 표시, 조각, 표시, 조각, …, '--', 꼬리말]
    const alternative = type.value === 'multipart/alternative'
    const before = { plain: out.plain.length, html: out.html.length }
    for (let i = 1; i + 1 < pieces.length; i += 2) {
      if (pieces[i] === '--') break
      const piece = pieces[i + 1] ?? ''
      // 머리가 없는 조각(빈 줄로 시작)은 본문만 있는 text/plain 입니다.
      if (/^\r?\n/.test(piece)) walk(new Map(), piece.replace(/^\r?\n/, ''), depth + 1, out)
      else {
        const parsed = splitHead(piece)
        walk(parseHeaders(parsed.head), parsed.body, depth + 1, out)
      }
    }
    // alternative: 같은 글의 두 모양입니다. 글(plain)이 하나라도 나왔으면 이 묶음에서 나온 html 은 버립니다.
    if (alternative && out.plain.length > before.plain) out.html.length = before.html
    return
  }

  const isAttachment = disposition.value === 'attachment' || givenName !== ''
  if (type.value === 'message/rfc822') {
    const bytes = decodeTransfer(body, encoding)
    if (bytes.length > 0) out.attachments.push({ fileName: safeAttachmentName(givenName, `첨부-${out.attachments.length + 1}.eml`), contentType: type.value, bytes })
    return
  }
  if (!isAttachment && (type.value === 'text/plain' || type.value === 'text/html' || type.value === '')) {
    const text = decodeCharset(decodeTransfer(body, encoding), type.params.get('charset') ?? null)
    if (type.value === 'text/html') out.html.push(htmlToText(text))
    else out.plain.push(text)
    return
  }
  // 이름 없는 본문 속 그림 따위(cid 로 본문에 끼워 넣은 것)는 자료로 내지 않습니다.
  if (!isAttachment) return
  const bytes = decodeTransfer(body, encoding)
  if (bytes.length === 0) return
  const ext = EXT_BY_TYPE[type.value]
  out.attachments.push({ fileName: safeAttachmentName(givenName, `첨부-${out.attachments.length + 1}${ext === undefined ? '' : `.${ext}`}`), contentType: type.value || 'application/octet-stream', bytes })
}

function parseDate(raw: string): number | null {
  if (raw === '') return null
  const millis = Date.parse(raw.replace(/\([^)]*\)/g, '').trim())
  return Number.isFinite(millis) ? millis : null
}

function clip(text: string): string {
  return text.length > HEADER_MAX ? `${text.slice(0, HEADER_MAX)}…` : text
}

const angle = (text: string): string | null => {
  const found = /<([^<>\s]+)>/.exec(text)
  return found === null ? (text.trim() === '' ? null : text.trim().slice(0, 500)) : (found[1] as string).slice(0, 500)
}

/** 메일 한 통을 풉니다. 머리가 하나도 없는 글이어도 본문으로 읽습니다(실패하지 않습니다) */
export function parseMail(bytes: Uint8Array): ParsedMail {
  // mbox 에서 잘라 낸 조각에 'From ' 줄이 남아 있으면 걷습니다.
  const text = latin1(bytes).replace(/^\uFEFF/, '').replace(/^From [^\r\n]*\r?\n/, '')
  const { head, body } = splitHead(text)
  const headers = parseHeaders(head)
  const out: Walk = { plain: [], html: [], attachments: [], parts: 0, truncated: false }
  walk(headers, body, 0, out)
  const bodyText = (out.plain.length > 0 ? out.plain : out.html).map((part) => part.replace(/\r\n?/g, '\n').trim()).filter((part) => part !== '').join('\n\n')

  // 같은 이름의 첨부가 둘이면 뒤의 것에 번호를 붙입니다(안의 경로가 겹치지 않게).
  const seen = new Map<string, number>()
  for (const attachment of out.attachments) {
    const key = attachment.fileName.toLowerCase()
    const count = seen.get(key) ?? 0
    seen.set(key, count + 1)
    if (count > 0) {
      const dot = attachment.fileName.lastIndexOf('.')
      attachment.fileName = dot <= 0 ? `${attachment.fileName} (${count + 1})` : `${attachment.fileName.slice(0, dot)} (${count + 1})${attachment.fileName.slice(dot)}`
    }
  }
  return {
    subject: clip(decodeHeaderValue(first(headers, 'subject'))),
    from: clip(decodeHeaderValue(first(headers, 'from'))),
    to: clip(decodeHeaderValue((headers.get('to') ?? []).join(', '))),
    cc: clip(decodeHeaderValue((headers.get('cc') ?? []).join(', '))),
    date: parseDate(first(headers, 'date')),
    messageId: angle(first(headers, 'message-id')),
    inReplyTo: angle(first(headers, 'in-reply-to')),
    body: bodyText,
    attachments: out.attachments,
    truncated: out.truncated,
  }
}

export const MAIL_TEXT_LABEL = { subject: '제목: ', from: '보낸이: ', to: '받는이: ', cc: '참조: ', date: '날짜: ', attachments: '첨부: ' } as const

/** 날짜를 'YYYY-MM-DD HH:MM UTC' 로 */
export function mailDateText(millis: number): string {
  return `${new Date(millis).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** 읽어 낸 글의 모양: 머리 몇 줄, 빈 줄, 본문 */
export function mailToText(mail: ParsedMail): string {
  const lines = [`${MAIL_TEXT_LABEL.subject}${mail.subject === '' ? '(제목 없음)' : mail.subject}`]
  if (mail.from !== '') lines.push(`${MAIL_TEXT_LABEL.from}${mail.from}`)
  if (mail.to !== '') lines.push(`${MAIL_TEXT_LABEL.to}${mail.to}`)
  if (mail.cc !== '') lines.push(`${MAIL_TEXT_LABEL.cc}${mail.cc}`)
  if (mail.date !== null) lines.push(`${MAIL_TEXT_LABEL.date}${mailDateText(mail.date)}`)
  if (mail.attachments.length > 0) lines.push(`${MAIL_TEXT_LABEL.attachments}${mail.attachments.map((attachment) => attachment.fileName).join(', ')}`)
  return `${lines.join('\n')}\n\n${mail.body}`.trimEnd()
}

/**
 * mbox 자르개. 메일의 경계는 '빈 줄 다음(또는 파일 맨 앞)의 "From " 으로 시작하는 줄'입니다.
 * 본문에서 '>From ' 으로 감춰 둔 줄은 '>' 하나를 떼어 되돌립니다(mboxrd).
 *
 *     const splitter = new MboxSplitter()
 *     for await (const chunk of stream) for (const message of splitter.push(chunk)) …
 *     for (const message of splitter.end()) …
 */
export class MboxSplitter {
  private rest: Buffer = Buffer.alloc(0)
  private lines: Buffer[] = []
  private size = 0
  private started = false
  private blankBefore = true
  /** 메일 한 통의 크기 상한. 넘으면 그 메일은 앞부분만 냅니다 */
  private readonly maxMessageBytes: number

  constructor(options: { maxMessageBytes?: number } = {}) {
    this.maxMessageBytes = options.maxMessageBytes ?? 64 * 1024 * 1024
  }

  private flush(out: Uint8Array[]): void {
    if (this.started && this.size > 0) {
      const joined = Buffer.concat(this.lines)
      out.push(new Uint8Array(joined.buffer, joined.byteOffset, joined.byteLength))
    }
    this.lines = []
    this.size = 0
  }

  private line(line: Buffer, out: Uint8Array[]): void {
    const isFrom = line.length >= 5 && line[0] === 0x46 && line[1] === 0x72 && line[2] === 0x6f && line[3] === 0x6d && line[4] === 0x20
    if (isFrom && this.blankBefore) {
      this.flush(out)
      this.started = true
      this.blankBefore = false
      return
    }
    this.blankBefore = line.length === 0 || (line.length === 1 && line[0] === 0x0a) || (line.length === 2 && line[0] === 0x0d && line[1] === 0x0a)
    if (!this.started) {
      // 'From ' 줄 없이 시작하는 파일: 메일 한 통으로 봅니다.
      if (this.blankBefore && this.size === 0) return
      this.started = true
    }
    if (this.size >= this.maxMessageBytes) return
    let kept = line
    // '>From ' · '>>From ' → '>' 하나를 뗍니다.
    if (line[0] === 0x3e && /^>+From /.test(line.subarray(0, 64).toString('latin1'))) kept = line.subarray(1)
    this.lines.push(kept)
    this.size += kept.length
  }

  push(chunk: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = []
    const data = this.rest.length === 0 ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength) : Buffer.concat([this.rest, chunk])
    let from = 0
    for (;;) {
      const nl = data.indexOf(0x0a, from)
      if (nl < 0) break
      this.line(data.subarray(from, nl + 1), out)
      from = nl + 1
    }
    // 남은 조각은 복사해 둡니다(다음 조각이 같은 버퍼를 다시 쓸 수 있습니다).
    this.rest = Buffer.from(data.subarray(from))
    return out
  }

  end(): Uint8Array[] {
    const out: Uint8Array[] = []
    if (this.rest.length > 0) this.line(this.rest, out)
    this.rest = Buffer.alloc(0)
    this.flush(out)
    return out
  }
}

/** 통째로 든 mbox 를 메일들로(작은 파일·시험용). 큰 파일은 MboxSplitter 를 씁니다 */
export function splitMbox(bytes: Uint8Array, limit = Number.POSITIVE_INFINITY): Uint8Array[] {
  const splitter = new MboxSplitter()
  const out: Uint8Array[] = []
  for (const message of [...splitter.push(bytes), ...splitter.end()]) {
    if (out.length >= limit) break
    out.push(message)
  }
  return out
}

/** 머리만 읽습니다(본문과 첨부를 풀지 않음). mbox 에서 메일마다 이름을 지을 때 씁니다 */
export function parseMailHead(bytes: Uint8Array): { subject: string; date: number | null; messageId: string | null } {
  const text = latin1(bytes.subarray(0, 256 * 1024)).replace(/^From [^\r\n]*\r?\n/, '')
  const headers = parseHeaders(splitHead(text).head)
  return { subject: clip(decodeHeaderValue(first(headers, 'subject'))), date: parseDate(first(headers, 'date')), messageId: angle(first(headers, 'message-id')) }
}
