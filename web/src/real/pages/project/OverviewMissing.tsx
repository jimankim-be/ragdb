import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import type { DocKindKey } from '../../api/project-docs'
import { useProjectMissing, type ProjectMissing, type ProjectMissingList, type ProjectMissingRow } from '../../api/projects'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { OVERVIEW } from '../../project/overview-text'
import { itemPath } from '../../screens'
import { emptyText, missingListOf, missingRepoPath, missingToggleId, missingWhat, type EmptyKind } from './missing'
import { CELL_LINK, FIRST, TodoGroup, TodoRest, TodoRow, TodoWide } from './OverviewTable'

const T = OVERVIEW.missing
const E = OVERVIEW.empty

/**
 * 빠진 것 — 코드에는 있는데 문서에 없는 것과, 그 뒤에 하나는 있어야 하는데 빈 갈래.
 * 빈 갈래는 코드와 견주는 것과 상관없어 견주기가 남았거나 코드가 없어도 보인다. 견주기가 남았으면 수를 말하지 않는다. 셀 것이 없으면 그리지 않는다.
 */
export function MissingGroup({
  projectId,
  missing,
  empty,
  viewing,
  busy,
  onNotNeeded,
  opened,
  onOpen,
}: {
  projectId: string
  /** 세지 않는 프로젝트면 null */
  missing: ProjectMissing | null
  empty: readonly EmptyKind[]
  viewing: boolean
  /** [필요 없음]을 보내는 중 */
  busy: boolean
  onNotNeeded: (kind: DocKindKey, label: string) => void
  /** 목록을 펼친 줄 */
  opened: ReadonlySet<ProjectMissingList>
  onOpen: (kind: ProjectMissingList, open: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const emptyRows = empty.map((one) => <EmptyRow key={`empty:${one.kind}`} projectId={projectId} empty={one} busy={busy} onNotNeeded={onNotNeeded} />)
  if (missing?.state === 'pending') {
    return (
      <TodoGroup name={OVERVIEW.table.missing} n={null} testId="project-missing">
        <TodoWide>
          <span className="text-muted-foreground">{T.pending}</span>
        </TodoWide>
        {emptyRows}
      </TodoGroup>
    )
  }
  const ready = missing?.state === 'ready' ? missing : null
  const found = ready?.total ?? 0
  const total = found + empty.length
  if (total === 0) return null
  const rows = open ? (ready?.rows ?? []) : (ready?.rows ?? []).slice(0, FIRST)
  return (
    <TodoGroup name={OVERVIEW.table.missing} n={total} testId="project-missing">
      {rows.map((row) => (
        <MissingRow key={`${row.kind}:${row.repoId ?? ''}`} projectId={projectId} row={row} viewing={viewing} opened={opened} onOpen={onOpen} />
      ))}
      {open && found > rows.length && (
        <TodoWide>
          <Note>{T.more(formatCount(found - rows.length))}</Note>
        </TodoWide>
      )}
      {open ? emptyRows : emptyRows.slice(0, FIRST - rows.length)}
      <TodoRest group={OVERVIEW.table.missing} total={total} open={open} onToggle={() => setOpen(!open)} />
    </TodoGroup>
  )
}

/** 빈 갈래 하나. 나누지 않았을 뿐일 수 있으면 '없음'이라 하지 않고 고르러 가는 길을 준다 */
function EmptyRow({ projectId, empty, busy, onNotNeeded }: { projectId: string; empty: EmptyKind; busy: boolean; onNotNeeded: (kind: DocKindKey, label: string) => void }) {
  const { kind, label, why } = empty
  const { what, reason, go, to } = emptyText(projectId, empty)
  return (
    <TodoRow
      testId="project-empty-kind"
      id={kind}
      what={what}
      why={reason}
      act={
        <span className="flex flex-col items-start">
          <TextLink to={to} label={T.label(what, go)} className={LINK_TONE}>
            {go}
          </TextLink>
          {(why === 'none' || why === 'gone') && (
            <Button type="button" variant="link" size="sm" className={CELL_LINK} disabled={busy} aria-label={T.label(what, E.notNeeded)} onClick={() => onNotNeeded(kind, label)}>
              {E.notNeeded}
            </Button>
          )}
        </span>
      }
    />
  )
}

/** 빠진 것 한 줄의 까닭 */
export function MissingWhy({ row }: { row: ProjectMissingRow }) {
  if (row.kind === 'repo') return T.repoWhy
  if (row.kind === 'apis-none') return T.apisNoneWhy(formatCount(row.count))
  return (
    <>
      {T.inCode}
      <Name>{row.name}</Name>
      {row.count > 1 && T.besides(formatCount(row.count - 1))}
    </>
  )
}

function MissingRow({
  projectId,
  row,
  viewing,
  opened,
  onOpen,
}: {
  projectId: string
  row: ProjectMissingRow
  viewing: boolean
  opened: ReadonlySet<ProjectMissingList>
  onOpen: (kind: ProjectMissingList, open: boolean) => void
}) {
  const listId = useId()

  if (row.kind === 'repo') {
    return (
      <TodoRow
        testId="project-missing-row"
        what={
          <>
            <Name>{row.name}</Name>
            {T.repoAfter}
          </>
        }
        why={<MissingWhy row={row} />}
        act={
          row.repoId !== null && (
            <TextLink to={missingRepoPath(projectId, row.repoId)} label={T.label(row.name, T.repo)} className={LINK_TONE}>
              {T.repo}
            </TextLink>
          )
        }
      />
    )
  }

  const kind = missingListOf(row)
  const open = opened.has(kind)
  const what = missingWhat(row)
  const text = open ? T.hide : T.list
  return (
    <>
      <TodoRow
        testId="project-missing-row"
        what={what}
        why={<MissingWhy row={row} />}
        act={
          <Button id={missingToggleId(kind)} type="button" variant="link" size="sm" className={CELL_LINK} aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={T.label(what, text)} onClick={() => onOpen(kind, !open)}>
            {text}
          </Button>
        }
      />
      {open && (
        <TodoWide testId="project-missing-list">
          <div id={listId}>
            <MissingList projectId={projectId} kind={kind} viewing={viewing} />
          </div>
        </TodoWide>
      )}
    </>
  )
}

/** 무엇을 셌는지. 펼쳤을 때만 묻는다 */
function MissingList({ projectId, kind, viewing }: { projectId: string; kind: ProjectMissingList; viewing: boolean }) {
  const list = useProjectMissing(projectId, kind, true)
  if (list.data === undefined) return list.isError ? <ErrorNote error={list.error} /> : <Loading />
  const { state, rows, truncated } = list.data
  // 펼친 사이에 새 자료가 들어와 견줄 것이 다시 생겼으면 '없다'고 하지 않는다.
  if (state === 'pending') return <Note>{T.pending}</Note>
  if (rows.length === 0) return <Note>{T.listNone}</Note>
  return (
    <div className="space-y-1">
      <div className="max-h-80 overflow-y-auto" role="region" aria-label={T.list} tabIndex={0}>
        <table className="w-full table-fixed text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col" className="w-[40%] py-1 pr-3 font-medium">
                {T.colName}
              </th>
              <th scope="col" className="w-[22%] py-1 pr-3 font-medium">
                {T.colRepo}
              </th>
              <th scope="col" className="py-1 font-medium">
                {T.colPlace}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const place = row.path === null ? null : row.line === null ? row.path : `${row.path}:${row.line}`
              return (
                <tr key={`${row.itemId ?? row.repoId ?? ''}:${row.name}:${index}`} className="border-t align-top" data-testid="project-missing-item">
                  <td className="py-1 pr-3">
                    <Name>{row.name}</Name>
                  </td>
                  <td className="py-1 pr-3 break-all">{row.repoLabel}</td>
                  <td className="py-1 break-all">
                    {/* 다른 프로젝트를 보고 있으면 자료 화면이 그 프로젝트로 묻는다. 여기서는 바꾸지 않고 자리만 적는다. */}
                    {place !== null && viewing && row.itemId !== null ? <TextLink to={itemPath(row.itemId, row.line ?? undefined)} className={LINK_TONE}>{place}</TextLink> : place}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {truncated && <Note>{T.cut(formatCount(rows.length))}</Note>}
    </div>
  )
}

function Name({ children }: { children: string }) {
  return <code className="font-mono text-xs break-all">{children}</code>
}
