import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { percentText, useNearDuplicates, type NearDuplicateGroup } from '../../api/embedding'
import { NEAR_TEXT, useNearText, useStartNearText, type NearText } from '../../api/embedding-more'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { REAL_PATHS, itemPath } from '../../screens'
import { withoutTextPairs } from './near-groups'

const CONFIDENCE_LABEL: Record<NearDuplicateGroup['confidence'], string> = { high: '확신 높음', medium: '확신 보통', low: '확신 낮음' }
const DECIDED_LABEL: Record<NearDuplicateGroup['decidedBy'], string> = { embedding: '뜻을 견줘 추정', text: '글의 겹침으로 추정', llm: 'LLM 이 판정', person: '사람이 정함' }
/** 가까운 쌍이 너무 많을 때 차례로 올려 볼 기준 */
const STRICTER = [0.95, 0.98]

/**
 * 중복·버전 화면의 '거의 같은 문서' 탭. 목록 둘이다.
 * 글이 거의 같음(GET /api/v1/near-text)은 모델 없이 되고, 뜻이 아주 가까움(GET /api/v1/embedding/near-duplicates)은 켜야 나온다.
 * 보기만 한다 — 원본을 지우거나 고치는 단추는 없다.
 */
export function NearDuplicatesTab() {
  const text = useNearText()
  return (
    <div className="space-y-8">
      {/* 옛 서버에는 이 목록이 없다 */}
      {text.data !== null && (
        <section className="space-y-3" data-testid="dup-text">
          <h2 className="font-semibold">글이 거의 같음</h2>
          {text.isPending ? (
            <Loading />
          ) : text.data === undefined ? (
            <ErrorNote error={text.error}>
              <Button type="button" size="sm" variant="outline" disabled={text.isFetching} onClick={() => void text.refetch()}>
                다시 불러오기
              </Button>
            </ErrorNote>
          ) : (
            <TextList data={text.data} />
          )}
        </section>
      )}
      <section className="space-y-3">
        <h2 className="font-semibold">뜻이 아주 가까움</h2>
        {/* 앞의 목록을 본 뒤에 그려야 겹치는 묶음이 나왔다 사라지지 않는다 */}
        {text.isPending ? <Loading /> : <MeaningList text={text.data?.groups ?? []} />}
      </section>
    </div>
  )
}

/** 글이 거의 같은 묶음. 견줄 준비가 모자라면 이 화면을 열 때 한 번 시작한다 */
function TextList({ data }: { data: NearText }) {
  const start = useStartNearText()
  const { mutate } = start
  const asked = useRef(false)
  const left = data.ready < data.total
  const idle = left && !data.running
  useEffect(() => {
    if (!idle || asked.current) return
    asked.current = true
    mutate()
  }, [idle, mutate])

  const count = data.groups.length
  return (
    <>
      {data.total === 0 ? (
        <p className="text-sm">견줄 글이 없습니다. 자료를 넣으면 여기에서 거의 같은 글을 찾습니다.</p>
      ) : left ? (
        <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="dup-text-progress">
          <p role="status">
            글 {formatCount(data.total)}개 가운데 {formatCount(data.ready)}개를 견줬습니다.
            {(data.running || start.isPending) && ' 이어서 견주는 중입니다. 이 창을 닫아도 됩니다.'}
          </p>
          {idle && !start.isIdle && !start.isPending && (
            <Button type="button" size="sm" variant="outline" onClick={() => mutate()}>
              이어서 견주기
            </Button>
          )}
        </div>
      ) : null}
      {start.isError && <ErrorNote error={start.error} />}
      {data.capped && (
        <p className="text-sm" data-testid="dup-text-capped">
          머리말이 같은 글이 많아 일부는 견주지 않았습니다. 아래에 없는 묶음이 더 있을 수 있습니다.
        </p>
      )}
      {count > 0 ? (
        <p className="text-sm" data-testid="dup-text-summary">
          글이 거의 같은 묶음이 {formatCount(count)}개 있습니다(글 {formatCount(data.docs)}개를 견줌).
        </p>
      ) : (
        !left && !data.capped && data.total > 0 && <p className="text-sm">글이 거의 같은 문서가 없습니다(글 {formatCount(data.docs)}개를 견줌).</p>
      )}
      {data.total > 0 && (
        <Note>
          글이 {percentText(data.threshold)} 넘게 겹치는 문서를 이은 추정입니다. {formatCount(NEAR_TEXT.minChars)}자보다 짧은 글은 견주지 않습니다. 내용이 글자
          하나까지 같은 것은 '같은 내용' 탭에 있습니다.
        </Note>
      )}
      {count > 0 && (
        <ul className="space-y-3">
          {data.groups.map((group) => (
            <GroupCard key={group.id} group={group} unit="겹침" testId="dup-text-group" />
          ))}
        </ul>
      )}
    </>
  )
}

/** 뜻이 아주 가까운 묶음. text 에 이미 나온 쌍은 뺀다 */
function MeaningList({ text }: { text: readonly NearDuplicateGroup[] }) {
  const [threshold, setThreshold] = useState<number | null>(null)
  const near = useNearDuplicates(threshold)

  if (near.isPending) return <Loading />
  if (near.data === undefined) {
    return (
      <ErrorNote error={near.error}>
        <Button type="button" size="sm" variant="outline" disabled={near.isFetching} onClick={() => void near.refetch()}>
          다시 불러오기
        </Button>
      </ErrorNote>
    )
  }
  const data = near.data

  if (data.state === 'off') {
    return (
      <p className="text-sm" data-testid="dup-near-off">
        낱말이 달라도 뜻이 아주 가까운 문서는 <TextLink to={REAL_PATHS.embedding}>뜻으로 찾기</TextLink>를 켜면 여기에 나옵니다.
      </p>
    )
  }

  const stricter = STRICTER.find((one) => one > data.threshold)
  const shown = withoutTextPairs(data.groups, text)

  return (
    <div className="space-y-3" data-testid="dup-near">
      {data.capped ? (
        <div className="space-y-2 text-sm" data-testid="dup-near-capped">
          <p>가까운 문서가 너무 많아 견주다 멈췄습니다. 아래에 없는 묶음이 더 있을 수 있습니다.</p>
          {stricter !== undefined && (
            <Button type="button" size="sm" variant="outline" onClick={() => setThreshold(stricter)}>
              {percentText(stricter)} 넘게 가까운 것만 찾기
            </Button>
          )}
        </div>
      ) : shown.length > 0 ? (
        <p className="text-sm" data-testid="dup-near-summary">
          뜻이 아주 가까운 묶음이 {formatCount(shown.length)}개 있습니다(글 {formatCount(data.docs)}개를 견줌).
        </p>
      ) : data.groups.length > 0 ? (
        <p className="text-sm">뜻이 아주 가까운 문서는 모두 위의 '글이 거의 같음'에 있습니다.</p>
      ) : data.docs > 0 || data.pendingDocs === 0 ? (
        <p className="text-sm">뜻이 아주 가까운 묶음이 없습니다(글 {formatCount(data.docs)}개를 견줌).</p>
      ) : null}
      <Note>
        글의 뜻이 {percentText(data.threshold)} 넘게 가까운 문서를 이은 추정입니다(모델 {data.model}). '글이 거의 같음'에 나온 쌍은 여기에서 뺍니다.
      </Note>
      {data.pendingDocs > 0 && (
        <Note>
          글 {formatCount(data.pendingDocs)}개는 계산이 끝난 뒤에 견줍니다.{' '}
          <TextLink to={REAL_PATHS.embedding}>계산 상태 보기</TextLink>
        </Note>
      )}
      <ul className="space-y-3">
        {shown.map(({ group, folded }) => (
          <GroupCard key={group.id} group={group} unit="가까움" testId="dup-near-group" folded={folded} />
        ))}
      </ul>
    </div>
  )
}

function GroupCard({ group, unit, testId, folded = 0 }: { group: NearDuplicateGroup; unit: string; testId: string; folded?: number }) {
  const { min, max } = group.similarity
  return (
    <li className="space-y-2 rounded-lg border bg-card p-3" data-testid={testId}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">
          {formatCount(group.members.length)}건 · {percentText(min) === percentText(max) ? percentText(max) : `${percentText(min)}~${percentText(max)}`} {unit}
        </span>
        <span className="text-xs text-muted-foreground">
          {DECIDED_LABEL[group.decidedBy]} · {CONFIDENCE_LABEL[group.confidence]}
        </span>
      </div>
      <ul className="space-y-1 text-sm">
        {group.members.map((member) => (
          <li key={member.itemId} className="flex flex-wrap items-baseline gap-x-3">
            <TextLink to={itemPath(member.itemId)}>{member.title}</TextLink>
            <span className="text-xs break-all text-muted-foreground">
              {member.path} · 글자 {formatCount(member.chars)}자
            </span>
          </li>
        ))}
      </ul>
      {folded > 0 && <Note>이것과 글이 거의 같은 {formatCount(folded)}건은 위의 '글이 거의 같음'에 있습니다.</Note>}
      <p className="text-xs text-muted-foreground">근거: {group.evidence}</p>
    </li>
  )
}
