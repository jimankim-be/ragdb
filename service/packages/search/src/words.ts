/**
 * 낱말마다 찾기 — 사람이 한 말('연체료 규칙은 어디에 있어?')을 그대로 넣어도 찾게 합니다. MCP 의 search_text 가 씁니다.
 * 화면의 검색(index.ts 의 search)은 모든 낱말이 있어야 맞는 그대로입니다.
 *
 *   - 흔한 조사와 어미를 뗀 모양도 함께 찾습니다(규칙은 → 규칙). 낱말의 끝에서만, 두 글자 이상 남을 때만 뗍니다.
 *     뗀 모양은 원래 모양의 앞부분이라 원래 모양이 든 자료를 놓치지 않습니다.
 *   - '어디에', '있어' 처럼 묻는 말은 다른 낱말이 있으면 뺍니다.
 *   - 큰따옴표로 묶은 구와 끝에 * 를 붙인 낱말은 손대지 않습니다.
 *   - 순위는 드문 낱말일수록 무겁게 치고, 제목 · 정의 · 주석 줄에 있거나 가까이 모여 있으면 올리고, 회의록 · 변경 이력은 내립니다.
 */
import type { SearchHit } from '@ragdb/core'
import { MAX_QUERY_TERMS, PIECE, QUOTE_LIKE, buildTerm, termToMatch, type QueryTerm } from './query.ts'
import { normalizeText } from './tokenizer.ts'

export interface WordSearchRequest {
  q: string
  limit?: number
  offset?: number
  /** 자료 하나에 붙일 발췌 수(기본 3) */
  maxSnippets?: number
  /** 이 자료를 결과에 넣을지. 볼 수 있는 자료인지는 이와 별개로 늘 거릅니다 */
  accept?: (item: WordSearchItem) => boolean
}

export interface WordSearchItem {
  itemId: string
  kind: string
  extension: string
  path: string
}

export interface WordCount {
  /** 질의에 적힌 모양 */
  word: string
  /** 실제로 찾은 모양(조사를 뗐으면 뗀 것) */
  used: string
  /** 이 낱말이 든, 볼 수 있고 거르개에 맞는 자료 수 */
  hits: number
}

export interface WordSearchHit extends SearchHit {
  /** 이 자료에서 맞은 낱말(찾은 모양) */
  matched: string[]
}

export interface WordSearchResult {
  /** 순서대로 넘겨 볼 수 있는 자료 수(full 과 일부만 맞은 것의 합) */
  total: number
  /** 모든 낱말이 든 자료 수 */
  full: number
  words: WordCount[]
  hits: WordSearchHit[]
}

export interface ParsedWord {
  word: string
  used: string
  match: string
  term: QueryTerm
  /** 줄에서 찾을 때 쓰는 소문자 글(뗀 모양이 원래 모양을 품습니다) */
  needle: string
}

/** 조사와 흔한 어미. 긴 것이 먼저 떼이도록 앞의 줄기를 가장 짧게 잡습니다 */
const ENDING =
  '(?:(?:에서|에게서|에게|한테|까지|부터|으로|로|에|와|과|하고|보다|처럼|마다)(?:는|도|만|의)?|이라는|라는|이란|란|이나|이랑|은|는|이|가|을|를|의|도|만|나|들(?:은|이|을|의|에게)?' +
  '|(?:하|되)(?:나요|는지|는|면|려면|지|기)|해야|해서|했나요|한다|합니까|됩니까|인가요|인지|입니까|이야)'
const HANGUL_STEM = new RegExp(`^(.*?[\\uac00-\\ud7a3]{2})${ENDING}$`, 'u')
const WORD_STEM = new RegExp(`^(.*[A-Za-z0-9_)\\]]{2})${ENDING}$`, 'u')

/** 조사를 뗀 모양. 뗄 것이 없으면 null */
export function stripEnding(word: string): string | null {
  const found = WORD_STEM.exec(word) ?? HANGUL_STEM.exec(word)
  return found === null ? null : (found[1] as string)
}

/** 찾는 데 도움이 되지 않는 묻는 말. 다른 낱말이 하나라도 있으면 뺍니다 */
const ASKING = new Set(
  (
    '어디 어디에 어디서 어디에서 어디야 어디지 어디에요 어디인가요 어느 있어 있어요 있나 있나요 있는 있는지 있습니까 있지 있음 없어 없나요 ' +
    '무엇 무엇을 무엇이 무엇인가요 무엇인지 뭐 뭐야 뭐가 뭐지 뭔가요 뭘 어떤 어떻게 어떻게돼 왜 언제 언제야 누가 누구 몇 얼마 얼마나 얼마야 얼마인가요 얼마지 ' +
    '알려줘 알려주세요 알려 찾아줘 찾아 찾아봐 보여줘 설명해줘 하는 하나요 해 해요 하지 하면 하려면 해야 되나요 되는 되는지 되나 되지 돼 돼요 됩니까 합니까 인가요 ' +
    '그 이 저 것 거 게 때 좀 및 또는 그리고 대한 대해 대해서 관련 관한 위한 위해 ' +
    'the a an is are of in to do does where what how which when who'
  ).split(' '),
)

const EDGE = /^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu

export function parseWords(q: string): ParsedWord[] {
  const pieces: Array<{ word: string; kept: boolean; asking: boolean; prefix: boolean }> = []
  for (const piece of normalizeText(q).replace(QUOTE_LIKE, '"').matchAll(PIECE)) {
    const quoted = piece[1] !== undefined
    const raw = quoted ? (piece[1] as string) : (piece[3] as string)
    const prefix = quoted ? piece[2] === '*' : raw.endsWith('*')
    const word = raw.replace(EDGE, '')
    if (word === '') continue
    pieces.push({ word, kept: quoted || prefix, asking: !quoted && !prefix && ASKING.has(word.toLowerCase()), prefix })
  }
  const content = pieces.some((piece) => !piece.asking) ? pieces.filter((piece) => !piece.asking) : pieces
  const words = new Map<string, ParsedWord>()
  for (const { word, kept, prefix } of content) {
    const main = buildTerm(word, prefix)
    if (main === null) continue
    const stem = kept ? null : stripEnding(word)
    const stemTerm = stem === null ? null : buildTerm(stem, false)
    const used = stem === null || stemTerm === null ? word : stem
    // 조사만 다른 같은 낱말은 한 번만 셉니다.
    if (words.has(used.toLowerCase())) continue
    const term: QueryTerm = { alternatives: [...(stemTerm?.alternatives ?? []), ...main.alternatives] }
    words.set(used.toLowerCase(), { word, used, term, match: termToMatch(term), needle: used.toLowerCase() })
    if (words.size >= MAX_QUERY_TERMS) break
  }
  return [...words.values()]
}

/** 후보 하나: 낱말마다의 점수(맞지 않았으면 0) */
export interface WordCandidate {
  id: number
  unitId: string
  itemId: string
  revisionId: string
  sha256: string
  kind: string
  path: string
  /** 낱말 번호 → 그 낱말의 가장 높은 점수에 견준 값(0~1). 맞지 않은 낱말은 없음 */
  matched: Map<number, number>
}

export interface RankedCandidate extends WordCandidate {
  score: number
}

/** 답보다 그때의 이야기를 적은 자료 */
const RECORD_PATH = /회의|미팅|주간\s?보고|업무\s?일지|변경\s?이력|백업|\b(?:minutes|meetings?|changelog|history|backup|archive)\b/iu
const isCode = (kind: string): boolean => kind === 'code/code' || kind === 'code/test' || kind === 'code/config'

type Group = 'code' | 'record' | 'document'
function groupOf(candidate: WordCandidate): Group {
  return isCode(candidate.kind) ? 'code' : RECORD_PATH.test(candidate.path) ? 'record' : 'document'
}

/** 낱말의 무게: 드물수록 큽니다 */
export function wordWeights(hits: readonly number[], union: number): number[] {
  return hits.map((count) => (count === 0 ? 0 : Math.log(1 + union / count)))
}

/**
 * 내보일 후보를 고릅니다. 낱말이 한둘이면 모두 맞은 것만 내고, 그것이 셋보다 적을 때에만 일부 맞은 것을 뒤에 붙입니다.
 * 셋 이상이면(문장으로 물은 것) 절반 넘게 맞은 것까지 냅니다. 어디에도 없는 낱말은 세지 않습니다.
 */
export function selectCandidates(all: readonly WordCandidate[], hits: readonly number[]): { full: WordCandidate[]; partial: WordCandidate[] } {
  const known = hits.filter((count) => count > 0).length
  const full = all.filter((one) => one.matched.size === hits.length)
  if (hits.length <= 2 && full.length >= 3) return { full, partial: [] }
  const most = Math.max(...all.map((one) => one.matched.size), 0)
  const need = Math.min(Math.max(1, Math.ceil(known / 2)), most)
  return { full, partial: all.filter((one) => one.matched.size < hits.length && one.matched.size >= need) }
}

/** 색인의 점수만으로 매긴 첫 순서 */
export function firstScore(candidate: WordCandidate, weights: readonly number[]): number {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum === 0) return 0
  let got = 0
  for (const [word, strength] of candidate.matched) got += (weights[word] as number) * (0.5 + 0.5 * strength)
  const covered = [...candidate.matched.keys()].reduce((a, word) => a + (weights[word] as number), 0) / sum
  return (got / sum) * covered * (groupOf(candidate) === 'record' ? 0.6 : candidate.kind === 'code/test' ? 0.85 : 1)
}

/** 글을 읽어 다시 매길 후보의 수(갈래마다). 회의록이 아무리 많아도 코드와 문서가 이 안에 듭니다 */
export const RERANK_PER_GROUP = 20

export function rerankPool(sorted: readonly RankedCandidate[]): RankedCandidate[] {
  const taken: Record<Group, number> = { code: 0, record: 0, document: 0 }
  return sorted.filter((one) => {
    const group = groupOf(one)
    taken[group] += 1
    return taken[group] <= RERANK_PER_GROUP
  })
}

const HEADING = /^\s{0,3}#{1,6}\s/
const DEFINITION =
  /^\s*(?:(?:export|default|public|private|protected|internal|static|final|abstract|async|override|declare)\s+)*(?:function|class|interface|enum|type|const|let|var|val|def|fun|func|fn|struct|trait|record|create\s+table)\b|^\s*(?:(?:public|private|protected|static|final|async)\s+)+[\w<>[\],.? ]+\(/i
const COMMENT = /^\s*(?:\/\/|\/\*|\*|#|--|<!--|""")/
/** 순위를 다시 매기느라 훑는 글의 길이 */
const SCAN_CHARS = 200_000

/** 제목 · 정의 줄에 있는 낱말과, 이어진 세 줄에 모인 낱말로 점수를 올립니다(1 ~ 1.9). 회의록의 제목은 그날의 안건이라 치지 않습니다 */
export function textBoost(text: string, candidate: WordCandidate, words: readonly ParsedWord[], weights: readonly number[]): number {
  const sum = weights.reduce((a, b) => a + b, 0)
  if (sum === 0) return 1
  const group = groupOf(candidate)
  const inHead = new Set<number>()
  let near = 0
  let before: Set<number>[] = []
  for (const line of text.slice(0, SCAN_CHARS).toLowerCase().split('\n')) {
    const here = new Set<number>()
    words.forEach((word, index) => {
      if ((weights[index] as number) > 0 && line.includes(word.needle)) here.add(index)
    })
    if (here.size > 0) {
      if (group === 'code' ? DEFINITION.test(line) || COMMENT.test(line) : group === 'document' && HEADING.test(line)) for (const index of here) inHead.add(index)
      const together = new Set([...here, ...before.flatMap((set) => [...set])])
      near = Math.max(near, [...together].reduce((a, index) => a + (weights[index] as number), 0))
    }
    before = [...before.slice(-1), here]
  }
  const head = [...inHead].reduce((a, index) => a + (weights[index] as number), 0)
  return 1 + (0.45 * head) / sum + (0.45 * near) / sum
}
