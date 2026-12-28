import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { PrimaryLink } from '../../guide/links'
import { formatWhen } from '../../lib/text'
import { Note, Page, TextLink } from '../../parts'
import { REAL_PATHS, projectPath, starterDonePath } from '../../screens'
import { clearDraft, setAsideDraft, useStarter, type StarterDraft } from '../../starter/memory'
import { useBaseCounts, useForgetGoneProjects, useProjectNames } from '../../starter/queries'
import { STARTER } from '../../starter/text'

const STEP_NAME: Record<StarterDraft['step'], string> = {
  name: STARTER.frame.steps[0],
  frame: STARTER.frame.steps[1],
  scatter: STARTER.frame.steps[2],
  bind: STARTER.frame.steps[3],
}

/**
 * 시작하기 — 틀의 선반. 지금 쓸 수 있는 틀은 '프로젝트 만들기' 하나다.
 * 아직 없는 틀은 누를 수 있는 것처럼 그리지 않고 한 줄 글로만 둔다.
 */
export function Shelf() {
  const navigate = useNavigate()
  const memory = useStarter()
  const gone = useForgetGoneProjects()
  const names = useProjectNames(memory.draft?.projectId ?? null)
  const base = useBaseCounts()
  // 버리거나 내려놓은 뒤에 보일 한 줄(그때의 사정에 맞는 문장)
  const [note, setNote] = useState<string | null>(null)

  const draft = memory.draft
  // 받은 자료가 하나도 없을 때만 막는다. 수를 받지 못했으면 지어내지 않고 「시작」을 그대로 보인다.
  const noData = base.isSuccess && base.data.all === 0
  const nameOf = (projectId: string) => names.list?.find((row) => row.id === projectId)?.name ?? STARTER.frame.nameUnknown

  return (
    <Page title={STARTER.shelf.title} testId="real-starters">
      <p className="text-sm">{STARTER.shelf.lead}</p>
      {gone && <Note>{STARTER.frame.projectGone}</Note>}

      {draft !== null && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card border-dashed p-3 text-sm" data-testid="starter-draft">
          <p>
            {draft.projectId !== null
              ? STARTER.shelf.draftMade(names.project?.name ?? STARTER.frame.nameUnknown)
              : draft.tried
                ? // 묶기를 눌렀고 만들어졌는지 확인하지 못했다 — '아무것도 바뀌지 않았다'고 말하지 않는다.
                  STARTER.shelf.draftTried(draft.name)
                : STARTER.shelf.draft(draft.name, STEP_NAME[draft.step])}
          </p>
          <div className="flex items-center gap-2">
            {draft.projectId === null ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  // 이 브라우저의 기억만 지운다. 묶기를 누른 적이 있으면 '바뀐 것이 없다'고 말하지 않는다.
                  const tried = draft.tried
                  clearDraft()
                  setNote(tried ? STARTER.shelf.discardedTried : STARTER.shelf.discarded)
                }}
              >
                {STARTER.shelf.discard}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  // 서버는 바꾸지 않는다. 프로젝트와 이미 이은 자료는 남고, 이은 줄이 있으면 끝낸 줄로 옮겨 되돌리기 길을 남긴다.
                  const name = names.project?.name ?? STARTER.frame.nameUnknown
                  const how = setAsideDraft()
                  if (how !== null) setNote(how === 'kept' ? STARTER.shelf.setAsideKept(name) : STARTER.shelf.setAsideDone(name))
                }}
              >
                {STARTER.shelf.setAside}
              </Button>
            )}
            <PrimaryLink to={REAL_PATHS.starterProject} testId="starter-resume">
              {STARTER.shelf.resume}
            </PrimaryLink>
          </div>
        </div>
      )}
      {note !== null && draft === null && (
        <p role="status" className="text-sm" data-testid="starter-discarded">
          {note}
        </p>
      )}

      <section className="space-y-3 rounded-lg border bg-card p-4" data-testid="starter-card-project">
        <h2 className="text-base font-semibold">{STARTER.card.title}</h2>
        <p className="text-sm">{STARTER.card.what}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{STARTER.card.asksLabel}</dt>
          <dd>{STARTER.card.asks}</dd>
          <dt className="text-muted-foreground">{STARTER.card.usesLabel}</dt>
          <dd>{STARTER.card.uses}</dd>
          <dt className="text-muted-foreground">{STARTER.card.resultLabel}</dt>
          <dd>{STARTER.card.result}</dd>
        </dl>
        {noData ? (
          <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="starter-need-data">
            <p>{STARTER.card.needData}</p>
            <PrimaryLink to={REAL_PATHS.drop} testId="starter-to-add">
              {STARTER.card.toAdd}
            </PrimaryLink>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            {/* 하다 만 것이 있으면 주된 「이어서」는 위의 상자 하나에만 둔다. */}
            {draft === null && (
              <PrimaryLink to={REAL_PATHS.starterProject} testId="starter-start">
                {STARTER.card.start}
              </PrimaryLink>
            )}
            {draft !== null && draft.projectId === null && !draft.tried && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  clearDraft()
                  void navigate(REAL_PATHS.starterProject)
                }}
              >
                {STARTER.shelf.restart}
              </Button>
            )}
          </div>
        )}
      </section>

      <p className="text-sm text-muted-foreground" data-testid="starter-soon">
        {STARTER.shelf.soonLine}
      </p>

      {memory.done.length > 0 && (
        <section className="space-y-2" data-testid="starter-done-list">
          <h2 className="text-[0.9375rem] font-bold">{STARTER.shelf.doneTitle}</h2>
          <ul className="space-y-1 text-sm">
            {memory.done.map((row) => (
              <li key={row.projectId} className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border bg-card px-3 py-2" data-testid="starter-done-row">
                <span>
                  {STARTER.shelf.doneLine(nameOf(row.projectId), formatWhen(new Date(row.at).toISOString()), formatCount(row.linked))}
                  {row.undoneAt !== null && STARTER.shelf.doneUndone}
                </span>
                <span className="flex flex-wrap gap-3">
                  <TextLink to={projectPath(row.projectId)}>{STARTER.shelf.doneProject}</TextLink>
                  <TextLink to={starterDonePath(row.projectId)}>{STARTER.shelf.doneOpen}</TextLink>
                </span>
              </li>
            ))}
          </ul>
          <Note>{STARTER.shelf.browserNote}</Note>
        </section>
      )}
    </Page>
  )
}
