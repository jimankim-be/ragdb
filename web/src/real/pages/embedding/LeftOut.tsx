import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useEmbeddingFailures, type EmbeddingFailures, type EmbeddingState } from '../../api/embedding'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { itemPath } from '../../screens'
import { canRedo, resendText, retryText } from './status'

const PAGE_SIZE = 20

function ReasonText({ row: { reason, code, retryAt } }: { row: EmbeddingFailures['rows'][number] }) {
  if (reason === 'unreadable') {
    return (
      <>
        읽어 둔 글이 없습니다. 터미널에서 <code className="rounded bg-muted px-1">ragdb reindex</code> 를 돌리면 다시 읽습니다.
      </>
    )
  }
  if (reason === 'empty') return '글자가 없습니다.'
  if (code === 'busy' || code === 'unreachable') return `이 글을 보내면 계산하는 곳에서 오류가 납니다.${retryAt === null ? '' : ` ${retryText(retryAt)} 다시 해 봅니다.`}`
  return '이 모델로는 계산되지 않는 글입니다.'
}

/** 뜻으로 찾기에서 빠졌거나 일부만 든 글. 하나도 없으면 그리지 않는다 */
export function LeftOut({ data, onRetry, busy }: { data: EmbeddingState; onRetry: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const { progress } = data
  if (progress === null || progress.failedDocs + progress.skippedDocs + progress.truncatedDocs === 0) return null
  const again = progress.failedDocs + progress.skippedDocs

  return (
    <div className="space-y-2 border-t pt-3 text-sm" data-testid="embedding-left-out">
      {progress.failedDocs > 0 && (
        <div className="space-y-2">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="font-medium underline-offset-4 hover:underline">
            뜻으로 찾기에서 빠진 글 {formatCount(progress.failedDocs)}개 {open ? '접기' : '보기'}
          </button>
          <Note>낱말로는 찾아집니다.</Note>
          {open && <FailedList known={progress.failedDocs} />}
        </div>
      )}
      {progress.skippedDocs > 0 && <p>글 {formatCount(progress.skippedDocs)}개는 일부 대목이 빠졌습니다.</p>}
      {progress.truncatedDocs > 0 && <p>아주 긴 글 {formatCount(progress.truncatedDocs)}개는 앞부분만 뜻으로 찾습니다.</p>}
      {again > 0 && canRedo(data) && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onRetry}>
            빠진 것 다시 해 보기
          </Button>
          {data.external && <Note>{resendText(data)}</Note>}
        </div>
      )}
    </div>
  )
}

function FailedList({ known }: { known: number }) {
  const [asked, setAsked] = useState(0)
  // 다시 해 본 뒤 수가 줄면 남은 마지막 쪽을 보인다
  const offset = Math.min(asked, Math.floor(Math.max(0, known - 1) / PAGE_SIZE) * PAGE_SIZE)
  const failures = useEmbeddingFailures(known, PAGE_SIZE, offset)

  if (failures.isPending) return <Loading />
  if (failures.isError) {
    return (
      <ErrorNote error={failures.error}>
        <Button type="button" size="sm" variant="outline" onClick={() => void failures.refetch()}>
          다시 불러오기
        </Button>
      </ErrorNote>
    )
  }
  const { rows, total } = failures.data
  return (
    <div className="space-y-2">
      {rows.length === 0 ? (
        <p>여기에 이름을 보일 수 있는 글이 없습니다.</p>
      ) : (
        <ul className="divide-y" data-testid="embedding-failures">
          {rows.map((row) => (
            <li key={row.itemId} className="space-y-0.5 py-2">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <TextLink to={itemPath(row.itemId)}>{row.title}</TextLink>
                <span className="text-xs break-all text-muted-foreground">{row.path}</span>
                {row.copies > 0 && <span className="text-xs text-muted-foreground">같은 내용의 자료 {formatCount(row.copies)}개 더</span>}
              </div>
              <p>
                <ReasonText row={row} />
              </p>
            </li>
          ))}
        </ul>
      )}
      {total > PAGE_SIZE && (
        <div className="flex items-center gap-3">
          <Button type="button" size="sm" variant="outline" disabled={offset === 0} onClick={() => setAsked(offset - PAGE_SIZE)}>
            이전
          </Button>
          <span>
            {formatCount(offset / PAGE_SIZE + 1)} / {formatCount(Math.ceil(total / PAGE_SIZE))}쪽
          </span>
          <Button type="button" size="sm" variant="outline" disabled={offset + PAGE_SIZE >= total} onClick={() => setAsked(offset + PAGE_SIZE)}>
            다음
          </Button>
        </div>
      )}
    </div>
  )
}
