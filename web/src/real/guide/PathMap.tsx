import { useEffect, useRef } from 'react'
import { cn } from 'cn'
import { GOAL_TAG, PILL, PILL_NOW } from '../lib/tone'
import { REAL_PATHS } from '../screens'
import type { PlaceState } from './checks'
import { PlainLink, PrimaryLink } from './links'
import { DONE_MARK, EFFECT_LEAD, LLM_FREE, MAP, NEEDS_DATA, NUMBER_MARKS, PLACES, type PlaceText } from './text'
import type { Guide } from './useGuide'

const smallButton = 'text-xs text-link underline underline-offset-3 hover:decoration-2'

type CellState = 'done' | 'now' | 'next' | 'closed'

function cellState(state: PlaceState, isNow: boolean, hasData: boolean): CellState {
  if (state.done) return 'done'
  if (isNow) return 'now'
  return hasData ? 'next' : 'closed'
}

function PlaceCell({ place, mark, state, cell }: { place: PlaceText; mark: string; state: PlaceState; cell: CellState }) {
  const muted = cell === 'closed'
  return (
    <li
      data-testid="guide-place"
      data-place={place.key}
      data-state={cell}
      aria-current={cell === 'now' ? 'step' : undefined}
      className={cn('flex flex-col gap-1.5 rounded-md border bg-card p-3 text-sm', cell === 'now' && 'border-pill', muted && 'text-muted-foreground')}
    >
      <p className="font-semibold">
        {mark} {place.name}
        {cell === 'now' && (
          <span className="ml-2 rounded-full bg-pill px-2 py-0.5 text-[0.7rem] font-bold text-pill-foreground">{MAP.now}</span>
        )}
      </p>
      <p className="text-xs">{place.effect}</p>
      {state.done ? (
        <p className="text-xs" data-testid="guide-check" data-source={state.source ?? undefined}>
          <span aria-hidden="true">{DONE_MARK}</span> {state.doneText}
          {place.key === 'claude' && (
            <>
              {' · '}
              <PlainLink to={REAL_PATHS.egress}>{MAP.claudeLink}</PlainLink>
            </>
          )}
        </p>
      ) : cell === 'closed' ? (
        <p className="text-xs">{NEEDS_DATA}</p>
      ) : place.llmFree ? (
        <p className="text-xs text-muted-foreground">{LLM_FREE}</p>
      ) : null}
      <p className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-xs">
        {cell === 'now' ? (
          <PrimaryLink to={place.to} testId="guide-primary">
            {place.action}
          </PrimaryLink>
        ) : (
          <PlainLink to={place.to} muted={muted}>
            {place.action}
          </PlainLink>
        )}
        {place.second !== undefined && (
          <PlainLink to={place.second.to} muted={muted}>
            {place.second.action}
          </PlainLink>
        )}
      </p>
    </li>
  )
}

function Unknown({ guide }: { guide: Guide }) {
  if (guide.loading || guide.states.unknown.length === 0) return null
  return (
    <span className="text-xs text-muted-foreground" data-testid="guide-unknown">
      {MAP.unknown(guide.states.unknown)}
    </span>
  )
}

/**
 * 홈의 길 지도 — 다섯 곳과 곳마다 '하면 되는 것' 한 줄.
 * 체크는 실제로 일어난 일로만 켠다: 서버 값(①④⑤)이거나 이 브라우저의 기억(②③)이고, 어느 쪽인지 말에 적는다.
 * 칸 안에는 단추가 없다(가는 길은 모두 링크). 단추는 펼치기 · 접기 · 치우기 · 길잡이 없이 쓰기뿐이다.
 */
export function PathMap({ guide }: { guide: Guide }) {
  const box = useRef<HTMLElement>(null)
  const notice = useRef<HTMLParagraphElement>(null)
  const { mode, states, focusNextRef } = guide
  // 단추를 누른 뒤: 누른 단추가 사라지므로 초점을 길 지도 구역(또는 그 자리의 알림 한 줄)으로 옮긴다.
  useEffect(() => {
    const target = mode === 'hidden' ? notice.current : box.current
    if (focusNextRef.current === null || target === null) return
    if (focusNextRef.current === 'scroll') target.scrollIntoView({ block: 'start' })
    focusNextRef.current = null
    target.focus({ preventScroll: true })
  })

  if (mode === 'hidden') {
    // role="status": 화면 읽개가 이 한 줄(어디서 다시 꺼내는지)을 읽게 한다. 초점도 여기로 온다.
    return guide.notice === null ? null : (
      <p ref={notice} tabIndex={-1} role="status" className="text-xs text-muted-foreground outline-none" data-testid="guide-notice">
        {MAP[guide.notice]}
      </p>
    )
  }

  const hasData = guide.rawTotal >= 1
  const now = PLACES.find((place) => place.key === states.nowKey)

  if (mode === 'line') {
    const count = MAP.count(states.doneCount)
    return (
      <section ref={box} tabIndex={-1} className="space-y-3 rounded-xl border bg-card p-4 outline-none" data-testid="home-guide" data-view="line" aria-label={MAP.title}>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <h2 className="sr-only">{MAP.title}</h2>
          {guide.loading ? (
            <span className="text-sm text-muted-foreground">{MAP.loading}</span>
          ) : (
            <ol className="flex flex-wrap items-center gap-1.5" data-testid="guide-dots">
              {states.places.map((state, index) => {
                const place = PLACES[index]!
                return (
                  <li key={state.key} data-on={state.done} aria-current={place === now ? 'step' : undefined} className="flex items-center gap-1.5">
                    {index > 0 && (
                      <span aria-hidden="true" className="text-sm text-muted-foreground">
                        →
                      </span>
                    )}
                    <span className={cn(PILL, place === now && PILL_NOW)}>
                      {NUMBER_MARKS[index]} {place.name}
                      {state.done && (
                        <>
                          <span aria-hidden="true" className="text-ok">
                            {DONE_MARK}
                          </span>
                          <span className="sr-only">{MAP.passed}</span>
                        </>
                      )}
                    </span>
                  </li>
                )
              })}
            </ol>
          )}
          <span className="ml-auto flex gap-3">
            <button type="button" className={smallButton} onClick={guide.open}>
              {MAP.open}
            </button>
            <button type="button" className={smallButton} onClick={guide.dismiss}>
              {MAP.dismiss}
            </button>
          </span>
        </div>
        {!guide.loading && (
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
            <div className="min-w-0 flex-1 basis-64" data-testid="guide-line">
              {now !== undefined && (
                <>
                  <p className={GOAL_TAG}>{MAP.goal}</p>
                  <p className="text-lg leading-snug font-bold">{now.name}</p>
                </>
              )}
              <p className="text-sm text-muted-foreground">
                {[now === undefined ? '' : now.effect.replace(/^하면/, EFFECT_LEAD), count].filter((part) => part !== '').join(' · ')}
              </p>
              <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-track">
                <div className="h-full rounded-full bg-ok" style={{ width: `${(states.doneCount / PLACES.length) * 100}%` }} />
              </div>
              <Unknown guide={guide} />
            </div>
            {now !== undefined && (
              <PrimaryLink to={now.to} testId="guide-primary">
                {now.action}
              </PrimaryLink>
            )}
          </div>
        )}
      </section>
    )
  }

  return (
    <section
      ref={box}
      tabIndex={-1}
      className="space-y-3 rounded-xl border bg-card p-4 outline-none"
      data-testid="home-guide"
      data-view="open"
      aria-label={MAP.title}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[0.9375rem] font-bold">{MAP.title}</h2>
        <span className="flex gap-3">
          {hasData ? (
            <>
              <button type="button" className={smallButton} onClick={guide.fold}>
                {MAP.fold}
              </button>
              <button type="button" className={smallButton} onClick={guide.dismiss}>
                {MAP.dismiss}
              </button>
            </>
          ) : (
            <button type="button" className={smallButton} onClick={guide.dismiss}>
              {MAP.skip}
            </button>
          )}
        </span>
      </div>
      <p className="text-sm">{MAP.lead}</p>
      {guide.loading ? (
        <p className="text-sm text-muted-foreground">{MAP.loading}</p>
      ) : (
        <ol className="grid gap-2 md:grid-cols-5">
          {PLACES.map((place, index) => {
            const state = states.places[index]!
            return (
              <PlaceCell
                key={place.key}
                place={place}
                mark={NUMBER_MARKS[index] ?? ''}
                state={state}
                cell={cellState(state, place.key === states.nowKey, hasData)}
              />
            )
          })}
        </ol>
      )}
      {hasData && (
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>{MAP.browserNote}</span>
          <Unknown guide={guide} />
        </p>
      )}
    </section>
  )
}

/** 홈 맨 아래의 '길 지도 다시 보기'. 길 지도를 치웠거나 다 지나 숨었을 때만 나온다 */
export function GuideBringBack({ guide }: { guide: Guide }) {
  if (guide.mode !== 'hidden') return null
  return (
    <p className="text-xs" data-testid="guide-bring-back">
      <button type="button" className={smallButton} onClick={guide.bringBack}>
        {MAP.bringBack}
      </button>
    </p>
  )
}
