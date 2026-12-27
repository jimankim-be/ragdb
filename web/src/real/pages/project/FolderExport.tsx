import { useRef, useState } from 'react'
import { cn } from 'cn'
import { formatCount } from '@/lib/format'
import { useFolderCheck, useFolderPlan, useReceiveFolder, type FolderLeft, type FolderPlace, type ProjectFolderCheck, type ProjectFolderPlan } from '../../api/project-folder'
import { formatWhen } from '../../lib/text'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note, Warning } from '../../parts'
import { FOLDER as T } from '../../project/folder-text'
import { DirLine } from '../ExportParts'
import { FolderPick } from './FolderPick'
import { FolderResult, KeptFiles, Silenced } from './FolderResult'
import { SoftButton } from './SoftButton'

const TITLE_ID = 'project-folder-title'

/** 탭 맨 위에서 아래의 구역으로 내려가는 글 단추. 구역이 없으면(옛 서버) 함께 없다 */
export function FolderJump({ projectId }: { projectId: string }) {
  const plan = useFolderPlan(projectId)
  if (plan.data === null || plan.isPending) return null
  const jump = () => {
    const title = document.getElementById(TITLE_ID)
    // jsdom 에는 scrollIntoView 가 없을 수 있다
    if (typeof title?.scrollIntoView === 'function') title.scrollIntoView({ block: 'start' })
    title?.focus({ preventScroll: true })
  }
  return (
    <button type="button" onClick={jump} className={`text-sm font-medium underline-offset-4 hover:underline ${LINK_TONE}`}>
      {T.jump}
    </button>
  )
}

/** 프로젝트를 폴더로 받기 — 자리를 고르면 살펴보고, [여기에 받기]를 눌러야 쓴다 */
export function FolderExport({ projectId }: { projectId: string }) {
  const plan = useFolderPlan(projectId)
  if (plan.data === null) return null
  return (
    <section className="space-y-4 border-t pt-6" aria-labelledby={TITLE_ID} data-testid="project-folder">
      <div className="space-y-1">
        <h2 id={TITLE_ID} tabIndex={-1} className="text-sm font-semibold outline-none">
          {T.title}
        </h2>
        <p className="text-sm">{T.purpose}</p>
      </div>
      {plan.data === undefined ? plan.isError ? <ErrorNote error={plan.error} /> : <Loading /> : <Body plan={plan.data} />}
    </section>
  )
}

function Body({ plan }: { plan: ProjectFolderPlan }) {
  if (plan.docs === 0 && plan.repos === 0 && plan.chooseTotal === 0 && plan.last === null) return <p className="text-sm">{T.empty}</p>
  return <Receive plan={plan} />
}

/** 구분자와 대소문자만 다른 것은 같은 폴더로 본다 */
const placeKey = (dir: string) => dir.replace(/\\/g, '/').replace(/\/+$/, '').normalize('NFC').toLowerCase()
const samePlace = (a: string | null | undefined, b: string | null) => a != null && b !== null && placeKey(a) === placeKey(b)

function Receive({ plan }: { plan: ProjectFolderPlan }) {
  // 지난번 폴더만 미리 고른다. 처음 쓰는 자리는 사용자가 고른다.
  const [dir, setDir] = useState<string | null>(() => plan.places.find((place) => place.why === 'last')?.dir ?? null)
  // 목록에 없는 번호도 그대로 보낸다. 잠깐 읽지 못하는 문서일 수 있어, 빼고 보내면 폴더의 파일이 지워진다.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(plan.last?.picked))
  const [picking, setPicking] = useState(false)
  const otherRef = useRef<HTMLButtonElement>(null)
  // isPending 은 한 박자 늦게 바뀐다. 잇달아 두 번 누른 것은 이것으로 막는다.
  const sending = useRef(false)
  const pickedIds = [...picked].sort()
  // 고를 것만 있는 프로젝트. 고르기 전에는 받을 것이 없으므로 살펴보지 않는다(지난번 폴더에는 지울 옛 파일이 있을 수 있다).
  const onlyChoices = plan.docs === 0 && plan.repos === 0 && plan.chooseTotal > 0
  const pickFirst = onlyChoices && !plan.choose.some((one) => picked.has(one.itemId)) && !samePlace(plan.last?.dir, dir)
  const checkDir = pickFirst ? null : dir
  const check = useFolderCheck(plan.projectId, checkDir, pickedIds)
  const receive = useReceiveFolder(plan.projectId)
  const busy = receive.isPending
  const result = receive.data

  const choose = (next: string) => {
    if (sending.current) return
    setPicking(false)
    receive.reset()
    // 폴더를 손보고 같은 자리를 다시 누르면 다시 살펴본다.
    if (!samePlace(next, dir)) setDir(next)
    else if (checkDir !== null) void check.refetch()
  }
  const toggle = (itemId: string) => {
    if (sending.current) return
    const next = new Set(picked)
    if (!next.delete(itemId)) next.add(itemId)
    setPicked(next)
    receive.reset()
  }
  const send = () => {
    if (dir === null || sending.current) return
    sending.current = true
    setPicking(false)
    receive.mutate({ dir, picked: pickedIds }, { onSettled: () => (sending.current = false) })
  }

  return (
    <div className="space-y-4">
      {plan.last !== null && plan.last.heldThere > 0 && (
        <Warning testId="folder-held-there">
          <span className="break-words">{T.heldThere(plan.last.dir, formatCount(plan.last.heldThere), plan.places.some((place) => place.why === 'last'))}</span>
        </Warning>
      )}

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{T.where}</h3>
        <div className="flex flex-wrap items-start gap-2">
          {plan.places.map((place) => (
            <SoftButton
              key={place.dir}
              type="button"
              variant="outline"
              blocked={busy}
              aria-pressed={samePlace(place.dir, dir)}
              onClick={() => choose(place.dir)}
              className={cn('h-auto max-w-full shrink flex-wrap justify-start gap-x-2 py-1.5 text-left whitespace-normal', samePlace(place.dir, dir) && 'border-sky-600 bg-sky-500/10')}
              data-testid="folder-place"
            >
              <code className="text-xs break-all">{place.dir}</code>{' '}
              <span className="text-xs font-normal text-muted-foreground">{placeWhy(place, plan)}</span>
            </SoftButton>
          ))}
          <SoftButton ref={otherRef} type="button" variant="outline" blocked={busy} aria-expanded={picking} onClick={() => setPicking(!picking)}>
            {T.other}
          </SoftButton>
        </div>
        {plan.blocked !== null && (
          <p className="text-sm break-words" data-testid="folder-blocked">
            {T.blocked(plan.blocked.dir, plan.blocked.message)}
          </p>
        )}
        {picking && (
          <FolderPick
            onPick={(next) => {
              choose(next)
              otherRef.current?.focus()
            }}
          />
        )}
        {dir !== null && !plan.places.some((place) => samePlace(place.dir, dir)) && (
          <div className="space-y-1" data-testid="folder-chosen">
            <Note>{T.chosen}</Note>
            <DirLine dir={dir} />
          </div>
        )}
      </div>

      {pickFirst && (
        <p className="text-sm" data-testid="folder-pick-first">
          {T.pickFirst}
        </p>
      )}
      {checkDir !== null && (
        <>
          {result !== undefined && <FolderResult result={result} />}
          {check.isError ? (
            <ErrorNote error={check.error} />
          ) : check.data === undefined ? (
            <p role="status" className="text-sm text-muted-foreground">
              {T.checking}
            </p>
          ) : (
            result === undefined && <Preview check={check.data} />
          )}
        </>
      )}
      {(dir !== null || onlyChoices) && <LeftOut plan={plan} left={result?.left ?? check.data?.left} picked={picked} blocked={busy} open={onlyChoices} onToggle={toggle} />}
      {checkDir !== null && (
        <>
          {result === undefined && check.data !== undefined && !check.isError && <Silenced rows={check.data.silenced} />}
          {receive.isError && <ErrorNote error={receive.error} />}
          {check.data !== undefined && !check.isError && (
            <div className="space-y-1">
              <Note>{T.safe}</Note>
              <div className="flex flex-wrap items-center gap-3">
                <SoftButton type="button" blocked={busy || check.isFetching} onClick={send} data-testid="folder-receive">
                  {busy ? T.receiving : check.data.again || result !== undefined ? T.again : T.receive}
                </SoftButton>
                <span role="status" className="text-xs text-muted-foreground">
                  {busy ? T.receivingNote : check.isFetching ? T.checking : check.data.again || result !== undefined ? T.againNote : ''}
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function placeWhy(place: FolderPlace, plan: ProjectFolderPlan): string {
  const why = T.placeWhy[place.why](formatCount(place.repos))
  return place.why === 'last' && plan.last !== null ? `${why} · ${formatWhen(plan.last.at)}` : why
}

/** 받으면 생기는 것과 그대로 두는 것 */
function Preview({ check }: { check: ProjectFolderCheck }) {
  const foreign = check.map === 'foreign'
  const kept = foreign ? check.kept.filter((one) => one.path !== 'CLAUDE.md') : check.kept
  const keptPaths = new Set(check.kept.map((one) => one.path))
  const inside = check.repos.flatMap((repo) => (repo.at === null ? [] : [repo]))
  const outside = check.repos.filter((repo) => repo.at === null)
  const names = (repos: typeof check.repos) => repos.map((repo) => repo.label).join(', ')
  const rows = [
    // 지도를 쓰지 못하는 폴더에는 지도를 가리키는 AGENTS.md 도 쓰지 않는다.
    ...(foreign ? [] : [['CLAUDE.md', T.map], ['AGENTS.md', T.agents]]),
    ['guide/', T.guide(formatCount(check.docs))],
    ['repos.md', T.repos(formatCount(check.repos.length))],
    ['.gitignore', T.ignore],
  ].filter(([path]) => !keptPaths.has(path!))

  return (
    <div className="space-y-3 text-sm" data-testid="folder-preview">
      <div className="space-y-1">
        <h3 className="font-medium">
          <code className="text-xs break-all">{check.dir}</code> {T.into}
        </h3>
        {!check.exists && <p>{T.makes}</p>}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5" data-testid="folder-tree">
          {rows.map(([path, what]) => (
            <div key={path} className="contents">
              <dt>
                <code className="text-xs">{path}</code>
              </dt>
              <dd>{what}</dd>
            </div>
          ))}
          {inside.length > 0 && (
            <div className="contents">
              <dt>{T.untouched}</dt>
              <dd>
                <code className="text-xs break-all">{inside.map((repo) => `${repo.at}/`).join(', ')}</code>
              </dd>
            </div>
          )}
        </dl>
      </div>
      {foreign ? (
        <p data-testid="folder-foreign">{T.foreignMap}</p>
      ) : (
        <div className="space-y-1 break-words" data-testid="folder-reach">
          {(inside.length > 0 || outside.length > 0) && (
            <p>
              {inside.length > 0 && T.reached(names(inside))} {outside.length > 0 && T.unreached(names(outside))}
            </p>
          )}
          {check.otherRepos > 0 && <p>{T.otherRepos(formatCount(check.otherRepos))}</p>}
        </div>
      )}
      {check.removes > 0 && <p>{T.removes(formatCount(check.removes))}</p>}
      <KeptFiles kept={kept} total={check.keptTotal - (check.kept.length - kept.length)} />
    </div>
  )
}

/** 넣지 않는 것과, 하나씩 골라 넣는 메일 · 통화 · 회의 */
function LeftOut({ plan, left, picked, blocked, open, onToggle }: { plan: ProjectFolderPlan; left: FolderLeft | undefined; picked: ReadonlySet<string>; blocked: boolean; open: boolean; onToggle: (itemId: string) => void }) {
  const lines = T.left.lines.flatMap(([key, text]) => (left !== undefined && left[key] > 0 ? [text(formatCount(left[key]))] : []))
  if (plan.held > 0) lines.unshift(T.left.held(formatCount(plan.held)))
  if (lines.length === 0 && plan.chooseTotal === 0) return null
  const shown = plan.choose.filter((one) => picked.has(one.itemId)).length

  return (
    <details open={open} className="text-sm" data-testid="folder-left">
      <summary className="cursor-pointer font-medium">
        {T.left.title}
        {shown > 0 && <span className="font-normal text-muted-foreground"> · {T.left.picked(formatCount(plan.chooseTotal), formatCount(shown))}</span>}
      </summary>
      <div className="mt-2 space-y-3">
        {lines.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {plan.chooseTotal > 0 && (
          <fieldset disabled={blocked} className="space-y-1" data-testid="folder-choose">
            <legend className="font-medium">{T.left.choose(formatCount(plan.chooseTotal))}</legend>
            <Note>{T.left.chooseNote}</Note>
            <ul className="max-h-64 overflow-y-auto">
              {plan.choose.map((one) => (
                <li key={one.itemId}>
                  <label className="flex items-start gap-2 py-1">
                    <input type="checkbox" className="mt-1" checked={picked.has(one.itemId)} onChange={() => onToggle(one.itemId)} />
                    <span className="min-w-0 break-words">
                      {one.name} <span className="text-xs text-muted-foreground">{T.left.why[one.why]}</span>
                      <code className="block text-xs break-all text-muted-foreground">{one.path}</code>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {plan.chooseTotal > plan.choose.length && <Note>{T.left.chooseCut(formatCount(plan.choose.length))}</Note>}
          </fieldset>
        )}
      </div>
    </details>
  )
}
