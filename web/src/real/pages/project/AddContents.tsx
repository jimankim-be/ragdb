import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { copiesOf, hasNewerCopy } from '../../lib/repo-copies'
import { linkWhole, useProjectContents, type ProjectContentCounts } from '../../api/projects'
import { placeText } from '../../lib/text'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { PROJECTS } from '../../project/text'
import { REAL_PATHS } from '../../screens'
import { useTouchedFocus } from '../../starter/focus'
import { newRunId } from '../../starter/memory'
import { DidLine, type Did } from './DidLine'
import { didLink } from './did'
import { useLatest } from './latest'
import { ADD_PARAM } from './go'

const T = PROJECTS.add
/** 이보다 많으면 찾기 칸을 보인다 */
const FIND_FROM = 8

interface Row extends ProjectContentCounts {
  id: string
  label: string
  location: string
  /** 저장소만 있다 */
  remoteUrl?: string | null
  lastCommitAt?: string | null
}

/**
 * 받아 둔 저장소나 폴더를 이 프로젝트에 더하는 단추와 펼침. 펼침은 주소(?add=)에 남는다 — 「한눈에」의 빈 프로젝트가 여기로 바로 연다.
 * 처음에 체크된 줄은 없다. 누르면 줄마다 요청 하나로 통째로 잇고, 한 번에 되돌릴 수 있게 같은 실행 표시를 단다.
 */
export function AddContents({ projectId, kind, opener }: { projectId: string; kind: 'repo' | 'folder'; /** 여는 단추가 다른 데(화면의 머리) 있으면 그 id. 여기서는 그리지 않는다 */ opener?: string }) {
  const client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const open = params.get(ADD_PARAM) === kind
  const contents = useProjectContents(projectId, open)
  const [picked, setPicked] = useState<string[]>([])
  const [find, setFind] = useState('')
  const [busy, setBusy] = useState(false)
  const [did, setDid] = useState<Did | null>(null)
  const [error, setError] = useState<unknown>(null)
  const { touch, focusIt } = useTouchedFocus()
  const latest = useLatest()

  // 고른 저장소(?repo=)처럼 주소에 있는 다른 것은 남긴다. 잇는 사이에 바뀐 주소를 되돌리지 않게 지금 것을 본다.
  const now = useRef(params)
  useEffect(() => {
    now.current = params
  })
  const putOpen = (next: boolean) => {
    const query = new URLSearchParams(now.current)
    if (next) query.set(ADD_PARAM, kind)
    else query.delete(ADD_PARAM)
    setParams(query, { replace: true })
  }

  // 여는 단추가 다른 데 있을 수 있어, 펼침이 바뀐 것을 보고 새로 시작한다.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPicked([])
      setFind('')
      setError(null)
      setDid(null)
    }
  }
  const { claim } = latest
  const seenOpen = useRef(open)
  useEffect(() => {
    if (open && !seenOpen.current) claim()
    seenOpen.current = open
  }, [claim, open])

  const close = () => {
    setPicked([])
    setError(null)
    putOpen(false)
    if (opener !== undefined) document.getElementById(opener)?.focus()
  }

  const received: Row[] | undefined = kind === 'repo' ? contents.data?.repos : contents.data?.folders
  const rows = received?.filter((row) => row.unlinked + row.removed > 0) ?? []
  const word = find.trim().toLowerCase()
  const shown = word === '' ? rows : rows.filter((row) => row.label.toLowerCase().includes(word) || placeText(row.location).toLowerCase().includes(placeText(word)))
  const chosen = picked.filter((id) => rows.some((row) => row.id === id))

  const go = async () => {
    if (busy || chosen.length === 0) return
    touch()
    latest.claim()
    setBusy(true)
    setError(null)
    setDid(null)
    const runId = newRunId()
    let changed = 0
    let finished = true
    for (const id of chosen) {
      try {
        changed += (await linkWhole(projectId, kind === 'repo' ? { repoId: id } : { sourceId: id }, { via: 'frame', runId })).changed
      } catch (failed) {
        // 앞의 것은 이어진 채 남는다. 까닭과 함께 여기까지 이은 수와 되돌리기를 보인다.
        setError(failed)
        finished = false
        break
      }
    }
    setBusy(false)
    if (finished || changed > 0) setDid(didLink(projectId, runId, changed))
    if (finished) {
      setPicked([])
      setFind('')
      putOpen(false)
    }
    void client.invalidateQueries()
  }

  return (
    <div className="space-y-3" data-testid={`project-add-${kind}`}>
      {opener === undefined && (
        <Button type="button" variant="outline" size="sm" aria-expanded={open} disabled={busy} onClick={() => (open ? close() : putOpen(true))}>
          {kind === 'repo' ? T.repo : T.folder}
        </Button>
      )}
      {open && (
        <div className="space-y-3 border-l-2 pl-3 text-sm" role="group" aria-label={kind === 'repo' ? T.repo : T.folder} data-testid="project-add-panel">
          {contents.data === undefined ? (
            contents.isError ? (
              <ErrorNote error={contents.error} />
            ) : (
              <Loading />
            )
          ) : received?.length === 0 ? (
            <p>
              {kind === 'repo' ? T.repoNothing : T.folderNothing} <TextLink to={REAL_PATHS.drop} className={LINK_TONE}>{T.toDrop}</TextLink>
            </p>
          ) : rows.length === 0 ? (
            <p>{kind === 'repo' ? T.repoNone : T.folderNone}</p>
          ) : (
            <>
              <p>{kind === 'repo' ? T.repoLead : T.folderLead}</p>
              {rows.length > FIND_FROM && (
                <input
                  type="search"
                  aria-label={T.find}
                  placeholder={T.find}
                  value={find}
                  onChange={(event) => setFind(event.target.value)}
                  className="h-8 w-56 rounded-md border bg-background px-2 text-sm"
                />
              )}
              {shown.length === 0 ? (
                <p>{T.findNone}</p>
              ) : (
                <ul className="max-h-80 divide-y overflow-y-auto border-y">
                  {shown.map((row) => (
                    <li key={row.id} className="py-2" data-testid="project-add-row" data-id={row.id}>
                      <label className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          className="mt-1"
                          aria-label={T.check(row.label)}
                          checked={picked.includes(row.id)}
                          disabled={busy}
                          onChange={(event) => setPicked((now) => (event.target.checked ? [...now, row.id] : now.filter((id) => id !== row.id)))}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="font-medium break-all">{row.label}</span>
                            <span>{addText(row)}</span>
                          </span>
                          <span className="block text-xs break-all text-muted-foreground">{placeText(row.location)}</span>
                          <CopyNote row={row} all={received ?? []} />
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {contents.data.truncated && <Note>{T.cut}</Note>}
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {chosen.length > 0 && (
              <Button type="button" size="sm" disabled={busy} onClick={() => void go()} data-testid="project-add-go">
                {T.go(formatCount(chosen.length))}
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={close}>
              {T.close}
            </Button>
            {busy && <span role="status">{T.busy}</span>}
          </div>
        </div>
      )}
      {error !== null && <ErrorNote error={error} />}
      {did !== null && latest.mine && <DidLine key={did.key} projectId={projectId} did={did} focusIt={focusIt} testId="project-add-done" />}
    </div>
  )
}

/** 원격 주소가 같은 저장소가 또 있으면 어느 것이 옛 사본인지 고르기 전에 알린다 */
function CopyNote({ row, all }: { row: Row; all: readonly Row[] }) {
  const facts = (one: Row) => ({ id: one.id, label: one.label, remoteUrl: one.remoteUrl ?? null, lastCommitAt: one.lastCommitAt ?? null })
  const copies = copiesOf(facts(row), all.map(facts))
  if (copies.length === 0) return null
  return (
    <span className="block text-xs break-all" data-testid="project-add-copies">
      {PROJECTS.copies.same(copies.map((one) => one.label).join(', '))}
      {hasNewerCopy(facts(row), copies) && ` · ${PROJECTS.copies.older}`}
    </span>
  )
}

function addText(row: Row): string {
  return [
    T.count(formatCount(row.unlinked + row.removed)),
    row.linked > 0 ? T.part(formatCount(row.linked)) : null,
    row.removed > 0 ? T.removed(formatCount(row.removed)) : null,
  ]
    .filter((part) => part !== null)
    .join(' · ')
}
