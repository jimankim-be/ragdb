import { useState } from 'react'
import { useUpdateCategory, type ClassifyCategory } from '../../api/classify'
import { ErrorNote } from '../../parts'
import { LlmAssist } from '../LlmAssist'
import { linkButtonClass } from './ui-helpers'

/** 카테고리 이름 · 설명 다듬기(LLM 필요). 제안을 받고, '이 이름으로 바꾸기'를 눌러야 이름이 바뀐다 */
export function LlmPolish({ category }: { category: ClassifyCategory }) {
  const update = useUpdateCategory()
  const [done, setDone] = useState<string | null>(null)
  return (
    <LlmAssist kind="category-polish" subject={category.id} ask="LLM으로 이름·설명 다듬기" what="카테고리 이름·설명 다듬기">
      {(result) => {
        const name = result.suggestion.name
        if (name === null || name === '') return null
        if (name === category.name) return <p className="text-xs text-muted-foreground">{done ?? '지금 이름과 같습니다.'}</p>
        return (
          <>
            <button
              type="button"
              className={linkButtonClass}
              disabled={update.isPending}
              onClick={() => update.mutate({ id: category.id, name }, { onSuccess: () => setDone(`이름을 '${name}'(으)로 바꿨습니다.`) })}
            >
              이 이름으로 바꾸기
            </button>
            {update.isError && <ErrorNote error={update.error} />}
          </>
        )
      }}
    </LlmAssist>
  )
}
