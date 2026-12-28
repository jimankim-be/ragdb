import { useEffect, useState } from 'react'
import {
  useAnswerQuestion,
  useClassifyOverview,
  useClassifyQuestions,
  useUndoAnswer,
  type AnswerAction,
  type AnswerQuestionBody,
  type ClassifyCategory,
  type ClassifyQuestion,
} from '../../api/classify'
import { markGuide } from '../../guide/memory'
import { ErrorNote, Loading, Note, Page, Section, TextLink } from '../../parts'
import { LlmAssist } from '../LlmAssist'
import { itemPath, REAL_PATHS } from '../../screens'
import { Key } from './ui'
import { buttonClass, linkButtonClass } from './ui-helpers'
import { classifyingText, reclassifiedText, useAutoClassify } from './useAutoClassify'

function askText(question: ClassifyQuestion): string {
  const what = question.basis === 'name' ? `파일 이름이 '${question.word}'(으)로 시작하는` : `본문에 '${question.word}'가 자주 나오는`
  return `${what} 자료 ${question.count}개는 어디에 둘까요?`
}

function doneText(action: AnswerAction, categoryName: string | null, applied: number, remembered: boolean): string {
  const tail = remembered ? ' 앞으로 같은 꼴은 묻지 않습니다.' : ''
  if (action === 'later') return '나중에 다시 묻습니다.'
  if (action === 'unplaced') return `자리 없이 그대로 둡니다.${tail}`
  return `${applied}개를 '${categoryName ?? ''}'에 두었습니다.${tail}`
}

/** 질문 하나의 카드. 질문이 바뀌면 새로 그려져(key) 이름 칸이 그 질문의 제안으로 채워진다 */
function QuestionCard({
  question,
  topics,
  busy,
  onSend,
}: {
  question: ClassifyQuestion
  topics: ClassifyCategory[]
  busy: boolean
  onSend: (body: AnswerQuestionBody) => void
}) {
  const [name, setName] = useState(question.suggestedName)
  const [other, setOther] = useState('')
  const [remember, setRemember] = useState(true)

  const send = (action: AnswerAction) => {
    if (busy) return
    if (action === 'create' && name.trim() === '') return
    if (action === 'existing' && other === '') return
    onSend({
      action,
      remember,
      ...(action === 'create' ? { name: name.trim() } : {}),
      ...(action === 'existing' ? { categoryId: other } : {}),
    })
  }

  // 글자를 적는 중이 아닐 때의 키: 1 맞음 · 3 그대로 두기 · H 나중에
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target !== null && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === '1') send('create')
      else if (event.key === '3') send('unplaced')
      else if (event.key === 'h' || event.key === 'H') send('later')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <Section title={askText(question)} testId="inbox-card">
      <ul className="space-y-0.5 text-sm">
        {question.samples.map((sample) => (
          <li key={sample.itemId}>
            {/* 긴 경로는 파일 이름만 보이고, 폴더는 바로 위의 것 하나만 곁들인다 */}
            <TextLink to={itemPath(sample.itemId)} className="break-all">
              {sample.fileName}
            </TextLink>
            {sample.path !== sample.fileName && (
              <span className="ml-2 text-xs text-muted-foreground" title={sample.path}>
                {sample.path.split('/').slice(-2, -1)[0]?.slice(0, 30)} 폴더
              </span>
            )}
          </li>
        ))}
      </ul>
      {question.count > question.samples.length && <Note>외 {question.count - question.samples.length}개</Note>}

      {/* LLM 필요: 답 제안. 제안은 아래 칸을 채울 뿐이고, 답은 단추를 눌러야 들어간다 */}
      <LlmAssist kind="question-suggest" subject={question.id} ask="LLM에 답 제안 받기" what="답 제안">
        {(result) =>
          result.suggestion.action === 'unplaced' || result.suggestion.action === null ? null : (
            <button
              type="button"
              className={linkButtonClass}
              onClick={() => {
                if (result.suggestion.action === 'existing' && result.suggestion.categoryId !== null) setOther(result.suggestion.categoryId)
                else if (result.suggestion.name !== null) setName(result.suggestion.name)
              }}
            >
              제안을 아래 칸에 채우기
            </button>
          )
        }
      </LlmAssist>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <input
          aria-label="새 카테고리 이름"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          className="h-8 w-48 rounded-md border bg-background px-2 text-sm"
        />
        <button type="button" className={buttonClass(true)} disabled={busy || name.trim() === ''} onClick={() => send('create')}>
          <Key>1</Key>이 이름의 카테고리에 두기
        </button>
      </div>
      {topics.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="있는 카테고리"
            value={other}
            onChange={(event) => setOther(event.target.value)}
            className="h-8 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">있는 카테고리 고르기</option>
            {topics.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} ({row.count})
              </option>
            ))}
          </select>
          <button type="button" className={buttonClass()} disabled={busy || other === ''} onClick={() => send('existing')}>
            거기에 두기
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass()} disabled={busy} onClick={() => send('unplaced')}>
          <Key>3</Key>자리 없이 그대로 두기
        </button>
        <button type="button" className={buttonClass()} disabled={busy} onClick={() => send('later')}>
          <Key>H</Key>나중에
        </button>
      </div>
      <label className="flex items-center gap-1.5 text-xs">
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
        앞으로 이 꼴은 묻지 않고 이렇게 하기 (규칙으로 남깁니다)
      </label>
    </Section>
  )
}

/** 질문함 — 확실하지 않은 것만, 자료 하나가 아니라 같은 꼴의 묶음으로 묻는다 */
export function Inbox() {
  const inbox = useClassifyQuestions()
  const overview = useClassifyOverview()
  const answer = useAnswerQuestion()
  const undo = useUndoAnswer()
  const [showAll, setShowAll] = useState(false)
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [last, setLast] = useState<{ id: string; text: string; undoable: boolean } | null>(null)
  // 질문함을 먼저 열어도 아직 보지 않은 자료를 한 번 나눈다. 그 동안에는 옛 질문을 보이지 않는다
  // (나누는 방법이 바뀌면 "본문에 'true'가 자주 나오는 자료" 같은 옛 질문은 사라질 것이다).
  const auto = useAutoClassify(overview)
  // 분류가 끝나기 전에 받아 둔 질문 목록은 옛 모습이라, 새로 받을 때까지 보이지 않는다.
  const settling = auto.busy || (auto.settledAt !== null && inbox.dataUpdatedAt < auto.settledAt && !inbox.isError)

  if (inbox.isPending || overview.isPending || settling) {
    return (
      <Page title="질문함" testId="real-inbox">
        {settling ? (
          <p className="rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-testid="classify-running">
            {classifyingText(auto)}
          </p>
        ) : (
          <Loading />
        )}
      </Page>
    )
  }
  if (inbox.isError) {
    return (
      <Page title="질문함" testId="real-inbox">
        <ErrorNote error={inbox.error} />
      </Page>
    )
  }

  const { questions, todayLimit: limit } = inbox.data
  const shown = showAll ? questions : questions.slice(0, limit)
  // 미룬 질문은 목록에서 골랐을 때만 다시 연다.
  const current = shown.find((row) => row.id === currentId) ?? shown.find((row) => row.status === 'open') ?? null
  const topics = (overview.data?.categories ?? []).filter((row) => row.kind === 'topic')
  const busy = answer.isPending || undo.isPending

  const send = (id: string, body: AnswerQuestionBody) =>
    answer.mutate(
      { id, body },
      {
        onSuccess: (result) => {
          // 길 지도의 '정리 확인': 미루기는 답이 아니다.
          if (result.action !== 'later') markGuide('answered')
          setLast({
            id: result.questionId,
            text: doneText(result.action, result.categoryName, result.applied, result.remembered),
            undoable: result.action !== 'later',
          })
          // 답하면 다음 질문으로 넘어간다.
          setCurrentId(null)
        },
      },
    )

  return (
    <Page title="질문함" testId="real-inbox">
      <Note>
        알아서 나누지 못한 것만 묻습니다. 자료 하나가 아니라 같은 꼴의 묶음으로, 한 번에 {limit}건까지 보입니다. 답하지 않아도 자료는
        그대로 있고 찾기에 나옵니다. 소스 코드와 설정 파일은 묻지 않습니다.
      </Note>
      {auto.result !== null && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-testid="classify-redone">
          {reclassifiedText(auto.result)}
        </p>
      )}
      {auto.error !== null && <ErrorNote error={auto.error} />}

      {last !== null && (
        <p className="rounded-lg border bg-card px-3 py-2 text-sm" role="status" data-testid="inbox-done">
          {last.text}{' '}
          {last.undoable && (
            <button
              type="button"
              className={linkButtonClass}
              disabled={busy}
              onClick={() => undo.mutate(last.id, { onSuccess: () => setLast(null) })}
            >
              되돌리기
            </button>
          )}
        </p>
      )}

      {current === null ? (
        <Section title="물어볼 것이 없습니다" testId="inbox-empty">
          <Note>
            새 자료가 들어와 확실하지 않은 묶음이 생기면 여기에 나옵니다. <TextLink to={REAL_PATHS.categories}>카테고리 보기</TextLink> ·{' '}
            <TextLink to={REAL_PATHS.rules}>답으로 생긴 규칙 보기</TextLink>
          </Note>
        </Section>
      ) : (
        <QuestionCard key={current.id} question={current} topics={topics} busy={busy} onSend={(body) => send(current.id, body)} />
      )}
      {answer.isError && <ErrorNote error={answer.error} />}
      {undo.isError && <ErrorNote error={undo.error} />}

      {(shown.length > 1 || (current === null && shown.length > 0)) && (
        <Section title={`기다리는 질문 ${questions.length}건`} testId="inbox-list">
          <ul className="space-y-1 text-sm">
            {shown.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className={row.id === current?.id ? 'font-medium' : linkButtonClass}
                  onClick={() => setCurrentId(row.id)}
                >
                  '{row.word}' 꼴 {row.count}개{row.status === 'later' ? ' · 나중에로 미룸' : ''}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {!showAll && questions.length > limit && (
        <button type="button" className={buttonClass()} onClick={() => setShowAll(true)}>
          남은 질문 {questions.length - limit}건도 지금 답하기
        </button>
      )}
    </Page>
  )
}
