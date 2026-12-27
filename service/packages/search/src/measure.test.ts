/**
 * 색인 크기와 속도 재기 — 지어낸 도서관 글 몇천 건.
 *
 * 숫자는 통과 기준이 아니라 기록입니다. 시험은 '모두 색인됐고 찾아진다'만 확인합니다.
 * 건수는 환경 변수 RAGDB_SEARCH_MEASURE_DOCS 로 바꿉니다(기본 2,000). 글은 씨앗을 고정한 난수로 만들어 돌릴 때마다 같습니다.
 *
 *     RAGDB_SEARCH_MEASURE_DOCS=5000 npx vitest run packages/search/src/measure.test.ts
 */
import { statSync } from 'node:fs'
import type { RevisionId } from '@ragdb/contract'
import { createTempHome, openTestStore, seededRandom } from '@ragdb/testkit'
import { expect, it } from 'vitest'
import { createSearchIndex } from './index.ts'
import { createFakeExtractor } from './testing.ts'
import { toIndexStream } from './tokenizer.ts'

const DOCS = Number.parseInt(process.env.RAGDB_SEARCH_MEASURE_DOCS ?? '2000', 10)

const NOUNS = ['대출', '반납', '예약', '연체료', '회원', '도서', '열람실', '서가', '대기', '알림', '사서', '창구', '등급', '기간', '연장', '분관', '상호대차', '자료', '목록', '신청', '취소', '정책', '규정', '안내', '통계', '회의록', '운영', '시간', '좌석', '이용자', '청구기호', '반납함', '정기간행물', '희망도서', '휴관일', '회원증', '예약자', '대출자', '보존서고', '수서']
const PARTICLES = ['', '', '은', '는', '이', '가', '을', '를', '에', '에서', '으로', '의', '도', '만', '까지', '부터']
const ENDINGS = ['합니다', '했습니다', '됩니다', '바꿉니다', '확인합니다', '보냅니다', '받습니다', '늘립니다', '줄입니다', '정했습니다', '검토합니다', '적습니다']
const SYLLABLES = '가나다라마바사아자차카타파하고노도로모보소오조초코토포호구누두루무부수우주추쿠투푸후기니디리미비시이지치키티피히강산들물불빛길밤낮봄여름겨울책글말일월년분초권장쪽줄칸층관실원장님씨군양'
const ID_PARTS = ['loan', 'member', 'fee', 'late', 'rule', 'cancel', 'service', 'reserve', 'queue', 'grade', 'book', 'shelf', 'due', 'date', 'return', 'renew', 'notice', 'id', 'count', 'limit', 'branch', 'request', 'status', 'policy', 'history']

function makeDocs(count: number): Array<{ path: string; text: string }> {
  const random = seededRandom(20261224)
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)] as T
  const pseudoWord = (): string => {
    let word = ''
    for (let at = 0, size = 2 + Math.floor(random() * 3); at < size; at += 1) word += SYLLABLES[Math.floor(random() * SYLLABLES.length)]
    return word
  }
  const identifier = (): string => {
    const parts = Array.from({ length: 2 + Math.floor(random() * 2) }, () => pick(ID_PARTS))
    return random() < 0.5 ? parts.join('_') : parts.map((part) => `${part[0]?.toUpperCase()}${part.slice(1)}`).join('')
  }
  const docs: Array<{ path: string; text: string }> = []
  for (let no = 0; no < count; no += 1) {
    const lines: string[] = [`# ${pick(NOUNS)} ${pick(NOUNS)} 기록 ${no}`, '']
    for (let line = 0, size = 15 + Math.floor(random() * 45); line < size; line += 1) {
      const words: string[] = []
      for (let at = 0, length = 7 + Math.floor(random() * 8); at < length; at += 1) {
        const roll = random()
        if (roll < 0.55) words.push(`${pick(NOUNS)}${pick(PARTICLES)}`)
        else if (roll < 0.8) words.push(`${pseudoWord()}${pick(PARTICLES)}`)
        else if (roll < 0.92) words.push(identifier())
        else words.push(String(Math.floor(random() * 10000)))
      }
      lines.push(`${words.join(' ')} ${pick(ENDINGS)}.`)
    }
    const shelf = String(Math.floor(no / 200)).padStart(3, '0')
    docs.push({ path: `서가-${shelf}/${pick(NOUNS)}-${String(no).padStart(6, '0')}.md`, text: `${lines.join('\n')}\n` })
  }
  return docs
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] as number
}

const ms = (value: number): string => `${value.toFixed(value < 10 ? 2 : 0)}ms`
const mb = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(2)}MB`

it(`글 ${DOCS.toLocaleString('en-US')}건의 색인 크기와 속도를 잽니다`, async () => {
  const temp = await createTempHome('ragdb-search-measure-')
  const t = await openTestStore({ home: temp.home })
  const extractor = createFakeExtractor({ store: t.store, clock: t.clock, ids: t.ids })
  let index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
  try {
    const docs = makeDocs(DOCS)
    const textBytes = docs.reduce((sum, doc) => sum + Buffer.byteLength(doc.text), 0)
    const textChars = docs.reduce((sum, doc) => sum + doc.text.length, 0)

    // 토큰화만
    let tokens = 0
    let streamBytes = 0
    const tokenizeStart = performance.now()
    for (const doc of docs) {
      const made = toIndexStream(doc.text)
      tokens += made.tokens
      streamBytes += Buffer.byteLength(made.stream)
    }
    const tokenizeMs = performance.now() - tokenizeStart

    // 장부에 자료를 넣고 읽어 낸 글을 붙입니다(재는 대상이 아닙니다).
    const revisions: RevisionId[] = []
    for (const doc of docs) {
      const seeded = await t.seed.item({ path: doc.path, content: doc.text })
      await extractor.put(t.scope, seeded.revision.sha256, doc.text)
      revisions.push(seeded.revision.id)
    }

    // 1. 자료 판 하나씩 색인(흐름의 index_text 걸음과 같은 길)
    const indexStart = performance.now()
    for (const revisionId of revisions) {
      const result = await index.indexRevision(t.scope, revisionId)
      if (result.status !== 'ok' || !result.value.indexed) throw new Error(`색인하지 못했습니다: ${JSON.stringify(result)}`)
    }
    const indexMs = performance.now() - indexStart
    await index.close()
    const sizeIncremental = statSync(t.home.searchDb).size

    // 2. 검색(발췌 20건 포함)
    index = createSearchIndex({ store: t.store, home: t.home, extractor, clock: t.clock, ids: t.ids })
    const queries = ['연체료', '대출', '상호대차 신청', 'fee', 'late_fee_rule', 'LoanCancelService', '"대출 기간"', '책', '희망도서 휴관일 보존서고', '없는낱말']
    const searchRows: string[] = []
    const totals: Record<string, number> = {}
    for (const q of queries) {
      const times: number[] = []
      let total = 0
      for (let round = 0; round < 7; round += 1) {
        const started = performance.now()
        const result = await index.search(t.scope, { q, limit: 20 })
        times.push(performance.now() - started)
        if (result.status !== 'ok') throw new Error(`검색이 실패했습니다: ${q} ${JSON.stringify(result)}`)
        total = result.value.total
      }
      totals[q] = total
      searchRows.push(`    ${q.padEnd(24)} ${String(total).padStart(7)}건  중앙값 ${ms(median(times)).padStart(8)}  가장 느린 ${ms(Math.max(...times)).padStart(8)}`)
    }

    // 3. 다시 색인(전부 새로 쓰고 조각을 합침)
    const reindexStart = performance.now()
    const reindexed = await index.reindex(t.scope)
    const reindexMs = performance.now() - reindexStart
    const afterReindex = await index.search(t.scope, { q: '연체료', limit: 20 })
    const statusAfter = await index.status(t.scope)
    await index.close()
    const sizeOptimized = statSync(t.home.searchDb).size

    console.log(
      [
        '',
        `── 낱말 색인 재기: 글 ${DOCS.toLocaleString('en-US')}건 (Node ${process.version}, ${process.platform})`,
        `  글의 크기        ${mb(textBytes)} (UTF-8) · ${textChars.toLocaleString('en-US')}자 · 글 하나 평균 ${(textBytes / DOCS / 1024).toFixed(2)}KB`,
        `  토큰             ${tokens.toLocaleString('en-US')}개 (글 하나 평균 ${Math.round(tokens / DOCS)}개) · 토큰 열 ${mb(streamBytes)}`,
        `  토큰화만         ${ms(tokenizeMs)} (${(textBytes / 1024 / 1024 / (tokenizeMs / 1000)).toFixed(1)}MB/초)`,
        `  하나씩 색인      ${ms(indexMs)} (${Math.round(DOCS / (indexMs / 1000)).toLocaleString('en-US')}건/초, 건마다 search.db 와 장부에 한 번씩 씀)`,
        `  search.db 크기   하나씩 색인한 뒤 ${mb(sizeIncremental)} (글의 ${((sizeIncremental / textBytes) * 100).toFixed(0)}%) · 다시 색인하고 합친 뒤 ${mb(sizeOptimized)} (글의 ${((sizeOptimized / textBytes) * 100).toFixed(0)}%)`,
        `  다시 색인        ${ms(reindexMs)} (${Math.round(DOCS / (reindexMs / 1000)).toLocaleString('en-US')}건/초, 200건씩 묶어 씀)`,
        '  검색(발췌 20건 포함, 7번 가운데)',
        ...searchRows,
        '',
      ].join('\n'),
    )

    expect(reindexed).toEqual({ status: 'ok', value: { units: DOCS, removed: 0 } })
    expect(statusAfter).toEqual({ status: 'ok', value: { units: DOCS, missing: 0, stale: 0 } })
    expect(totals['대출']).toBeGreaterThan(0)
    expect(totals['없는낱말']).toBe(0)
    expect(afterReindex.status === 'ok' ? afterReindex.value.total : -1).toBe(totals['연체료'])
    expect(sizeOptimized).toBeGreaterThan(0)
  } finally {
    await index.close()
    await t.cleanup()
    await temp.cleanup()
  }
}, 30 * 60_000)
