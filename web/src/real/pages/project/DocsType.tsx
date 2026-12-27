import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DOC_KIND_NAME_MAX, PROJECT_TYPES, useProjectSpaceChange, type DocsSpace, type ProjectTypeKey } from '../../api/project-docs'
import { statusOf } from '../../api/errors'
import { ErrorNote, Note } from '../../parts'
import { DOCS } from '../../project/docs-text'
import { SoftButton } from './SoftButton'

const T = DOCS.type

/**
 * 형식 보기 — 형식 고르기, 갈래 이름 고치기, 필요 없음, 확실한 것도 묻기.
 * 보내는 동안 칸을 disabled 로 막지 않는다. 누른 칸에서 초점이 사라지기 때문이다. 그 동안 누른 것은 듣지 않는다.
 */
export function DocsType({ projectId, space, onClose }: { projectId: string; space: DocsSpace; onClose: () => void }) {
  const change = useProjectSpaceChange(projectId)
  const title = useRef<HTMLHeadingElement>(null)
  // 여는 단추와 떨어진 자리에 펼쳐지므로 초점을 옮긴다.
  useEffect(() => title.current?.focus(), [])

  return (
    <section className="space-y-4 border-b pb-5 text-sm" data-testid="docs-type">
      <div className="flex items-center justify-between gap-3">
        <h2 ref={title} tabIndex={-1} className="font-semibold outline-none">
          {T.title}
        </h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {T.close}
        </Button>
      </div>

      <fieldset className="space-y-1.5" aria-busy={change.isPending}>
        <legend className="sr-only">{T.pick}</legend>
        {(Object.keys(PROJECT_TYPES) as ProjectTypeKey[]).map((type) => (
          <label key={type} className="flex items-baseline gap-2">
            <input type="radio" name="project-type" checked={space.type === type} onChange={() => !change.isPending && change.mutate({ type })} />
            <span>
              {PROJECT_TYPES[type].label} <span className="text-muted-foreground">— {PROJECT_TYPES[type].kinds.map((kind) => kind.label).join(' · ')}</span>
            </span>
          </label>
        ))}
        <Note>{T.changeNote}</Note>
      </fieldset>

      <div className="space-y-1.5">
        <h3 className="font-medium">{T.names}</h3>
        <ul className="space-y-1.5">
          {space.kinds.map((kind) => (
            <KindName key={`${space.type}-${kind.key}`} projectId={projectId} kind={kind} />
          ))}
        </ul>
        <Note>
          {T.namesNote}
          {space.kinds.some((kind) => kind.required) && ` ${T.notNeededNote}`}
        </Note>
      </div>

      <div>
        <label className="flex items-center gap-2">
          <input type="checkbox" role="switch" checked={space.askAll} aria-disabled={change.isPending || undefined} onChange={(event) => !change.isPending && change.mutate({ askAll: event.target.checked })} />
          {T.askAll}
        </label>
        <Note>{T.askAllNote}</Note>
      </div>
      {change.isError && <ErrorNote error={change.error} />}
    </section>
  )
}

function KindName({ projectId, kind }: { projectId: string; kind: DocsSpace['kinds'][number] }) {
  const change = useProjectSpaceChange(projectId)
  const [text, setText] = useState(kind.label)
  // 이름이 저장되면 칸을 그 값으로 채운다. 그 사이 더 친 글은 남긴다.
  const [saved, setSaved] = useState(kind.label)
  if (saved !== kind.label) {
    setSaved(kind.label)
    if (text === saved || text.trim() === '') setText(kind.label)
  }
  const name = text.trim()
  const next = name === '' || name === kind.original ? null : name
  const same = (next ?? kind.original) === kind.label
  return (
    <li className="space-y-1" data-testid="docs-kind-name" data-kind={kind.key}>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!same && !change.isPending) change.mutate({ names: { [kind.key]: next } })
        }}
      >
        <input
          aria-label={T.nameLabel(kind.original)}
          placeholder={kind.original}
          value={text}
          maxLength={DOC_KIND_NAME_MAX}
          onChange={(event) => {
            setText(event.target.value)
            if (change.isError) change.reset()
          }}
          className="h-8 w-48 rounded-md border bg-background px-2"
        />
        <SoftButton type="submit" variant="outline" size="sm" aria-label={T.saveLabel(kind.original)} blocked={same || change.isPending}>
          {T.save}
        </SoftButton>
        {kind.required && (
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              aria-label={T.notNeededLabel(kind.label)}
              checked={kind.notNeeded}
              aria-disabled={change.isPending || undefined}
              onChange={(event) => !change.isPending && change.mutate({ notNeeded: { [kind.key]: event.target.checked } })}
            />
            {T.notNeeded}
          </label>
        )}
      </form>
      {change.isError &&
        // 이름을 보냈다가 400 이면 다른 갈래와 겹친 것이다(길이와 빈 이름은 칸이 막는다).
        (statusOf(change.error) === 400 && change.variables.names !== undefined ? (
          <p role="alert" className="text-destructive">
            {T.nameTaken}
          </p>
        ) : (
          <ErrorNote error={change.error} />
        ))}
    </li>
  )
}
