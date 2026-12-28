import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import { useNearDocs } from '../../api/embedding-more'
import { realErrorText } from '../../api/errors'
import { useLlmStatus } from '../../api/llm'
import {
  DOC_LIMITS,
  useProjectDocsList,
  useRefuseDocKind,
  useSetDocKind,
  useSetDocKinds,
  useUndoDocs,
  type DocGroup,
  type DocKindValue,
  type DocsListKind,
  type DocsResponse,
} from '../../api/project-docs'
import { LINK_TONE, SHEET } from '../../lib/tone'
import { ErrorNote, Loading, Note } from '../../parts'
import { DOCS, groupText, isCut, kindName, placeLine } from '../../project/docs-text'
import { withNear } from '../../project/near-docs'
import { useTouchedFocus } from '../../starter/focus'
import { newRunId } from '../../starter/memory'
import { Key } from '../classify/ui'
import { SlowLoading } from '../embedding/SlowLoading'
import { DidLine, type Did } from './DidLine'
import { DocsAsk } from './DocsAsk'
import { DocsError, KindChoice } from './DocsParts'
import { didKind } from './docs-did'
import { useLatest } from './latest'
import { SoftButton } from './SoftButton'

const T = DOCS.groups
/** 펼치기 전에 보이는 묶음 수 */
const FIRST = 5
const HIDE_WHY = 'hidden @2xl:table-cell'
const COLUMNS = 6

/** 글자를 적거나 고르는 자리인가. 그런 자리에서 누른 숫자는 답이 아니다 */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) return target.type !== 'checkbox'
  return target.isContentEditable || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA'
}

/**
 * 갈래를 고를 묶음의 표. [맞음] · [아님]은 누르면 바로 되고, 표 위의 결과 줄에서 되돌린다.
 * 답은 화면에 보인 번호(itemIds)에만 간다. 모든 문서와 갈래 없음에서는 모든 묶음을, 한 갈래에서는 그 갈래로 보이는 묶음만 보인다.
 */
export function DocsGroups({ projectId, docs, kind }: { projectId: string; docs: DocsResponse; kind: DocsListKind }) {
  const { space, rest: left } = docs
  const status = useLlmStatus()
  const who = status.data?.active === 'openai' ? '내 LLM' : '내 Claude'
  const wide = kind === 'all' || kind === 'none'
  // 다 읽기 전에는 '알 수 없는 문서'가 정해지지 않으므로 짐작도 묻지 않는다.
  const guessing = docs.reading === 0 && left.count > 0
  const near = useNearDocs(projectId, guessing)
  const everyGroup = withNear(docs.groups, guessing ? (near.data?.groups ?? []) : [])
  const groups = wide ? everyGroup : everyGroup.filter((group) => group.kind === kind)
  const [unfolded, setUnfolded] = useState(false)
  const shown = unfolded ? groups : groups.slice(0, FIRST)

  const [open, setOpen] = useState<string | null>(null)
  /** 사용자가 손댄 체크. 손대지 않은 묶음은 '확실'만 체크되어 있다 */
  const [marks, setMarks] = useState<Record<string, boolean>>({})
  /** 펼친 묶음에서 푼 낱개 */
  const [dropped, setDropped] = useState<Record<string, readonly string[]>>({})
  /** 폴더 묶음에 고른 갈래 */
  const [choices, setChoices] = useState<Record<string, DocKindValue | ''>>({})
  /** 탭이 멈추는 줄 */
  const [at, setAt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ key: string | null; error: unknown } | null>(null)
  const [did, setDid] = useState<Did | null>(null)

  const set = useSetDocKind(projectId)
  const setMany = useSetDocKinds(projectId)
  const refuse = useRefuseDocKind(projectId)
  const undo = useUndoDocs(projectId)
  const latest = useLatest()
  const { touch, focusIt, rest } = useTouchedFocus()
  const body = useRef<HTMLTableSectionElement>(null)
  const sending = useRef(false)
  /** 다음에 초점을 줄 줄 */
  const aim = useRef<string | null>(null)

  const kindOf = (group: DocGroup): DocKindValue | null => group.kind ?? (choices[group.key] || null)
  const idsOf = (group: DocGroup): string[] => {
    const out = dropped[group.key]
    return out === undefined ? group.itemIds : group.itemIds.filter((id) => !out.includes(id))
  }
  const isChecked = (group: DocGroup) => kindOf(group) !== null && (marks[group.key] ?? group.confidence === 'sure')
  const rowOf = (key: string) => [...(body.current?.querySelectorAll<HTMLElement>('[data-group-row]') ?? [])].find((row) => row.dataset.group === key)
  const activeKey = shown.some((group) => group.key === at) ? at : (shown[0]?.key ?? null)

  // 답한 묶음이 사라지고 다음 줄이 보일 때까지 기다렸다가 초점을 옮긴다(접혀 있던 묶음은 새 목록이 와야 나타난다).
  useEffect(() => {
    if (aim.current === null) return
    const row = rowOf(aim.current)
    if (row === undefined) return
    aim.current = null
    row.focus()
  })

  /** 답한 묶음의 손댄 자취를 지운다. 일부만 답했으면 남은 것이 미리 체크되어 돌아오지 않게 한다 */
  const settle = (keys: readonly string[]) => {
    const without = <V,>(now: Record<string, V>) => Object.fromEntries(Object.entries(now).filter(([key]) => !keys.includes(key)))
    setDropped(without)
    setChoices(without)
    setMarks((now) => ({ ...now, ...Object.fromEntries(keys.map((key) => [key, false])) }))
    setOpen((now) => (now !== null && keys.includes(now) ? null : now))
  }

  const answer = async (group: DocGroup, yes: boolean) => {
    if (sending.current) return
    const to = kindOf(group)
    if (to === null) {
      if (yes) rowOf(group.key)?.querySelector('select')?.focus()
      return
    }
    // 폴더 묶음은 권한 갈래가 없으므로 '아님'이 없다.
    if (!yes && group.kind === null) return
    const itemIds = idsOf(group)
    if (itemIds.length === 0) return
    const clue = group.clue === null ? {} : { clue: group.clue }
    const next = groups[groups.findIndex((one) => one.key === group.key) + 1]?.key ?? null
    sending.current = true
    latest.claim()
    setBusy(true)
    setFailed(null)
    try {
      const change = yes || group.kind === null ? await set.mutateAsync({ itemIds, kind: to, ...clue }) : await refuse.mutateAsync({ itemIds, kind: group.kind, ...clue })
      settle([group.key])
      if (next === null) touch()
      else {
        rest()
        aim.current = next
      }
      setDid(didKind(change, (n) => (!yes ? T.refused(n, kindName(to, space)) : to === 'other' ? T.doneOther(n) : T.done(n, kindName(to, space))), (ids) => undo.mutateAsync(ids), newRunId()))
    } catch (error) {
      aim.current = group.key
      setFailed({ key: group.key, error })
    }
    sending.current = false
    setBusy(false)
  }

  // 보이는 줄에서 체크한 것만 나눈다(접힌 묶음을 말없이 나누지 않게).
  const targets = shown.flatMap((group) => {
    const to = kindOf(group)
    const itemIds = idsOf(group)
    return to === null || !isChecked(group) || itemIds.length === 0 ? [] : [{ key: group.key, itemIds, kind: to, ...(group.clue === null ? {} : { clue: group.clue }) }]
  })
  const total = targets.reduce((sum, target) => sum + target.itemIds.length, 0)
  const splitChecked = async () => {
    if (sending.current) return
    sending.current = true
    latest.claim()
    setBusy(true)
    setFailed(null)
    try {
      const { done, failed: missed } = await setMany.mutateAsync(targets)
      settle(done.map((one) => one.key))
      if (missed[0] !== undefined) setFailed({ key: null, error: missed[0].error })
      if (done.length > 0) {
        touch()
        setDid(didKind(done.map((one) => one.change), (n) => (missed.length === 0 ? T.doneMany(n) : T.donePart(n, formatCount(missed.length))), (ids) => undo.mutateAsync(ids), newRunId()))
      }
    } catch (error) {
      setFailed({ key: null, error })
    }
    sending.current = false
    setBusy(false)
  }

  const check = (group: DocGroup) => {
    if (kindOf(group) === null) rowOf(group.key)?.querySelector('select')?.focus()
    else setMarks((now) => ({ ...now, [group.key]: !isChecked(group) }))
  }

  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || isTyping(event.target)) return
    const target = event.target as HTMLElement
    const line = target.closest<HTMLElement>('[data-group]')
    const index = shown.findIndex((group) => group.key === line?.dataset.group)
    const group = shown[index]
    if (line === null || group === undefined) return
    if (event.key === '1' || event.key === '2') {
      event.preventDefault()
      if (!event.repeat) void answer(group, event.key === '1')
      return
    }
    if (line.dataset.groupRow === undefined) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const to = shown[index + (event.key === 'ArrowDown' ? 1 : -1)]
      if (to !== undefined) rowOf(to.key)?.focus()
      return
    }
    // 빈칸과 Enter 는 줄에 초점이 있을 때만이다. 줄 안의 단추와 체크는 제 할 일을 한다.
    if (target !== line || event.repeat) return
    if (event.key === ' ') {
      event.preventDefault()
      check(group)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      setOpen(open === group.key ? null : group.key)
    }
  }

  // 표 밖에서 누른 1 · 2 는 답하지 않고 첫 줄로 초점만 옮긴다.
  useEffect(() => {
    const onOutside = (event: globalThis.KeyboardEvent) => {
      if ((event.key !== '1' && event.key !== '2') || event.repeat || event.altKey || event.ctrlKey || event.metaKey || sending.current || event.defaultPrevented) return
      const target = event.target
      if (!(target instanceof HTMLElement) || isTyping(target) || body.current?.contains(target) === true) return
      if (target !== document.body && target.closest('[data-docs-tab]') === null) return
      body.current?.querySelector<HTMLElement>('[data-group-row]')?.focus()
    }
    window.addEventListener('keydown', onOutside)
    return () => window.removeEventListener('keydown', onOutside)
  }, [])

  const doneLine = did !== null && latest.mine && <DidLine key={did.key} projectId={projectId} did={did} focusIt={focusIt} testId="docs-groups-done" />
  // 다 읽기 전에는 '알 수 없다'고 하지 않는다.
  const showRest = wide && guessing
  const sumOf = (some: readonly DocGroup[]) => some.reduce((sum, group) => sum + group.count, 0)
  const foldered = sumOf(everyGroup.filter((group) => group.source === 'folder'))
  const guessed = sumOf(groups.filter((group) => group.source === 'near'))
  // 폴더 묶음과 가까운 문서로 짐작한 묶음은 '알 수 없습니다'에 드는 것이라 제목에 세지 않는다. 한눈에의 수도 이것과 같다.
  const asked = sumOf(groups.filter((group) => group.source !== 'folder' && group.source !== 'near'))

  return (
    <section className="space-y-3 empty:hidden" data-testid="docs-groups">
      {groups.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-semibold">{asked > 0 ? T.title(formatCount(asked)) : guessed > 0 ? T.titleNear(formatCount(guessed)) : T.titleFolders(formatCount(foldered))}</h2>
          <Note>{T.keys}</Note>
        </div>
      )}
      {doneLine}
      {groups.length > 0 && (
        <div className={cn('@container', SHEET)}>
          <Table aria-busy={busy}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">
                  <span className="sr-only">{T.colCheck}</span>
                </TableHead>
                <TableHead>{T.colGroup}</TableHead>
                <TableHead className={HIDE_WHY}>{T.colWhy}</TableHead>
                <TableHead className="text-right">{T.colCount}</TableHead>
                <TableHead>{T.colKind}</TableHead>
                <TableHead>{T.colAnswer}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody ref={body} onKeyDown={onKey}>
              {shown.map((group) => {
                const { what, why } = groupText(group, space, who)
                const to = kindOf(group)
                const ids = idsOf(group)
                const tier = group.confidence === 'sure' ? T.sure : group.confidence === 'likely' ? T.likely : null
                const name = group.kind === null ? '' : kindName(group.kind, space)
                const part = ids.length < group.itemIds.length
                const n = formatCount(ids.length)
                const stop = group.key === activeKey ? 0 : -1
                const isOpen = open === group.key
                const panel = `docs-group-${group.key}`
                return (
                  <Fragment key={group.key}>
                    <TableRow
                      data-testid="docs-group"
                      data-group={group.key}
                      data-group-row=""
                      tabIndex={stop}
                      aria-label={T.row(what, formatCount(group.count), [tier, name].filter((one) => one !== null && one !== '').join(' '))}
                      aria-keyshortcuts={group.kind === null ? '1' : '1 2'}
                      className="focus:bg-accent"
                      onFocus={() => {
                        aim.current = null
                        setAt(group.key)
                      }}
                    >
                      <TableCell className="align-top">
                        <input type="checkbox" className="mt-1" tabIndex={stop} aria-label={T.check(what)} checked={isChecked(group)} disabled={to === null} onChange={() => check(group)} />
                      </TableCell>
                      <TableCell className="min-w-24 align-top whitespace-normal">
                        <button type="button" tabIndex={stop} aria-expanded={isOpen} aria-controls={panel} className={cn('text-left font-medium break-words hover:underline', LINK_TONE)} onClick={() => setOpen(isOpen ? null : group.key)}>
                          {what}
                        </button>
                        <span className="block text-xs break-all text-muted-foreground" data-testid="docs-group-samples">
                          {group.samples.join(' · ')}
                        </span>
                      </TableCell>
                      <TableCell className={cn('align-top', HIDE_WHY)}>{why}</TableCell>
                      <TableCell className="text-right align-top tabular-nums">{formatCount(group.count)}</TableCell>
                      <TableCell className="align-top whitespace-normal">
                        {group.kind === null ? (
                          <KindChoice
                            value={choices[group.key] ?? ''}
                            space={space}
                            label={T.pickKindLabel(what)}
                            empty={T.pickKind}
                            tabIndex={stop}
                            className="w-24 @2xl:w-auto"
                            onChange={(next) => setChoices((now) => ({ ...now, [group.key]: next === 'none' ? '' : next }))}
                          />
                        ) : (
                          <>
                            {name}
                            {tier !== null && <span className="ml-1.5 text-xs whitespace-nowrap text-muted-foreground">{tier}</span>}
                          </>
                        )}
                      </TableCell>
                      <TableCell className="align-top">
                        <span className="flex flex-wrap gap-1.5 @2xl:flex-nowrap">
                          {(group.kind !== null || to !== null) && (
                            <Button type="button" variant="outline" size="sm" tabIndex={stop} disabled={busy || ids.length === 0} onClick={() => void answer(group, true)}>
                              {group.kind === null ? T.split(n) : part ? T.yesSome(n) : isCut(group) ? T.yesFirst(n) : T.yes}
                              <Key>1</Key>
                            </Button>
                          )}
                          {group.kind !== null && (
                            <Button type="button" variant="outline" size="sm" tabIndex={stop} disabled={busy || ids.length === 0} onClick={() => void answer(group, false)}>
                              {part ? T.noSome(n) : isCut(group) ? T.noFirst(n) : T.no}
                              <Key>2</Key>
                            </Button>
                          )}
                        </span>
                      </TableCell>
                    </TableRow>
                    {failed?.key === group.key && (
                      <TableRow>
                        <TableCell colSpan={COLUMNS} className="whitespace-normal">
                          <ErrorNote error={failed.error} />
                        </TableCell>
                      </TableRow>
                    )}
                    {isOpen && (
                      <TableRow id={panel} data-group={group.key} data-testid="docs-group-items" className="hover:bg-transparent">
                        <TableCell colSpan={COLUMNS} className="whitespace-normal">
                          <GroupItems
                            projectId={projectId}
                            group={group}
                            dropped={dropped[group.key] ?? []}
                            onChange={(next) => setDropped((now) => ({ ...now, [group.key]: next }))}
                          />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {(groups.length > FIRST || total > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {groups.length > FIRST ? (
            <Button type="button" variant="ghost" size="sm" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
              {unfolded ? T.fold : T.more(formatCount(groups.length - FIRST))}
            </Button>
          ) : (
            <span />
          )}
          {total > 0 && (
            <SoftButton type="button" size="sm" blocked={busy} onClick={() => void splitChecked()} data-testid="docs-split">
              {T.checked(formatCount(total))}
            </SoftButton>
          )}
        </div>
      )}
      {failed !== null && failed.key === null && <ErrorNote error={failed.error} />}
      {guessing && near.isPending && <SlowLoading text={T.nearFinding} />}
      {guessing && near.isError && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="docs-near-failed">
          <p role="status">{T.nearFailed(realErrorText(near.error))}</p>
          <Button type="button" variant="outline" size="xs" disabled={near.isFetching} onClick={() => void near.refetch()}>
            {T.nearRetry}
          </Button>
        </div>
      )}
      {showRest && (
        <p className="text-sm" data-testid="docs-rest">
          {DOCS.rest.line(formatCount(left.count), foldered === 0 ? null : formatCount(foldered), guessed === 0 ? null : formatCount(guessed))}
        </p>
      )}
      {/* 묻는 동안 다른 갈래를 보아도 남아 있어야 이어서 묻고 결과를 알린다 */}
      <DocsAsk projectId={projectId} rest={left} offer={showRest} status={status.data} who={who} onGot={() => setUnfolded(true)} />
    </section>
  )
}

/** 묶음의 낱개. 펼쳤을 때만 묻는다 */
function GroupItems({ projectId, group, dropped, onChange }: { projectId: string; group: DocGroup; dropped: readonly string[]; onChange: (next: readonly string[]) => void }) {
  const list = useProjectDocsList(projectId, { kind: 'none', group: group.key, limit: DOC_LIMITS.items })
  const { refetch } = list
  // 읽는 사이 묶음에 새 문서가 들어오면 펼친 목록도 다시 받는다(보지 못한 문서에 답하지 않게).
  const ids = group.itemIds.join()
  const before = useRef(ids)
  useEffect(() => {
    if (before.current === ids) return
    before.current = ids
    void refetch()
  }, [ids, refetch])

  if (list.isPending) return <Loading />
  if (list.data === undefined) return <DocsError error={list.error} onRetry={() => void refetch()} />
  // 답할 수 있는 것은 묶음의 번호에 든 문서뿐이다.
  const rows = list.data.rows.filter((row) => group.itemIds.includes(row.itemId))
  return (
    <div className="space-y-1.5 pl-6">
      <ul className="max-h-80 space-y-1 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.itemId}>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                aria-label={T.checkItem(row.fileName)}
                checked={!dropped.includes(row.itemId)}
                onChange={(event) => onChange(event.target.checked ? dropped.filter((id) => id !== row.itemId) : [...dropped, row.itemId])}
              />
              <span className="min-w-0">
                <span className="break-all">{row.fileName}</span> <span className="font-mono text-xs break-all text-muted-foreground">{placeLine(row.place)}</span>
                {row.title !== null && <span className="block text-xs break-words text-muted-foreground">{row.title}</span>}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {isCut(group) && <Note>{T.cut(formatCount(group.itemIds.length))}</Note>}
    </div>
  )
}
