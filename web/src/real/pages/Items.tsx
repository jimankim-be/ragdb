import { useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { fetchBatch, sourceKeys } from '@/api/sources'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from '@/lib/format'
import { READ_FAILURE_LABEL } from '@/model/item'
import { getActiveProject, useProjects } from '../api/classify'
import {
  useLibraryItems,
  type FacetLine,
  type LibraryItemsQuery,
  type LibraryRow,
  type LibrarySort,
} from '../api/library'
import { ITEMS_PAGE_SIZE } from '../constants'
import { formatWhen, kindLabel, sizeText } from '../lib/text'
import { ErrorNote, Loading, Note, TextLink } from '../parts'
import { REAL_PATHS, itemPath, itemsPath, projectPath, searchPath } from '../screens'
import { OPEN_ADD } from './project/go'

const SELECT_CLASS = 'h-8 rounded-lg border bg-card px-2 text-sm'
/** 고른 거르기 값 */
const PICKED = 'bg-pill font-bold text-pill-foreground hover:bg-pill'

const SORT_CHOICES: ReadonlyArray<{ value: LibrarySort; label: string }> = [
  { value: 'received-desc', label: '최근에 받은 것부터' },
  { value: 'modified-desc', label: '최근에 고친 것부터' },
  { value: 'modified-asc', label: '오래된 것부터' },
  { value: 'size-desc', label: '큰 것부터' },
  { value: 'size-asc', label: '작은 것부터' },
  { value: 'name', label: '이름순' },
]

const READ_LABEL: Record<string, string> = {
  read: '읽음',
  'info-only': '파일 정보만',
  failed: '읽기 실패',
  pending: '아직 읽지 않음',
  excluded: '뺌',
}

/** 여러 값을 고르는 면(주소의 쿼리 이름과 같다) */
const MULTI_FACETS = ['group', 'kind', 'ext', 'sourceId', 'repoId', 'read', 'size'] as const
type MultiFacet = (typeof MULTI_FACETS)[number]

/** 면 조건으로 쓰는 쿼리 이름 전부('조건 지우기'가 지우는 것) */
const FILTER_KEYS = [...MULTI_FACETS, 'date', 'dup', 'chain', 'secret', 'q', 'batchId', 'state', 'quarantine', 'page'] as const

function valuesOf(text: string | null): string[] {
  return text === null || text === '' ? [] : text.split(',').filter((value) => value !== '')
}

function readText(row: LibraryRow): string {
  const base = READ_LABEL[row.read] ?? row.read
  if (row.read !== 'failed' || row.readFailure === null) return base
  return `${base} · ${(READ_FAILURE_LABEL as Record<string, string>)[row.readFailure] ?? row.readFailure}`
}

/**
 * 자료 목록 — GET /api/v1/library/items. 조건은 모두 주소의 쿼리에 둔다(뒤로 가기, 링크로 건네기가 그대로 된다).
 * 왼쪽의 면에서 값을 누르면 바로 걸리고, 면마다 '그 면만 빼고 나머지 조건을 건' 건수가 보인다.
 */
export function Items() {
  const [params, setParams] = useSearchParams()
  const projects = useProjects().data?.projects
  /** 보고 있는 프로젝트. 기본 프로젝트면 null */
  const project = projects?.find((row) => row.id === getActiveProject() && !row.isDefault)?.id ?? null
  const q = params.get('q') ?? ''
  const batchId = params.get('batchId') ?? ''
  const sort = (SORT_CHOICES.find((choice) => choice.value === params.get('sort'))?.value ?? 'received-desc') as LibrarySort
  const cards = params.get('view') === 'cards'
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)

  // 앞서 쓰던 주소(?state=failed, ?quarantine=secret)도 그대로 받는다 — 홈·묶음 화면의 링크가 이 모양이다.
  const legacyState = params.get('state')
  const readValues = valuesOf(params.get('read'))
  if (readValues.length === 0 && (legacyState === 'failed' || legacyState === 'excluded')) readValues.push(legacyState)
  const secretOnly = params.get('secret') === '1' || params.get('quarantine') === 'secret'
  const dupOnly = params.get('dup') === '1'
  const chain = params.get('chain') ?? ''
  const date = params.get('date') ?? ''

  const picked: Record<MultiFacet, string[]> = {
    group: valuesOf(params.get('group')),
    kind: valuesOf(params.get('kind')).filter((value) => value.includes('/')),
    ext: valuesOf(params.get('ext')),
    sourceId: valuesOf(params.get('sourceId')),
    repoId: valuesOf(params.get('repoId')),
    read: readValues,
    size: valuesOf(params.get('size')),
  }

  const query: LibraryItemsQuery = { page, pageSize: ITEMS_PAGE_SIZE, sort }
  if (q !== '') query.q = q
  for (const key of MULTI_FACETS) if (picked[key].length > 0) query[key] = picked[key].join(',')
  if (/^(d7|d30|d365|none|y\d{4})$/.test(date)) query.date = date
  if (dupOnly) query.dup = '1'
  if (chain !== '') query.chain = chain
  if (secretOnly) query.secret = '1'
  if (batchId !== '') query.batchId = batchId

  const items = useLibraryItems(query)
  const batch = useQuery({
    queryKey: sourceKeys.batch(batchId),
    queryFn: () => fetchBatch(batchId),
    enabled: batchId !== '',
  })

  const [word, setWord] = useState(q)
  const [seenQ, setSeenQ] = useState(q)
  // 주소의 조건이 밖에서 바뀌면(조건 지우기 등) 입력 칸도 맞춘다.
  if (seenQ !== q) {
    setSeenQ(q)
    setWord(q)
  }

  /** 쿼리를 고친다. 쪽은 처음으로 돌린다(쪽을 바꿀 때만 빼고) */
  const update = (edit: (next: URLSearchParams) => void, keepPage = false) => {
    const next = new URLSearchParams(params)
    edit(next)
    if (!keepPage) next.delete('page')
    setParams(next)
  }
  const set = (key: string, value: string, keepPage = false) =>
    update((next) => {
      if (value === '') next.delete(key)
      else next.set(key, value)
    }, keepPage)

  /** 면의 값 하나를 켜거나 끈다 */
  const toggle = (key: MultiFacet, value: string) =>
    update((next) => {
      const now = picked[key]
      const after = now.includes(value) ? now.filter((one) => one !== value) : [...now, value]
      if (after.length === 0) next.delete(key)
      else next.set(key, after.join(','))
      // 옛 주소의 조건은 새 이름으로 옮겨 적는다.
      if (key === 'read') next.delete('state')
    })
  /** 켜고 끄는 조건 하나(같은 내용 · 버전 묶음 · 비밀 값 의심) */
  const flip = (key: 'dup' | 'chain' | 'secret', on: boolean) =>
    update((next) => {
      if (on) next.set(key, '1')
      else next.delete(key)
      if (key === 'secret') next.delete('quarantine')
    })
  const clearAll = () =>
    update((next) => {
      for (const key of FILTER_KEYS) next.delete(key)
    })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    set('q', word.trim())
  }

  const filtered =
    q !== '' ||
    batchId !== '' ||
    secretOnly ||
    dupOnly ||
    chain !== '' ||
    date !== '' ||
    MULTI_FACETS.some((key) => picked[key].length > 0)
  const data = items.data
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / ITEMS_PAGE_SIZE))

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6" data-testid="real-items">
      <h1 className="text-2xl font-bold tracking-tight">자료 목록</h1>

      {batchId !== '' && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="items-batch-filter">
          {batch.data === undefined ? '이 묶음' : `묶음 #${batch.data.no}`} 이 새로 들여온 자료만 보는 중 —{' '}
          <TextLink to={REAL_PATHS.items}>모두 보기</TextLink>
        </p>
      )}
      {secretOnly && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="items-secret-filter">
          비밀 값(키·암호 등)으로 의심되는 자료만 보는 중입니다. 이런 자료는 목록에는 보이지만 본문을 감추고 낱말
          찾기에서 뺍니다 — <TextLink to={REAL_PATHS.items}>모두 보기</TextLink>
        </p>
      )}
      {chain !== '' && chain !== '1' && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" data-testid="items-chain-filter">
          버전 묶음 하나에 든 자료만 보는 중 — <TextLink to={REAL_PATHS.duplicates}>중복·버전 화면에서 보기</TextLink> ·{' '}
          <TextLink to={REAL_PATHS.items}>모두 보기</TextLink>
        </p>
      )}

      <div className={cn('grid items-start gap-4', data !== undefined && data.all > 0 && 'lg:grid-cols-[14rem_minmax(0,1fr)]')}>
        {data !== undefined && data.all > 0 && (
          <aside className="grid grid-cols-2 items-start gap-4 rounded-xl border bg-card p-3 sm:grid-cols-4 lg:grid-cols-1" data-testid="items-facets" aria-label="거르기">
            {/* 종류 묶음: 섞인 폴더를 한눈에. 누르면 그 종류만 걸린다 */}
            {data.facets.group.length > 0 && (
              <div data-testid="items-groups">
                <Facet title="종류" lines={data.facets.group} picked={picked.group} onToggle={(key) => toggle('group', key)} all />
              </div>
            )}
            <Facet title="읽기 상태" lines={data.facets.read} picked={picked.read} onToggle={(key) => toggle('read', key)} />
            <Facet
              title="형식"
              lines={data.facets.kind.map((line) => ({ ...line, label: kindLabel(line.key) }))}
              picked={picked.kind}
              onToggle={(key) => toggle('kind', key)}
            />
            <Facet title="확장자" lines={data.facets.ext} picked={picked.ext} onToggle={(key) => toggle('ext', key)} />
            <Facet title="크기" lines={data.facets.size} picked={picked.size} onToggle={(key) => toggle('size', key)} />
            <Facet
              title="고친 날짜"
              lines={data.facets.date}
              picked={date === '' ? [] : [date]}
              onToggle={(key) => set('date', key === date ? '' : key)}
            />
            <Facet
              title="수집 경로"
              lines={data.facets.source}
              picked={picked.sourceId}
              onToggle={(key) => toggle('sourceId', key)}
            />
            {data.facets.repo.length > 1 && (
              <Facet
                title="저장소"
                lines={data.facets.repo}
                picked={picked.repoId}
                onToggle={(key) => toggle('repoId', key)}
              />
            )}
            {(data.facets.flags.dup > 0 || data.facets.flags.chain > 0 || data.facets.flags.secret > 0 || dupOnly || chain !== '' || secretOnly) && (
              <FacetBox title="더 좁히기">
                <FlagButton
                  label="같은 내용이 또 있는 것"
                  count={data.facets.flags.dup}
                  on={dupOnly}
                  onClick={() => flip('dup', !dupOnly)}
                />
                <FlagButton
                  label="버전 묶음에 든 것"
                  count={data.facets.flags.chain}
                  on={chain !== ''}
                  onClick={() => flip('chain', chain === '')}
                />
                <FlagButton
                  label="비밀 값 의심"
                  count={data.facets.flags.secret}
                  on={secretOnly}
                  onClick={() => flip('secret', !secretOnly)}
                />
              </FacetBox>
            )}
          </aside>
        )}

        <section className="min-w-0 overflow-hidden rounded-xl border bg-card" aria-label="자료">
          <div className="space-y-2 border-b px-4 py-3">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2" data-testid="items-filters">
              <form onSubmit={submit} className="flex items-end gap-2">
                <label className="space-y-1 text-xs">
                  <span className="block">이름·경로로 거르기</span>
                  <Input
                    value={word}
                    onChange={(event) => setWord(event.target.value)}
                    className="w-64 max-w-full"
                    placeholder="예: 계약 최종"
                  />
                </label>
                <Button type="submit" variant="outline">
                  거르기
                </Button>
              </form>
              <label className="space-y-1 text-xs">
                <span className="block">정렬</span>
                <select
                  className={SELECT_CLASS}
                  value={sort}
                  onChange={(event) => set('sort', event.target.value === 'received-desc' ? '' : event.target.value)}
                >
                  {SORT_CHOICES.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="space-y-1 text-xs">
                <span className="block">보기</span>
                <div className="flex overflow-hidden rounded-lg border bg-card" role="group" aria-label="보기 방식">
                  <button
                    type="button"
                    aria-pressed={!cards}
                    onClick={() => set('view', '', true)}
                    className={cn('h-8 px-3 text-sm', !cards && 'bg-accent font-bold text-link')}
                  >
                    줄
                  </button>
                  <button
                    type="button"
                    aria-pressed={cards}
                    onClick={() => set('view', 'cards', true)}
                    className={cn('h-8 border-l px-3 text-sm', cards && 'bg-accent font-bold text-link')}
                  >
                    카드
                  </button>
                </div>
              </div>
              {filtered && (
                <Button type="button" variant="ghost" onClick={clearAll} data-testid="items-clear">
                  조건 지우기
                </Button>
              )}
            </div>
            <Note>
              파일 이름과 경로만 봅니다(띄어 쓴 낱말은 모두 들어 있어야 합니다). 본문은{' '}
              <TextLink to={searchPath()}>찾기</TextLink>에서 찾습니다.
            </Note>
          </div>
          {items.isPending ? (
            <div className="p-4">
              <Loading />
            </div>
          ) : items.isError ? (
            <div className="p-4">
              <ErrorNote error={items.error} />
            </div>
          ) : data === undefined || (data.all === 0 && !filtered) ? (
            <p className="p-4 text-sm" data-testid="items-empty">
              {project === null ? (
                <>
                  아직 받은 자료가 없습니다 — <TextLink to={REAL_PATHS.drop}>넣기</TextLink>
                </>
              ) : (
                <>
                  이 프로젝트에 이어진 자료가 없습니다 — <TextLink to={projectPath(project, 'repos') + OPEN_ADD.repo}>저장소 더하기</TextLink>
                  {' · '}
                  <TextLink to={projectPath(project, 'items') + OPEN_ADD.folder}>폴더 더하기</TextLink>
                </>
              )}
            </p>
          ) : total === 0 ? (
            <p className="p-4 text-sm" data-testid="items-empty">
              조건에 맞는 자료가 없습니다.
            </p>
          ) : (
            <>
              {cards ? <CardGrid rows={data.rows} /> : <RowTable rows={data.rows} />}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-2.5 text-sm">
                <p className="text-muted-foreground" data-testid="items-total">
                  {formatCount(total)}건
                  {filtered && ` (모두 ${formatCount(data.all)}건 가운데)`} · {sizeText(data.totalBytes)}
                </p>
                <div className="flex items-center gap-3" data-testid="items-pager">
                  <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => set('page', String(page - 1), true)}>
                    이전
                  </Button>
                  <span>
                    {formatCount(Math.min(page, pages))} / {formatCount(pages)}쪽
                  </span>
                  <Button type="button" variant="outline" size="sm" disabled={page >= pages} onClick={() => set('page', String(page + 1), true)}>
                    다음
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}

function FacetBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h2 className="px-2 text-[0.8125rem] font-bold">{title}</h2>
      {children}
    </section>
  )
}

/** 처음에 보이는 줄 수. 넘으면 '더 보기'로 편다 */
const FACET_SHORT = 6

/** 면 하나: 값마다 건수가 붙은 단추. 고른 값은 접혀 있어도 늘 보인다 */
function Facet({
  title,
  lines,
  picked,
  onToggle,
  all = false,
}: {
  title: string
  lines: FacetLine[]
  picked: string[]
  onToggle: (key: string) => void
  /** 줄 수와 상관없이 다 편다 */
  all?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (lines.length === 0) return null
  const shown = open || all ? lines : lines.filter((line, index) => index < FACET_SHORT || picked.includes(line.key))
  const hidden = lines.length - shown.length
  return (
    <FacetBox title={title}>
      <ul className="space-y-0.5" data-testid={`facet-${title}`}>
        {shown.map((line) => {
          const on = picked.includes(line.key)
          return (
            <li key={line.key}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(line.key)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted',
                  on && PICKED,
                  line.count === 0 && !on && 'text-muted-foreground',
                )}
              >
                <span className="truncate">{line.label}</span>{' '}
                <span className={cn('shrink-0 text-xs tabular-nums', !on && 'text-muted-foreground')}>{formatCount(line.count)}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {!all && (hidden > 0 || open) && lines.length > FACET_SHORT && (
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="px-2 text-xs text-link underline underline-offset-3 hover:decoration-2"
        >
          {open ? '접기' : `${formatCount(hidden)}개 더 보기`}
        </button>
      )}
    </FacetBox>
  )
}

function FlagButton({ label, count, on, onClick }: { label: string; count: number; on: boolean; onClick: () => void }) {
  // 걸 것이 없으면 단추를 두지 않는다(눌러도 빈 목록만 나온다). 이미 켠 것은 끌 수 있어야 하므로 남긴다.
  if (count === 0 && !on) return null
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted',
        on && PICKED,
      )}
    >
      <span>{label}</span>{' '}
      <span className={cn('shrink-0 text-xs tabular-nums', !on && 'text-muted-foreground')}>{formatCount(count)}</span>
    </button>
  )
}

/** 자료에 붙는 꼬리표: 같은 내용이 또 있음 · 버전 묶음 · 비밀 값 의심 · 원본이 사라짐 */
function Tags({ row }: { row: LibraryRow }) {
  if (row.sameContentCount <= 1 && row.chainId === null && !row.secretSuspect && !row.vanished) return null
  const tag = 'rounded border px-1.5 py-0.5 text-[0.7rem]'
  return (
    <span className="flex flex-wrap gap-1">
      {row.sameContentCount > 1 && (
        <TextLink to={REAL_PATHS.duplicates} className={cn(tag, 'font-normal')}>
          같은 내용 {formatCount(row.sameContentCount)}곳
        </TextLink>
      )}
      {row.chainId !== null && (
        <TextLink to={itemsPath({ chain: row.chainId, sort: 'modified-asc' })} className={cn(tag, 'font-normal')}>
          버전 묶음
        </TextLink>
      )}
      {row.secretSuspect && <span className={cn(tag, 'border-amber-500/60')}>비밀 값 의심</span>}
      {row.vanished && <span className={tag}>원본 자리에서 사라짐</span>}
    </span>
  )
}

function RowTable({ rows }: { rows: LibraryRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>이름</TableHead>
          <TableHead>종류</TableHead>
          <TableHead className="text-right">크기</TableHead>
          <TableHead>고친 날</TableHead>
          <TableHead>받은 때</TableHead>
          <TableHead>읽기 상태</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell className="max-w-96 space-y-0.5 whitespace-normal">
              <TextLink to={itemPath(row.id)}>{row.name}</TextLink>
              <p className="break-all text-xs text-muted-foreground">
                {row.sourceName} › {row.path}
              </p>
              <Tags row={row} />
            </TableCell>
            <TableCell>
              {row.groupLabel}
              <span className="block text-xs text-muted-foreground">{kindLabel(row.kind)}</span>
            </TableCell>
            <TableCell className="text-right tabular-nums">{sizeText(row.sizeBytes)}</TableCell>
            <TableCell>{row.modifiedAt ?? ''}</TableCell>
            <TableCell>{formatWhen(row.receivedAt)}</TableCell>
            <TableCell>{readText(row)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function CardGrid({ rows }: { rows: LibraryRow[] }) {
  return (
    <ul className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="items-cards">
      {rows.map((row) => (
        <li key={row.id} className="space-y-1.5 rounded-lg border p-3 text-sm">
          <div className="flex items-start justify-between gap-2">
            <TextLink to={itemPath(row.id)} className="break-all">
              {row.name}
            </TextLink>
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.7rem]">{row.groupLabel}</span>
          </div>
          <p className="break-all text-xs text-muted-foreground">
            {row.sourceName} › {row.path}
          </p>
          <p className="text-xs">
            {kindLabel(row.kind)} · {sizeText(row.sizeBytes)}
            {row.modifiedAt !== null && ` · 고친 날 ${row.modifiedAt}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {readText(row)} · 받은 때 {formatWhen(row.receivedAt)}
          </p>
          <Tags row={row} />
        </li>
      ))}
    </ul>
  )
}
