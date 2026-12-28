import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { classifyKeys, type ProjectRow } from '../../api/classify'
import type { SurveyRepoRow } from '../../api/starter'
import { ErrorNote, Note, Warning } from '../../parts'
import { starterDonePath } from '../../screens'
import { FRAME } from '../../starter/frame-text'
import { SCATTER_ROW_ID, TAKE_ROW_ID, runBind, type BindRow } from '../../starter/bind'
import { STEP_FOCUS, useStepFocus } from '../../starter/focus'
import { finishDraft, newRunId, readStarter, sameTake, saveDraft, scatterIds, type StarterDraft } from '../../starter/memory'
import { takeSkippedKey, totalOf, type PickedRow } from '../../starter/queries'
import { STARTER } from '../../starter/text'
import { UndoBox } from './UndoBox'

type RowState = 'wait' | 'link' | 'done' | 'failed'

/** 화면의 줄: 뼈대의 줄(저장소 · 폴더)과, 고른 것이 있으면 흩어진 줄 하나 */
interface ViewRow {
  kind: BindRow['kind']
  id: string
  name: string
  count: number | null
}

interface RunView {
  /**
   * running: 묶는 중 · partial: 도중 실패나 멈춤(프로젝트는 있다) · nothing: 만들지 못했고 바뀐 것이 없다 ·
   * unknown: 만들어졌는지 확인하지 못했다 · ask: 같은 이름의 빈 프로젝트가 있어 묻는다
   */
  phase: 'running' | 'partial' | 'nothing' | 'unknown' | 'ask'
  created: boolean
  rows: Record<string, { state: RowState; text: string }>
  error: unknown
  existing: ProjectRow | null
}

function keyOf(row: Pick<BindRow, 'kind' | 'id'>): string {
  return `${row.kind}:${row.id}`
}

function linkedIn(draft: StarterDraft, row: Pick<BindRow, 'kind' | 'id'>): boolean {
  if (row.kind === 'scattered') return draft.scatterDone
  // 받기는 보냈는지만 안다. 다시 보내도 새로 시작하지 않으므로 끝난 줄로 치지 않는다.
  if (row.kind === 'take') return false
  return (row.kind === 'repo' ? draft.done.repoIds : draft.done.sourceIds).includes(row.id)
}

function labelOf(row: ViewRow): string {
  if (row.kind === 'scattered') return STARTER.bind.listScattered
  if (row.kind === 'take') return FRAME.runTake(row.name)
  return `${row.kind === 'repo' ? STARTER.bind.listRepo : STARTER.bind.listSource} · ${row.name}`
}

/**
 * 걸음 4 · 묶기. 누르기 전에는 무엇이 일어나는지만 보이고, **단추를 눌러야 바꾸는 요청이 처음 나간다.**
 * 누르면 프로젝트를 만들고(아직 없을 때) 뼈대의 줄마다 통째로 잇고, 흩어진 데서 고른 자료를 잇고, 받지 않은 저장소의 받기를 시작한다.
 * 한 데까지는 그때마다 기억에 적어, 도중에 멈춰도 이어 할 수 있다.
 */
export function BindStep({
  draft,
  name,
  rows,
  surveyRepos,
}: {
  draft: StarterDraft
  name: string
  rows: readonly PickedRow[]
  /** 아직 받지 않은 저장소(받을 것의 이름을 찾는 데만 쓴다) */
  surveyRepos: readonly SurveyRepoRow[]
}) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [run, setRun] = useState<RunView | null>(null)
  const [stopping, setStopping] = useState(false)
  const [undone, setUndone] = useState<number | null>(null)
  // 두 번 눌러도 한 번만: 단추가 꺼지기 전에 들어온 두 번째 누름도 이 잠금이 막는다.
  const lock = useRef(false)
  const stop = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      // 화면을 떠나면 지금 요청이 끝난 뒤 멈춘다. 한 데까지는 기억에 남는다.
      mounted.current = false
      stop.current = true
    }
  }, [])

  // 걸음 안에서 화면이 바뀔 때(묶는 중 · 도중 · 묻기 · 되돌린 뒤) 초점을 그 화면의 머리로 옮긴다.
  useStepFocus(`${run?.phase ?? 'idle'}:${undone === null ? '' : 'undone'}`)

  const made = draft.projectId !== null
  const repos = rows.filter((row) => row.kind === 'repo').length
  const sources = rows.length - repos
  const total = totalOf(rows)
  // 흩어진 데서 고른 것. 이미 이은 뒤(다시 들어온 초안)에는 보낼 것이 없다.
  const pickedIds = scatterIds(draft.scatter)
  const toSend = draft.scatterDone ? 0 : pickedIds.length
  const scatterShown = draft.scattered + toSend
  const allRows: ViewRow[] = [
    ...rows,
    ...(toSend > 0 || (draft.scatterDone && draft.scattered > 0)
      ? [{ kind: 'scattered' as const, id: SCATTER_ROW_ID, name: '', count: toSend > 0 ? toSend : draft.scattered }]
      : []),
    ...(draft.take.length > 0 ? [{ kind: 'take' as const, id: TAKE_ROW_ID, name: formatCount(draft.take.length), count: draft.take.length }] : []),
  ]
  // 이름을 아는 것은 이제 받을 것, 모르는 것은 앞서 받기로 넘긴 것이다(다시 보내면 받지 않고 잇기만 한다).
  const toTake = surveyRepos.filter((row) => draft.take.some((one) => sameTake(one, row)))
  const retake = draft.take.length - toTake.length
  const counts = [repos === 0 ? null : formatCount(repos), sources === 0 ? null : formatCount(sources)] as const
  const items = total === null ? null : formatCount(total)

  const setRow = (row: Pick<BindRow, 'kind' | 'id'>, state: RowState, text: string) =>
    setRun((now) => (now === null ? now : { ...now, rows: { ...now.rows, [keyOf(row)]: { state, text } } }))

  const go = async () => {
    if (lock.current) return
    const before = readStarter().draft
    if (before === null) return
    lock.current = true
    stop.current = false
    setStopping(false)
    setUndone(null)
    const triedBefore = before.tried
    // 실행 표시는 묶기를 처음 누를 때 짓는다. 이 틀이 이은 것에 남겨, 되돌리기가 그것만 빼게 한다.
    const runId = before.run ?? newRunId()
    saveDraft({ tried: true, run: runId })
    const sendIds = before.scatterDone ? [] : scatterIds(before.scatter)
    // 이 실행이 적어도 되는 초안인가. 화면을 떠난 뒤에도 보내 둔 요청 하나는 끝까지 가므로, 그 사이 사용자가
    // 초안을 버리거나 새로 시작했으면(이름이나 프로젝트가 달라졌으면) 그 초안에는 적지 않는다.
    let projectId = before.projectId
    const owned = () => {
      const now = readStarter().draft
      return now !== null && now.projectId === projectId && (projectId !== null || now.name === before.name)
    }

    const first: RunView['rows'] = {}
    for (const row of allRows) {
      first[keyOf(row)] = linkedIn(before, row)
        ? { state: 'done', text: STARTER.frame2.alreadyLinked }
        : { state: 'wait', text: STARTER.run.wait }
    }
    setRun({ phase: 'running', created: before.projectId !== null, rows: first, error: null, existing: null })

    const result = await runBind(
      {
        name: before.name,
        type: before.type,
        projectId: before.projectId,
        rows: rows.map((row) => ({ kind: row.kind, id: row.id, expected: row.count ?? 0 })),
        done: before.done,
        runId,
        scatterIds: sendIds,
        scatterDone: before.scatterDone,
        take: before.take,
      },
      (event) => {
        if (event.type === 'created') {
          // 만든 것은 곧바로 기억에 적는다(이름은 지우고 id 만). 고르개 목록에 새 프로젝트가 나오게 한다.
          // 그 사이 초안이 다른 것이 됐으면 붙이지 않고, 뒤의 요청도 보내지 않는다(프로젝트는 고르개에 보인다).
          if (owned()) saveDraft({ projectId: event.projectId, name: null })
          else stop.current = true
          projectId = event.projectId
          void client.invalidateQueries({ queryKey: classifyKeys.all })
          setRun((now) => (now === null ? now : { ...now, created: true }))
        } else if (event.type === 'link' && event.row.kind === 'take') {
          // 답을 받지 못해도 서버에서는 시작됐을 수 있다. 되돌리기 길이 남게 보내기 전에 적는다.
          if (owned()) saveDraft({ takeSent: true })
          setRow(event.row, 'link', FRAME.runTaking)
        } else if (event.type === 'taken') {
          setRow(event.row, 'done', FRAME.runTaken(formatCount(event.started)))
        } else if (event.type === 'link') {
          setRow(
            event.row,
            'link',
            event.sent === undefined || event.total === undefined ? STARTER.run.linking : STARTER.run.link(formatCount(event.sent), formatCount(event.total)),
          )
        } else {
          const now = readStarter().draft
          if (now !== null && owned()) {
            if (event.row.kind === 'scattered') {
              saveDraft({
                scatterDone: true,
                scattered: now.scattered + event.row.expected,
                scatterLinked: now.scatterLinked + event.changed,
                linked: now.linked + event.changed,
              })
            } else {
              const done =
                event.row.kind === 'repo'
                  ? { ...now.done, repoIds: [...now.done.repoIds, event.row.id] }
                  : { ...now.done, sourceIds: [...now.done.sourceIds, event.row.id] }
              saveDraft({ done, linked: now.linked + event.changed })
            }
          }
          setRow(event.row, 'done', event.changed === 0 ? STARTER.run.rowDoneNone : STARTER.run.rowDone(formatCount(event.changed)))
        }
      },
      () => stop.current,
    )
    lock.current = false
    setStopping(false)

    if (result.ok) {
      // 프로젝트의 자료 수, 고르개, 다른 화면의 수가 모두 달라졌다.
      void client.invalidateQueries()
      // 화면을 떠난 뒤에 끝났으면 끝낸 것으로 옮기지 않는다(줄은 이미 '이었습니다'로 적혀 있다) — 돌아와 한 번 더 누르면 끝난다.
      if (!mounted.current || !owned()) return
      const after = readStarter().draft
      finishDraft(total === null ? 0 : total + (after?.scattered ?? 0), result.skipped.length)
      // 까닭에는 저장소의 이름이 들 수 있어 기억에 적지 않고, 이어지는 끝 화면에만 넘긴다.
      client.setQueryData(takeSkippedKey(result.projectId), result.skipped)
      void navigate(starterDonePath(result.projectId), { replace: true, state: { arrived: true } })
      return
    }
    if (result.at === 'clash') {
      void client.invalidateQueries({ queryKey: classifyKeys.all })
      // 만들기 요청이 나가지 않았거나 거절됐다 — '누른 적이 있다'는 표시를 앞의 값으로 돌린다.
      if (owned()) saveDraft({ tried: triedBefore })
      // 묶기를 누른 적이 있고 같은 이름의 프로젝트가 비어 있으면, 방금 만들다 끊긴 것일 수 있다. 짐작해 잇지 않고 묻는다.
      if (triedBefore && result.existing !== null && result.existing.items === 0) {
        setRun((now) => (now === null ? now : { ...now, phase: 'ask', existing: result.existing }))
      } else {
        setRun(null)
        if (owned()) saveDraft({ step: 'name' })
      }
      return
    }
    if (result.at === 'create') {
      // 만들어지지 않은 것이 확실하면 표시를 돌린다. 확인하지 못했으면 그대로 둔다(선반이 '바뀐 것이 없다'고 말하지 않게).
      if (result.certain && owned()) saveDraft({ tried: triedBefore })
      setRun((now) => (now === null ? now : { ...now, phase: result.certain ? 'nothing' : 'unknown', error: result.error }))
      return
    }
    // 프로젝트가 있는 채로 끝까지 가지 못했다(멈춤 · 줄 실패): 그 프로젝트의 자료 수가 달라졌으므로 고르개의 수를 다시 받는다.
    if (result.projectId !== null) void client.invalidateQueries({ queryKey: classifyKeys.all })
    if (result.at === 'stopped') {
      // 프로젝트를 만들기 전에 멈췄으면 바뀐 것이 없다 — 누르기 전으로 돌아간다.
      if (result.projectId === null) {
        if (owned()) saveDraft({ tried: triedBefore })
        setRun(null)
        return
      }
      // 멈춘 줄에서 앞의 묶음이 이은 것도 한 데까지에 센다(이어 하면 서버가 그 묶음을 0 으로 답한다).
      if (owned()) saveDraft({ linked: before.linked + result.linked })
      setRun((now) => (now === null ? now : { ...now, phase: 'partial', error: null }))
      return
    }
    // 이 줄에서 앞의 묶음이 이은 것도 한 데까지에 센다.
    if (owned()) saveDraft({ linked: before.linked + result.linked })
    setRun((now) =>
      now === null
        ? now
        : {
            ...now,
            phase: 'partial',
            error: result.error,
            rows: { ...now.rows, [keyOf(result.row)]: { state: 'failed', text: STARTER.run.rowFailed } },
          },
    )
  }

  // 되돌리기가 끝났다: 이은 줄이 없다. 프로젝트는 남아 있으므로 초안은 그대로 둔다.
  const afterUndo = (unlinked: number) => {
    if (readStarter().draft?.projectId === draft.projectId) {
      saveDraft({ done: { repoIds: [], sourceIds: [] }, linked: 0, scatterDone: false, scattered: 0, scatterLinked: 0, takeSent: false })
    }
    setRun(null)
    setUndone(unlinked)
  }
  // 되돌리기가 도중에 끊겼다: 어느 줄이 빠졌는지 모르므로 '이은 줄'을 모두 비운다. 잇기는 다시 보내도 안전하다 —
  // 이어서 묶으면 전부 다시 잇고, 서버는 아직 이어져 있는 것을 세지 않는다.
  const afterPartialUndo = (unlinked: number) => {
    const now = readStarter().draft
    if (now === null || now.projectId !== draft.projectId) return
    saveDraft({ done: { repoIds: [], sourceIds: [] }, linked: Math.max(0, now.linked - unlinked), scatterDone: false, scattered: 0, scatterLinked: 0 })
    setRun((view) =>
      view === null
        ? view
        : { ...view, rows: Object.fromEntries(allRows.map((row) => [keyOf(row), { state: 'wait' as const, text: STARTER.run.wait }])) },
    )
  }
  const undoBox = draft.projectId !== null && (
    <UndoBox
      projectId={draft.projectId}
      name={name}
      run={draft.run}
      rows={rows}
      openLabel={STARTER.partial.undo}
      taken={draft.takeSent ? draft.take.length : 0}
      onPartial={afterPartialUndo}
      onDone={afterUndo}
    />
  )
  const errorNote = (error: unknown) => error !== null && <ErrorNote error={error} />

  const backToScatter = (
    <Button
      type="button"
      variant="outline"
      onClick={() => {
        setRun(null)
        saveDraft({ step: 'scatter' })
      }}
    >
      {STARTER.bind.backScatter}
    </Button>
  )
  const backToFrame = (
    <Button
      type="button"
      variant="outline"
      onClick={() => {
        setRun(null)
        saveDraft({ step: 'frame' })
      }}
    >
      {run?.phase === 'partial' ? STARTER.partial.edit : STARTER.bind.back}
    </Button>
  )

  const runList = run !== null && (
    <ol className="space-y-1 text-sm" data-testid="starter-run">
      <li className="flex flex-wrap justify-between gap-2 rounded-md border bg-card px-3 py-1.5" data-state={run.created ? 'done' : run.phase === 'running' ? 'link' : 'failed'} data-testid="starter-run-create">
        <span>{STARTER.run.create}</span>
        <span className="text-muted-foreground">{run.created ? STARTER.run.created : run.phase === 'running' ? STARTER.run.creating : STARTER.run.rowFailed}</span>
      </li>
      {allRows.map((row) => {
        const view = run.rows[keyOf(row)]
        return (
          <li
            key={keyOf(row)}
            className="flex flex-wrap justify-between gap-2 rounded-md border bg-card px-3 py-1.5"
            data-state={view?.state ?? 'wait'}
            data-kind={row.kind}
            data-testid="starter-run-row"
          >
            <span className="break-all">{labelOf(row)}</span>
            <span className="text-muted-foreground">{view?.text ?? STARTER.run.wait}</span>
          </li>
        )
      })}
    </ol>
  )

  if (run !== null && run.phase === 'running') {
    const rowsDone = allRows.filter((row) => run.rows[keyOf(row)]?.state === 'done').length
    return (
      <section className="space-y-3" data-testid="starter-bind">
        <p {...STEP_FOCUS} className="text-sm outline-none" data-testid="starter-progress">
          {STARTER.run.lead}
        </p>
        {/* 줄마다의 글은 알리지 않고, 몇 줄이 끝났는지만 조용히 알린다. */}
        <p role="status" className="text-sm text-muted-foreground" data-testid="starter-progress-count">
          {STARTER.run.progress(formatCount(rowsDone), formatCount(allRows.length))}
        </p>
        {runList}
        <Button
          type="button"
          variant="outline"
          disabled={stopping}
          onClick={() => {
            // 지금 보낸 요청이 끝나면 멈춘다.
            stop.current = true
            setStopping(true)
          }}
        >
          {stopping ? STARTER.run.stopping : STARTER.run.stop}
        </Button>
      </section>
    )
  }

  if (run !== null && run.phase === 'ask' && run.existing !== null) {
    const existing = run.existing
    return (
      <section className="space-y-3" data-testid="starter-bind">
        <div
          {...STEP_FOCUS}
          role="group"
          aria-label={STARTER.clash.title}
          className="space-y-3 rounded-lg border bg-card p-3 text-sm outline-none"
          data-testid="starter-clash-ask"
        >
          <p>{STARTER.clash.ask(existing.name)}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                saveDraft({ projectId: existing.id, name: null })
                void go()
              }}
            >
              {STARTER.clash.adopt}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setRun(null)
                saveDraft({ step: 'name' })
              }}
            >
              {STARTER.clash.rename}
            </Button>
          </div>
        </div>
      </section>
    )
  }

  if (run !== null && run.phase === 'partial' && draft.projectId !== null) {
    const rowsDone = allRows.filter((row) => linkedIn(draft, row)).length
    return (
      <section className="space-y-3" data-testid="starter-bind">
        <div {...STEP_FOCUS} className="space-y-3 outline-none" data-testid="starter-partial">
          <Warning>{STARTER.partial.lead}</Warning>
          <p className="text-sm" data-testid="starter-sofar">
            {STARTER.partial.sofar(formatCount(rowsDone), formatCount(allRows.length), formatCount(draft.linked))}
          </p>
          {errorNote(run.error)}
          {runList}
          <div className="flex flex-wrap items-start gap-2">
            <Button type="button" onClick={() => void go()} data-testid="starter-go">
              {STARTER.partial.resume}
            </Button>
            {undoBox}
            {backToFrame}
          </div>
          <Note>{STARTER.partial.note}</Note>
        </div>
      </section>
    )
  }

  // 누르기 전(또는 만들지 못해 바뀐 것이 없는 때)
  return (
    <section className="space-y-3" data-testid="starter-bind">
      <h2 {...STEP_FOCUS} className="text-base font-semibold outline-none">
        {STARTER.bind.title}
      </h2>
      {undone !== null && (
        <p role="status" className="text-sm" data-testid="starter-undone">
          {STARTER.undo.done(formatCount(undone), name)}
        </p>
      )}
      {run !== null && (run.phase === 'nothing' || run.phase === 'unknown') && (
        <div className="space-y-2" data-testid="starter-create-failed">
          <Warning>{run.phase === 'nothing' ? STARTER.partial.nothing : STARTER.partial.createUnknown}</Warning>
          {run.error !== null && <ErrorNote error={run.error} />}
        </div>
      )}
      <p className="text-sm font-medium" data-testid="starter-summary">
        {rows.length === 0
          ? FRAME.bindTakeOnly(name, made)
          : made
            ? STARTER.bind.summaryLinkOnly(name, counts[0], counts[1], items)
            : STARTER.bind.summary(name, counts[0], counts[1], items)}
      </p>
      {draft.take.length > 0 && (
        <p className="text-sm" data-testid="starter-summary-take">
          {toTake.length > 0 && FRAME.bindTake(formatCount(toTake.length))} {retake > 0 && FRAME.bindRetake(formatCount(retake))}
        </p>
      )}
      <p className="text-sm" data-testid="starter-summary-scatter">
        {toSend > 0
          ? STARTER.bind.scatterLine(formatCount(toSend))
          : draft.scatterDone && draft.scattered > 0
            ? STARTER.bind.scatterAlready(formatCount(draft.scattered))
            : STARTER.bind.scatterNone}
      </p>
      <details open={rows.length <= 10} className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">{STARTER.bind.listTitle}</summary>
        <ul className="mt-1 space-y-0.5 pl-4" data-testid="starter-bind-list">
          {rows.map((row) => (
            <li key={keyOf(row)} className="break-all">
              {row.kind === 'repo' ? STARTER.bind.listRepo : STARTER.bind.listSource} · {row.name} ·{' '}
              {row.count === null
                ? STARTER.frame2.countUnknown
                : row.kind === 'repo'
                  ? STARTER.frame2.repoCount(formatCount(row.count))
                  : STARTER.frame2.sourceCount(formatCount(row.count))}
              {linkedIn(draft, row) && ` · ${STARTER.frame2.alreadyLinked}`}
            </li>
          ))}
          {toTake.map((row) => (
            <li key={`${row.surveyId}:${row.seq}`} className="break-all">
              {FRAME.listTake} · {row.name}
            </li>
          ))}
          {retake > 0 && <li>{FRAME.listRetake(formatCount(retake))}</li>}
          {scatterShown > 0 && (
            <li>
              {STARTER.bind.listScattered} · {STARTER.scatter.count(formatCount(scatterShown))}
              {toSend === 0 && ` · ${STARTER.frame2.alreadyLinked}`}
            </li>
          )}
        </ul>
      </details>
      <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="starter-assure">
        {STARTER.bind.assure.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-start justify-end gap-2 border-t pt-3">
        {/* 도중에 끊긴 뒤 다시 들어온 화면에서도 되돌릴 수 있게(이었거나 받기를 보낸 것이 있을 때만). */}
        {(draft.takeSent || allRows.some((row) => linkedIn(draft, row))) && undoBox}
        {backToFrame}
        {backToScatter}
        <Button type="button" onClick={() => void go()} data-testid="starter-go">
          {made ? STARTER.bind.goLinkOnly : STARTER.bind.go}
        </Button>
      </div>
    </section>
  )
}
