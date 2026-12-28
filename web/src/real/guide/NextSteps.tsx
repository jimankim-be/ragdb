import { useContext, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { formatCount } from '@/lib/format'
import type { Batch } from '@/model/source'
import { classifyKeys, type ClassifyOverview } from '../api/classify'
import { PollingContext } from '../api/hooks'
import { Section } from '../parts'
import { REAL_PATHS, itemsPath } from '../screens'
import { PlainLink, PrimaryLink } from './links'
import { LLM_FREE, NEXT, NUMBER_MARKS, PLACES } from './text'

/** 나누는 일이 남아 있을 때 개요를 다시 받는 횟수의 한도 */
export const SORTING_RECHECKS = 6

function Card({ title, tag, children }: { title: string; tag?: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-1.5 rounded-md border bg-card p-3 text-sm" data-testid="next-card">
      <p className="font-semibold">
        {title}
        {tag !== undefined && <span className="ml-2 text-xs font-normal text-muted-foreground">{tag}</span>}
      </p>
      {children}
    </li>
  )
}

/**
 * 카테고리 개요(GET /api/v1/categories).
 * - 이 화면을 열 때마다 새로 받는다. 카테고리 · 질문함 화면과 같은 열쇠라서 묶음이 끝나기 전의 답이 남아 있을 수 있는데,
 *   그 수를 이 묶음이 끝난 뒤의 수처럼 적지 않으려는 것이다(fresh 가 거짓이면 화면은 수를 적지 않는다).
 * - 나누는 일이 남아 있으면(pending > 0) 묶음 조회 간격으로 다시 받되 SORTING_RECHECKS 번까지만 한다.
 *   그친 뒤에는 capped 가 참이다 — 화면은 '아직 남아 있다'고 하지 않고 '마지막으로 확인했을 때'라고 적는다.
 *   그 뒤에는 이 탭을 다시 볼 때에만(가려졌다가 보일 때) 한 번씩 다시 받는다.
 * 이 화면은 분류를 돌리지 않는다(프로젝트 전체를 다시 나누는 일이 시작된다).
 */
function useOverviewUntilSorted() {
  const polling = useContext(PollingContext)
  const client = useQueryClient()
  const countOf = () => client.getQueryState(classifyKeys.overview)?.dataUpdateCount ?? 0
  // 이 화면이 열릴 때까지 받은 횟수. 그 뒤 첫 답 하나와 다시 받기 SORTING_RECHECKS 번까지만 간격을 둔다.
  const [countAtOpen] = useState(countOf)
  const query = useQuery({
    queryKey: classifyKeys.overview,
    queryFn: () => api.get<ClassifyOverview>('/v1/categories'),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: (state) => {
      const data = state.state.data
      if (state.state.status === 'error' || data === undefined || data.totals.pending <= 0) return false
      return state.state.dataUpdateCount - countAtOpen <= SORTING_RECHECKS ? polling.batchMs : false
    },
  })
  // 이 화면을 연 뒤에 받은 답만 쓴다. 다시 받는 중(isFetching)을 읽어 두면 답이 올 때마다 다시 그린다.
  const fresh = query.isSuccess && query.isFetchedAfterMount
  const settled = !query.isFetching
  return {
    data: fresh ? query.data : undefined,
    capped: fresh && settled && query.data.totals.pending > 0 && countOf() - countAtOpen > SORTING_RECHECKS,
  }
}

/**
 * 영수증 끝의 '이제 할 수 있는 것' — 끝난 묶음에만 나온다. 축하 문구도 권하는 낱말도 없다.
 * 질문 · 카테고리의 수는 이 화면을 연 뒤에 개요를 받았고 나누는 일이 남지 않았을 때(pending === 0)만 적는다.
 * 그 밖(받는 중 · 실패 · 나누는 중)에는 수 없이 가는 길만 둔다. 구역 안에는 단추가 없다.
 */
export function NextSteps({ batch }: { batch: Batch }) {
  const { data, capped } = useOverviewUntilSorted()
  const known = data !== undefined && data.totals.pending === 0 ? data : null
  const sorting = data !== undefined && data.totals.pending > 0
  const questions = known?.openQuestions ?? 0
  const filled = known === null ? 0 : known.categories.filter((category) => category.count > 0).length
  const fresh = batch.receipt.received - batch.receipt.alreadyHad
  // 받아 둔 자료가 있다고 말할 수 있는 것은 영수증에 '이미 있던 것'이 적혀 있을 때뿐이다.
  const hadBefore = batch.receipt.alreadyHad > 0
  const readFailed = batch.receipt.readFailed
  const searchMark = NUMBER_MARKS[1]
  const organizeMark = NUMBER_MARKS[2]

  return (
    <Section title={NEXT.title} testId="batch-next">
      {fresh <= 0 && (
        <p className="text-sm" data-testid="next-nothing-new" data-had={hadBefore}>
          {hadBefore ? NEXT.nothingNew : NEXT.nothingReceived}
        </p>
      )}
      {sorting && (
        <p className="text-sm" data-testid="next-sorting" data-last={capped}>
          {capped ? NEXT.sortingLast : NEXT.sorting}
        </p>
      )}
      <ul className="grid gap-2 md:grid-cols-3">
        <Card title={`${searchMark} ${PLACES[1]!.name}`} tag={LLM_FREE}>
          <p className="text-xs text-muted-foreground">{NEXT.searchLine}</p>
          <p className="mt-auto pt-1">
            <PrimaryLink to={REAL_PATHS.search} testId="next-search">
              {NEXT.searchAction}
            </PrimaryLink>
          </p>
        </Card>
        {questions > 0 && (
          <Card title={`${organizeMark} ${NEXT.questions(formatCount(questions))}`}>
            <p className="text-xs text-muted-foreground">{NEXT.questionsLine}</p>
            <p className="mt-auto pt-1">
              <PlainLink to={REAL_PATHS.inbox} testId="next-inbox" value={questions}>
                {NEXT.inboxAction}
              </PlainLink>
            </p>
          </Card>
        )}
        <Card title={`${organizeMark} ${filled > 0 ? NEXT.categories(formatCount(filled)) : NEXT.categoriesPlain}`}>
          <p className="mt-auto flex flex-wrap gap-x-3 pt-1">
            <PlainLink to={REAL_PATHS.categories} testId="batch-classify-link" value={filled > 0 ? filled : undefined}>
              {NEXT.categoriesAction}
            </PlainLink>
            {known === null && (
              <PlainLink to={REAL_PATHS.inbox} testId="next-inbox-plain">
                {NEXT.inboxAction}
              </PlainLink>
            )}
          </p>
        </Card>
      </ul>
      {readFailed > 0 && (
        <p className="text-sm" data-testid="next-read-failed" data-value={readFailed}>
          {NEXT.readFailed(formatCount(readFailed))} ·{' '}
          <PlainLink to={itemsPath({ batchId: batch.id, state: 'failed' })}>{NEXT.readFailedAction}</PlainLink>
        </p>
      )}
      {(questions > 0 || filled > 0) && (
        <p className="text-xs text-muted-foreground" data-testid="next-scope">
          {NEXT.scope}
        </p>
      )}
    </Section>
  )
}
