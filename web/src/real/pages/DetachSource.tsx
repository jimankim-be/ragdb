import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { SourceView } from '@/api/sources'
import { formatCount } from '@/lib/format'
import { useDetachPlan, useDetachSource, type DetachItems } from '../api/retract'
import { sizeText } from '../lib/text'
import { ErrorNote, Loading, Note, Warning } from '../parts'

/**
 * 수집 경로 떼기.
 * 받은 적이 없는 경로는 누르면 바로 뗀다. 받은 자료가 있으면 그 자료를 남길지 함께 뺄지 숫자와 함께 묻는다.
 */
export function DetachSource({ source, onDone }: { source: SourceView; onDone: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const neverReceived = source.batchCount === 0
  const plan = useDetachPlan(source.id, open)
  const detach = useDetachSource(source.id)

  const run = (items?: DetachItems) => {
    detach.mutate(items, {
      onSuccess: (done) =>
        onDone(
          done.removedItems
            ? `'${source.name}' 경로를 떼고 자료 ${formatCount(done.items)}건을 함께 뺐습니다.`
            : done.items > 0
              ? `'${source.name}' 경로를 뗐습니다. 받은 자료 ${formatCount(done.items)}건은 남아 있습니다.`
              : `'${source.name}' 경로를 뗐습니다.`,
        ),
    })
  }

  if (!open) {
    return (
      <>
        <button
          type="button"
          className="font-medium text-muted-foreground underline-offset-4 hover:text-destructive hover:underline"
          disabled={detach.isPending}
          onClick={() => (neverReceived ? run() : setOpen(true))}
        >
          {detach.isPending ? '떼는 중…' : '떼기'}
        </button>
        {detach.isError && <ErrorNote error={detach.error} />}
      </>
    )
  }

  return (
    <div className="w-full space-y-2 rounded-lg border bg-card p-3" data-testid={`detach-${source.id}`}>
      {plan.isPending ? (
        <Loading text="이 경로로 받은 자료를 세는 중…" />
      ) : plan.isError ? (
        <ErrorNote error={plan.error} />
      ) : !plan.data.allowed ? (
        <Warning testId="detach-blocked">{plan.data.reason ?? '지금은 뗄 수 없습니다.'}</Warning>
      ) : plan.data.items === 0 ? (
        <div className="space-y-2">
          <p className="text-sm">이 경로로 받은 자료가 남아 있지 않습니다. 경로만 뗍니다.</p>
          <Button variant="outline" size="sm" disabled={detach.isPending} onClick={() => run()}>
            떼기
          </Button>
        </div>
      ) : (
        <>
          <p className="text-sm font-medium">
            이 경로로 받은 자료가 {formatCount(plan.data.items)}건 있습니다. 자료는 어떻게 할까요?
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1 rounded-md border bg-card p-3">
              <Button variant="outline" size="sm" disabled={detach.isPending} onClick={() => run('keep')}>
                자료는 남기고 경로만 떼기
              </Button>
              <p className="text-xs text-muted-foreground">
                자료 {formatCount(plan.data.items)}건이 자료 목록과 찾기에 그대로 남습니다. 이 위치를 다시 받지는
                않습니다.
              </p>
            </div>
            <div className="space-y-1 rounded-md border bg-card p-3">
              <Button variant="destructive" size="sm" disabled={detach.isPending} onClick={() => run('remove')}>
                자료도 함께 빼기
              </Button>
              <p className="text-xs text-muted-foreground" data-testid="detach-remove-numbers">
                자료 {formatCount(plan.data.numbers.itemsRemoved)}건이 목록과 찾기에서 빠지고, 보관소의 복사본{' '}
                {formatCount(plan.data.numbers.blobsDeleted)}개
                {plan.data.numbers.blobsDeleted > 0 && `(${sizeText(plan.data.numbers.blobBytes)})`}가 지워집니다.
              </p>
            </div>
          </div>
        </>
      )}
      {detach.isError && <ErrorNote error={detach.error} />}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="sm" disabled={detach.isPending} onClick={() => setOpen(false)}>
          그만두기
        </Button>
        <Note>어느 쪽이든 넣은 자리의 원본 파일은 그대로 둡니다. 같은 위치를 다시 넣으면 다시 받을 수 있습니다.</Note>
      </div>
    </div>
  )
}
