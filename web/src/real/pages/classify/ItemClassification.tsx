import { useState } from 'react'
import { useAssign, useClassifyOverview, useConfirm, useCreateCategory, useItemClassification } from '../../api/classify'
import { ErrorNote, Note, Section, TextLink } from '../../parts'
import { categoryPath, REAL_PATHS } from '../../screens'
import { CategoryPicker, Chip } from './ui'
import { buttonClass, linkButtonClass, whyText } from './ui-helpers'

const STATUS_TEXT: Record<string, string> = {
  unplaced: '아직 자리가 없습니다. 어느 카테고리에도 닿지 않았습니다.',
  asked: '같은 꼴의 자료와 함께 질문함에서 묻고 있습니다.',
  pending: '아직 나누지 않았습니다. 카테고리 화면을 열면 나눕니다.',
}

/** 자료 상세의 분류 띠 — 어느 카테고리인지, 왜 그런지, 맞지 않으면 고르기 */
export function ItemClassificationSection({ itemId }: { itemId: string }) {
  const info = useItemClassification(itemId)
  const overview = useClassifyOverview()
  const assign = useAssign()
  const confirm = useConfirm()
  const create = useCreateCategory()
  const [picking, setPicking] = useState(false)
  const busy = assign.isPending || confirm.isPending || create.isPending

  // 분류를 읽지 못해도 자료 상세의 다른 부분은 그대로 보인다.
  if (!info.isSuccess) return null
  const { categories, status, asideLabel, candidates, projects } = info.data
  const inProjects = projects.filter((row) => row.included)
  const add = (categoryId: string) => assign.mutate({ itemIds: [itemId], add: [categoryId] }, { onSuccess: () => setPicking(false) })

  return (
    <Section title="카테고리" testId="item-classification">
      {categories.length === 0 && (
        <p className="text-sm" data-testid="item-classification-status">
          {status === 'aside' && asideLabel !== null
            ? `'${asideLabel}'(으)로 보여 나누지 않았습니다. 카테고리 화면에서 빼거나 자료로 둘 수 있습니다.`
            : (STATUS_TEXT[status] ?? '카테고리가 없습니다.')}{' '}
          {status === 'asked' && <TextLink to={REAL_PATHS.inbox}>질문함</TextLink>}
        </p>
      )}
      <ul className="space-y-1.5">
        {categories.map((row) => (
          <li key={row.id} className="space-y-0.5" data-testid={`item-category-${row.id}`}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <TextLink to={categoryPath(row.id)}>{row.name}</TextLink>
              {row.confidence === 'assumed' && <Chip tone="assumed">가정</Chip>}
              {row.confidence === 'assumed' && (
                <>
                  <button
                    type="button"
                    className={linkButtonClass}
                    disabled={busy}
                    onClick={() => confirm.mutate({ itemIds: [itemId], categoryId: row.id, verdict: 'yes' })}
                  >
                    맞음
                  </button>
                  <button
                    type="button"
                    className={linkButtonClass}
                    disabled={busy}
                    onClick={() => confirm.mutate({ itemIds: [itemId], categoryId: row.id, verdict: 'no' })}
                  >
                    아님
                  </button>
                </>
              )}
              {row.confidence === 'confirmed' && row.kind === 'topic' && (
                <button
                  type="button"
                  className={linkButtonClass}
                  disabled={busy}
                  onClick={() => assign.mutate({ itemIds: [itemId], remove: [row.id] })}
                >
                  맞지 않음 — 떼기
                </button>
              )}
            </div>
            {/* 사람이 직접 붙인 것에는 까닭을 적지 않는다 */}
            {row.origin !== 'manual' && row.evidence.length > 0 && <Note>왜 여기인가요? {whyText(row.evidence)}</Note>}
            {row.origin === 'manual' && <Note>내가 붙임</Note>}
          </li>
        ))}
      </ul>
      {categories.length === 0 && candidates.some((row) => row.categoryId !== null) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          가까운 곳:
          {candidates
            .filter((row) => row.categoryId !== null)
            .map((row) => (
              <button key={row.categoryId} type="button" className={linkButtonClass} disabled={busy} onClick={() => add(row.categoryId ?? '')}>
                {row.name}에 두기
              </button>
            ))}
        </div>
      )}
      {picking ? (
        <CategoryPicker
          categories={(overview.data?.categories ?? []).filter((row) => !categories.some((have) => have.id === row.id))}
          busy={busy}
          onPick={(target) => add(target.id)}
          onCreate={(name) => create.mutate({ name }, { onSuccess: (made) => add(made.id) })}
          onClose={() => setPicking(false)}
        />
      ) : (
        <button type="button" className={buttonClass()} onClick={() => setPicking(true)}>
          {categories.length === 0 ? '카테고리 고르기' : '다른 카테고리에도 두기'}
        </button>
      )}
      {inProjects.length > 0 && <Note>든 프로젝트: {inProjects.map((row) => row.name).join(', ')}</Note>}
      {(assign.isError || confirm.isError || create.isError) && <ErrorNote error={assign.error ?? confirm.error ?? create.error} />}
    </Section>
  )
}
