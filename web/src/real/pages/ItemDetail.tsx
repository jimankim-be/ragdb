import { useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { ApiError } from '@/api/client'
import type { ItemDetail as ItemDetailData } from '@/api/items'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { READ_FAILURE_LABEL } from '@/model/item'
import { useRealItem, useRealSources } from '../api/hooks'
import { useLineFindings, type LineFinding } from '../api/item-drift'
import { BODY_WINDOW_HALF, BODY_WINDOW_LINES } from '../constants'
import { isFileInfoOnly, readStatusText } from '../lib/read-status'
import { formatWhen, kindLabel, sizeText, storageLabel } from '../lib/text'
import { ErrorNote, Loading, Page, Section, TextLink } from '../parts'
import { batchPath, itemPath } from '../screens'
import { ItemClassificationSection } from './classify/ItemClassification'
import { SimilarItemsSection } from './embedding/SimilarItems'
import { ItemExtrasSection } from './ItemExtras'
import { LineageSection } from './Lineage'
import { LlmAssist } from './LlmAssist'
import { MailHeadSection } from './MailHead'

/** 자료 상세 — GET /api/items/:itemId. 읽어 낸 글은 글자 그대로, 줄 번호와 함께 보인다 */
export function ItemDetail() {
  const { itemId = '' } = useParams()
  const [params] = useSearchParams()
  const lineParam = Number.parseInt(params.get('line') ?? '', 10)
  const line = Number.isInteger(lineParam) && lineParam >= 1 ? lineParam : null
  const item = useRealItem(itemId)
  const sources = useRealSources()

  if (item.isPending) {
    return (
      <Page title="자료" testId="real-item">
        <Loading />
      </Page>
    )
  }
  if (item.isError) {
    const missing = item.error instanceof ApiError && item.error.status === 404
    return (
      <Page title="자료" testId="real-item">
        {missing ? (
          <p className="text-sm">없는 자료이거나 볼 수 없는 자료입니다.</p>
        ) : (
          <ErrorNote error={item.error} />
        )}
      </Page>
    )
  }

  const { row, curated, duplicateGroup } = item.data
  const sourceName = sources.data?.sources.find((source) => source.id === row.sourceId)?.name ?? null
  const others = (duplicateGroup?.itemIds ?? []).filter((id) => id !== row.id)
  const body = (
    <Section title="읽어 낸 글" testId="item-body">
      {curated === null ? (
        <p className="text-sm" data-testid="item-no-body">
          {noBodyText(item.data)}
        </p>
      ) : (
        <Body key={`${row.id}:${line ?? ''}`} itemId={row.id} markdown={curated.markdown} line={line} />
      )}
    </Section>
  )

  return (
    <Page title={row.title} testId="real-item">
      {/* 줄을 보러 왔으면 글이 먼저다. 늦게 채워지는 구역이 위에 있으면 맞춰 둔 줄을 화면 밖으로 밀어낸다 */}
      {line !== null && body}

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border bg-card p-4 text-sm" data-testid="item-facts">
        <dt className="text-muted-foreground">파일 이름</dt>
        <dd className="break-all">{row.fileName}</dd>
        <dt className="text-muted-foreground">수집 경로 › 경로</dt>
        <dd className="break-all">
          {sourceName === null ? '' : `${sourceName} › `}
          {row.path}
        </dd>
        <dt className="text-muted-foreground">종류</dt>
        <dd>{kindLabel(row.kind)}</dd>
        <dt className="text-muted-foreground">크기</dt>
        <dd>{sizeText(row.sizeBytes)}</dd>
        <dt className="text-muted-foreground">받은 때</dt>
        <dd>{formatWhen(row.receivedAt)}</dd>
        <dt className="text-muted-foreground">묶음</dt>
        <dd>
          <TextLink to={batchPath(row.batchId)}>이 자료를 들여온 묶음 보기</TextLink>
        </dd>
        <dt className="text-muted-foreground">보관</dt>
        <dd>{storageLabel(row.storage)}</dd>
        <dt className="text-muted-foreground">읽기 상태</dt>
        <dd data-testid="item-read-status">{readStatusText(row)}</dd>
      </dl>

      {/* LLM 필요: 한 줄 요약 */}
      <LlmAssist kind="item-summary" subject={row.id} ask="LLM으로 한 줄 요약 받기" what="한 줄 요약" />

      {others.length > 0 && (
        <Section title={`같은 내용의 다른 자료 ${formatCount(others.length)}건`} testId="item-duplicates">
          {duplicateGroup !== null && duplicateGroup.text !== '' && (
            <p className="text-sm" data-testid="item-duplicates-text">
              {duplicateGroup.text}
            </p>
          )}
          <ul className="space-y-1 text-sm">
            {others.map((id, index) => (
              <li key={id}>
                <TextLink to={itemPath(id)}>다른 자료 {index + 1}</TextLink>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <ItemClassificationSection itemId={row.id} />

      <MailHeadSection itemId={row.id} fileName={row.fileName} />

      <ItemExtrasSection itemId={row.id} fileName={row.fileName} />

      <SimilarItemsSection itemId={row.id} />

      <LineageSection itemId={row.id} />

      {line === null && body}
    </Page>
  )
}

function failureLabel(data: ItemDetailData): string | null {
  const reason = data.row.readFailure
  return reason === null ? null : (READ_FAILURE_LABEL[reason] ?? reason)
}

function noBodyText(data: ItemDetailData): string {
  const status = data.row.readStatus
  if (status === 'failed') {
    const reason = failureLabel(data)
    return reason === null ? '읽다가 실패했습니다.' : `읽다가 실패했습니다: ${reason}`
  }
  if (status === 'pending') return '아직 읽지 않았습니다.'
  if (status === 'excluded') return '정리에서 뺀 자료라 읽어 낸 글이 없습니다.'
  // 서버가 까닭을 알려 준다: 비밀 값 의심(quarantine), 파일 정보만(카드의 읽은 방법, 또는 비어 있는 읽기 품질).
  if (data.row.quarantine === 'secret') {
    return '비밀 값(키·암호 등)으로 의심되어 본문을 감추고 낱말 찾기에서 뺐습니다. 그래서 이 자료는 찾기 결과에 나오지 않습니다.'
  }
  if (data.card?.extracted.method === 'metadata-only' || isFileInfoOnly(data.row)) {
    return '글을 읽어 낼 수 없는 형식(그림 등)이라 파일 정보만 남겼습니다. 본문이 없어 낱말 찾기에 나오지 않습니다.'
  }
  return '본문을 보여 줄 수 없는 자료입니다. 서버가 까닭을 알려 주지 않았습니다.'
}

/**
 * 읽어 낸 글. 마크다운으로 꾸미지 않고 줄마다 글자 그대로 그린다(줄 번호가 검색 결과의 line 과 맞아야 하고,
 * 자료의 내용을 HTML 로 풀지 않기 위해서다). 긴 글은 한꺼번에 그리지 않는다.
 */
function Body({ itemId, markdown, line }: { itemId: string; markdown: string; line: number | null }) {
  const all = markdown.split('\n')
  const count = all.length
  const target = line !== null && line <= count ? line : null

  const [range, setRange] = useState<{ from: number; to: number }>(() => {
    if (count <= BODY_WINDOW_LINES) return { from: 1, to: count }
    if (target === null) return { from: 1, to: BODY_WINDOW_LINES }
    return { from: Math.max(1, target - BODY_WINDOW_HALF), to: Math.min(count, target + BODY_WINDOW_HALF) }
  })
  const marked = useRef<HTMLLIElement | null>(null)
  const findings = useLineFindings(itemId, target).data ?? []

  useEffect(() => {
    marked.current?.scrollIntoView({ block: 'center' })
  }, [target])

  const before = range.from - 1
  const after = count - range.to
  const shown = all.slice(range.from - 1, range.to)

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground" data-testid="item-line-count">
        이 자료의 글은 {formatCount(count)}줄입니다.
        {line !== null && target === null && ` ${formatCount(line)}번째 줄은 없습니다.`}
      </p>
      {before > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setRange((now) => ({ ...now, from: Math.max(1, now.from - BODY_WINDOW_HALF) }))}
        >
          앞 {formatCount(Math.min(before, BODY_WINDOW_HALF))}줄 더 보기
        </Button>
      )}
      <ol className="overflow-x-auto rounded-lg border bg-muted/30 py-2 font-mono text-xs" data-testid="item-lines">
        {shown.map((text, index) => {
          const no = range.from + index
          const hit = no === target
          return (
            <li
              key={no}
              ref={hit ? marked : undefined}
              data-line={no}
              data-marked={hit ? 'true' : undefined}
              className={cn('px-3', hit && 'bg-amber-500/20')}
            >
              <div className="flex gap-3">
                <span className="w-12 shrink-0 text-right text-muted-foreground select-none">{no}</span>
                <span className="whitespace-pre-wrap break-all">{text.endsWith('\r') ? text.slice(0, -1) : text}</span>
              </div>
              {hit && findings.length > 0 && <LineReasons findings={findings} />}
            </li>
          )
        })}
      </ol>
      {after > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setRange((now) => ({ ...now, to: Math.min(count, now.to + BODY_WINDOW_HALF) }))}
        >
          뒤 {formatCount(Math.min(after, BODY_WINDOW_HALF))}줄 더 보기
        </Button>
      )}
    </div>
  )
}

/** 표시한 줄 바로 아래에, 그 줄의 무엇이 왜 코드와 다른지 적는다 */
function LineReasons({ findings }: { findings: LineFinding[] }) {
  return (
    <ul className="space-y-1.5 py-1.5 pl-15 font-sans text-sm" data-testid="item-line-reasons">
      {findings.map((one) => (
        <li key={one.seq} className="break-words">
          <p>
            <code className="font-mono text-xs break-all">{one.name}</code>{' '}
            <span className="font-medium">{reasonHead(one)}</span>
          </p>
          <p className="text-xs">
            {one.evidence}
            {one.suggestion !== null && ` ${one.suggestion}`}
          </p>
          {one.lastSeen !== null && (
            <p className="text-xs break-all">
              <TextLink to={itemPath(one.lastSeen.itemId, one.lastSeen.line ?? undefined)}>코드에서 마지막으로 보인 곳: {one.lastSeen.path}</TextLink>
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}

function reasonHead(one: LineFinding): string {
  if (one.status === 'gone') return '전에는 코드에 있었는데 지금은 없음'
  return (one.sure ?? one.confidence === 'high') ? '지금 코드와 다름' : '코드에서 찾지 못함'
}
