import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from 'cn'
import { formatCount } from '@/lib/format'
import { fallbackText, percentText, placeOf, useEmbeddingState, useSemanticSearch, type SearchMode, type SemanticRow } from '../api/embedding'
import { useRealSources, useSearch } from '../api/hooks'
import type { SearchRow, SearchSnippet } from '../api/v1'
import { SEARCH_MAX_LENGTH, SEARCH_PAGE_SIZE } from '../constants'
import { markGuide } from '../guide/memory'
import { kindLabel } from '../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../parts'
import { REAL_PATHS, itemPath } from '../screens'

/**
 * 발췌의 맞은 자리를 <mark> 로 감싼다. 글은 글자 그대로(글 노드) 그린다 — 자료의 내용은 데이터다.
 * 겹치거나 범위를 벗어난 자리는 건너뛴다.
 */
function marked(snippet: SearchSnippet): ReactNode[] {
  const { text } = snippet
  const parts: ReactNode[] = []
  let at = 0
  const sorted = [...snippet.matches].sort((a, b) => a[0] - b[0])
  for (const [start, end] of sorted) {
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue
    if (start < at || end <= start || end > text.length) continue
    if (start > at) parts.push(text.slice(at, start))
    parts.push(<mark key={start}>{text.slice(start, end)}</mark>)
    at = end
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

const MODES: ReadonlyArray<{ key: SearchMode; label: string; note: string }> = [
  { key: 'hybrid', label: '섞어서', note: '낱말이 맞은 글과 뜻이 가까운 글을 함께 찾아 순위를 합칩니다.' },
  { key: 'words', label: '낱말', note: '적은 낱말이 그대로 든 글만 찾습니다.' },
  { key: 'meaning', label: '뜻', note: '낱말이 달라도 뜻이 가까운 글을 가까운 순서로 찾습니다.' },
]

/** 이 줄이 무엇으로 맞았는지(섞어서·뜻으로 찾았을 때만 값이 있다) */
function matchedOf(row: SearchRow | SemanticRow): { words: boolean; similarity: number | null } | null {
  if (!('matched' in row)) return null
  return { words: row.matched.includes('words'), similarity: row.matched.includes('meaning') ? row.similarity : null }
}

/**
 * 찾기 — 읽어 낸 글의 낱말 검색(GET /api/v1/search)과, 뜻으로 찾기가 켜져 있으면 뜻 · 섞어서(GET /api/v1/search/semantic).
 * 뜻으로 찾지 못하면 서버가 낱말로 찾은 결과와 그 까닭을 준다.
 * 낱말·방식·쪽은 주소의 쿼리에 둔다. 방식을 고르지 않았으면 켜져 있을 때는 '섞어서', 꺼져 있으면 '낱말'이다.
 */
export function Search() {
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') ?? '').trim()
  const embedding = useEmbeddingState()
  // 상태를 받지 못했으면(서버가 꺼짐 등) 꺼져 있는 것으로 본다 — 낱말 검색은 그대로 된다.
  const canSearch = embedding.data?.canSearch === true
  const asked = params.get('mode')
  const mode: SearchMode = !canSearch ? 'words' : asked === 'words' || asked === 'meaning' || asked === 'hybrid' ? asked : 'hybrid'
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
  const [word, setWord] = useState(q)
  const [seenQ, setSeenQ] = useState(q)
  // 위쪽 띠에서 다른 낱말로 다시 들어오면 입력 칸도 그 낱말로 맞춘다.
  if (seenQ !== q) {
    setSeenQ(q)
    setWord(q)
  }

  // 뜻으로 찾기가 켜져 있는지 알기 전에는 찾지 않는다(낱말로 먼저 찾았다가 섞어서로 바뀌며 결과가 뒤바뀌지 않게).
  const settled = !embedding.isPending
  const wordSearch = useSearch(settled && mode === 'words' ? q : '', page)
  const semanticSearch = useSemanticSearch(settled ? q : '', mode, page)
  const search = mode === 'words' ? wordSearch : semanticSearch
  const sources = useRealSources()
  // 길 지도의 '찾아보기': 낱말을 넣은 검색이 한 번 성공하면 이 브라우저에 적는다(결과가 0건이어도 찾아본 것이다).
  const searchedOnce = q !== '' && search.isSuccess
  useEffect(() => {
    if (searchedOnce) markGuide('searched')
  }, [searchedOnce])
  // 방식은 고른 것만 주소에 남긴다(고르지 않았으면 주소가 전과 같다).
  const modeParam: Record<string, string> = asked === null ? {} : { mode: asked }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const next = word.trim()
    // 같은 말을 다시 찾으면 주소가 그대로라 새로 묻지 않는다
    if (next !== '' && next === q && page === 1) {
      void search.refetch()
      return
    }
    setParams(next === '' ? modeParam : { q: next, ...modeParam })
  }
  const go = (to: number) => setParams(to <= 1 ? { q, ...modeParam } : { q, ...modeParam, page: String(to) })
  const pick = (next: SearchMode) => setParams(q === '' ? { mode: next } : { q, mode: next })

  const sourceName = (id: string) => sources.data?.sources.find((source) => source.id === id)?.name ?? null
  const data: { q: string; total: number; offset: number; rows: Array<SearchRow | SemanticRow> } | undefined = search.data
  const semantic = mode === 'words' ? undefined : semanticSearch.data
  const fallback = semantic === undefined || semantic.fallback === null ? null : fallbackText(semantic.fallback, placeOf(embedding.data))
  const coverage = semantic !== undefined && semantic.used.includes('meaning') ? semantic.coverage : null
  const hasNext = data !== undefined && data.offset + data.rows.length < data.total

  return (
    <Page title="찾기" testId="real-search">
      <form onSubmit={submit} className="flex gap-2" role="search">
        <Input
          aria-label="찾을 낱말"
          value={word}
          maxLength={SEARCH_MAX_LENGTH}
          onChange={(event) => setWord(event.target.value)}
          placeholder="본문의 낱말"
          className="max-w-md"
        />
        <Button type="submit">찾기</Button>
      </form>
      {canSearch && (
        <div className="space-y-1" data-testid="search-modes">
          <div className="inline-flex rounded-lg border p-0.5" role="radiogroup" aria-label="찾는 방식">
            {MODES.map((one) => (
              <button
                key={one.key}
                type="button"
                role="radio"
                aria-checked={mode === one.key}
                onClick={() => pick(one.key)}
                className={cn('rounded-md px-3 py-1 text-sm', mode === one.key ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
              >
                {one.label}
              </button>
            ))}
          </div>
          <Note>{MODES.find((one) => one.key === mode)?.note}</Note>
        </div>
      )}
      <div className="space-y-1">
        {!canSearch && (
          <Note>
            읽어 낸 글의 <strong>낱말</strong>로 찾습니다. 낱말이 달라도 뜻이 가까운 글까지 찾으려면{' '}
            <TextLink to={REAL_PATHS.embedding}>뜻으로 찾기</TextLink>를 켜세요.
          </Note>
        )}
        <Note>비밀 값으로 의심되는 자료는 결과에 나오지 않습니다.</Note>
        <Note>
          파일 이름·경로로 거르려면 <TextLink to={REAL_PATHS.items}>자료 목록</TextLink>을 쓰세요.
        </Note>
      </div>

      {q !== '' && !search.isError && fallback !== null && (
        <p className="text-sm" role="status" data-testid="search-fallback">
          {fallback} <TextLink to={REAL_PATHS.embedding}>설정 보기</TextLink>
        </p>
      )}
      {q !== '' && !search.isError && coverage !== null && coverage.ready + coverage.failed < coverage.total && (
        <p className="text-sm" data-testid="search-coverage">
          글 {formatCount(coverage.total)}개 가운데 {formatCount(coverage.ready)}개만 뜻으로 비교했습니다.{' '}
          <TextLink to={REAL_PATHS.embedding}>계산 상태 보기</TextLink>
        </p>
      )}

      {q === '' ? (
        <p className="text-sm" data-testid="search-idle">
          찾을 낱말을 적어 주세요.
        </p>
      ) : !settled || search.isPending ? (
        <Loading text="찾는 중…" />
      ) : search.isError ? (
        <ErrorNote error={search.error} />
      ) : data === undefined ? null : data.total === 0 ? (
        <p className="text-sm" data-testid="search-empty">
          '{q}'(으)로 찾은 것이 없습니다.
        </p>
      ) : (
        <>
          <p className="text-sm font-medium" data-testid="search-total">
            '{data.q}' — {formatCount(data.total)}건
          </p>
          <ul className="space-y-3" data-testid="search-rows">
            {data.rows.map((row) => {
              const name = sourceName(row.sourceId)
              const matched = fallback === null ? matchedOf(row) : null
              return (
                <li key={row.itemId} className="space-y-1 rounded-lg border p-3">
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <TextLink to={itemPath(row.itemId)}>{row.title}</TextLink>
                    <span className="text-xs text-muted-foreground">{kindLabel(row.kind)}</span>
                    {'copies' in row && row.copies > 0 && (
                      <span className="text-xs text-muted-foreground">같은 내용의 자료 {formatCount(row.copies)}개 더</span>
                    )}
                    {matched !== null && (
                      <span className="flex gap-1 text-xs" data-testid="search-matched">
                        {matched.words && <span className="rounded border px-1">낱말이 맞음</span>}
                        {matched.similarity !== null && <span className="rounded border px-1">뜻이 {percentText(matched.similarity)} 가까움</span>}
                      </span>
                    )}
                  </div>
                  <p className="text-xs break-all text-muted-foreground">
                    {name === null ? '' : `${name} › `}
                    {row.path}
                  </p>
                  {row.snippets.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{matched !== null && !matched.words ? '글 전체의 뜻이 가깝습니다.' : '제목이나 경로에서 맞았습니다.'}</p>
                  ) : (
                    <ul className="space-y-0.5">
                      {row.snippets.map((snippet) => (
                        <li key={`${snippet.start}:${snippet.line}`}>
                          <Link
                            to={itemPath(row.itemId, snippet.line)}
                            className="flex gap-3 rounded px-1 text-sm hover:bg-muted"
                          >
                            <strong className="shrink-0 text-xs">{formatCount(snippet.line)}번째 줄</strong>
                            <span className="break-all whitespace-pre-wrap">{marked(snippet)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
          <div className="flex items-center gap-3 text-sm" data-testid="search-pager">
            <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => go(page - 1)}>
              이전
            </Button>
            <span>
              {formatCount(page)} / {formatCount(Math.max(1, Math.ceil(data.total / SEARCH_PAGE_SIZE)))}쪽
            </span>
            <Button type="button" variant="outline" size="sm" disabled={!hasNext} onClick={() => go(page + 1)}>
              다음
            </Button>
          </div>
        </>
      )}
    </Page>
  )
}
