import { useSimilarItems, percentText } from '../../api/embedding'
import { kindLabel } from '../../lib/text'
import { Note, Section, TextLink } from '../../parts'
import { REAL_PATHS, itemPath } from '../../screens'

/**
 * 자료 상세의 '비슷한 자료' — GET /api/v1/items/:id/similar.
 * 뜻으로 찾기가 꺼져 있거나 요청이 실패하면 아무것도 그리지 않는다(자료 상세의 다른 칸을 가리지 않게).
 */
export function SimilarItemsSection({ itemId }: { itemId: string }) {
  const similar = useSimilarItems(itemId)
  const data = similar.data
  if (data === undefined || data.state === 'off' || data.state === 'no-text') return null

  return (
    <Section title="비슷한 자료" testId="item-similar">
      {data.state === 'not-embedded' ? (
        <p className="text-sm">
          이 자료의 계산이 끝나면 비슷한 자료가 나옵니다. <TextLink to={REAL_PATHS.embedding}>계산 상태 보기</TextLink>
        </p>
      ) : data.rows.length === 0 ? (
        <p className="text-sm">뜻이 눈에 띄게 가까운 다른 자료가 없습니다.</p>
      ) : (
        <>
          <ul className="space-y-1 text-sm">
            {data.rows.map((row) => (
              <li key={row.itemId} className="flex flex-wrap items-baseline gap-x-3">
                <TextLink to={itemPath(row.itemId)}>{row.title}</TextLink>
                <span className="text-xs text-muted-foreground">
                  뜻이 {percentText(row.similarity)} 가까움 · {kindLabel(row.kind)}
                </span>
                <span className="text-xs break-all text-muted-foreground">{row.path}</span>
              </li>
            ))}
          </ul>
          <Note>글의 뜻이 가까운 순서입니다(모델 {data.model}). 내용을 견준 추정이라 틀릴 수 있습니다.</Note>
        </>
      )}
    </Section>
  )
}
