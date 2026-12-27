/**
 * HTML 처리기 — 꼬리표를 걷어 내고 글만 남깁니다. 화면에 보이지 않는 것(script · style · head 의 나머지 · 주석)은 버립니다.
 *
 *   - <title> 은 첫 줄에 적습니다.
 *   - 덩어리 꼬리표(p · div · li · tr · h1~h6 · br …)는 줄을 바꾸고, 표의 칸은 탭으로 띄웁니다.
 *   - 글자 표기(&amp; · &#44032; · &#xAC00; 와 자주 쓰는 이름)는 글자로 바꿉니다.
 *   - 링크의 주소와 그림은 남기지 않습니다(그림의 alt 만 글로 남깁니다).
 * 내용은 데이터입니다. 실행하지 않고, 주소를 따라가지 않습니다.
 */
import { decodeText } from '../encoding.ts'
import type { ExtractProcessor } from './types.ts'

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', bull: '•', times: '×', deg: '°',
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,10});/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ''
      return String.fromCodePoint(code)
    }
    return NAMED[body] ?? NAMED[body.toLowerCase()] ?? whole
  })
}

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'tr', 'table', 'thead', 'tbody', 'tfoot',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'form', 'fieldset', 'figure', 'figcaption', 'address', 'hr', 'br', 'caption', 'details', 'summary', 'option',
])

const LINE_TAGS = new Set(['li', 'tr', 'dt', 'dd', 'option'])

/** HTML 글에서 보이는 글만 뽑습니다 */
export function htmlToText(html: string): string {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)
  const title = titleMatch === null ? '' : decodeEntities((titleMatch[1] as string).replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

  let body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ')
    .replace(/<![a-zA-Z][^>]*>/g, ' ')
    .replace(/<\?[\s\S]*?\?>/g, ' ')
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    // 닫히지 않은 script · style 은 끝까지 버립니다.
    .replace(/<(script|style)\b[\s\S]*$/i, ' ')

  body = body.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)\b([^<>]*)>/g, (_whole, slash: string, name: string, attrs: string) => {
    const tag = name.toLowerCase()
    if (tag === 'img') {
      const alt = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
      const text = (alt?.[1] ?? alt?.[2] ?? '').trim()
      return text === '' ? ' ' : ` [그림: ${text}] `
    }
    // 줄 안에서 이어지는 것(목록의 줄, 표의 행·칸)은 여는 꼬리표에서만 끊습니다 — 닫는 꼬리표까지 끊으면 빈 줄이 끼어듭니다.
    if (tag === 'td' || tag === 'th') return slash === '/' ? '' : '\t'
    if (LINE_TAGS.has(tag)) return slash === '/' ? '' : '\n'
    return BLOCK_TAGS.has(tag) ? '\n' : ''
  })
  // 꼬리표가 아닌 채 남은 '<' 는 글자로 둡니다.
  const text = decodeEntities(body)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \f\v\u00a0]+/g, ' ').replace(/ ?\t[ \t]*/g, '\t').replace(/^\t+|\t+$/g, '').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (title === '') return text
  return text.startsWith(title) ? text : `${title}\n\n${text}`.trim()
}

export const htmlProcessor: ExtractProcessor = {
  info: { name: 'html', version: '1', formats: ['html'], grade: 'none' },
  maxBytes: (limits) => limits.textMaxBytes,
  config: (limits) => ({ textMaxBytes: limits.textMaxBytes }),
  async read(input) {
    const decoded = decodeText(input.bytes, { allowLossy: true })
    if (decoded === null) return { text: '', method: 'metadata-only', pages: null, metadataOnly: true }
    return { text: htmlToText(decoded.text), method: 'text', pages: null, lossy: decoded.lossy, encoding: decoded.encoding }
  },
}
