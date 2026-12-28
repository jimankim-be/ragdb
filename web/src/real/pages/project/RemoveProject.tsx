import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { getActiveProject, useSwitchProject } from '../../api/classify'
import { projectKeys, unlinkFrom, useDeleteProject, type ProjectDetail } from '../../api/projects'
import { ErrorNote, Note, Section } from '../../parts'
import { PROJECTS } from '../../project/text'
import { REAL_PATHS } from '../../screens'
import { useTouchedFocus } from '../../starter/focus'
import { clearDraft, forgetDone, forgetLinkedInDraft, readStarter, saveProjectNo } from '../../starter/memory'

const T = PROJECTS

/** 프로젝트 지우기. 서버는 빈 프로젝트만 지우므로, 이어진 자료가 있으면 물어본 뒤 모두 빼고 이어서 지운다 */
export function RemoveProject({ detail }: { detail: ProjectDetail }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const switchTo = useSwitchProject()
  const remove = useDeleteProject()
  const [asking, setAsking] = useState(false)
  const [switchedBack, setSwitchedBack] = useState(false)
  const { project } = detail
  const [busy, setBusy] = useState(false)
  /** 모두 빼기까지만 되고 지우기가 안 됐을 때, 뺀 수 */
  const [emptied, setEmptied] = useState<number | null>(null)
  const [emptyError, setEmptyError] = useState<unknown>(null)
  const { touch, focusIt } = useTouchedFocus()

  const go = async () => {
    if (remove.isPending || busy) return
    setSwitchedBack(false)
    setEmptied(null)
    setEmptyError(null)
    // 지운 프로젝트의 id 를 실은 요청은 모두 404 다 — 보고 있었으면 **먼저** 기본 프로젝트로 바꾼다.
    const wasViewing = getActiveProject() === project.id
    if (wasViewing) switchTo(null)
    if (project.items > 0) {
      setBusy(true)
      try {
        const answer = await unlinkFrom(project.id, { all: true })
        forgetLinkedInDraft(project.id)
        setEmptied(answer.changed)
      } catch (failed) {
        setEmptyError(failed)
        if (wasViewing && getActiveProject() === null) {
          switchTo(project.id)
          setSwitchedBack(true)
        }
        return
      } finally {
        setBusy(false)
      }
    }
    remove.mutate(project.id, {
      onSuccess: () => {
        // 이 브라우저가 기억하던 그 프로젝트의 하다 만 것 · 끝낸 줄도 지운다(없는 프로젝트를 가리키지 않게).
        if (readStarter().draft?.projectId === project.id) clearDraft()
        forgetDone(project.id)
        saveProjectNo(project.id, [])
        client.removeQueries({ queryKey: projectKeys.one(project.id) })
        void navigate(REAL_PATHS.projects, { state: { deleted: project.name } })
        void client.invalidateQueries()
      },
      // 거절됐다(그 사이 자료가 이어졌을 수 있다): 프로젝트는 남아 있으므로, 이 화면이 바꿔 놓은 위쪽 띠의 프로젝트를 돌려놓고 수를 다시 받는다.
      onError: () => {
        if (wasViewing && getActiveProject() === null) {
          switchTo(project.id)
          setSwitchedBack(true)
        }
        void client.invalidateQueries()
      },
    })
  }

  return (
    <Section title={T.remove.title} testId="project-remove">
      {(remove.isError || emptyError !== null) && (
        <div className="space-y-2" data-testid="project-remove-refused">
          <p role="status" className="text-sm">
            {T.remove.refused}
          </p>
          {emptied !== null && <p className="text-sm">{T.remove.emptied(formatCount(emptied))}</p>}
          <ErrorNote error={emptyError ?? remove.error} />
          {switchedBack && <Note>{T.remove.switchedBack(project.name)}</Note>}
        </div>
      )}
      {project.items > 0 && !asking && (
        <p className="text-sm" data-testid="project-remove-not-empty">
          {T.remove.notEmpty(formatCount(project.items))}
        </p>
      )}
      {!asking ? (
        <Button
          ref={focusIt}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            touch()
            remove.reset()
            setEmptyError(null)
            setEmptied(null)
            setAsking(true)
          }}
        >
          {project.items > 0 ? T.remove.openAll : T.remove.open}
        </Button>
      ) : (
        <div ref={focusIt} tabIndex={-1} role="group" aria-label={T.remove.title} className="space-y-2 rounded-md border bg-card p-2 text-sm outline-none" data-testid="project-remove-ask">
          <ul className="list-disc space-y-1 pl-5">
            {(project.items > 0 ? T.remove.askAll(project.name, formatCount(project.items)) : T.remove.ask(project.name)).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={remove.isPending || busy} onClick={() => void go()}>
              {T.remove.yes}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(false)}>
              {T.remove.no}
            </Button>
          </div>
        </div>
      )}
    </Section>
  )
}
