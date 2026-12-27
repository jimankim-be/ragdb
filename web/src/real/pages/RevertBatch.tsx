import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import type { Batch } from '@/model/source'
import { useRevertBatch, useRevertPlan, type RemovalNumbers } from '../api/retract'
import { sizeText } from '../lib/text'
import { ErrorNote, Loading, Note, Section, Warning } from '../parts'

/** 물리면 달라지는 것을 숫자로 적은 줄들 */
export function RemovalLines({ numbers }: { numbers: RemovalNumbers }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="removal-numbers">
      <li>
        목록에서 사라지는 자료 <strong>{formatCount(numbers.itemsRemoved)}</strong>
      </li>
      {numbers.itemsRolledBack > 0 && (
        <li>
          앞선 내용으로 돌아가는 자료 <strong>{formatCount(numbers.itemsRolledBack)}</strong>
        </li>
      )}
      {numbers.itemsHistoryOnly > 0 && (
        <li>지난 판만 지워지는 자료 {formatCount(numbers.itemsHistoryOnly)}(지금 내용은 그대로)</li>
      )}
      <li>찾기에서 빠지는 자료 {formatCount(numbers.indexed)}</li>
      <li>
        보관소에서 지워지는 복사본 {formatCount(numbers.blobsDeleted)}개
        {numbers.blobsDeleted > 0 && ` (${sizeText(numbers.blobBytes)})`}
      </li>
      {numbers.contentsKept > 0 && (
        <li>다른 자료가 같은 내용을 쓰고 있어 보관소에 남는 것 {formatCount(numbers.contentsKept)}</li>
      )}
    </ul>
  )
}

/**
 * 묶음 되돌리기. 누르면 먼저 무엇이 사라지는지 숫자로 보이고, 한 번 더 눌러야 되돌린다.
 * 넣은 자리의 원본 파일은 건드리지 않는다.
 */
export function RevertBatch({ batch }: { batch: Batch }) {
  const [open, setOpen] = useState(false)
  const plan = useRevertPlan(batch.id, open)
  const revert = useRevertBatch(batch.id)

  if (!open) {
    return (
      <p className="text-sm">
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          이 묶음 되돌리기
        </Button>
        <span className="ml-3 text-xs text-muted-foreground">
          누르면 무엇이 사라지는지 먼저 보여 줍니다. 원본 파일은 건드리지 않습니다.
        </span>
      </p>
    )
  }

  return (
    <Section title={`묶음 #${batch.no} 되돌리기`} testId="batch-revert">
      {plan.isPending ? (
        <Loading text="무엇이 사라지는지 세는 중…" />
      ) : plan.isError ? (
        <ErrorNote error={plan.error} />
      ) : (
        <>
          {plan.data.numbers.revisions === 0 ? (
            <p className="text-sm">
              이 묶음이 새로 들여온 자료가 없습니다. 되돌려도 사라지는 자료는 없고, 묶음에 '되돌림' 표시만 남습니다.
            </p>
          ) : (
            <>
              <p className="text-sm">되돌리면 이 묶음이 새로 들여온 것이 다음과 같이 빠집니다.</p>
              <RemovalLines numbers={plan.data.numbers} />
            </>
          )}
          {plan.data.seenByLaterBatches > 0 && (
            <Warning testId="revert-later">
              이 묶음이 들여온 자료 가운데 {formatCount(plan.data.seenByLaterBatches)}건은 뒤의 묶음이 '이미 있음'으로
              다시 본 것입니다. 되돌리면 그 자료도 목록에서 빠집니다. 같은 위치를 다시 받으면 돌아옵니다.
            </Warning>
          )}
          {!plan.data.allowed && <Warning testId="revert-blocked">{plan.data.reason ?? '지금은 되돌릴 수 없습니다.'}</Warning>}
          {revert.isError && <ErrorNote error={revert.error} />}
          <div className="flex gap-2">
            {plan.data.allowed && (
              <Button variant="destructive" size="sm" disabled={revert.isPending} onClick={() => revert.mutate()}>
                {revert.isPending ? '되돌리는 중…' : '되돌리기'}
              </Button>
            )}
            <Button variant="outline" size="sm" disabled={revert.isPending} onClick={() => setOpen(false)}>
              그만두기
            </Button>
          </div>
        </>
      )}
      <Note>넣은 자리의 원본 파일은 그대로 둡니다. 되돌린 뒤 같은 위치를 다시 받으면 자료가 돌아옵니다.</Note>
    </Section>
  )
}
