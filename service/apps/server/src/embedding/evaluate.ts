/**
 * 품질 재기 — 답을 아는 질문으로 찾아 보고, 방식(낱말 · 뜻 · 섞어서)마다 얼마나 맞았는지 셉니다. 저장하지 않습니다.
 *
 *   질문     한 줄에 하나: {"q":"책을 늦게 돌려주면?","want":["연체 안내.md"]}. want 는 경로의 끝부분(파일 이름이나 폴더까지)이고, 하나라도 나오면 맞은 것입니다
 *   맞음     앞의 1 · 3 · 10건 안에 답이 든 질문의 비율. 같은 내용의 자료는 어느 것이 나와도 맞은 것입니다
 *   MRR      답이 나온 자리의 역수(1번째 1, 2번째 0.5, 10건 안에 없으면 0)의 평균
 *
 * 뜻으로 찾지 못해 낱말로 물러난 결과를 뜻의 점수로 세지 않습니다. 한 번이라도 물러나면 그 방식은 '재지 못함'이고 더 묻지 않습니다.
 * 찾는 말의 벡터는 질문마다 한 번만 구합니다(바깥 API 면 질문 수만큼만 나갑니다). 걸린 시간에는 그 시간을 넣습니다.
 */
import type { v1 } from '@ragdb/contract'
import { RagdbError, type Scope } from '@ragdb/core'
import { bodyVisibleItems } from '@ragdb/store'
import { findBlended, type BlendDeps, type BlendMode } from './blend.ts'
import { fallbackText } from './fallback-text.ts'
import type { Coverage } from './finder-protocol.ts'
import type { QueryFrom, QueryVectorResult } from './seek.ts'

export interface EvalQuestion {
  q: string
  want: string[]
}

export interface EvalScore {
  mode: BlendMode
  /** 재지 못한 까닭. 그러면 나머지 값은 뜻이 없습니다 */
  unmeasured: v1.FallbackReason | null
  /** 앞의 1 · 3 · 10건 안에 답이 든 질문의 비율(0~1) */
  hitAt: { 1: number; 3: number; 10: number }
  mrr: number
  /** 질문 하나에 걸린 시간의 가운데값 */
  medianMs: number
  /** 10건 안에 답이 없던 질문 */
  missed: string[]
}

export interface EvalReport {
  /** 잰 질문 */
  asked: number
  /** 답으로 적은 자료가 이 범위에 없어 재지 않은 질문 */
  absent: string[]
  /** 뜻으로 견준 글. 뜻으로 재지 못했으면 null */
  coverage: Coverage | null
  scores: EvalScore[]
}

const MODES: readonly BlendMode[] = ['words', 'meaning', 'hybrid']
const MODE_NAME: Record<BlendMode, string> = { words: '낱말', meaning: '뜻', hybrid: '섞어서' }
const DEPTH = 10
const QUERY_MAX = 200

/** 질문 파일을 읽습니다. 틀린 줄이 있으면 몇 번째 줄인지 알리고 멈춥니다 */
export function parseQuestions(text: string): EvalQuestion[] {
  const questions: EvalQuestion[] = []
  for (const [at, line] of text.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    if (line.trim() === '') continue
    const wrong = (why: string): RagdbError => new RagdbError('invalid_input', `질문 파일의 ${at + 1}번째 줄: ${why}`)
    let row: { q?: unknown; want?: unknown } | null
    try {
      row = JSON.parse(line) as typeof row
    } catch {
      throw wrong('JSON 으로 읽을 수 없습니다.')
    }
    const q = typeof row?.q === 'string' ? row.q.trim() : ''
    if (q === '' || q.length > QUERY_MAX) throw wrong(`q 는 1~${QUERY_MAX}자의 글입니다.`)
    const want = Array.isArray(row?.want) ? row.want : []
    if (want.length === 0 || !want.every((one): one is string => typeof one === 'string' && one.trim() !== '')) throw wrong('want 는 답이 든 자료의 경로 끝부분을 하나 넘게 적은 목록입니다.')
    questions.push({ q, want })
  }
  if (questions.length === 0) throw new RagdbError('invalid_input', '질문 파일에 질문이 없습니다.')
  return questions
}

const plainPath = (text: string): string => text.normalize('NFC').toLowerCase().replaceAll('\\', '/').replace(/^\/+/, '').trim()

/** 질문마다 답인 글의 해시 */
async function answersOf(deps: BlendDeps, scope: Scope, questions: readonly EvalQuestion[]): Promise<Array<Set<string>>> {
  const rows = await bodyVisibleItems(deps.store.db, scope).innerJoin('item_revision as r', 'r.id', 'i.current_revision_id').select(['i.display_path', 'r.sha256']).execute()
  const paths = rows.map((row) => ({ path: `/${plainPath(row.display_path)}`, sha256: row.sha256 }))
  return questions.map(({ want }) => {
    const ends = want.map((one) => `/${plainPath(one)}`)
    return new Set(paths.filter(({ path }) => ends.some((end) => path.endsWith(end))).map((one) => one.sha256))
  })
}

export async function evaluateSearch(deps: BlendDeps, scope: Scope, questions: readonly EvalQuestion[], from: QueryFrom): Promise<EvalReport> {
  const answers = await answersOf(deps, scope, questions)
  const absent = questions.filter((_, at) => (answers[at] as Set<string>).size === 0).map((one) => one.q)
  const stopped = new Map<BlendMode, v1.FallbackReason>()
  const seen = new Map(MODES.map((mode) => [mode, { ranks: [] as number[], ms: [] as number[], missed: [] as string[] }]))
  let coverage: Coverage | null = null

  for (const [at, { q }] of questions.entries()) {
    const answer = answers[at] as Set<string>
    if (answer.size === 0) continue
    let kept: { result: QueryVectorResult; ms: number } | null = null
    for (const mode of MODES) {
      if (stopped.has(mode)) continue
      let calls = 0
      let borrowed = 0
      const queryVector: BlendDeps['embedding']['queryVector'] = async (...args) => {
        calls += 1
        // 한 번의 찾기에서 두 번째로 묻는 것은 세트가 바뀐 것이라 새로 구합니다.
        if (kept !== null && calls === 1) {
          borrowed = kept.ms
          return kept.result
        }
        const begun = performance.now()
        const result = await deps.embedding.queryVector(...args)
        kept = { result, ms: performance.now() - begun }
        return result
      }
      const begun = performance.now()
      const found = await findBlended({ ...deps, embedding: { seek: deps.embedding.seek, queryVector } }, scope, { q, from, mode, limit: DEPTH, offset: 0 })
      const ms = performance.now() - begun + borrowed
      if (found.fallback !== null) {
        stopped.set(mode, found.fallback)
        continue
      }
      coverage = found.coverage ?? coverage
      const one = seen.get(mode) as { ranks: number[]; ms: number[]; missed: string[] }
      const rank = found.rows.findIndex((row) => answer.has(row.sha256)) + 1
      one.ranks.push(rank)
      one.ms.push(ms)
      if (rank === 0) one.missed.push(q)
    }
  }

  const asked = questions.length - absent.length
  const scores = MODES.map((mode): EvalScore => {
    const { ranks, ms, missed } = seen.get(mode) as { ranks: number[]; ms: number[]; missed: string[] }
    const share = (depth: number): number => (asked === 0 ? 0 : ranks.filter((rank) => rank > 0 && rank <= depth).length / asked)
    const sorted = [...ms].sort((a, b) => a - b)
    return {
      mode,
      unmeasured: stopped.get(mode) ?? null,
      hitAt: { 1: share(1), 3: share(3), 10: share(10) },
      mrr: asked === 0 ? 0 : ranks.reduce((sum, rank) => sum + (rank === 0 ? 0 : 1 / rank), 0) / asked,
      medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
      missed,
    }
  })
  return { asked, absent, coverage: scores.some((one) => one.mode !== 'words' && one.unmeasured === null) ? coverage : null, scores }
}

/** 사람이 읽는 줄. place 는 계산하는 곳의 이름(embedding.place) */
export function evalLines(report: EvalReport, place: string): string[] {
  const { asked, absent, coverage, scores } = report
  const lines = [`질문 ${asked}개${coverage === null ? '' : ` · 뜻으로 견준 글 ${coverage.ready}/${coverage.total}`}`]
  const percent = (value: number): string => `${Math.round(value * 100)}%`
  if (asked > 0) {
    for (const { mode, unmeasured, hitAt, mrr, medianMs } of scores) {
      lines.push(`${MODE_NAME[mode]}: ${unmeasured === null ? `맞음 @1 ${percent(hitAt[1])} · @3 ${percent(hitAt[3])} · @10 ${percent(hitAt[10])} · MRR ${mrr.toFixed(2)} · ${Math.round(medianMs)}ms` : fallbackText(unmeasured, place, '재지 못했습니다.')}`)
    }
    for (const { mode, unmeasured, missed } of scores) {
      if (unmeasured !== null || missed.length === 0) continue
      lines.push('', `${MODE_NAME[mode]}: 놓친 질문 ${missed.length}개`, ...missed.map((q) => `  ${q}`))
    }
  }
  if (absent.length > 0) lines.push('', `답으로 적은 자료가 없어 재지 않은 질문 ${absent.length}개`, ...absent.map((q) => `  ${q}`))
  return lines
}
