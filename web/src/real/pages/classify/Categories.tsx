import { useEffect, useState } from 'react'
import {
  useAside,
  useAsideDecide,
  useClassifyOverview,
  useCreateCategory,
  useRemoveCategory,
  useUpdateCategory,
  type AsideGroup,
  type ClassifyCategory,
} from '../../api/classify'
import { markGuide } from '../../guide/memory'
import { sizeText } from '../../lib/text'
import { ErrorNote, Loading, Note, Page, Section, TextLink, Warning } from '../../parts'
import { categoryPath, itemPath, REAL_PATHS } from '../../screens'
import { Chip } from './ui'
import { buttonClass, linkButtonClass } from './ui-helpers'
import { classifyingText, reclassifiedText, useAutoClassify } from './useAutoClassify'

/** 저장소가 많을 때 먼저 보이는 줄 수(자료 많은 순) */
export const REPO_ROWS = 20

function AsideRow({ group }: { group: AsideGroup }) {
  const decide = useAsideDecide()
  const [remember, setRemember] = useState(true)
  const [open, setOpen] = useState(false)
  return (
    <li className="space-y-1.5 rounded-md border bg-card p-3" data-testid={`aside-${group.kind}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">
          {group.label} {group.count}개
        </span>
        <span className="text-xs text-muted-foreground">{sizeText(group.bytes)}</span>
        {group.decision === 'excluded' && <Chip>뺌</Chip>}
        {group.decision === 'kept' && <Chip>자료로 둠</Chip>}
        {group.remembered && <Chip>앞으로도 이렇게</Chip>}
        <button type="button" className={linkButtonClass} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? '접기' : '무엇인지 보기'}
        </button>
      </div>
      <Note>{group.why}</Note>
      {open && (
        <ul className="space-y-0.5 text-sm">
          {group.samples.map((sample) => (
            <li key={sample.itemId} className="flex gap-2">
              {group.decision === 'excluded' ? (
                <span className="break-all">{sample.path}</span>
              ) : (
                <TextLink to={itemPath(sample.itemId)} className="break-all">
                  {sample.path}
                </TextLink>
              )}
              <span className="shrink-0 text-xs text-muted-foreground">{sizeText(sample.bytes)}</span>
            </li>
          ))}
          {group.count > group.samples.length && <Note>외 {group.count - group.samples.length}개</Note>}
        </ul>
      )}
      {group.decision === 'undecided' ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={buttonClass(true)}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ kind: group.kind, decision: 'exclude', remember })}
          >
            한 번에 빼기
          </button>
          <button
            type="button"
            className={buttonClass()}
            disabled={decide.isPending}
            onClick={() => decide.mutate({ kind: group.kind, decision: 'keep', remember })}
          >
            자료로 두기
          </button>
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            앞으로 들어오는 것도 이렇게
          </label>
        </div>
      ) : (
        <button
          type="button"
          className={linkButtonClass}
          disabled={decide.isPending}
          onClick={() => decide.mutate({ kind: group.kind, decision: 'reset' })}
        >
          결정 되돌리기
        </button>
      )}
      {decide.isError && <ErrorNote error={decide.error} />}
    </li>
  )
}

function CategoryRow({ category, max }: { category: ClassifyCategory; max: number }) {
  const update = useUpdateCategory()
  const remove = useRemoveCategory()
  const busy = update.isPending || remove.isPending
  const width = max === 0 ? 0 : Math.max(2, Math.round((category.count / max) * 100))
  return (
    <li className="space-y-1 rounded-md border bg-card p-3" data-testid={`category-${category.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <TextLink to={categoryPath(category.id)} className="text-sm">
          {category.name}
        </TextLink>
        <span className="text-sm">{category.count}개</span>
        {category.assumed > 0 && <Chip tone="assumed">{`확인할 것 ${category.assumed}`}</Chip>}
        {category.stage === 'candidate' && (
          <>
            <Chip>후보</Chip>
            <button
              type="button"
              className={linkButtonClass}
              disabled={busy}
              onClick={() => update.mutate({ id: category.id, confirm: true })}
            >
              맞음 — 카테고리로 두기
            </button>
            <button type="button" className={linkButtonClass} disabled={busy} onClick={() => remove.mutate(category.id)}>
              아님 — 없애기
            </button>
          </>
        )}
      </div>
      <div className="h-1.5 rounded bg-track" aria-hidden="true">
        <div className="h-1.5 rounded-full bg-ok" style={{ width: `${width}%` }} />
      </div>
      {category.basis !== null && <Note>{category.basis}</Note>}
      {(update.isError || remove.isError) && <ErrorNote error={update.error ?? remove.error} />}
    </li>
  )
}

/** 카테고리 — 카테고리별 자료 수, 정리 대상이 아닐 수 있는 것, 아직 자리 없는 것 */
export function Categories() {
  const overview = useClassifyOverview()
  const aside = useAside()
  const create = useCreateCategory()
  const [name, setName] = useState('')
  const [allRepos, setAllRepos] = useState(false)
  // 아직 분류기가 보지 않은 자료(새로 들어왔거나, 나누는 방법이 바뀐 것)가 있으면 한 번 돌린다.
  const auto = useAutoClassify(overview)
  // 길 지도의 '정리 확인': 자료가 든 카테고리 화면을 본 것만 친다(빈 화면을 연 것은 치지 않는다).
  const sawItems = (overview.data?.totals.items ?? 0) > 0
  useEffect(() => {
    if (sawItems) markGuide('categoriesSeen')
  }, [sawItems])

  if (overview.isPending) {
    return (
      <Page title="카테고리" testId="real-categories">
        <Loading />
      </Page>
    )
  }
  if (overview.isError) {
    return (
      <Page title="카테고리" testId="real-categories">
        <ErrorNote error={overview.error} />
      </Page>
    )
  }

  const { categories, totals, openQuestions, project } = overview.data
  const topics = categories.filter((row) => row.kind === 'topic')
  const filled = topics.filter((row) => row.count > 0)
  const empty = topics.filter((row) => row.count === 0)
  // 저장소는 자료 많은 순으로 온다. 많으면 앞의 몇 줄만 보이고 나머지는 펼쳐서 본다.
  const repos = categories.filter((row) => row.kind === 'repo')
  const shownRepos = allRepos ? repos : repos.slice(0, REPO_ROWS)
  const max = categories.reduce((top, row) => Math.max(top, row.count), 0)
  const groups = aside.data?.groups ?? []

  return (
    <Page title="카테고리" testId="real-categories">
      <p className="text-sm" data-testid="categories-summary">
        프로젝트 <span className="font-medium">{project.name}</span>의 자료 {totals.items}개 — 자리 잡음 {totals.placed} · 아직 자리
        없음 {totals.unplaced} · 물어볼 것 {totals.asked}
        {totals.aside > 0 && ` · 정리 대상이 아닐 수 있는 것 ${totals.aside}`}
      </p>
      <Note>
        받은 자료는 저장소, 폴더 이름, 파일 이름, 제목, 본문에 자주 나오는 낱말을 보고 알아서 나눕니다(LLM 없이). 소스 코드와 설정
        파일은 낱말로 묻지 않습니다. 확실하지 않은 것만 질문함에서 묶음으로 묻습니다.
      </Note>

      {auto.busy && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-testid="classify-running">
          {classifyingText(auto)}
        </p>
      )}
      {!auto.busy && auto.result !== null && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-testid="classify-redone">
          {reclassifiedText(auto.result)}
        </p>
      )}
      {auto.error !== null && <ErrorNote error={auto.error} />}

      {openQuestions > 0 && (
        <Warning testId="categories-questions">
          물어볼 것이 {openQuestions}건 있습니다. <TextLink to={REAL_PATHS.inbox}>질문함에서 답하기</TextLink>
        </Warning>
      )}

      {groups.length > 0 && (
        <Section title="정리 대상이 아닐 수 있는 것" testId="categories-aside">
          <Note>
            설치 파일·임시 파일처럼 자료가 아닐 가능성이 큰 것입니다. 빼면 이 프로젝트의 목록과 찾기에서 보이지 않습니다. 넣은
            자리의 원본 파일은 건드리지 않고, 언제든 되돌릴 수 있습니다.
          </Note>
          <ul className="space-y-2">
            {groups.map((group) => (
              <AsideRow key={`${group.kind}-${group.decision}`} group={group} />
            ))}
          </ul>
        </Section>
      )}

      {repos.length > 0 && (
        <Section title={`저장소 ${repos.length}`} testId="categories-repos">
          <Note>저장소에서 온 파일은 저장소 하나에 한 자리로 묶습니다. 안의 폴더 이름으로는 주제를 만들지 않습니다.</Note>
          <ul className="space-y-2">
            {shownRepos.map((row) => (
              <CategoryRow key={row.id} category={row} max={max} />
            ))}
          </ul>
          {repos.length > REPO_ROWS && (
            <button
              type="button"
              className={linkButtonClass}
              aria-expanded={allRepos}
              data-testid="categories-repos-more"
              onClick={() => setAllRepos((value) => !value)}
            >
              {allRepos ? `자료 많은 ${REPO_ROWS}개만 보기` : `나머지 ${repos.length - REPO_ROWS}개 펼치기`}
            </button>
          )}
        </Section>
      )}

      <Section title={`주제 ${topics.length}`} testId="categories-topics">
        {topics.length === 0 ? (
          <Note>아직 카테고리가 없습니다. 자료를 넣으면 폴더 이름에서 후보가 생기고, 아래에서 직접 만들 수도 있습니다.</Note>
        ) : (
          <ul className="space-y-2">
            {filled.map((row) => (
              <CategoryRow key={row.id} category={row} max={max} />
            ))}
          </ul>
        )}
        {/* 이 프로젝트에 자료가 없는 카테고리는 이름만 한 줄로 */}
        {empty.length > 0 && (
          <p className="text-xs text-muted-foreground" data-testid="categories-empty-ones">
            이 프로젝트에 자료가 없는 카테고리:{' '}
            {empty.map((row, index) => (
              <span key={row.id}>
                {index > 0 && ' · '}
                <TextLink to={categoryPath(row.id)}>{row.name}</TextLink>
              </span>
            ))}
          </p>
        )}
        <form
          className="flex items-center gap-2 pt-1"
          onSubmit={(event) => {
            event.preventDefault()
            const text = name.trim()
            if (text === '') return
            create.mutate({ name: text }, { onSuccess: () => setName('') })
          }}
        >
          <input
            aria-label="새 카테고리 이름"
            placeholder="새 카테고리 이름 (예: 대출 규정)"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            className="h-8 w-64 rounded-md border bg-background px-2 text-sm"
          />
          <button type="submit" className={buttonClass()} disabled={create.isPending || name.trim() === ''}>
            만들기
          </button>
          <Note>만들면 이름에 닿는 자료가 알아서 붙습니다.</Note>
        </form>
        {create.isError && <ErrorNote error={create.error} />}
      </Section>

      <Section title="아직 자리 없음" testId="categories-unplaced">
        {totals.unplaced === 0 ? (
          <Note>자리를 찾지 못한 자료가 없습니다.</Note>
        ) : (
          <p className="text-sm">
            어느 카테고리에도 닿지 않은 자료 {totals.unplaced}개.{' '}
            <TextLink to={categoryPath('unplaced')}>보고 자리 정하기</TextLink>
          </p>
        )}
        <Note>
          억지로 넣지 않고 둡니다. 소스 코드와 설정 파일은 묻지 않고 여기에 둡니다. 필요하면 직접 자리를 정하세요. 찾기에는 그대로
          나옵니다. <TextLink to={REAL_PATHS.rules}>분류 규칙 보기</TextLink>
        </Note>
      </Section>
    </Page>
  )
}
