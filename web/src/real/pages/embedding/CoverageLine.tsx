import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { realErrorText } from '../../api/errors'
import { useEmbeddingCoverage, type CoverageOf } from '../../api/embedding-more'
import { TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { SlowLoading } from './SlowLoading'

/** 프로젝트나 데이터세트의 글을 얼마나 뜻으로 찾을 수 있는지 한 줄. 꺼져 있거나 옛 서버면 그리지 않는다 */
export function CoverageLine({ of }: { of: CoverageOf }) {
  const coverage = useEmbeddingCoverage(of)
  if (coverage.isPending) return <SlowLoading text="뜻으로 찾기 준비를 세는 중…" />
  if (coverage.data === undefined) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid="embedding-coverage-failed">
        <p role="status">뜻으로 찾기 준비를 세지 못했습니다. {realErrorText(coverage.error)}</p>
        <Button type="button" size="xs" variant="outline" disabled={coverage.isFetching} onClick={() => void coverage.refetch()}>
          다시 세기
        </Button>
      </div>
    )
  }
  if (coverage.data === null || coverage.data.state === 'off') return null
  const { ready, total, failed } = coverage.data
  return (
    <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground" data-testid="embedding-coverage">
      {total === 0 ? (
        '뜻으로 찾을 글이 없습니다.'
      ) : (
        <>
          <span>
            뜻으로 찾기 준비 {formatCount(ready)}/{formatCount(total)}
            {failed > 0 && ` · 빠진 글 ${formatCount(failed)}개`}
          </span>
          {ready < total && (
            <TextLink to={REAL_PATHS.embedding} className="text-xs">
              계산 상태 보기
            </TextLink>
          )}
        </>
      )}
    </p>
  )
}
