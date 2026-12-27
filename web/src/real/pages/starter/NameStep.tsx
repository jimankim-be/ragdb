import { useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { PROJECT_TYPES, type ProjectTypeKey } from '../../api/project-docs'
import { LINK_TONE } from '../../lib/tone'
import { Note, TextLink } from '../../parts'
import { projectPath } from '../../screens'
import { STARTER_NAME_MAX } from '../../starter/memory'
import { STARTER } from '../../starter/text'

/**
 * 걸음 1 · 이름. 칸은 비어 있고 권하는 이름도 없다 — 프로젝트는 사용자가 만든다.
 * 형식은 '알아서'가 기본값이라 한 줄만 보이고, 바꾸려는 사람에게만 고르기를 편다.
 * 이 걸음은 서버에 아무것도 보내지 않는다(같은 이름은 이미 받은 목록과 견준다. 서버의 비교가 글자 그대로라 화면도 그렇게 한다).
 */
export function NameStep({
  initial,
  initialType,
  taken,
  onNext,
}: {
  initial: string
  /** null 이면 알아서 */
  initialType: ProjectTypeKey | null
  /** 이미 있는 프로젝트들. 목록을 받지 못했으면 빈 목록(미리 막지 않고 묶을 때 서버의 답에 맡긴다) */
  taken: readonly { id: string; name: string }[]
  onNext: (name: string, type: ProjectTypeKey | null) => void
}) {
  const [text, setText] = useState(initial)
  const [type, setType] = useState(initialType)
  const [choosing, setChoosing] = useState(initialType !== null)
  const name = text.trim()
  const opened = useRef(false)
  const clash = name === '' ? undefined : taken.find((one) => one.name === name)

  return (
    <form
      className="space-y-3"
      data-testid="starter-name"
      onSubmit={(event) => {
        event.preventDefault()
        if (name === '' || clash !== undefined) return
        onNext(name, type)
      }}
    >
      <h2 className="text-base font-semibold">{STARTER.name.title}</h2>
      <p className="text-sm">{STARTER.name.effect}</p>
      <input
        autoFocus
        aria-label={STARTER.name.label}
        value={text}
        maxLength={STARTER_NAME_MAX}
        onChange={(event) => setText(event.target.value)}
        className="h-9 w-full max-w-md rounded-md border bg-background px-3 text-sm"
      />
      <Note>{STARTER.name.limit}</Note>
      {clash !== undefined && (
        <p role="alert" className="text-sm text-destructive" data-testid="starter-name-clash">
          {STARTER.name.clash(name)}{' '}
          <TextLink to={projectPath(clash.id)}>{STARTER.name.openTaken}</TextLink>
        </p>
      )}
      {choosing ? (
        <div className="space-y-1">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            {STARTER.name.type}
            <select
              // [바꾸기]를 눌러 폈을 때만 초점을 받는다. 다시 들어왔을 때는 이름 칸이 받는다.
              ref={(element) => {
                if (opened.current) element?.focus()
                opened.current = false
              }}
              className="h-8 rounded-md border bg-background px-2 text-sm"
              value={type ?? ''}
              onChange={(event) => setType(event.target.value === 'dev' || event.target.value === 'basic' ? event.target.value : null)}
            >
              <option value="">{STARTER.name.typeAuto}</option>
              <option value="dev">{PROJECT_TYPES.dev.label}</option>
              <option value="basic">{PROJECT_TYPES.basic.label}</option>
            </select>
          </label>
          <Note>{STARTER.name.typeNote}</Note>
        </div>
      ) : (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground" data-testid="starter-type">
          <span>{STARTER.name.typeLine}</span>
          <Button
            type="button"
            variant="link"
            size="sm"
            className={cn('h-auto min-h-6 p-0', LINK_TONE)}
            aria-label={STARTER.name.typeChangeLabel}
            onClick={() => {
              opened.current = true
              setChoosing(true)
            }}
          >
            {STARTER.name.typeChange}
          </Button>
        </p>
      )}
      <div>
        <Button type="submit" disabled={name === '' || clash !== undefined}>
          {STARTER.name.next}
        </Button>
      </div>
    </form>
  )
}
