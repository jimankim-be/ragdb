import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { LINK_CHUNK, fetchScattered, linkItems, scatterQuery, type ProjectDetail, type ScatteredResponse } from '../../api/projects'
import { ErrorNote, Loading, Section } from '../../parts'
import { PROJECTS } from '../../project/text'
import { useTouchedFocus } from '../../starter/focus'
import { STARTER_MAX_PICKED, readProjectNo, saveProjectNo } from '../../starter/memory'
import { pickedCount, reconcileScatter, type ScatterPicks } from '../../starter/scatter'
import { STARTER } from '../../starter/text'
import { ScatterBundles } from '../starter/ScatterBundles'
import { isFindState } from './go'

const T = PROJECTS
const NOTHING: ScatterPicks = { picks: [], no: [] }

/** 흩어진 것 다시 찾기. 단추를 누르거나, 「한눈에」의 [묶음으로 보기]로 왔을 때 찾는다 */
export function FindAgain({ detail }: { detail: ProjectDetail }) {
  const client = useQueryClient()
  const location = useLocation()
  const navigate = useNavigate()
  const projectId = detail.project.id
  const frame = scatterQuery({ projectId })
  const [found, setFound] = useState<{ data: ScatteredResponse; stamp: number } | null>(null)
  const [state, setState] = useState<ScatterPicks>(NOTHING)
  const [busy, setBusy] = useState<'find' | 'link' | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [linked, setLinked] = useState<number | null>(null)
  const { touch, focusIt } = useTouchedFocus()
  // [아님]이라 한 묶음은 이 브라우저가 프로젝트마다 기억한다(열쇠만) — 다시 찾을 때마다 같은 분류를 되풀이하지 않게.
  const change = (next: ScatterPicks) => {
    setState(next)
    saveProjectNo(projectId, next.no)
  }

  // 이 탭을 여는 것만으로는 찾지 않는다. 읽기만 하는 GET 하나.
  const find = async () => {
    if (busy !== null) return
    setBusy('find')
    setError(null)
    setLinked(null)
    try {
      const data = await fetchScattered(frame)
      // 고른 것은 이 화면의 상태에만 둔다. '확실' 묶음만 미리 체크하되, 전에 [아님]이라 한 묶음은 체크하지 않는다.
      const no = readProjectNo(projectId)
      const { next } = reconcileScatter({ picks: [], no, seen: [] }, data.bundles)
      setState({ picks: next.picks, no })
      setFound({ data, stamp: Date.now() })
    } catch (failed) {
      setError(failed)
    }
    setBusy(null)
  }

  const resultRef = useRef<HTMLDivElement | null>(null)
  const holdResult = useCallback(
    (element: HTMLDivElement | null) => {
      resultRef.current = element
      focusIt(element)
    },
    [focusIt],
  )

  // 이미 찾아 둔 것이 있으면 다시 찾지 않고 그리로 간다(골라 둔 것이 지워지지 않게).
  const arrive = async () => {
    if (found === null) await find()
    else resultRef.current?.focus()
  }

  // [묶음으로 보기]로 왔으면 누른 것이므로 바로 찾는다. 이동 상태는 곧바로 지운다(새로 고치거나 뒤로 왔을 때 또 찾지 않게).
  const asked = isFindState(location.state)
  const started = useRef(false)
  useEffect(() => {
    if (!asked) {
      // 이 탭은 감춰질 뿐 떼이지 않으므로, 다음에 누른 것도 받는다.
      started.current = false
      return
    }
    if (started.current) return
    started.current = true
    touch()
    void navigate(location.pathname, { replace: true, state: null })
    void arrive()
  })

  const ids = state.picks.flatMap((pick) => pick.ids)
  const link = async () => {
    if (busy !== null || ids.length === 0) return
    setBusy('link')
    setError(null)
    let changed = 0
    try {
      for (let from = 0; from < ids.length; from += LINK_CHUNK) {
        changed += (await linkItems(projectId, ids.slice(from, from + LINK_CHUNK), { via: 'scattered' })).changed
      }
      setFound(null)
      setState(NOTHING)
      setLinked(changed)
    } catch (failed) {
      setError(failed)
    }
    setBusy(null)
    // 이어진 수가 달라졌다: 이 화면의 수 · 고르개 · 다른 화면의 수.
    void client.invalidateQueries()
  }

  // 단서를 뽑을 곳이 없다: 이어진 저장소도, 단서의 재료가 되는 문서도 없다.
  const noFrame = found !== null && found.data.frame.repos === 0 && found.data.frame.docs === 0

  return (
    <Section title={T.again.title} testId="project-again">
      <p className="text-sm">{T.again.lead}</p>
      {found === null && (
        <Button
          ref={focusIt}
          type="button"
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={() => {
            touch()
            void find()
          }}
          data-testid="project-again-go"
        >
          {T.again.go}
        </Button>
      )}
      {busy === 'find' && <Loading text={STARTER.scatter.loading} />}
      {error !== null && <ErrorNote error={error} />}
      {linked !== null && (
        <p ref={focusIt} tabIndex={-1} role="status" className="text-sm outline-none" data-testid="project-again-linked">
          {linked === 0 ? T.again.linkedNone : T.again.linked(formatCount(linked))}
        </p>
      )}
      {found !== null && (
        <div ref={holdResult} tabIndex={-1} role="group" aria-label={T.again.title} className="space-y-3 outline-none" data-testid="project-again-result">
          {found.data.bundles.length === 0 && !noFrame && (
            <p className="text-sm" data-testid="project-again-empty">
              {T.again.empty}
            </p>
          )}
          {noFrame ? (
            <p className="text-sm" data-testid="project-again-no-frame">
              {T.again.noFrame}
            </p>
          ) : (
            <ScatterBundles data={found.data} frame={frame} stamp={found.stamp} state={state} max={STARTER_MAX_PICKED} onChange={change} onAgain={() => void find()} cluesNone={T.again.cluesNone} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            {ids.length > 0 && (
              <Button
                type="button"
                size="sm"
                className="h-auto min-h-8 text-left whitespace-normal"
                disabled={busy !== null}
                onClick={() => {
                  touch()
                  void link()
                }}
                data-testid="project-again-link"
              >
                {T.again.link(formatCount(pickedCount(state.picks)))}
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void find()}>
              {STARTER.scatter.again}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => {
                touch()
                setFound(null)
                setState(NOTHING)
              }}
            >
              {T.again.close}
            </Button>
          </div>
        </div>
      )}
    </Section>
  )
}
