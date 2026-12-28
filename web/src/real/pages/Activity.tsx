import { useSearchParams } from 'react-router'
import { cn } from 'cn'
import { SEG, SEG_ITEM, SEG_ON, SHEET } from '../lib/tone'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import type { Activity as ActivityRow, ActivityActor, ActivityKind } from '@/model/activity'
import type { Batch } from '@/model/source'
import { useRealBatches } from '../api/hooks'
import { useRealActivity, useRealMembers } from '../api/retract'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, TextLink } from '../parts'
import { REAL_PATHS, batchPath } from '../screens'

type View = 'activity' | 'batches'

const KIND_LABEL: Partial<Record<ActivityKind, string>> = {
  ingest: '넣기',
  revert: '되돌리기',
  settings: '수집 경로',
  classify: '분류',
  'rule-apply': '규칙',
  edit: '고침',
}

const BATCH_STATUS: Record<Batch['status'], string> = {
  receiving: '받는 중',
  reading: '읽는 중',
  classifying: '읽는 중',
  done: '끝남',
  reverted: '되돌림',
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        SEG_ITEM,
        active && SEG_ON,
      )}
    >
      {children}
    </button>
  )
}

/** 활동 기록(누가·언제·무엇을)과 넣은 묶음의 목록 — GET /api/activity, GET /api/batches */
export function Activity() {
  const [params, setParams] = useSearchParams()
  const view: View = params.get('view') === 'batches' ? 'batches' : 'activity'
  const onlyIngest = params.get('tab') === 'ingest'

  const go = (next: { view?: View; tab?: 'ingest' }) => {
    const search = new URLSearchParams()
    if (next.view === 'batches') search.set('view', 'batches')
    if (next.tab === 'ingest') search.set('tab', 'ingest')
    setParams(search, { replace: true })
  }

  return (
    <Page title="활동 기록" testId="real-activity">
      <div className={SEG} role="tablist" aria-label="보기">
        <Tab active={view === 'activity'} onClick={() => go({})}>
          한 일
        </Tab>
        <Tab active={view === 'batches'} onClick={() => go({ view: 'batches' })}>
          넣은 묶음
        </Tab>
      </div>
      {view === 'activity' ? (
        <ActivityList onlyIngest={onlyIngest} setOnlyIngest={(on) => go(on ? { tab: 'ingest' } : {})} />
      ) : (
        <BatchList />
      )}
    </Page>
  )
}

function ActivityList({ onlyIngest, setOnlyIngest }: { onlyIngest: boolean; setOnlyIngest: (on: boolean) => void }) {
  const activity = useRealActivity(onlyIngest ? 'ingest' : 'all')
  const members = useRealMembers()

  const who = (actor: ActivityActor): string => {
    const nameOf = (memberId: string): string =>
      members.data?.members.find((member) => member.id === memberId)?.name ?? '구성원'
    if (actor.type === 'member') return nameOf(actor.memberId)
    if (actor.type === 'my-llm') return `${nameOf(actor.memberId)}의 LLM`
    if (actor.type === 'rule') return '규칙'
    if (actor.type === 'coordinator') return '코디네이터'
    return '자동'
  }

  if (activity.isPending) return <Loading />
  if (activity.isError) return <ErrorNote error={activity.error} />
  const { rows, counts } = activity.data

  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={onlyIngest} onChange={(event) => setOnlyIngest(event.target.checked)} />
          넣기만 보기 ({formatCount(counts.ingest)})
        </label>
        <span className="text-xs text-muted-foreground">전체 {formatCount(counts.all)}줄 · 새것이 위</span>
      </p>
      {rows.length === 0 ? (
        <p className="text-sm" data-testid="activity-empty">
          아직 한 일이 없습니다. <TextLink to={REAL_PATHS.drop}>넣기</TextLink>에서 자료를 넣으면 여기에 남습니다.
        </p>
      ) : (
        <div className={SHEET}>
          <Table data-testid="activity-rows">
            <TableHeader>
              <TableRow>
                <TableHead className="w-32">언제</TableHead>
                <TableHead className="w-28">누가</TableHead>
                <TableHead className="w-24">종류</TableHead>
                <TableHead className="min-w-56">무엇을</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row: ActivityRow) => (
                <TableRow key={row.id} data-testid={`activity-${row.id}`}>
                  <TableCell className="text-xs text-muted-foreground">{formatWhen(row.at)}</TableCell>
                  <TableCell>{who(row.actor)}</TableCell>
                  <TableCell>{KIND_LABEL[row.kind] ?? row.kind}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className={cn(row.undone && 'text-muted-foreground line-through')}>{row.text}</span>
                    {row.undone && <span className="ml-2 rounded border px-1 text-xs">되돌림</span>}
                    {row.refs.batchId !== undefined && (
                      <>
                        {' — '}
                        <TextLink to={batchPath(row.refs.batchId)}>영수증 보기</TextLink>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
        </Table>
        </div>
      )}
      <Note>넣은 것을 되돌리려면 그 줄의 '영수증 보기'로 들어가 '이 묶음 되돌리기'를 누릅니다.</Note>
    </div>
  )
}

function BatchList() {
  const batches = useRealBatches()
  if (batches.isPending) return <Loading />
  if (batches.isError) return <ErrorNote error={batches.error} />
  const rows = batches.data.batches

  if (rows.length === 0) {
    return (
      <p className="text-sm" data-testid="batches-empty">
        아직 넣은 묶음이 없습니다. <TextLink to={REAL_PATHS.drop}>넣기</TextLink>
      </p>
    )
  }
  return (
    <div className="space-y-3">
      <div className={SHEET}>
        <Table data-testid="batch-rows">
          <TableHeader>
            <TableRow>
              <TableHead className="w-20">묶음</TableHead>
              <TableHead>넣은 것</TableHead>
              <TableHead className="w-32">언제</TableHead>
              <TableHead className="w-20">상태</TableHead>
              <TableHead className="w-20 text-right">훑음</TableHead>
              <TableHead className="w-28 text-right">새로 받음</TableHead>
              <TableHead className="w-24 text-right">받지 않음</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((batch) => (
              <TableRow key={batch.id} data-testid={`batch-row-${batch.id}`}>
                <TableCell>#{batch.no}</TableCell>
                <TableCell className="whitespace-normal break-all">{batch.label}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{formatWhen(batch.startedAt)}</TableCell>
                <TableCell>{BATCH_STATUS[batch.status] ?? batch.status}</TableCell>
                <TableCell className="text-right">{formatCount(batch.receipt.scanned)}</TableCell>
                <TableCell className="text-right">
                  {formatCount(batch.receipt.received - batch.receipt.alreadyHad)}
                </TableCell>
                <TableCell className="text-right">{formatCount(batch.receipt.notReceived)}</TableCell>
                <TableCell>
                  <TextLink to={batchPath(batch.id)}>
                    {batch.status === 'done' || batch.status === 'reverted' ? '영수증' : '진행 보기'}
                  </TextLink>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
      </Table>
      </div>
      <Note>영수증 화면에서 그 묶음을 되돌릴 수 있습니다. 원본 파일은 건드리지 않습니다.</Note>
    </div>
  )
}
