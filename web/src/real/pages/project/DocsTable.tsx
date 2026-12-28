import { useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import { DOC_LIMITS, useProjectDocsList, useSetDocKind, useUndoDocs, type DocKindValue, type DocRow, type DocsChange, type DocsListKind, type DocsSpace } from '../../api/project-docs'
import type { ProjectDetail } from '../../api/projects'
import { formatWhen } from '../../lib/text'
import { LINK_TONE, SHEET } from '../../lib/tone'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { DOCS, clueText, kindName, placeLine } from '../../project/docs-text'
import { dayOf } from '../../project/repos-text'
import { itemPath, projectPath } from '../../screens'
import { useTouchedFocus } from '../../starter/focus'
import { newRunId } from '../../starter/memory'
import { DidLine, type Did } from './DidLine'
import { DocsError, KindChoice, KindSelect } from './DocsParts'
import { GoLink } from './GoLink'
import { didKind } from './docs-did'
import { useLatest } from './latest'
import { SoftButton } from './SoftButton'

const T = DOCS.table
const PAGE = DOC_LIMITS.listPage
const WARN = 'text-amber-700 dark:text-amber-400'
/** 좁아지면 절, 있는 곳, 고친 날 차례로 숨긴다 */
const HIDE = { sections: 'hidden @4xl:table-cell', place: 'hidden @2xl:table-cell', changed: 'hidden @xl:table-cell' } as const

function titleOf(kind: DocsListKind, space: DocsSpace | undefined): string {
  if (kind === 'all') return DOCS.all
  if (kind === 'none') return DOCS.none
  if (kind === 'other') return DOCS.other
  return kindName(kind, space)
}

/** 고른 갈래의 문서. 갈래를 하나씩 또는 골라서 바꾼다. space 가 없으면(왼쪽이 실패함) 보기만 한다 */
export function DocsTable({ detail, viewing, space, kind, reading, allPath }: {
  detail: ProjectDetail
  viewing: boolean
  space: DocsSpace | undefined
  kind: DocsListKind
  /** 문서를 읽는 중인가 */
  reading: boolean
  allPath: string
}) {
  const projectId = detail.project.id
  /** 칸에 친 글과, 찾기를 누른 글 */
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [offset, setOffset] = useState(0)
  const [picked, setPicked] = useState<readonly string[]>([])
  const [to, setTo] = useState<DocKindValue | 'none' | ''>('')
  const [did, setDid] = useState<Did | null>(null)
  /** 보내는 중인 줄과 고른 갈래. 여럿을 옮기는 중이면 itemId 가 null */
  const [sending, setSending] = useState<{ itemId: string | null; kind: DocKindValue | null } | null>(null)
  const [failed, setFailed] = useState<{ itemId: string | null; error: unknown } | null>(null)
  const list = useProjectDocsList(projectId, { kind, limit: PAGE, offset, ...(name === '' ? {} : { q: name }) })
  const set = useSetDocKind(projectId)
  const undo = useUndoDocs(projectId)
  const latest = useLatest()
  const { touch, focusIt, rest } = useTouchedFocus()

  const { data } = list
  const rows = data?.rows ?? []
  // 마지막 쪽의 것을 모두 옮겼으면 남은 마지막 쪽으로 간다.
  if (data !== undefined && !list.isPlaceholderData && offset > 0 && offset >= data.total) setOffset(Math.max(0, Math.ceil(data.total / PAGE) - 1) * PAGE)
  // 화면에 보이는 줄만 고른 것으로 친다.
  const chosen = rows.filter((row) => picked.includes(row.itemId)).map((row) => row.itemId)

  const turn = (next: { name?: string; offset?: number }) => {
    if (next.name !== undefined) setName(next.name)
    setOffset(next.offset ?? 0)
    setPicked([])
    setFailed(null)
  }

  const send = async (itemId: string | null, itemIds: string[], next: DocKindValue | null) => {
    if (sending !== null || itemIds.length === 0) return
    latest.claim()
    setSending({ itemId, kind: next })
    setFailed(null)
    let change: DocsChange | null = null
    try {
      change = await set.mutateAsync({ itemIds, kind: next })
    } catch (error) {
      setFailed({ itemId, error })
    }
    setSending(null)
    if (change === null) return
    // 줄이 이 표에 남으면 초점을 그 상자에 그대로 두고, 사라지면 결과 줄로 옮긴다.
    if (itemId !== null && kind === 'all') rest()
    else touch()
    if (itemId === null) {
      setPicked([])
      setTo('')
    }
    setDid(didKind(change, (n) => (next === null ? DOCS.groups.doneNone(n) : next === 'other' ? DOCS.groups.doneOther(n) : DOCS.groups.done(n, kindName(next, space))), (ids) => undo.mutateAsync(ids), newRunId()))
  }

  return (
    <section className="space-y-3" data-testid="docs-table">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="font-semibold">
          {titleOf(kind, space)} {data !== undefined && !list.isPlaceholderData && name === '' && <span className="font-normal text-muted-foreground tabular-nums">{formatCount(data.total)}</span>}
        </h2>
        <form
          role="search"
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            turn({ name: text.trim() })
          }}
        >
          <input
            type="search"
            aria-label={T.find}
            placeholder={T.find}
            value={text}
            maxLength={100}
            onChange={(event) => setText(event.target.value)}
            className="h-8 w-52 rounded-md border bg-background px-2 text-sm"
          />
          <Button type="submit" variant="outline" size="sm">
            {T.findGo}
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
              {T.findClear}
            </Button>
          )}
        </form>
      </div>
      {name !== '' && data !== undefined && !list.isPlaceholderData && (
        <p role="status" className="text-sm">
          {T.found(name, formatCount(data.total))}
        </p>
      )}
      {did !== null && latest.mine && (
        // 아래쪽 줄을 바꿔도 결과와 [되돌리기]가 보이게 위에 붙여 둔다.
        <div className="sticky top-0 z-10 bg-background py-1">
          <DidLine key={did.key} projectId={projectId} did={did} focusIt={focusIt} testId="docs-table-done" />
        </div>
      )}

      {list.isPending ? (
        <Loading />
      ) : data === undefined ? (
        <DocsError error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        // 읽는 중에는 없다고 하지 않는다. 남은 것은 위의 줄이 말한다.
        !(kind === 'all' && name === '' && reading) && (
          <div className="flex flex-wrap gap-x-3 text-sm" data-testid="docs-table-empty">
            {name !== '' ? T.findNone : kind === 'none' ? T.emptyNone : kind === 'other' ? T.emptyOther : kind === 'all' ? DOCS.empty : T.emptyKind(kindName(kind, space))}
            {name === '' && kind !== 'all' && (
              <TextLink to={allPath} className={LINK_TONE}>
                {T.toAll}
              </TextLink>
            )}
          </div>
        )
      ) : (
        <>
          {space !== undefined && (
            <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <label className="flex items-center gap-2 px-2">
                <input
                  type="checkbox"
                  checked={chosen.length === rows.length}
                  disabled={list.isPlaceholderData}
                  onChange={(event) => setPicked(event.target.checked ? rows.map((row) => row.itemId) : [])}
                />
                {T.checkAll}
              </label>
              {chosen.length > 0 && (
                <span className="flex flex-wrap items-center gap-2" data-testid="docs-move">
                  {T.moveHead(formatCount(chosen.length))}
                  <KindChoice value={to} space={space} label={T.moveKind} empty={DOCS.groups.pickKind} withNone onChange={setTo} />
                  {T.moveTail}
                  {to !== '' && (
                    <SoftButton type="button" size="sm" blocked={sending !== null} onClick={() => void send(null, chosen, to === 'none' ? null : to)}>
                      {T.move}
                    </SoftButton>
                  )}
                </span>
              )}
            </div>
          )}
          {failed !== null && failed.itemId === null && <ErrorNote error={failed.error} />}
          <div className={cn('@container', SHEET)}>
            <Table aria-busy={list.isPlaceholderData}>
              <TableHeader>
                <TableRow>
                  {space !== undefined && (
                    <TableHead className="w-8">
                      <span className="sr-only">{DOCS.groups.colCheck}</span>
                    </TableHead>
                  )}
                  <TableHead>{T.colDoc}</TableHead>
                  <TableHead className={HIDE.place}>{T.colPlace}</TableHead>
                  <TableHead className={cn('text-right', HIDE.sections)}>{T.colSections}</TableHead>
                  <TableHead className={HIDE.changed}>{T.colChanged}</TableHead>
                  <TableHead>{T.colStale}</TableHead>
                  <TableHead>{T.colKind}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.itemId} data-testid="docs-row" data-id={row.itemId}>
                    {space !== undefined && (
                      <TableCell>
                        <input
                          type="checkbox"
                          aria-label={T.check(row.fileName)}
                          checked={picked.includes(row.itemId)}
                          onChange={(event) => setPicked((now) => (event.target.checked ? [...now, row.itemId] : now.filter((id) => id !== row.itemId)))}
                        />
                      </TableCell>
                    )}
                    <TableCell className="min-w-28 whitespace-normal">
                      <GoLink detail={detail} viewing={viewing} plain to={itemPath(row.itemId)} text={row.fileName} switchText={row.fileName} labelOf={viewing ? undefined : T.switchTo} />
                      {row.vanished && <span className={cn('block text-xs', WARN)}>{T.vanished}</span>}
                    </TableCell>
                    <TableCell className={cn('max-w-64 font-mono text-xs break-all whitespace-normal', HIDE.place)}>{placeLine(row.place)}</TableCell>
                    <TableCell className={cn('text-right tabular-nums', HIDE.sections)}>{row.sections === null ? '—' : formatCount(row.sections)}</TableCell>
                    <TableCell className={HIDE.changed}>{row.changedAt === null ? '—' : dayOf(formatWhen(row.changedAt))}</TableCell>
                    <TableCell className={cn('min-w-20 whitespace-normal', WARN)}>{staleText(row.stale)}</TableCell>
                    <TableCell className="whitespace-normal">
                      {space === undefined ? (
                        kindName(row.kind, space)
                      ) : (
                        <KindSelect
                          value={sending?.itemId === row.itemId ? sending.kind : row.kind}
                          space={space}
                          label={T.kindOf(row.fileName)}
                          fixed={row.kind === 'other' && row.by === null}
                          onPick={(next) => void send(row.itemId, [row.itemId], next)}
                        />
                      )}
                      <KindWhy row={row} space={space} />
                      {failed?.itemId === row.itemId && <ErrorNote error={failed.error} />}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {data.total > PAGE && (
            <div className="flex flex-wrap items-center gap-3" data-testid="docs-pages">
              <SoftButton type="button" variant="outline" size="sm" blocked={offset === 0 || list.isPlaceholderData} onClick={() => turn({ offset: offset - PAGE })}>
                {T.prev}
              </SoftButton>
              <SoftButton type="button" variant="outline" size="sm" blocked={offset + PAGE >= data.total || list.isPlaceholderData} onClick={() => turn({ offset: offset + PAGE })}>
                {T.next}
              </SoftButton>
              {!list.isPlaceholderData && <Note>{T.range(formatCount(offset + 1), formatCount(offset + rows.length), formatCount(data.total))}</Note>}
            </div>
          )}
          <Note>
            {DOCS.unlinkAt}{' '}
            <TextLink to={projectPath(projectId, 'items')} className={LINK_TONE}>
              {DOCS.unlinkLink}
            </TextLink>
            {DOCS.unlinkTail}
          </Note>
        </>
      )}
    </section>
  )
}

function staleText(stale: DocRow['stale']): string {
  if (stale === null) return ''
  return [stale.open > 0 ? T.open(formatCount(stale.open)) : null, stale.days === null ? null : T.days(formatCount(stale.days))].filter((part) => part !== null).join(' · ')
}

/** 알아서 나눈 까닭, 또는 정하지 않은 문서의 짐작 */
function KindWhy({ row, space }: { row: DocRow; space: DocsSpace | undefined }) {
  const text =
    row.kind !== null && row.by === 'rule' && row.clue !== null ? T.auto(clueText(row.clue)) : row.kind === null && row.suggestion !== null ? T.maybe(kindName(row.suggestion.kind, space)) : null
  return text === null ? null : <span className="mt-0.5 block text-xs text-muted-foreground">{text}</span>
}
