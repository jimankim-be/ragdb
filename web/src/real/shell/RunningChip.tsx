import { Link } from 'react-router'
import type { StatusBatch } from '../api/v1'
import { batchPath } from '../screens'

/**
 * 위쪽 띠의 '지금 도는 묶음' 한 칸 — 어느 화면에서나 보인다. 누르면 그 묶음의 진행 화면으로 간다.
 * 퍼센트는 서버가 준 값(받기·읽기·색인을 합친 것)만 보이고, 없으면 걸음 이름만 보인다.
 */
export function RunningChip({ batch, stalled }: { batch: StatusBatch; stalled: boolean }) {
  const stage = stalled ? '멈춤' : batch.stage === 'reading' ? '읽는 중' : '받는 중'
  const percent = stalled ? undefined : batch.percent
  return (
    <Link
      to={batchPath(batch.batchId)}
      title={batch.label === undefined ? undefined : `${batch.label} — 눌러서 진행 보기`}
      className="flex items-center gap-2 rounded-full border border-primary/40 px-2 py-0.5 text-xs font-medium text-primary hover:underline"
      data-testid="running-chip"
    >
      <span>
        묶음 #{batch.batchNo} {stage}
        {percent !== undefined && ` ${percent}%`}
      </span>
      {percent !== undefined && (
        <span className="h-1.5 w-12 overflow-hidden rounded-full bg-primary/20" aria-hidden="true">
          <span className="block h-full bg-primary" style={{ width: `${percent}%` }} />
        </span>
      )}
    </Link>
  )
}
