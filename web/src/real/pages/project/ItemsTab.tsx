import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import {
  LINKED_PAGE,
  linkItems,
  linkWhole,
  useProjectContents,
  useProjectLinkedItems,
  useUnlinkFromProject,
  type LinkedItemRow,
  type ProjectContentFolder,
  type ProjectDetail,
  type ProjectLinkFilter,
} from '../../api/projects'
import { ErrorNote, Loading, Note, Section } from '../../parts'
import { PROJECTS } from '../../project/text'
import { useTouchedFocus } from '../../starter/focus'
import { forgetLinkedInDraft, newRunId } from '../../starter/memory'
import { AddContents } from './AddContents'
import { DidLine, type Did } from './DidLine'
import { FindAgain } from './FindAgain'
import { FreshFiles } from './FreshFiles'
import { RemoveProject } from './RemoveProject'
import { didUnlinkWhole } from './did'
import { LatestContext, useLatest, useLatestValue } from './latest'

const T = PROJECTS

/** 자료 탭 — 어떻게 들어왔나, 폴더(더하기 · 폴더째 빼기), 저장소 밖 자료(찾기 · 빼기), 흩어진 것 다시 찾기, 프로젝트 지우기 */
export function ItemsTab({ detail }: { detail: ProjectDetail }) {
  const base = detail.project.isDefault
  const latest = useLatestValue()
  return (
    <LatestContext value={latest}>
      <div className="space-y-5" data-testid="project-tab-items">
        <How detail={detail} />
        {!base && <Folders detail={detail} />}
        <OutsideItems detail={detail} />
        {!base && <FindAgain detail={detail} />}
        {!base && <RemoveProject detail={detail} />}
      </div>
    </LatestContext>
  )
}

function How({ detail }: { detail: ProjectDetail }) {
  const { byLink } = detail
  const lines = [
    byLink.frame > 0 ? T.how.frame(formatCount(byLink.frame)) : null,
    byLink.scattered > 0 ? T.how.scattered(formatCount(byLink.scattered)) : null,
    byLink.manual > 0 ? T.how.manual(formatCount(byLink.manual)) : null,
    byLink.batch > 0 ? T.how.batch(formatCount(byLink.batch)) : null,
    byLink.rule > 0 ? T.how.rule(formatCount(byLink.rule)) : null,
    byLink.other > 0 ? T.how.other(formatCount(byLink.other)) : null,
  ].filter((line): line is string => line !== null)
  return (
    <Section title={T.how.title} testId="project-how">
      {lines.length === 0 ? (
        <p className="text-sm">{T.how.none}</p>
      ) : (
        <ul className="list-disc space-y-0.5 pl-5 text-sm">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {detail.excluded > 0 && <p className="text-sm">{T.how.excluded(formatCount(detail.excluded))}</p>}
      <Note>{T.how.note}</Note>
    </Section>
  )
}

/** 자료가 이어진 폴더와, 폴더 더하기 */
function Folders({ detail }: { detail: ProjectDetail }) {
  const contents = useProjectContents(detail.project.id)
  const unlink = useUnlinkFromProject()
  const [asking, setAsking] = useState<string | null>(null)
  const [did, setDid] = useState<Did | null>(null)
  const { touch, focusIt } = useTouchedFocus()
  const latest = useLatest()
  const rows = contents.data?.folders.filter((row) => row.linked + row.vanished > 0) ?? []

  const take = async (row: ProjectContentFolder) => {
    try {
      const answer = await unlink.mutateAsync({ projectId: detail.project.id, pick: { sourceId: row.id } })
      forgetLinkedInDraft(detail.project.id)
      setAsking(null)
      setDid(didUnlinkWhole(detail.project.id, answer, T.folders.done(row.label, formatCount(answer.changed))))
    } catch {
      // 까닭은 unlink.error 로 그린다.
    }
  }

  return (
    <Section title={T.folders.title} testId="project-folders">
      <AddContents projectId={detail.project.id} kind="folder" />
      {contents.isPending ? (
        <Loading />
      ) : contents.data === undefined ? (
        <ErrorNote error={contents.error} />
      ) : rows.length === 0 ? (
        <p className="text-sm">{T.folders.none}</p>
      ) : (
        <ul className="divide-y border-y text-sm">
          {rows.map((row) => (
            <li key={row.id} className="space-y-2 py-2" data-testid="project-folder" data-id={row.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium break-all">{row.label}</p>
                  <p className="text-xs break-all text-muted-foreground">{row.location}</p>
                  <p>
                    {T.folders.line(formatCount(row.linked + row.vanished), formatCount(row.total + row.vanished))}
                    {row.vanished > 0 && ` · ${T.repos.vanished(formatCount(row.vanished))}`}
                  </p>
                </div>
                {asking !== row.id && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={T.folders.unlinkLabel(row.label)}
                    disabled={unlink.isPending}
                    onClick={() => {
                      touch()
                      latest.claim()
                      setDid(null)
                      unlink.reset()
                      setAsking(row.id)
                    }}
                  >
                    {T.folders.unlink}
                  </Button>
                )}
              </div>
              <FreshFiles
                projectId={detail.project.id}
                files={row.fresh}
                name={row.label}
                send={(runId) => linkWhole(detail.project.id, { sourceId: row.id }, { via: 'frame', runId, only: 'fresh' })}
              />
              {asking === row.id && (
                <div ref={focusIt} tabIndex={-1} role="group" aria-label={T.folders.unlinkLabel(row.label)} className="space-y-2 rounded-md border bg-card p-2 outline-none" data-testid="project-folder-ask">
                  <p>{T.folders.ask(row.label, formatCount(row.linked + row.vanished))}</p>
                  {unlink.isError && <ErrorNote error={unlink.error} />}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={unlink.isPending} onClick={() => void take(row)}>
                      {T.confirm.yes}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(null)}>
                      {T.confirm.no}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {did !== null && latest.mine && <DidLine key={did.key} projectId={detail.project.id} did={did} focusIt={focusIt} testId="project-folder-done" />}
    </Section>
  )
}

/** 고른 자료를 뺀 것을 되돌린다. 들어온 길(폴더째 · 흩어진 데서)을 아는 줄은 그 길로 다시 잇고, 나머지는 직접 이은 것이 된다 */
async function linkBack(projectId: string, rows: LinkedItemRow[]): Promise<number> {
  const runId = newRunId()
  let changed = 0
  for (const via of ['frame', 'scattered', 'manual'] as const) {
    const ids = rows.filter((row) => (row.link === 'frame' || row.link === 'scattered' ? row.link : 'manual') === via).map((row) => row.itemId)
    if (ids.length > 0) changed += (await linkItems(projectId, ids, via === 'manual' ? { via } : { via, runId })).changed
  }
  return changed
}

const LINK_TEXT: Record<string, string> = {
  frame: T.items.linkFrame,
  scattered: T.items.linkScattered,
  manual: T.items.linkManual,
  batch: T.items.linkBatch,
  rule: T.items.linkRule,
}

function OutsideItems({ detail }: { detail: ProjectDetail }) {
  const base = detail.project.isDefault
  const [filter, setFilter] = useState<ProjectLinkFilter>('all')
  const [page, setPage] = useState(1)
  /** 칸에 친 글과, 찾기를 누른 글 */
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [asking, setAsking] = useState(false)
  const [did, setDid] = useState<Did | null>(null)
  const list = useProjectLinkedItems(detail.project.id, filter, name, page)
  const unlink = useUnlinkFromProject()
  const { touch, focusIt } = useTouchedFocus()
  const latest = useLatest()

  const filters: { key: ProjectLinkFilter; text: string }[] = [
    { key: 'all', text: T.items.filterAll(formatCount(detail.outside)) },
    { key: 'scattered', text: T.items.filterScattered(formatCount(detail.byLink.scattered)) },
    { key: 'manual', text: T.items.filterManual },
    { key: 'frame', text: T.items.filterFrame },
  ]
  const rows = list.data?.rows ?? []
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / LINKED_PAGE))
  // 마지막 쪽을 모두 뺐거나 다른 데서 줄었으면 남은 마지막 쪽으로 옮긴다.
  if (list.data !== undefined && !list.isPlaceholderData && page > pages) setPage(pages)

  // 보는 줄이 바뀌면 고른 것 · 물음 · 앞의 결과 줄을 모두 닫는다.
  const turn = (next: { filter?: ProjectLinkFilter; name?: string; page?: number }) => {
    if (next.filter !== undefined) setFilter(next.filter)
    if (next.name !== undefined) setName(next.name)
    setPage(next.page ?? 1)
    setPicked([])
    setAsking(false)
    setDid(null)
  }
  // 화면에 보이는 줄만 고른 것으로 친다(갈래를 바꾸면 보이지 않는 것을 말없이 빼지 않게).
  const chosen = picked.filter((id) => rows.some((row) => row.itemId === id))

  // 기다리는 사이 다른 탭으로 옮겨도 하다 만 틀의 줄은 비운다(mutate 의 onSuccess 는 화면이 사라지면 불리지 않는다).
  const take = async () => {
    const taken = rows.filter((row) => chosen.includes(row.itemId))
    try {
      const answer = await unlink.mutateAsync({ projectId: detail.project.id, pick: { itemIds: chosen } })
      forgetLinkedInDraft(detail.project.id)
      setAsking(false)
      setPicked([])
      setDid({
        key: newRunId(),
        text: T.items.done(formatCount(answer.changed)),
        undo: answer.changed === 0 ? null : { send: () => linkBack(detail.project.id, taken), done: T.undo.linked },
      })
    } catch {
      // 까닭은 unlink.error 로 그린다.
    }
  }

  return (
    <Section title={T.items.title} testId="project-items">
      <div role="group" aria-label={T.items.filterLabel} className="flex flex-wrap gap-2">
        {filters.map((one) => (
          <Button
            key={one.key}
            type="button"
            size="sm"
            variant={name === '' && filter === one.key ? 'secondary' : 'outline'}
            aria-pressed={name === '' && filter === one.key}
            onClick={() => {
              setText('')
              turn({ filter: one.key, name: '' })
            }}
          >
            {one.text}
          </Button>
        ))}
      </div>
      {(detail.outside > LINKED_PAGE || name !== '') && (
        <form
          role="search"
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            turn({ filter: 'all', name: text.trim() })
          }}
        >
          <input
            type="search"
            aria-label={T.items.find}
            placeholder={T.items.find}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="h-8 w-64 rounded-md border bg-background px-2 text-sm"
          />
          <Button type="submit" variant="outline" size="sm">
            {T.items.findGo}
          </Button>
          {name !== '' && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setText('')
                turn({ name: '' })
              }}
            >
              {T.items.findClear}
            </Button>
          )}
        </form>
      )}
      {name !== '' && list.data !== undefined && !list.isPlaceholderData && (
        <p role="status" className="text-sm">
          {T.items.found(name, formatCount(total))}
        </p>
      )}

      {list.isPending ? (
        <Loading />
      ) : list.data === undefined ? (
        <ErrorNote error={list.error} />
      ) : rows.length === 0 ? (
        <p className="text-sm" data-testid="project-items-none">
          {name === '' ? T.items.none : T.items.findNone}
        </p>
      ) : (
        <>
          {!base && (
            <label className="flex items-center gap-3 px-3 text-sm">
              <input
                type="checkbox"
                checked={chosen.length === rows.length}
                disabled={list.isPlaceholderData}
                onChange={(event) => {
                  setDid(null)
                  setPicked(event.target.checked ? rows.map((row) => row.itemId) : [])
                }}
              />
              {T.items.checkAll(formatCount(rows.length))}
            </label>
          )}
          <ul className="space-y-1 text-sm">
            {rows.map((row) => (
              <li key={row.itemId} className="rounded-md border bg-card px-3 py-1.5" data-testid="project-item" data-id={row.itemId}>
                <label className="flex items-start gap-3">
                  {!base && (
                    <input
                      type="checkbox"
                      className="mt-1"
                      aria-label={T.items.check(row.fileName)}
                      checked={picked.includes(row.itemId)}
                      onChange={(event) => {
                        setDid(null)
                        setPicked((now) => (event.target.checked ? [...now.filter((id) => id !== row.itemId), row.itemId] : now.filter((id) => id !== row.itemId)))
                      }}
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium break-all">{row.fileName}</span>
                      {row.link !== null && <span className="text-xs text-muted-foreground">{LINK_TEXT[row.link] ?? T.items.linkOther}</span>}
                    </span>
                    <span className="block text-xs break-all text-muted-foreground">
                      {row.sourceName} · {row.path}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex flex-wrap items-center gap-3" data-testid="project-items-pages">
              <Button type="button" variant="outline" size="sm" disabled={page <= 1 || list.isPlaceholderData} onClick={() => turn({ page: page - 1 })}>
                {T.items.prev}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={page >= pages || list.isPlaceholderData} onClick={() => turn({ page: page + 1 })}>
                {T.items.next}
              </Button>
              {!list.isPlaceholderData && (
                <Note>{T.items.range(formatCount((page - 1) * LINKED_PAGE + 1), formatCount((page - 1) * LINKED_PAGE + rows.length), formatCount(total))}</Note>
              )}
            </div>
          )}
        </>
      )}

      {!base && chosen.length > 0 && !asking && (
        <Button
          ref={focusIt}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            touch()
            latest.claim()
            setDid(null)
            unlink.reset()
            setAsking(true)
          }}
          data-testid="project-items-unlink"
        >
          {T.items.unlink(formatCount(chosen.length))}
        </Button>
      )}
      {asking && chosen.length > 0 && (
        <div ref={focusIt} tabIndex={-1} role="group" aria-label={T.items.unlink(formatCount(chosen.length))} className="space-y-2 rounded-md border bg-card p-2 text-sm outline-none" data-testid="project-items-ask">
          <p>{T.items.ask(formatCount(chosen.length))}</p>
          {unlink.isError && <ErrorNote error={unlink.error} />}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={unlink.isPending}
              onClick={() => void take()}
            >
              {T.confirm.yes}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(false)}>
              {T.confirm.no}
            </Button>
          </div>
        </div>
      )}
      {did !== null && latest.mine && <DidLine key={did.key} projectId={detail.project.id} did={did} focusIt={focusIt} testId="project-items-done" />}
    </Section>
  )
}
