import { useState } from 'react'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { useRenameProject, type ProjectDetail } from '../../api/projects'
import { ErrorNote, Note } from '../../parts'
import { PROJECTS } from '../../project/text'
import { STARTER_NAME_MAX } from '../../starter/memory'

const T = PROJECTS

/** 이름 바꾸기. 머리의 오른쪽 위에 있어 어느 탭에서나 쓴다. 열면 머리 아래에 한 줄을 다 쓴다 */
export function RenameProject({ detail }: { detail: ProjectDetail }) {
  const rename = useRenameProject()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(detail.project.name)
  const [done, setDone] = useState(false)
  const name = text.trim()
  const clash = rename.error instanceof ApiError && rename.error.status === 409

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3" data-testid="project-rename">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setText(detail.project.name)
            setDone(false)
            rename.reset()
            setOpen(true)
          }}
        >
          {T.rename.open}
        </Button>
        {done && (
          <span role="status" className="text-sm">
            {T.rename.done}
          </span>
        )}
      </div>
    )
  }
  return (
    <form
      className="basis-full space-y-2"
      data-testid="project-rename"
      onSubmit={(event) => {
        event.preventDefault()
        if (name === '' || name === detail.project.name || rename.isPending) return
        rename.mutate(
          { projectId: detail.project.id, name },
          {
            onSuccess: () => {
              setOpen(false)
              setDone(true)
            },
          },
        )
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          autoFocus
          aria-label={T.rename.label}
          value={text}
          maxLength={STARTER_NAME_MAX}
          onChange={(event) => {
            setText(event.target.value)
            // 거절된 이름의 알림은 칸을 고치면 지운다(새로 친 이름이 이미 있다는 말로 읽히지 않게).
            if (rename.isError) rename.reset()
          }}
          className="h-9 w-full max-w-md rounded-md border bg-background px-3 text-sm"
        />
        <Button type="submit" size="sm" disabled={name === '' || name === detail.project.name || rename.isPending}>
          {T.rename.save}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          {T.rename.cancel}
        </Button>
      </div>
      <Note>{T.rename.attach}</Note>
      {rename.isError &&
        (clash ? (
          <p role="alert" className="text-sm text-destructive" data-testid="project-rename-clash">
            {T.rename.clash(name)}
          </p>
        ) : (
          <ErrorNote error={rename.error} />
        ))}
    </form>
  )
}
