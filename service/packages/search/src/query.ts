/**
 * 질의 변환 — 사람이 친 질의를 색인과 같은 토큰화로 잘라 FTS5 의 MATCH 문으로 바꿉니다.
 *
 * 질의의 문법
 *   대출 반납            빈칸으로 나눈 낱말은 모두 들어 있어야 합니다(AND).
 *   "연체료 정책"         큰따옴표 안은 이어진 구로 찾습니다.
 *   late_fee_rule.ts     빈칸 없이 붙은 한 덩이도 구 하나입니다(late · fee · rule · … · ts 가 이어진 자리).
 *   loan*                끝의 * 는 마지막 토큰의 앞부분 일치입니다.
 *
 * 색인의 토큰 열과 달라지는 곳은 구의 **마지막 덩어리**뿐입니다:
 *   - 한글 덩어리의 '꼬리'를 넣지 않습니다. 그래야 '반납' 이 '반납을' 안에서 맞습니다(색인: 반납 · 납을 · 을).
 *   - 한 글자 한글('책')은 앞부분 일치로 찾습니다('책', '책을', '서책' 의 꼬리 '책').
 *   - 식별자의 '원래 모양'을 넣지 않습니다. 그래야 'LoanCancel' 이 'LoanCancelService' 안에서 맞습니다.
 *     대신 질의가 식별자 하나뿐이면 붙여 쓴 모양('loancancelservice')도 함께 찾습니다(둘 중 하나).
 * 가운데 덩어리는 색인과 똑같이 자르므로 구의 자리가 그대로 맞습니다.
 */
import { normalizeText, tokenize, type Token } from './tokenizer.ts'

export interface QueryPhrase {
  /** 이어져 있어야 하는 토큰들 */
  terms: string[]
  /** 마지막 토큰을 앞부분 일치로 찾습니다 */
  prefix: boolean
  /** 한 글자 한글 질의: 맞은 토큰에서 그 한 글자만 맞은 자리로 칩니다 */
  headOnly: boolean
}

export interface QueryTerm {
  /** 이 가운데 하나가 맞으면 됩니다 */
  alternatives: QueryPhrase[]
}

export interface ParsedQuery {
  /** 모두 맞아야 합니다 */
  terms: QueryTerm[]
  /** FTS5 MATCH 에 넣을 글. 찾을 토큰이 하나도 없으면 null */
  match: string | null
}

/** 질의 하나에서 쓰는 낱말(구)의 수와 구 하나의 토큰 수 상한 */
export const MAX_QUERY_TERMS = 16
export const MAX_PHRASE_TOKENS = 48

export const PIECE = /"([^"]*)"(\*?)|(\S+)/g
/** 큰따옴표로 치는 글자들(둥근 따옴표, 전각) */
export const QUOTE_LIKE = /[\u201c\u201d\u201e\uff02]/g

export function buildTerm(raw: string, explicitPrefix: boolean): QueryTerm | null {
  const tokens = tokenize(raw)
  if (tokens.length === 0) return null
  const lastRun = (tokens[tokens.length - 1] as Token).run
  const kept = tokens.filter((token) => !(token.run === lastRun && (token.kind === 'tail' || token.kind === 'whole')))
  const last = kept[kept.length - 1] as Token
  const single = last.kind === 'single'
  const clipped = kept.length > MAX_PHRASE_TOKENS
  const main: QueryPhrase = {
    terms: (clipped ? kept.slice(0, MAX_PHRASE_TOKENS) : kept).map((token) => token.term),
    prefix: !clipped && (explicitPrefix || single),
    headOnly: !clipped && single && !explicitPrefix,
  }
  const alternatives = [main]
  // 질의가 식별자 하나뿐이면 붙여 쓴 모양도 찾습니다(글에는 'loancancelservice' 로만 적힌 경우).
  const whole = tokens.find((token) => token.run === lastRun && token.kind === 'whole')
  if (whole !== undefined && !whole.term.includes('_') && kept.every((token) => token.run === lastRun)) {
    alternatives.push({ terms: [whole.term], prefix: explicitPrefix, headOnly: false })
  }
  return { alternatives }
}

/** 토큰에는 큰따옴표가 들어가지 않으므로 그대로 구로 감쌉니다 */
function phraseToMatch(phrase: QueryPhrase): string {
  return `"${phrase.terms.join(' ')}"${phrase.prefix ? ' *' : ''}`
}

export function termToMatch(term: QueryTerm): string {
  const parts = term.alternatives.map(phraseToMatch)
  return parts.length === 1 ? (parts[0] as string) : `(${parts.join(' OR ')})`
}

export function parseQuery(q: string): ParsedQuery {
  const normalized = normalizeText(q).replace(QUOTE_LIKE, '"')
  const terms: QueryTerm[] = []
  const seen = new Set<string>()
  for (const piece of normalized.matchAll(PIECE)) {
    const quoted = piece[1] !== undefined
    const raw = quoted ? (piece[1] as string) : (piece[3] as string)
    const explicitPrefix = quoted ? piece[2] === '*' : raw.endsWith('*')
    const term = buildTerm(raw, explicitPrefix)
    if (term === null) continue
    const key = termToMatch(term)
    if (seen.has(key)) continue
    seen.add(key)
    terms.push(term)
    if (terms.length >= MAX_QUERY_TERMS) break
  }
  return { terms, match: terms.length === 0 ? null : terms.map(termToMatch).join(' AND ') }
}
