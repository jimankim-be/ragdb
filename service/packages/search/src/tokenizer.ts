/**
 * 토큰화 — 색인에 넣는 글과 질의를 같은 규칙으로 자릅니다.
 *
 * 부르는 쪽이 먼저 NFC 로 정규화합니다(toIndexStream 과 질의 변환이 합니다). 여기서 돌려주는 위치는 넘겨받은 글의 UTF-16 위치입니다.
 *
 * 글자의 갈래
 *   한글·한자·가나   2글자씩 겹쳐 자릅니다.
 *   낱말 글자        그 밖의 글자·숫자·결합 부호와 밑줄(_). 식별자로 보고 풉니다.
 *   나머지           가르는 글자(공백, 문장 부호, 점, 빗금 …). 토큰이 되지 않습니다.
 *
 * 한글 덩어리 '연체료정책'  →  연체 · 체료 · 료정 · 정책 · 책(꼬리)
 *   - 덩어리가 한 글자면 그 글자 하나가 토큰입니다('책').
 *   - 두 글자 이상이면 겹친 2글자 조각들 뒤에 마지막 글자 하나를 '꼬리'로 더 넣습니다.
 *     꼬리가 있어서 한 글자 질의('책')를 앞부분 일치('책'으로 시작하는 토큰)로 바꾸면 덩어리 어디에 있든 찾습니다.
 *
 * 식별자 덩어리 'LoanCancelService'  →  loan · cancel · service · loancancelservice(원래 모양)
 *                'late_fee_rule'      →  late · fee · rule · late_fee_rule(원래 모양)
 *   - 밑줄에서 가르고, 대소문자가 바뀌는 자리에서 가릅니다(loanCancel → loan|Cancel, HTMLParser → HTML|Parser).
 *     글자와 숫자 사이는 가르지 않습니다(sha256, utf8).
 *   - 조각이 둘 이상이면 원래 모양(소문자, 앞뒤 밑줄은 뗌)을 조각들 뒤에 한 번 더 넣습니다.
 *   - 점과 빗금은 가르는 글자라서 'src/loan/late_fee_rule.ts' 는 덩어리 넷이 차례로 놓입니다(구 검색으로 이어서 찾습니다).
 *   - 모든 토큰은 소문자입니다.
 */

export type TokenKind =
  /** 한글 2글자 조각 */
  | 'bigram'
  /** 한 글자짜리 한글 덩어리 */
  | 'single'
  /** 두 글자 이상인 한글 덩어리의 마지막 글자 */
  | 'tail'
  /** 식별자의 조각(조각이 하나뿐이면 낱말 그대로) */
  | 'part'
  /** 조각이 둘 이상인 식별자의 원래 모양 */
  | 'whole'

export interface Token {
  /** 색인에 넣는 글자열(소문자) */
  term: string
  /** 넘겨받은 글에서의 자리 [start, end) */
  start: number
  end: number
  kind: TokenKind
  /** 몇 번째 덩어리에서 나왔나(0부터) */
  run: number
}

/** 토큰화 규칙의 판. 규칙을 바꾸면 올립니다(색인을 다시 만들어야 함을 알리는 설정 해시에 들어갑니다) */
export const TOKENIZER_VERSION = 1
/** 이보다 긴 토큰은 앞부분만 씁니다(sha256 16진수 64자가 그대로 들어가는 길이) */
export const MAX_TERM_LENGTH = 64

const SEP = 0
const WORD = 1
const CJK = 2
type CharClass = typeof SEP | typeof WORD | typeof CJK

const ASCII_CLASS: readonly CharClass[] = Array.from({ length: 128 }, (_, code) =>
  (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 ? WORD : SEP,
)
const LETTER = /^[\p{L}\p{N}\p{M}]$/u
/** 2글자 조각으로 자르는 글자: 한글, 한자, 가나(장음 부호 포함) */
const CJK_LETTER = /^[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc]$/u
const classCache = new Map<number, CharClass>()

function classOf(codePoint: number): CharClass {
  if (codePoint < 128) return ASCII_CLASS[codePoint] as CharClass
  // 한글 음절은 가장 흔하므로 먼저 봅니다.
  if (codePoint >= 0xac00 && codePoint <= 0xd7a3) return CJK
  let known = classCache.get(codePoint)
  if (known === undefined) {
    const char = String.fromCodePoint(codePoint)
    known = !LETTER.test(char) ? SEP : CJK_LETTER.test(char) ? CJK : WORD
    classCache.set(codePoint, known)
  }
  return known
}

function isUpper(char: string): boolean {
  const code = char.charCodeAt(0)
  if (code < 128) return code >= 65 && code <= 90
  return char !== char.toLowerCase()
}

function isLower(char: string): boolean {
  const code = char.charCodeAt(0)
  if (code < 128) return code >= 97 && code <= 122
  return char !== char.toUpperCase()
}

function isAsciiDigit(char: string): boolean {
  const code = char.charCodeAt(0)
  return code >= 48 && code <= 57
}

/** 긴 토큰을 자릅니다(대리 쌍의 가운데를 끊지 않습니다) */
function clip(term: string): string {
  if (term.length <= MAX_TERM_LENGTH) return term
  const last = term.charCodeAt(MAX_TERM_LENGTH - 1)
  return term.slice(0, last >= 0xd800 && last <= 0xdbff ? MAX_TERM_LENGTH - 1 : MAX_TERM_LENGTH)
}

type Emit = (token: Token) => boolean | void

/** 한글 덩어리 하나. starts 는 글자마다의 시작 자리, end 는 덩어리의 끝 */
function emitCjkRun(text: string, starts: readonly number[], end: number, run: number, emit: Emit): boolean {
  const count = starts.length
  if (count === 1) return emit({ term: text.slice(starts[0], end), start: starts[0] as number, end, kind: 'single', run }) !== false
  for (let at = 0; at + 1 < count; at += 1) {
    const start = starts[at] as number
    const stop = at + 2 < count ? (starts[at + 2] as number) : end
    if (emit({ term: text.slice(start, stop), start, end: stop, kind: 'bigram', run }) === false) return false
  }
  const tailStart = starts[count - 1] as number
  return emit({ term: text.slice(tailStart, end), start: tailStart, end, kind: 'tail', run }) !== false
}

/** 식별자 덩어리 하나: 밑줄과 대소문자 경계에서 가른 조각들, 그리고 조각이 둘 이상이면 원래 모양 */
function emitWordRun(text: string, runStart: number, runEnd: number, run: number, emit: Emit): boolean {
  let parts = 0
  let first = -1
  let last = -1
  let partStart = -1
  const flush = (end: number): boolean => {
    if (partStart === -1) return true
    const start = partStart
    partStart = -1
    if (first === -1) first = start
    last = end
    parts += 1
    return emit({ term: clip(text.slice(start, end).toLowerCase()), start, end, kind: 'part', run }) !== false
  }
  for (let at = runStart; at < runEnd; at += 1) {
    const char = text[at] as string
    if (char === '_') {
      if (!flush(at)) return false
      continue
    }
    if (partStart === -1) {
      partStart = at
      continue
    }
    if (isUpper(char)) {
      const before = text[at - 1] as string
      const after = at + 1 < runEnd ? (text[at + 1] as string) : ''
      // loanCancel → loan|Cancel, sha256Hex → sha256|Hex, HTMLParser → HTML|Parser
      if (isLower(before) || isAsciiDigit(before) || (isUpper(before) && after !== '' && isLower(after))) {
        if (!flush(at)) return false
        partStart = at
      }
    }
  }
  if (!flush(runEnd)) return false
  if (parts < 2) return true
  return emit({ term: clip(text.slice(first, last).toLowerCase()), start: first, end: last, kind: 'whole', run }) !== false
}

/**
 * 글을 훑어 토큰을 차례로 넘깁니다. emit 이 false 를 돌려주면 거기서 멈춥니다.
 * 글은 이미 NFC 여야 합니다.
 */
export function scanTokens(text: string, emit: Emit): void {
  const length = text.length
  let at = 0
  let run = 0
  while (at < length) {
    const codePoint = text.codePointAt(at) as number
    const kind = classOf(codePoint)
    if (kind === SEP) {
      at += codePoint > 0xffff ? 2 : 1
      continue
    }
    const runStart = at
    if (kind === CJK) {
      const starts: number[] = []
      while (at < length) {
        const next = text.codePointAt(at) as number
        if (classOf(next) !== CJK) break
        starts.push(at)
        at += next > 0xffff ? 2 : 1
      }
      if (!emitCjkRun(text, starts, at, run, emit)) return
    } else {
      while (at < length) {
        const next = text.codePointAt(at) as number
        if (classOf(next) !== WORD) break
        at += next > 0xffff ? 2 : 1
      }
      if (!emitWordRun(text, runStart, at, run, emit)) return
    }
    run += 1
  }
}

/** 글의 토큰을 모두 모읍니다(짧은 글과 시험용) */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  scanTokens(text, (token) => {
    tokens.push(token)
  })
  return tokens
}

/** 색인과 질의에 들어가기 전의 정규화 */
export function normalizeText(text: string): string {
  return text.normalize('NFC')
}

/**
 * 색인에 넣을 토큰 열 — 토큰을 빈칸 하나로 이은 글. FTS5 의 ascii 토큰화기가 빈칸에서만 다시 가릅니다
 * (토큰은 [a-z0-9_] 와 ASCII 가 아닌 글자로만 이루어져 있어 더 쪼개지지 않습니다).
 */
export function toIndexStream(text: string): { stream: string; tokens: number } {
  const terms: string[] = []
  scanTokens(normalizeText(text), (token) => {
    terms.push(token.term)
  })
  return { stream: terms.join(' '), tokens: terms.length }
}
