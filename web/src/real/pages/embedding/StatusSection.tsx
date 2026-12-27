import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { useApproveEmbedding, useConfigureEmbedding, useEmbeddingAction, useStartEmbedding, type EmbeddingState } from '../../api/embedding'
import { sizeText } from '../../lib/text'
import { ErrorNote, Note, Section, Warning } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { LeftOut } from './LeftOut'
import { backModel, canRedo, resendText, statusLine, switchingText, whereText, type StatusAction } from './status'

export type Picking = 'none' | 'model' | 'key'

/** 켜져 있을 때의 상태 · 지금 모델 · 빠진 글 */
export function StatusSection({
  data,
  picking,
  onPick,
  onRecheck,
  rechecking,
}: {
  data: EmbeddingState
  picking: Picking
  onPick: (next: Picking) => void
  onRecheck: () => void
  rechecking: boolean
}) {
  const configure = useConfigureEmbedding()
  const start = useStartEmbedding()
  const action = useEmbeddingAction()
  const approve = useApproveEmbedding()
  const busy = configure.isPending || start.isPending || action.isPending || approve.isPending
  const { progress } = data
  const line = statusLine(data)
  const switching = switchingText(data)
  // 승인을 기다리는 동안 되돌리는 단추는 승인 칸에 있다
  const back = data.blockedBy === 'needs-approval' ? null : backModel(data)
  const where = whereText(data)
  // 바꾸는 중의 한 줄에 진행이 들어 있으므로, 계산에 별일이 없으면 그 줄만 보인다
  const showLine = switching === null || !['running', 'left', 'done', 'empty'].includes(line.key)
  const resends = data.external && progress !== null && progress.failedDocs + progress.skippedDocs > 0
  const again = data.external && canRedo(data) ? (progress?.improvableDocs ?? 0) : 0

  const button = (one: StatusAction) => {
    if (one === 'search' || one === 'sources') {
      return (
        <Button key={one} asChild size="sm" variant="outline">
          <Link to={REAL_PATHS[one]}>{one === 'search' ? '찾기로 가기' : '자료 넣기'}</Link>
        </Button>
      )
    }
    const [label, run]: [string, () => void] = {
      pause: ['잠시 멈추기', () => action.mutate('pause')],
      resume: ['이어 하기', () => action.mutate('resume')],
      retry: [line.key === 'fix' ? '다시 해 보기' : '지금 다시 해 보기', () => action.mutate('retry')],
      sync: [`남은 글 ${formatCount(progress?.pendingDocs ?? 0)}개 계산하기`, () => start.mutate({ rebuild: false })],
      recheck: ['다시 확인', onRecheck],
      key: [data.hasKey ? '키 바꾸기' : '키 넣기', () => onPick('key')],
      model: ['다른 모델로 바꾸기', () => onPick('model')],
    }[one] as [string, () => void]
    return (
      <Button key={one} type="button" size="sm" variant="outline" disabled={busy || (one === 'recheck' && rechecking)} onClick={run}>
        {label}
      </Button>
    )
  }

  return (
    <Section title="지금 상태" testId="embedding-status">
      <div className="space-y-3" data-state={line.key} data-testid="embedding-on">
        {switching !== null && (
          <p className="text-sm" data-testid="embedding-switching">
            {switching}
          </p>
        )}
        {showLine &&
          (line.tone === 'fix' ? (
            <Warning testId="embedding-line">{line.text}</Warning>
          ) : (
            <p className={line.tone === 'done' ? 'text-sm text-emerald-700 dark:text-emerald-400' : 'text-sm'} role="status" data-testid="embedding-line">
              {line.text}
            </p>
          ))}
        {progress !== null && progress.targetDocs > 0 && progress.percent < 100 && (
          <div
            className="h-2 overflow-hidden rounded bg-muted"
            role="progressbar"
            aria-label="뜻으로 찾기 준비"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
          >
            <div className="h-full bg-primary" style={{ width: `${progress.percent}%` }} />
          </div>
        )}
        {(line.actions.length > 0 || back !== null) && (
          <div className="flex flex-wrap items-center gap-2">
            {line.actions.map(button)}
            {back !== null && (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => configure.mutate({ provider: 'ollama', model: back })}>
                앞의 모델로 되돌리기
              </Button>
            )}
          </div>
        )}
        {resends && line.actions.includes('retry') && <Note>{resendText(data)}</Note>}
        {back !== null && <Note>되돌리면 새 모델로 계산한 것은 버립니다.</Note>}
        {action.isError && <ErrorNote error={action.error} />}
        {start.isError && <ErrorNote error={start.error} />}
        {configure.isError && <ErrorNote error={configure.error} />}
      </div>

      <div className="space-y-1 border-t pt-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span data-testid="embedding-model">지금 모델 {data.model ?? '없음'}</span>
          {(picking !== 'none' || !line.actions.includes('model')) && (
            <Button type="button" size="sm" variant="outline" aria-expanded={picking !== 'none'} onClick={() => onPick(picking === 'none' ? 'model' : 'none')}>
              {picking === 'none' ? '다른 모델로 바꾸기' : '바꾸지 않기'}
            </Button>
          )}
        </div>
        {where !== null && <Note>{where}.</Note>}
        {data.vectorBytes > 0 && (
          <Note>
            파일 {sizeText(data.vectorBytes)}.{data.switching === null ? '' : ' 다 바꿀 때까지 두 배쯤 씁니다. 그 뒤 빈자리는 다시 씁니다.'}
          </Note>
        )}
      </div>

      {/* 전에 한 승인에는 화면에서 찾는 말까지만 들어 있다 */}
      {data.queryApproval === 'screen' && (
        <div className="space-y-2 border-t pt-3 text-sm" data-testid="embedding-query-approval">
          <p>내 Claude 와 명령줄에서는 낱말로만 찾습니다. 승인하면 화면 · 내 Claude · 명령줄에서 찾는 말이 {data.destination ?? '밖'}(으)로 나갑니다.</p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => approve.mutate('everywhere')}>
            내 Claude 와 명령줄까지 승인
          </Button>
          {approve.isError && <ErrorNote error={approve.error} />}
        </div>
      )}
      {again > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3 text-sm" data-testid="embedding-improvable">
          <p>
            글 {formatCount(again)}개를 다시 계산하면 더 잘 찾습니다. 글이 {data.destination ?? '밖'}(으)로 다시 나갑니다.
          </p>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => action.mutate('refresh')}>
            다시 계산
          </Button>
        </div>
      )}
      <LeftOut data={data} busy={busy} onRetry={() => action.mutate('retry')} />
    </Section>
  )
}
