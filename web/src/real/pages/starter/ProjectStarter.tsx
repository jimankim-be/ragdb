import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { formatCount } from '@/lib/format'
import { getActiveProject } from '../../api/classify'
import { useSurveyRepos } from '../../api/starter'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { REAL_PATHS } from '../../screens'
import { StarterBand, type StarterStepNumber } from '../../starter/StarterBand'
import { useStepFocus } from '../../starter/focus'
import { FRAME } from '../../starter/frame-text'
import { sameTake, saveDraft, scatterIds, useStarter, type StarterStep } from '../../starter/memory'
import { pickedRows, useForgetGoneProjects, useFrame, useProjectNames } from '../../starter/queries'
import { STARTER } from '../../starter/text'
import { BindStep } from './BindStep'
import { DoneView } from './DoneView'
import { FrameStep } from './FrameStep'
import { NameStep } from './NameStep'
import { ScatterStep } from './ScatterStep'
import { StarterFrame } from './StarterFrame'

const STEP_NUMBER: Record<StarterStep, StarterStepNumber> = { name: 1, frame: 2, scatter: 3, bind: 4 }

/**
 * 틀 '프로젝트 만들기'. 걸음은 주소에 싣지 않고 이 브라우저의 기억에 따라 이름 · 뼈대 · 흩어진 것 찾기 · 묶기를 그린다.
 * 끝낸 것을 다시 볼 때만 주소에 ?done=<프로젝트 id> 가 붙는다.
 */
export function ProjectStarter() {
  const [params] = useSearchParams()
  const doneId = params.get('done')
  return doneId === null ? <Steps /> : <DoneView projectId={doneId} />
}

function Steps() {
  const memory = useStarter()
  const draft = memory.draft
  const gone = useForgetGoneProjects()
  const names = useProjectNames(draft?.projectId ?? null)
  const frame = useFrame()

  // 만든 뒤에는 이름을 기억에서 지우므로, 서버 목록이 따라올 때까지는 마지막으로 안 이름을 보인다.
  const known = draft?.name ?? names.project?.name ?? null
  const [lastName, setLastName] = useState<string | null>(known)
  if (known !== null && known !== lastName) setLastName(known)
  const name = known ?? lastName

  // 전에 고른 것 가운데 이제 목록에 없는 것(또는 받은 자료가 없어진 것)은 뺀다. 화면을 열고 한 번만 본다.
  // undefined: 아직 보지 않음 · null: 봤고 뺄 것이 없음
  const { repoRows, sourceRows } = frame
  const [drop, setDrop] = useState<{ repoIds: string[]; sourceIds: string[]; lost: number } | null | undefined>(undefined)
  if (drop === undefined && draft !== null && repoRows !== null && sourceRows !== null) {
    const repoIds = draft.repoIds.filter(
      (id) => draft.done.repoIds.includes(id) || repoRows.some((row) => row.repo.id === id && row.count !== 0),
    )
    const sourceIds = draft.sourceIds.filter((id) => draft.done.sourceIds.includes(id) || sourceRows.some((row) => row.id === id))
    const lost = draft.repoIds.length - repoIds.length + (draft.sourceIds.length - sourceIds.length)
    setDrop(lost === 0 ? null : { repoIds, sourceIds, lost })
  }
  useEffect(() => {
    if (drop !== undefined && drop !== null) saveDraft({ repoIds: drop.repoIds, sourceIds: drop.sourceIds })
  }, [drop])
  const dropped = drop?.lost ?? 0

  // 받을 저장소: 같은 곳을 다시 살펴보면 줄 번호가 새로 매겨진다. 이제 없는 것은 빼고 알린다.
  // 묶기를 누른 뒤에는 받기로 넘겨 목록에서 빠졌을 수 있으므로 건드리지 않는다(없는 것은 서버가 까닭과 함께 답한다). 목록이 잘렸으면 없는지 알 수 없다.
  const survey = useSurveyRepos()
  const [takeLost, setTakeLost] = useState(0)
  const listed = survey.data ?? null
  const lostTake = draft === null || draft.run !== null || listed === null || listed.truncated || survey.isFetching ? [] : draft.take.filter((one) => !listed.repos.some((row) => sameTake(row, one)))
  const lostKey = lostTake.map((one) => `${one.surveyId}:${one.seq}`).join(',')
  const [lostSeen, setLostSeen] = useState('')
  if (lostKey !== '' && lostKey !== lostSeen) {
    setLostSeen(lostKey)
    setTakeLost(lostTake.length)
  }
  useEffect(() => {
    if (lostTake.length > 0 && draft !== null) saveDraft({ take: draft.take.filter((one) => !lostTake.includes(one)) })
  })
  const takeCount = draft?.take.length ?? 0

  const made = draft !== null && draft.projectId !== null
  const pickedCount = draft === null ? 0 : draft.repoIds.length + draft.sourceIds.length + draft.take.length
  // 기억의 걸음을 그대로 믿지 않는다: 이름이 없으면 이름부터, 고른 것이 없으면 뼈대부터.
  let step: StarterStep = draft?.step ?? 'name'
  if (made && step === 'name') step = 'frame'
  if (!made && (draft === null || draft.name === null)) step = 'name'
  if ((step === 'bind' || step === 'scatter') && pickedCount === 0) step = 'frame'

  useStepFocus(step)

  const now = STEP_NUMBER[step]
  const done: StarterStepNumber[] = step === 'name' ? [] : step === 'frame' ? [1] : step === 'scatter' ? [1, 2] : [1, 2, 3]
  // 흩어진 데서 고른 수. 이미 이은 것(다시 들어온 초안)도 센다.
  const scatterCount = draft === null ? 0 : draft.scattered + (draft.scatterDone ? 0 : scatterIds(draft.scatter).length)
  const viewing = getActiveProject()

  return (
    <StarterFrame
      // 묶기를 누른 적이 있으면(만들어졌는지 모를 때) '아무것도 바뀌지 않는다'고 말하지 않는다.
      line={made ? STARTER.frame.afterCreate : draft?.tried ? STARTER.frame.afterTry : name === null ? STARTER.frame.promise : FRAME.headLine(name)}
    >
      <StarterBand
        now={now}
        done={done}
        answers={{
          1: name ?? undefined,
          2: draft === null ? undefined : FRAME.bandPicked(formatCount(draft.repoIds.length + takeCount), formatCount(draft.sourceIds.length)),
          3: scatterCount > 0 ? STARTER.frame.pickedScatter(formatCount(scatterCount)) : FRAME.bandScatterNone,
        }}
      />
      {gone && <Note>{STARTER.frame.projectGone}</Note>}
      {viewing !== null && names.viewing !== null && names.base !== null && (
        <Note>{STARTER.frame.otherProject(names.viewing.name, names.base.name)}</Note>
      )}
      {dropped > 0 && <Note>{STARTER.frame2.picksDropped(formatCount(dropped))}</Note>}

      <div className="space-y-4 rounded-xl border bg-card p-4">
        {step === 'name' && (
          <NameStep
            initial={draft?.name ?? ''}
            initialType={draft?.type ?? null}
            taken={names.list ?? []}
            onNext={(typed, type) => saveDraft({ step: 'frame', name: typed, type })}
          />
        )}
        {step === 'frame' && draft !== null && <FrameStep draft={draft} name={name} frame={frame} multi={names.list !== null && names.list.length > 1} takeLost={takeLost} />}
        {step === 'scatter' && draft !== null && <ScatterStep draft={draft} />}
        {step === 'bind' &&
          draft !== null &&
          // 무엇을 묶는지(이름과 수)를 보이지 못하면 묶기 단추도 그리지 않는다.
          // 한 번 받은 줄이 있으면, 다시 받기가 실패해도 묶기 걸음(도중 화면 · 되돌리기)을 빼지 않는다.
          (repoRows === null || sourceRows === null ? (
            frame.repos.isError ? (
              <ErrorNote error={frame.repos.error} />
            ) : frame.sourceCounts.isError ? (
              <ErrorNote error={frame.sourceCounts.error} />
            ) : (
              <Loading />
            )
          ) : (
            <BindStep draft={draft} name={name ?? STARTER.frame.nameUnknown} rows={pickedRows(draft, repoRows, sourceRows)} surveyRepos={listed?.repos ?? []} />
          ))}
      </div>

      <p className="text-sm">
        {/* 아직 남은 것이 없으면(이름을 「다음」으로 넘기기 전) 남겨 둔다고 말하지 않는다. */}
        <TextLink to={REAL_PATHS.starters}>{draft === null ? STARTER.frame.toShelf : STARTER.frame.later}</TextLink>
      </p>
    </StarterFrame>
  )
}
