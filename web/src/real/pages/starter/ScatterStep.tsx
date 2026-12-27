import { useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { ErrorNote, Loading, Note, Warning } from '../../parts'
import { STEP_FOCUS } from '../../starter/focus'
import { FRAME } from '../../starter/frame-text'
import { STARTER_MAX_PICKED, readStarter, saveDraft, type StarterDraft, type StarterScatter } from '../../starter/memory'
import { scatterFrameOf, starterKeys, useScattered } from '../../starter/queries'
import { reconcileScatter, type ScatterPicks } from '../../starter/scatter'
import { STARTER } from '../../starter/text'
import { ScatterBundles } from './ScatterBundles'

const T = STARTER.scatter
const NOTHING: ScatterPicks = { picks: [], no: [] }

/**
 * 걸음 3 · 흩어진 것 찾기 — 뼈대에서 뽑은 단서로, 이미 받은 자료 가운데 뼈대 밖에 있는 이 프로젝트의 자료를 고른다.
 *
 * **이 걸음이 보내는 요청은 읽기만 하는 GET 뿐이다**(찾기 하나, 묶음을 열 때 하나씩). 잇는 것은 마지막 「묶기」에서만 일어난다.
 * 고른 것은 이 브라우저의 기억에 묶음 열쇠와 자료 id 로만 적는다. '확실' 묶음만 처음부터 체크돼 있다.
 */
export function ScatterStep({ draft }: { draft: StarterDraft }) {
  const frame = scatterFrameOf(draft)
  // 받을 저장소만 골랐으면 아직 단서를 뽑을 자료가 없다. 묻지 않고 넘어간다.
  const noFrame = draft.repoIds.length + draft.sourceIds.length === 0
  const found = useScattered(frame, !noFrame)
  // '전에 고른 것 가운데 이제 나오지 않아 뺀 수'는 답을 받을 때 정해지는 값이라, 화면 상태가 아니라 조회 곁에 둔다.
  const client = useQueryClient()
  const droppedKey = useMemo(() => [...starterKeys.all, 'scatter-dropped', frame], [frame])
  const dropped = useQuery({ queryKey: droppedKey, queryFn: () => 0, enabled: false, initialData: 0, gcTime: 0 }).data

  // 답을 받을 때마다 한 번, 기억의 고른 것을 그 답에 맞춘다(브라우저 기억만 바뀐다).
  const applied = useRef(0)
  const { data, dataUpdatedAt } = found
  useEffect(() => {
    if (data === undefined || applied.current === dataUpdatedAt) return
    applied.current = dataUpdatedAt
    const now = readStarter().draft
    if (now === null) return
    const { next, dropped: lost } = reconcileScatter(now.scatter, data.bundles)
    // 이미 이은 것은 서버가 다시 내지 않는다 — 그것을 '빠졌다'고 알리지 않는다.
    client.setQueryData(droppedKey, now.scatterDone ? 0 : lost)
    saveDraft({ scatter: next, scatterDone: now.scatterDone && next.picks.length === 0 })
  }, [client, data, dataUpdatedAt, droppedKey])

  const scatter: StarterScatter = draft.scatter ?? { picks: [], no: [], seen: [] }
  const change = (next: ScatterPicks) => saveDraft({ scatter: { ...scatter, ...next }, scatterDone: draft.scatterDone && next.picks.length === 0 })
  const again = () => void found.refetch()

  const back = (
    <Button type="button" variant="outline" onClick={() => saveDraft({ step: 'frame' })}>
      {T.back}
    </Button>
  )
  const next = (
    <Button type="button" onClick={() => saveDraft({ step: 'bind' })} data-testid="starter-scatter-next">
      {T.next}
    </Button>
  )
  const skip = (
    <Button
      type="button"
      variant="ghost"
      onClick={() =>
        // 체크된 것도 풀고 넘어간다. 본 묶음은 본 것으로 적어, 돌아왔을 때 다시 저절로 체크되지 않게 한다.
        saveDraft({
          step: 'bind',
          scatter: { picks: [], no: scatter.no, seen: [...new Set([...(data?.bundles.map((bundle) => bundle.key) ?? []), ...scatter.seen])] },
        })
      }
      data-testid="starter-scatter-skip"
    >
      {T.skip}
    </Button>
  )

  const head = (
    <>
      <h2 {...STEP_FOCUS} className="text-base font-semibold outline-none">
        {T.title}
      </h2>
      <p className="text-sm">{T.effect}</p>
      <Note>{T.scopeNote}</Note>
    </>
  )

  if (noFrame) {
    return (
      <section className="space-y-3" data-testid="starter-scatter">
        <h2 {...STEP_FOCUS} className="text-base font-semibold outline-none">
          {T.title}
        </h2>
        <p className="text-sm" data-testid="starter-scatter-no-frame">
          {FRAME.scatterNoFrame}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3">
          {back}
          <Button
            type="button"
            onClick={() => saveDraft({ step: 'bind', ...(draft.scatterDone ? {} : { scatter: null }) })}
            data-testid="starter-scatter-next"
          >
            {T.next}
          </Button>
        </div>
      </section>
    )
  }

  if (found.isPending || (found.isFetching && data === undefined)) {
    return (
      <section className="space-y-3" data-testid="starter-scatter">
        {head}
        <Loading text={T.loading} />
        <div className="flex flex-wrap items-center gap-3">{back}</div>
      </section>
    )
  }

  if (data === undefined) {
    return (
      <section className="space-y-3" data-testid="starter-scatter">
        {head}
        <div className="space-y-2" data-testid="starter-scatter-failed">
          <Warning>{T.failed}</Warning>
          <ErrorNote error={found.error} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={again}>
            {T.again}
          </Button>
          {back}
          {skip}
        </div>
      </section>
    )
  }

  const empty = data.bundles.length === 0
  return (
    <section className="space-y-3" data-testid="starter-scatter">
      {head}
      {found.isFetching && <Loading text={T.loading} />}
      {/* 다시 찾기가 실패했으면 앞의 답을 그대로 두고 알린다. */}
      {found.isError && <ErrorNote error={found.error} />}
      {empty && (
        <p className="text-sm" data-testid="starter-scatter-empty">
          {T.empty}
        </p>
      )}
      <ScatterBundles data={data} frame={frame} stamp={dataUpdatedAt} state={draft.scatter ?? NOTHING} max={STARTER_MAX_PICKED} onChange={change} onAgain={again} />
      {empty && <Note>{T.emptyNote}</Note>}
      {dropped > 0 && (
        <p role="status" className="text-sm" data-testid="starter-scatter-dropped">
          {T.pickedDropped(formatCount(dropped))}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
        <Button type="button" variant="ghost" size="sm" disabled={found.isFetching} onClick={again}>
          {T.again}
        </Button>
        <div className="flex flex-wrap items-center gap-3">
          {!empty && skip}
          {back}
          {next}
        </div>
      </div>
      {!empty && <Note>{T.skipNote}</Note>}
    </section>
  )
}
