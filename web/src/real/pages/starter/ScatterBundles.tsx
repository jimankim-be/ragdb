import { useState } from 'react'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import type { ScatterBundle, ScatterClueKind, ScatteredResponse } from '../../api/projects'
import { ErrorNote, Loading, Note } from '../../parts'
import { useScatteredItems } from '../../starter/queries'
import { answerOf, idsOf, pickedCount, toggleItem, toggleNo, toggleYes, type ScatterPicks } from '../../starter/scatter'
import { STARTER } from '../../starter/text'

const T = STARTER.scatter
const CLUE_ORDER: readonly ScatterClueKind[] = ['repo', 'ticket', 'name', 'folder', 'words', 'copy']
const CLUE_NAME: Record<Exclude<ScatterClueKind, 'words' | 'copy'>, string> = {
  repo: T.clueRepo,
  ticket: T.clueTicket,
  name: T.clueName,
  folder: T.clueFolder,
}
const TIER_NAME = { sure: T.sure, likely: T.likely, ask: T.ask } as const

/** 묶음이 왜 걸렸는지 한 줄로 */
function whyOf(bundle: ScatterBundle): string {
  const { kind, text } = bundle.clue
  const main =
    kind === 'copy'
      ? T.whyCopy
      : kind === 'words'
        ? T.whyWords(text)
        : kind === 'ticket'
          ? T.whyTicket(text)
          : kind === 'repo'
            ? T.whyRepo(text)
            : kind === 'folder'
              ? T.whyFolder(text)
              : T.whyName(text)
  return bundle.more.length > 0 ? `${main} · ${T.whyMore}` : main
}

/** 쓴 단서를 종류별로 모아 한 줄씩 */
function clueLines(data: ScatteredResponse): string[] {
  const lines: string[] = []
  for (const kind of CLUE_ORDER) {
    const clues = data.clues.filter((clue) => clue.kind === kind)
    if (clues.length === 0) continue
    if (kind === 'words') lines.push(T.clueWords(formatCount(clues.reduce((sum, clue) => sum + clue.count, 0)), clues.map((clue) => clue.text).filter((text) => text !== '').join(' · ')))
    else if (kind === 'copy') lines.push(T.clueCopy)
    else lines.push(`${CLUE_NAME[kind]} ${clues.map((clue) => clue.text).join(' · ')}`)
  }
  return lines
}

/**
 * 흩어진 것의 묶음 목록 — 걸음 3과 「프로젝트」 화면의 '흩어진 것 다시 찾기'가 함께 쓴다.
 * 고른 것(state)과 바꾸는 함수(onChange)는 밖에서 받는다: 걸음 3은 브라우저 기억에, 「프로젝트」 화면은 화면의 상태에 둔다.
 * 이 부품이 보내는 요청은 묶음을 열 때의 GET 하나뿐이다. 잇는 요청은 보내지 않는다.
 */
export function ScatterBundles({
  data,
  frame,
  stamp,
  state,
  max,
  onChange,
  onAgain,
  cluesNone = T.cluesNone,
}: {
  /** 단서를 하나도 뽑지 못했을 때의 문장(「프로젝트」 화면은 '뼈대' 대신 제 말로 적는다) */
  cluesNone?: string
  data: ScatteredResponse
  /** 찾기의 조회 글(묶음을 열 때 같은 글로 묻는다) */
  frame: string
  /** 이 답이 온 때 */
  stamp: number
  state: ScatterPicks
  /** 한 번에 고를 수 있는 자료 수 */
  max: number
  onChange: (next: ScatterPicks) => void
  onAgain: () => void
}) {
  // 묶음은 하나씩만 연다 — 서버가 묶음 하나의 목록을 줄 때마다 찾기를 통째로 다시 한다.
  const [open, setOpen] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const lines = clueLines(data)

  const change = (next: ScatterPicks | null) => {
    if (next === null) {
      setFull(true)
      return
    }
    setFull(false)
    onChange(next)
  }

  const all = pickedCount(state.picks)
  const sure = pickedCount(state.picks.filter((pick) => data.bundles.some((bundle) => bundle.key === pick.key && bundle.confidence === 'sure')))

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-sm" data-testid="starter-clues">
        {lines.length === 0 ? (
          <p>{cluesNone}</p>
        ) : (
          <p>
            <span className="font-medium">{T.cluesHead}</span> — {lines.join(' / ')}
          </p>
        )}
        {data.dropped.length > 0 && <Note>{T.cluesDropped(data.dropped.map((one) => one.text).join(' · '))}</Note>}
      </div>

      {data.bundles.length > 0 && (
        <>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{T.legend}</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              <li>{T.legendSure}</li>
              <li>{T.legendLikely}</li>
              <li>{T.legendAsk}</li>
            </ul>
            <Note className="mt-1">{T.legendNote}</Note>
          </details>

          <ul className="space-y-2" data-testid="starter-bundles">
            {data.bundles.map((bundle) => (
              <BundleLine
                key={bundle.key}
                bundle={bundle}
                frame={frame}
                stamp={stamp}
                state={state}
                open={open === bundle.key}
                onOpen={(on) => setOpen(on ? bundle.key : null)}
                onYes={() => change(toggleYes(state, bundle, max))}
                onNo={() => change(toggleNo(state, bundle.key))}
                onItem={(itemId, on) => change(toggleItem(state, bundle, itemId, on, max))}
                onAgain={onAgain}
              />
            ))}
          </ul>

          {data.hidden.bundles > 0 && (
            <Note>{T.bundlesCut(formatCount(data.bundles.length), formatCount(data.hidden.bundles), formatCount(data.hidden.items))}</Note>
          )}
        </>
      )}
      {data.scanned.truncated && <Note>{T.scanCut(formatCount(data.scanned.candidates))}</Note>}

      {data.bundles.length > 0 && (
        <div className="space-y-1">
          <p role="status" className="text-sm font-medium" data-testid="starter-scatter-picked">
            {T.picked(formatCount(all), formatCount(sure), formatCount(all - sure))}
          </p>
          <Note>{T.pickedHint}</Note>
          {full && (
            <p role="alert" className="text-sm" data-testid="starter-scatter-max">
              {T.maxPicked(formatCount(max))}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function BundleLine({
  bundle,
  frame,
  stamp,
  state,
  open,
  onOpen,
  onYes,
  onNo,
  onItem,
  onAgain,
}: {
  bundle: ScatterBundle
  frame: string
  stamp: number
  state: ScatterPicks
  open: boolean
  onOpen: (on: boolean) => void
  onYes: () => void
  onNo: () => void
  onItem: (itemId: string, on: boolean) => void
  onAgain: () => void
}) {
  const answer = answerOf(state, bundle.key)
  const picked = idsOf(state, bundle.key)
  const why = whyOf(bundle)
  const panel = `starter-bundle-${bundle.key}`
  const partial = answer === 'yes' && picked.length < bundle.itemIds.length

  return (
    <li className="space-y-2 rounded-md border bg-card px-3 py-2 text-sm" data-testid="starter-bundle" data-key={bundle.key} data-confidence={bundle.confidence} data-answer={answer}>
      <p className="break-all">
        {/* 단의 이름은 글로 적는다(색만으로 가르지 않는다). */}
        <span className="mr-2 rounded border px-1.5 py-0.5 text-xs font-semibold" data-testid="starter-bundle-tier">
          {TIER_NAME[bundle.confidence]}
        </span>
        {why} · {T.count(formatCount(bundle.count))}
      </p>
      {bundle.places.length > 0 && (
        <p className="text-xs break-all text-muted-foreground">
          {T.places(bundle.places.map((place) => T.placeOne(place.sourceName, formatCount(place.count))).join(' · '))}
        </p>
      )}
      {bundle.otherProjects.length > 0 ? (
        <p className="text-xs" data-testid="starter-bundle-ask">
          {T.askOther(bundle.otherProjects.map((one) => one.name).join(' · '))}
        </p>
      ) : (
        bundle.askReason === 'weak' && (
          <p className="text-xs" data-testid="starter-bundle-ask">
            {T.askWeak}
          </p>
        )
      )}
      {bundle.samples.length > 0 && <p className="text-xs break-all text-muted-foreground">{bundle.samples.map((sample) => sample.fileName).join(' · ')}</p>}
      {bundle.truncated && <Note>{T.bundleCut(formatCount(bundle.count), formatCount(bundle.itemIds.length))}</Note>}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant={answer === 'yes' ? 'default' : 'outline'} aria-pressed={answer === 'yes'} aria-label={T.yesLabel(why)} onClick={onYes}>
          {T.yes}
          {answer === 'yes' && <span aria-hidden="true"> ✓</span>}
        </Button>
        <Button type="button" size="sm" variant={answer === 'no' ? 'secondary' : 'outline'} aria-pressed={answer === 'no'} aria-label={T.noLabel(why)} onClick={onNo}>
          {T.no}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-auto min-h-8 text-left whitespace-normal" aria-expanded={open} aria-controls={panel} onClick={() => onOpen(!open)} data-testid="starter-bundle-open">
          <span aria-hidden="true">{open ? '▾ ' : '▸ '}</span>
          {T.open}
        </Button>
        {partial && (
          <span className="text-xs text-muted-foreground" data-testid="starter-bundle-part">
            {T.openCount(formatCount(picked.length), formatCount(bundle.itemIds.length))}
          </span>
        )}
      </div>

      {open && (
        <div id={panel} data-testid="starter-bundle-items">
          <BundleItems bundle={bundle} frame={frame} stamp={stamp} picked={picked} onItem={onItem} onAgain={onAgain} />
        </div>
      )}
    </li>
  )
}

/** 묶음을 열었을 때만 그린다 — 그때 GET 하나가 나간다 */
function BundleItems({
  bundle,
  frame,
  stamp,
  picked,
  onItem,
  onAgain,
}: {
  bundle: ScatterBundle
  frame: string
  stamp: number
  picked: readonly string[]
  onItem: (itemId: string, on: boolean) => void
  onAgain: () => void
}) {
  const items = useScatteredItems(frame, bundle.key, stamp, true)
  if (items.isPending) return <Loading />
  if (items.isError) {
    const gone = items.error instanceof ApiError && items.error.status === 404
    return (
      <div className="space-y-2">
        {gone ? <p role="status">{T.bundleGone}</p> : <p>{T.itemsFailed}</p>}
        {!gone && <ErrorNote error={items.error} />}
        <Button type="button" size="sm" variant="outline" onClick={gone ? onAgain : () => void items.refetch()}>
          {T.again}
        </Button>
      </div>
    )
  }
  // 고를 수 있는 것은 이 묶음의 답에 든 자료뿐이다(그 사이 서버의 줄이 달라졌어도 화면에 보인 것만 고른다).
  const rows = items.data.rows.filter((row) => bundle.itemIds.includes(row.itemId))
  return (
    <ul className="space-y-1">
      {rows.map((row) => (
        <li key={row.itemId} className="rounded border px-2 py-1" data-testid="starter-bundle-item">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              aria-label={T.itemCheck(row.fileName)}
              checked={picked.includes(row.itemId)}
              onChange={(event) => onItem(row.itemId, event.target.checked)}
            />
            <span className="min-w-0 flex-1 space-y-0.5">
              <span className="block font-medium break-all">{row.fileName}</span>
              {row.title !== null && row.title !== '' && <span className="block text-xs break-all">{row.title}</span>}
              <span className="block text-xs break-all text-muted-foreground">
                {row.sourceName} · {row.path}
              </span>
              {row.clues.length > 0 && (
                <span className="block text-xs break-all text-muted-foreground">
                  {row.clues
                    .map((clue) => (clue.kind === 'copy' ? T.whyCopy : clue.kind === 'words' ? T.whyWords(clue.text) : `${CLUE_NAME[clue.kind]} ${clue.text}`))
                    .join(' · ')}
                </span>
              )}
              {row.otherProjects.length > 0 && <span className="block text-xs">{T.itemOther(row.otherProjects.map((one) => one.name).join(' · '))}</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}
