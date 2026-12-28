import { useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import { AUTO_PAGE, useDocsAutoChange, useProjectDocsAuto, useProjectSpaceChange, useUndoDocs, type DocAutoRow, type DocsSpace } from '../../api/project-docs'
import type { ProjectDetail } from '../../api/projects'
import { formatWhen } from '../../lib/text'
import { LINK_TONE, SHEET } from '../../lib/tone'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { DOCS, clueText, kindName, placeLine } from '../../project/docs-text'
import { itemPath } from '../../screens'
import { useTouchedFocus } from '../../starter/focus'
import { newRunId } from '../../starter/memory'
import { DidLine, type Did } from './DidLine'
import { DocsError } from './DocsParts'
import { GoLink } from './GoLink'
import { SoftButton } from './SoftButton'

const T = DOCS.auto
/** 좁아지면 때를 문서 칸 아래로 내린다([되돌리기]가 표 밖으로 밀리지 않게) */
const WIDE = { cell: 'hidden @2xl:table-cell', under: '@2xl:hidden' } as const

/** 한 일 보기 — 알아서 나눈 문서와 까닭, 되돌리기. 되돌린 문서는 다시 저절로 나뉘지 않고, 줄은 남아 다시 나눌 수 있다 */
export function DocsAuto({ detail, viewing, space, back }: { detail: ProjectDetail; viewing: boolean; space: DocsSpace | undefined; back: string }) {
  const projectId = detail.project.id
  const [offset, setOffset] = useState(0)
  const list = useProjectDocsAuto(projectId, offset)
  const change = useDocsAutoChange(projectId)
  const undo = useUndoDocs(projectId)
  const spaceChange = useProjectSpaceChange(projectId)
  const [asking, setAsking] = useState(false)
  const [askAll, setAskAll] = useState(false)
  const [did, setDid] = useState<Did | null>(null)
  const [failed, setFailed] = useState<{ itemId: string | null; error: unknown } | null>(null)
  const { touch, focusIt, rest } = useTouchedFocus()

  const { data } = list
  if (data !== undefined && !list.isPlaceholderData && offset > 0 && offset >= data.total) setOffset(Math.max(0, Math.ceil(data.total / AUTO_PAGE) - 1) * AUTO_PAGE)

  const all = async () => {
    if (change.isPending) return
    setFailed(null)
    // 이번에 켠 것이면 되돌릴 때 함께 끈다. 전부터 켜져 있던 것은 그대로 둔다.
    const turnedOn = askAll && space?.askAll === false
    try {
      const answer = await change.mutateAsync({ action: 'undo', ...(askAll ? { askAll: true as const } : {}) })
      const { changeId } = answer
      touch()
      setAsking(false)
      setDid({
        key: changeId ?? newRunId(),
        text: T.done(formatCount(answer.changed), askAll),
        undo:
          changeId === null
            ? null
            : {
                send: async () => {
                  // 다시 나타나는 [모두 되돌리기]가 초점을 가져가지 않게 한다.
                  rest()
                  // 스위치를 먼저 끈다. 뒤의 것이 실패해도 다시 눌러 마저 할 수 있다.
                  if (turnedOn) await spaceChange.mutateAsync({ askAll: false })
                  return (await undo.mutateAsync([changeId])).changed
                },
                done: turnedOn ? T.redoneAskOff : T.redone,
              },
      })
    } catch (error) {
      setFailed({ itemId: null, error })
    }
  }
  const one = async (row: DocAutoRow, action: 'undo' | 'redo') => {
    if (change.isPending) return
    setFailed(null)
    setDid(null)
    try {
      await change.mutateAsync({ action, itemIds: [row.itemId] })
    } catch (error) {
      setFailed({ itemId: row.itemId, error })
    }
  }

  return (
    <section className="space-y-3" data-testid="docs-auto">
      <p className="text-sm">
        <TextLink to={back} className={LINK_TONE}>
          {T.back}
        </TextLink>
      </p>
      {list.isPending ? (
        <Loading />
      ) : data === undefined ? (
        <DocsError error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-semibold">{T.title(formatCount(data.count))}</h2>
            {data.count > 0 && !asking && (
              <Button
                ref={focusIt}
                type="button"
                variant="outline"
                size="sm"
                disabled={change.isPending}
                onClick={() => {
                  touch()
                  setDid(null)
                  setFailed(null)
                  setAskAll(false)
                  setAsking(true)
                }}
              >
                {T.all}
              </Button>
            )}
          </div>
          {asking && (
            <div ref={focusIt} tabIndex={-1} role="group" aria-label={T.all} className="space-y-2 rounded-md border bg-card p-3 text-sm outline-none" data-testid="docs-auto-ask">
              <p>{T.ask(formatCount(data.count))}</p>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={askAll} onChange={(event) => setAskAll(event.target.checked)} />
                {T.askAll}
              </label>
              {failed?.itemId === null && <ErrorNote error={failed.error} />}
              <div className="flex flex-wrap gap-2">
                <SoftButton type="button" variant="outline" size="sm" blocked={change.isPending} onClick={() => void all()}>
                  {T.all}
                </SoftButton>
                <SoftButton type="button" variant="ghost" size="sm" blocked={change.isPending} onClick={() => setAsking(false)}>
                  {T.no}
                </SoftButton>
              </div>
            </div>
          )}
          {did !== null && <DidLine key={did.key} projectId={projectId} did={did} focusIt={focusIt} testId="docs-auto-done" />}

          {data.rows.length === 0 ? (
            <p className="text-sm">{T.none}</p>
          ) : (
            <div className={cn('@container', SHEET)}>
              <Table aria-busy={list.isPlaceholderData}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{T.colDoc}</TableHead>
                    <TableHead>{T.colKind}</TableHead>
                    <TableHead>{T.colWhy}</TableHead>
                    <TableHead className={WIDE.cell}>{T.colWhen}</TableHead>
                    <TableHead>{T.colAct}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.rows.map((row) => (
                    <TableRow key={row.itemId} data-testid="docs-auto-row" data-id={row.itemId} data-state-now={row.state}>
                      <TableCell className="min-w-32 whitespace-normal @2xl:min-w-40">
                        <GoLink detail={detail} viewing={viewing} plain to={itemPath(row.itemId)} text={row.fileName} switchText={row.fileName} />
                        <span className="block font-mono text-xs break-all text-muted-foreground">{placeLine(row.place)}</span>
                        <span className={cn('block text-xs text-muted-foreground', WIDE.under)}>{formatWhen(row.at)}</span>
                      </TableCell>
                      <TableCell>{kindName(row.kind, space)}</TableCell>
                      <TableCell className="min-w-24 whitespace-normal @2xl:min-w-32">{clueText(row.clue)}</TableCell>
                      <TableCell className={cn('whitespace-nowrap', WIDE.cell)}>{formatWhen(row.at)}</TableCell>
                      <TableCell className="whitespace-normal">
                        {row.state === 'member' ? (
                          T.now(kindName(row.now, space))
                        ) : (
                          <span className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label={row.state === 'kept' ? T.undoLabel(row.fileName) : T.redoLabel(row.fileName)}
                              aria-disabled={change.isPending}
                              onClick={() => void one(row, row.state === 'kept' ? 'undo' : 'redo')}
                            >
                              {row.state === 'kept' ? T.undo : T.redo}
                            </Button>
                            {row.state === 'undone' && <span className="text-muted-foreground">{T.undone}</span>}
                          </span>
                        )}
                        {failed?.itemId === row.itemId && <ErrorNote error={failed.error} />}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {data.total > AUTO_PAGE && (
            <div className="flex flex-wrap items-center gap-3">
              <SoftButton type="button" variant="outline" size="sm" blocked={offset === 0 || list.isPlaceholderData} onClick={() => setOffset(offset - AUTO_PAGE)}>
                {DOCS.table.prev}
              </SoftButton>
              <SoftButton type="button" variant="outline" size="sm" blocked={offset + AUTO_PAGE >= data.total || list.isPlaceholderData} onClick={() => setOffset(offset + AUTO_PAGE)}>
                {DOCS.table.next}
              </SoftButton>
              {!list.isPlaceholderData && <Note>{DOCS.table.range(formatCount(offset + 1), formatCount(offset + data.rows.length), formatCount(data.total))}</Note>}
            </div>
          )}
        </>
      )}
    </section>
  )
}
