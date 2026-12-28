import { useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatCount } from '@/lib/format'
import {
  useDataset,
  useDatasetChunks,
  useDeleteDataset,
  useExportDataset,
  useSaveDataset,
  type ChunkOptions,
  type DatasetDetail as Detail,
  type ReadinessStatus,
} from '../api/datasets'
import { cleanPath } from '../lib/path'
import { formatWhen } from '../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink, Warning } from '../parts'
import { REAL_PATHS, datasetComposePath, itemPath } from '../screens'
import { CoverageLine } from './embedding/CoverageLine'
import { DirLine, SkipList } from './ExportParts'

const STATUS_MARK: Record<ReadinessStatus, { mark: string; label: string; className: string }> = {
  pass: { mark: '✓', label: '괜찮음', className: 'text-emerald-600' },
  warn: { mark: '!', label: '알아 둘 것', className: 'text-amber-600' },
  fail: { mark: '✕', label: '막힘', className: 'text-destructive' },
}

/** 조각 설정으로 쓸 수 있는 값인지. 아니면 까닭을 돌려준다 */
function chunkProblem(maxChars: number, overlapChars: number): string | null {
  if (!Number.isInteger(maxChars) || maxChars < 200 || maxChars > 8000) return '조각 크기는 200 ~ 8,000자 사이의 수로 적어 주세요.'
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars * 2 > maxChars) return '겹침은 0 이상, 조각 크기의 절반 이하로 적어 주세요.'
  return null
}

/**
 * 데이터세트 하나 — 준비 상태 점검표, 조각으로 나눈 모습, jsonl 내보내기, 든 자료.
 * 준비도 점검·조각 미리보기·내보내기의 주소도 이 화면으로 온다.
 */
export function DatasetDetail() {
  const { datasetId = '' } = useParams()
  const dataset = useDataset(datasetId)

  if (dataset.isPending) {
    return (
      <Page title="데이터세트" testId="real-dataset">
        <Loading />
      </Page>
    )
  }
  if (dataset.isError) {
    return (
      <Page title="데이터세트" testId="real-dataset">
        <ErrorNote error={dataset.error} />
        <TextLink to={REAL_PATHS.datasets}>데이터세트 목록으로</TextLink>
      </Page>
    )
  }
  // 묶음이 바뀌면 입력 칸을 처음 값으로 되돌린다.
  return <Loaded key={dataset.data.id} data={dataset.data} />
}

function Loaded({ data }: { data: Detail }) {
  const navigate = useNavigate()
  const save = useSaveDataset(data.id)
  const exportIt = useExportDataset(data.id)
  const remove = useDeleteDataset(data.id)

  const [maxText, setMaxText] = useState(String(data.chunk.maxChars))
  const [overlapText, setOverlapText] = useState(String(data.chunk.overlapChars))
  const [itemId, setItemId] = useState('')
  const [dirTyped, setDirTyped] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const maxId = useId()
  const overlapId = useId()
  const itemSelectId = useId()
  const dirId = useId()
  const busy = useRef(false)

  const trial: ChunkOptions = { maxChars: Number(maxText), overlapChars: Number(overlapText) }
  const problem = maxText.trim() === '' || overlapText.trim() === '' ? '숫자를 적어 주세요.' : chunkProblem(trial.maxChars, trial.overlapChars)
  const dirty = problem === null && (trial.maxChars !== data.chunk.maxChars || trial.overlapChars !== data.chunk.overlapChars)
  const ready = data.readiness.verdict === 'ready'

  const chunks = useDatasetChunks(
    data.id,
    { ...(itemId === '' ? {} : { itemId }), ...(problem === null ? trial : {}) },
    ready && problem === null,
  )

  // 손대기 전에는 지난번에 내보낸 폴더(기본 자리가 아닐 때)를 채워 둔다.
  const same = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()
  const lastDir = data.lastExport !== null && !same(data.lastExport.dir, data.defaultExportDir) ? data.lastExport.dir : ''
  const dir = cleanPath(dirTyped ?? lastDir)

  const runExport = (event: FormEvent) => {
    event.preventDefault()
    if (busy.current || !ready || problem !== null) return
    busy.current = true
    // 화면에서 바꾼 조각 설정이 있으면 먼저 저장하고 그 설정으로 내보낸다.
    void (dirty ? save.mutateAsync({ chunk: trial }) : Promise.resolve(null))
      .then(() => exportIt.mutateAsync(dir))
      .catch(() => undefined) // 실패는 save.error · exportIt.error 로 보인다
      .finally(() => {
        busy.current = false
      })
  }

  const lengths = data.readiness.lengths
  const longest = Math.max(1, ...lengths.buckets.map((bucket) => bucket.count))

  return (
    <Page title={data.name} testId="real-dataset">
      <div className="space-y-1">
        {data.note !== '' && <p className="text-sm">{data.note}</p>}
        <p className="text-sm" data-testid="dataset-recipe">
          {data.recipeText.join(' · ')}
        </p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <TextLink to={datasetComposePath(data.id)}>조건·이름 고치기</TextLink>
          <TextLink to={REAL_PATHS.datasets}>목록으로</TextLink>
          {!confirmDelete ? (
            <button type="button" className="text-muted-foreground hover:underline" onClick={() => setConfirmDelete(true)}>
              지우기
            </button>
          ) : (
            <span className="flex flex-wrap items-center gap-2" data-testid="dataset-delete-confirm">
              이 묶음의 정의만 지웁니다. 자료와 내보낸 파일은 그대로입니다.
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate(undefined, { onSuccess: () => void navigate(REAL_PATHS.datasets) })}
              >
                지우기
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>
                그만두기
              </Button>
            </span>
          )}
        </div>
        {remove.isError && <ErrorNote error={remove.error} />}
      </div>

      <Section title="RAG 로 만들 수 있는 상태인가" testId="dataset-readiness">
        <p
          className={cn('rounded-lg border px-3 py-2 text-sm font-medium', ready ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-amber-500/50 bg-amber-500/10')}
          data-testid="dataset-verdict"
          data-verdict={data.readiness.verdict}
        >
          {data.readiness.verdictText}
        </p>
        <ul className="divide-y text-sm">
          {data.readiness.checks.map((check) => {
            const mark = STATUS_MARK[check.status]
            return (
              <li key={check.key} className="flex gap-3 py-2" data-testid={`check-${check.key}`} data-status={check.status}>
                <span className={cn('w-4 shrink-0 text-center font-bold', mark.className)} title={mark.label} aria-label={mark.label}>
                  {mark.mark}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p>
                    <span className="font-medium">{check.label}</span>
                    {check.count !== null && check.key !== 'has-items' && <span className="text-muted-foreground"> · {formatCount(check.count)}{check.key === 'chunks' ? '개' : '건'}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">{check.detail}</p>
                </div>
                {check.goto !== null && (
                  <TextLink to={check.goto} className="shrink-0 text-xs">
                    살펴보기
                  </TextLink>
                )}
              </li>
            )
          })}
        </ul>
        <CoverageLine of={{ dataset: data.id }} />
        {data.readiness.usable > 0 && (
          <div className="space-y-1" data-testid="dataset-lengths">
            <p className="text-xs font-medium">글 길이 분포(내보낼 글 {formatCount(data.readiness.usable)}건)</p>
            {lengths.buckets.map((bucket) => (
              <div key={bucket.key} className="flex items-center gap-2 text-xs">
                <span className="w-28 shrink-0 text-muted-foreground">{bucket.label}</span>
                <span className="h-2 rounded-full bg-ok" style={{ width: `${Math.round((bucket.count / longest) * 60)}%`, minWidth: bucket.count > 0 ? 2 : 0 }} />
                <span>{formatCount(bucket.count)}</span>
              </div>
            ))}
          </div>
        )}
        <Note>이 점검은 LLM 없이 읽기 상태 · 내용 해시 · 글자 수로만 합니다. 걸린 자료는 자동으로 빠지므로, 알아 둘 것이 있어도 내보낼 수 있습니다.</Note>
      </Section>

      <Section title="조각으로 나누기" testId="dataset-chunks">
        <p className="text-sm">
          글을 <strong>제목과 문단</strong>을 따라 나눕니다. 조각은 제목을 넘지 않고, 크기 한도를 넘는 문단만 문장에서 더
          자릅니다.
        </p>
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1">
            <label htmlFor={maxId} className="text-sm font-medium">
              조각 크기(글자 수 한도)
            </label>
            <Input id={maxId} className="w-32" inputMode="numeric" value={maxText} onChange={(event) => setMaxText(event.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor={overlapId} className="text-sm font-medium">
              겹침(글자 수)
            </label>
            <Input id={overlapId} className="w-32" inputMode="numeric" value={overlapText} onChange={(event) => setOverlapText(event.target.value)} />
          </div>
          {dirty && (
            <Button type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ chunk: trial })}>
              {save.isPending ? '저장하는 중…' : '이 설정 저장'}
            </Button>
          )}
        </div>
        <Note>
          크기가 작으면 찾은 조각이 정확하지만 앞뒤 맥락이 적고, 크면 그 반대입니다. 보통 800 ~ 1,500자를 씁니다. 겹침은
          이웃한 조각의 끝과 처음을 조금 겹쳐 문장이 끊기는 것을 줄입니다(0 이면 겹치지 않음).
        </Note>
        {problem !== null && <Warning testId="chunk-problem">{problem}</Warning>}
        {save.isError && <ErrorNote error={save.error} />}

        {!ready ? (
          <Note>나눠 볼 글이 없습니다.</Note>
        ) : chunks.isError ? (
          <ErrorNote error={chunks.error} />
        ) : chunks.data === undefined ? (
          problem === null && <Loading text="나누는 중…" />
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor={itemSelectId}>나눠 볼 자료</label>
              <select
                id={itemSelectId}
                className="max-w-full rounded-md border bg-background px-2 py-1 text-sm"
                value={chunks.data.itemId ?? ''}
                onChange={(event) => setItemId(event.target.value)}
              >
                {chunks.data.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({formatCount(item.chars)}자)
                  </option>
                ))}
              </select>
              {chunks.data.itemId !== null && <TextLink to={itemPath(chunks.data.itemId)}>자료 보기</TextLink>}
            </div>
            <p className="text-sm" data-testid="chunk-summary">
              {formatCount(chunks.data.chars)}자 → 조각 <strong>{formatCount(chunks.data.total)}개</strong>
              {chunks.data.total > chunks.data.chunks.length && ` (앞의 ${formatCount(chunks.data.chunks.length)}개만 보입니다)`}
            </p>
            <ol className="max-h-96 space-y-2 overflow-y-auto">
              {chunks.data.chunks.map((chunk) => (
                <li key={chunk.index} className="rounded-md border bg-card p-2" data-testid="chunk">
                  <p className="text-xs text-muted-foreground">
                    #{chunk.index + 1} · {formatCount(chunk.chars)}자
                    {chunk.headings.length > 0 && ` · ${chunk.headings.join(' › ')}`}
                    {chunk.page !== null && ` · ${chunk.page}쪽`}
                  </p>
                  <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-sm">{chunk.text}</pre>
                </li>
              ))}
            </ol>
          </div>
        )}
      </Section>

      <Section title="jsonl 로 내보내기" testId="dataset-export">
        <p className="text-sm">
          조각마다 한 줄씩 <code>chunks.jsonl</code> 에 씁니다(조각 글 + 메타데이터: 어느 자료의 몇 번째 조각인지, 원본
          위치, 해시, 제목의 길). 벡터 계산은 하지 않습니다 — 이 파일을 쓰는 쪽에서 합니다.
        </p>
        <form onSubmit={runExport} className="space-y-3" noValidate>
          <div className="space-y-1">
            <label htmlFor={dirId} className="text-sm font-medium">
              내보낼 폴더(선택)
            </label>
            <Input
              id={dirId}
              value={dirTyped ?? lastDir}
              onChange={(event) => setDirTyped(event.target.value)}
              placeholder={data.defaultExportDir}
              autoComplete="off"
              spellCheck={false}
            />
            <Note>
              비우면 기본 자리에 씁니다: <span className="break-all">{data.defaultExportDir}</span>. 다른 곳은 빈 폴더나 새
              폴더만 됩니다. 같은 폴더에 다시 내보내면 덮어씁니다.
            </Note>
          </div>
          {exportIt.isError && <ErrorNote error={exportIt.error} />}
          <Button type="submit" disabled={!ready || problem !== null || exportIt.isPending || save.isPending}>
            {exportIt.isPending ? '내보내는 중…' : dirty ? '설정 저장하고 내보내기' : '내보내기'}
          </Button>
          {!ready && <Note>내보낼 글이 없어 내보낼 수 없습니다. 위의 점검표를 확인해 주세요.</Note>}
        </form>
        {exportIt.isSuccess && (
          <div className="space-y-1" data-testid="export-result">
            <p className="text-sm font-medium">
              내보냈습니다 — 자료 {formatCount(exportIt.data.items)}건 · 조각 {formatCount(exportIt.data.chunks)}개 ·{' '}
              {formatCount(exportIt.data.chars)}자
            </p>
            <DirLine dir={exportIt.data.dir} testId="export-result-dir" />
            <Note>파일: {exportIt.data.files.join(' · ')}</Note>
            <SkipList lines={exportIt.data.skipped} emptyText="빠진 자료가 없습니다." />
          </div>
        )}
        {data.exports.length > 0 && (
          <div className="space-y-1" data-testid="export-history">
            <p className="text-xs font-medium">내보낸 기록</p>
            <ul className="space-y-0.5 text-xs text-muted-foreground">
              {data.exports.map((run) => (
                <li key={`${run.at}-${run.dir}`} className="break-all">
                  {formatWhen(run.at)} · 자료 {formatCount(run.numbers.items ?? 0)}건 · 조각 {formatCount(run.numbers.chunks ?? 0)}개 · {run.dir}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <Section title={`든 자료 ${formatCount(data.items)}건`} testId="dataset-items">
        {data.sample.length === 0 ? (
          <Note>조건에 잡힌 자료가 없습니다.</Note>
        ) : (
          <ul className="divide-y text-sm">
            {data.sample.map((line) => (
              <li key={line.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1">
                <span className="min-w-0 break-all">
                  <TextLink to={itemPath(line.id)}>{line.name}</TextLink>{' '}
                  <span className="text-xs text-muted-foreground">
                    {line.sourceName}:/{line.path}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {line.state === 'text' ? `${formatCount(line.chars)}자` : line.stateLabel}
                </span>
              </li>
            ))}
          </ul>
        )}
        {data.items > data.sample.length && <Note>앞의 {formatCount(data.sample.length)}건만 보입니다(내보낼 글이 있는 것부터).</Note>}
      </Section>
    </Page>
  )
}
