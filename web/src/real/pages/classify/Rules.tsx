import { useClassifyRules, useDeleteRule } from '../../api/classify'
import { formatWhen } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, Section } from '../../parts'
import { linkButtonClass } from './ui-helpers'

const ORIGIN_LABEL: Record<string, string> = { answer: '답에서 생김', user: '직접 만듦' }

/** 분류 규칙 — 질문에 답하거나 직접 만든 규칙. 지우면 그 규칙으로 붙은 자료가 다시 나뉜다 */
export function Rules() {
  const rules = useClassifyRules()
  const remove = useDeleteRule()
  return (
    <Page title="분류 규칙" testId="real-rules">
      <Note>질문함의 답과 카테고리 화면에서 만든 규칙입니다. 새로 들어오는 자료에 가장 먼저 댑니다.</Note>
      {rules.isPending && <Loading />}
      {rules.isError && <ErrorNote error={rules.error} />}
      {rules.isSuccess && (
        <Section title={`규칙 ${rules.data.rules.length}개`} testId="rules-list">
          {rules.data.rules.length === 0 ? (
            <Note>아직 규칙이 없습니다.</Note>
          ) : (
            <ul className="divide-y rounded-lg border bg-card">
              {rules.data.rules.map((rule) => (
                <li key={rule.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 break-all">{rule.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {ORIGIN_LABEL[rule.origin] ?? rule.origin} · {formatWhen(rule.createdAt)}
                  </span>
                  <button type="button" className={linkButtonClass} disabled={remove.isPending} onClick={() => remove.mutate(rule.id)}>
                    지우기
                  </button>
                </li>
              ))}
            </ul>
          )}
          {remove.isError && <ErrorNote error={remove.error} />}
        </Section>
      )}
    </Page>
  )
}
