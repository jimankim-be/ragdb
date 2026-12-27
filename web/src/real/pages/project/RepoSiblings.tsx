import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { linkWhole, type ProjectReposResponse, type ProjectSiblingRepo } from '../../api/projects'
import { formatWhen, placeText } from '../../lib/text'
import { ErrorNote, Note } from '../../parts'
import { REPOS, dayOf, shortPlace } from '../../project/repos-text'
import { PROJECTS } from '../../project/text'
import { useTouchedFocus } from '../../starter/focus'
import { newRunId } from '../../starter/memory'
import { DidLine, type Did } from './DidLine'
import { didLink } from './did'
import { useLatest } from './latest'

/** 접었을 때 보이는 줄 수 */
const FEW = 5

/**
 * 표 아래의 오른쪽 칸 — 원격 그룹이 같은데 이 프로젝트에 이어지지 않은 받아 둔 저장소.
 * 잇기는 「저장소 더하기」와 같은 요청이다(같은 표시로 이어야 되돌리기가 이번에 이은 것만 뺀다).
 * 보일 줄도 방금 한 일도 없으면 아무것도 그리지 않고, 그때 왼쪽의 한 장이 폭을 다 쓴다.
 */
export function RepoSiblings({ projectId, siblings }: { projectId: string; siblings: ProjectReposResponse['siblings'] }) {
  const client = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const [did, setDid] = useState<Did | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [all, setAll] = useState(false)
  const { touch, focusIt } = useTouchedFocus()
  const latest = useLatest()

  const link = async (repo: ProjectSiblingRepo) => {
    if (busy !== null) return
    touch()
    latest.claim()
    setBusy(repo.id)
    setError(null)
    setDid(null)
    const runId = newRunId()
    try {
      const { changed } = await linkWhole(projectId, { repoId: repo.id }, { via: 'frame', runId })
      const made = didLink(projectId, runId, changed)
      setDid(changed === 0 ? made : { ...made, text: REPOS.linked(repo.label, formatCount(changed)) })
    } catch (failed) {
      setError(failed)
    }
    setBusy(null)
    void client.invalidateQueries()
  }

  const rows = siblings?.rows ?? []
  const mine = did !== null && latest.mine
  if (rows.length === 0 && !mine && error === null) return null
  const shown = all ? rows : rows.slice(0, FEW)
  const groups = [...new Set(rows.map((row) => row.group))]
  return (
    <section className="min-w-0 space-y-2 text-sm lg:w-[330px] lg:shrink-0 lg:border-l lg:pl-5" aria-labelledby="project-siblings-title" data-testid="project-siblings">
      {rows.length > 0 && (
        <>
          <h2 id="project-siblings-title" className="font-semibold">
            {REPOS.siblings(formatCount(siblings?.total ?? rows.length))}
          </h2>
          {groups.length === 1 && <Note className="break-all">{groups[0]}</Note>}
          <ul className="divide-y border-y">
            {shown.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 py-2" data-testid="project-sibling" data-id={row.id}>
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium break-all">{row.label}</p>
                  <p className="font-mono text-xs break-all text-muted-foreground" title={placeText(row.location)}>
                    {shortPlace(row.location)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      row.lastCommitAt === null ? PROJECTS.repos.noCommit : REPOS.copyCommit(dayOf(formatWhen(row.lastCommitAt))),
                      `${REPOS.siblingFiles} ${formatCount(row.files)}`,
                      groups.length > 1 ? row.group : null,
                    ]
                      .filter((part) => part !== null)
                      .join(' · ')}
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" disabled={busy !== null} aria-label={REPOS.linkLabel(row.label)} onClick={() => void link(row)}>
                  {REPOS.link}
                </Button>
              </li>
            ))}
          </ul>
          {rows.length > FEW && (
            <Button type="button" variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? REPOS.fold : REPOS.more(formatCount(rows.length - FEW))}
            </Button>
          )}
          {(siblings?.total ?? 0) > rows.length && (all || rows.length <= FEW) && <Note>{REPOS.siblingsCut(formatCount(rows.length))}</Note>}
        </>
      )}
      {error !== null && <ErrorNote error={error} />}
      {mine && <DidLine key={did.key} projectId={projectId} did={did} focusIt={focusIt} testId="project-sibling-done" />}
    </section>
  )
}
