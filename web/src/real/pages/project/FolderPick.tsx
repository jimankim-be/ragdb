import { useId, useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useDirs } from '../../api/survey'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note } from '../../parts'
import { FOLDER } from '../../project/folder-text'
import { DIR_MARK_LABEL } from '../survey/text'
import { SoftButton } from './SoftButton'

const T = FOLDER.pick

/** 권하는 자리와 같은 꼴로. 드라이브로 시작하는 길만 구분자를 바꾼다 */
const slashed = (path: string) => (/^[A-Za-z]:/.test(path) ? path.replace(/\\/g, '/') : path)

/** 받을 폴더 고르기. 한 층씩 내려가고, 새 폴더는 이름만 적는다(만드는 것은 받을 때). 쓸 수 있는 자리인지는 살펴보기가 답한다 */
export function FolderPick({ onPick }: { onPick: (dir: string) => void }) {
  const [path, setPath] = useState<string | null>(null)
  const [name, setName] = useState('')
  const nameId = useId()
  const crumbs = useRef<HTMLElement>(null)
  const dirs = useDirs(path, true)
  const data = dirs.data
  // 다른 층을 불러오는 동안에는 앞의 층이 보인다. 그동안 앞의 폴더가 골라지지 않게 막는다.
  const moving = dirs.isFetching && (data?.path ?? null) !== path
  const here = data?.path == null ? null : slashed(data.path)
  const child = name.trim()
  const badName = /[\\/:]/.test(child)
  const target = here === null || child === '' || badName ? here : `${here.replace(/[\\/]+$/, '')}/${child}`

  // 누른 폴더는 목록에서 사라지므로 초점을 지금 위치로 옮긴다.
  const go = (next: string | null) => {
    setPath(next)
    crumbs.current?.focus()
  }

  return (
    <div role="group" aria-label={T.label} className="space-y-3" data-testid="folder-pick">
      {data !== undefined && (
        <nav ref={crumbs} tabIndex={-1} aria-label={T.crumbs} className="flex flex-wrap items-center gap-1 text-sm outline-none">
          {data.crumbs.map((crumb, index) => (
            <span key={`${index}-${crumb.label}`} className="flex items-center gap-1">
              {index > 0 && <span aria-hidden="true">›</span>}
              <button type="button" className={cn('rounded px-1 font-medium break-all underline-offset-4 hover:underline', LINK_TONE)} onClick={() => go(crumb.path)}>
                {crumb.label}
              </button>
            </span>
          ))}
        </nav>
      )}

      {dirs.isError ? (
        <div className="space-y-2">
          <ErrorNote error={dirs.error} />
          <Button type="button" variant="outline" size="sm" onClick={() => (path === null ? void dirs.refetch() : setPath(null))}>
            {path === null ? T.retry : T.toRoot}
          </Button>
        </div>
      ) : data === undefined ? (
        <Loading />
      ) : data.dirs.length === 0 ? (
        <Note>{T.empty}</Note>
      ) : (
        <ul className={cn('max-h-64 overflow-y-auto rounded-md border bg-card text-sm', moving && 'opacity-60')}>
          {data.dirs.map((dir) => (
            <li key={dir.path} className="border-b last:border-b-0">
              <button
                type="button"
                disabled={!dir.enterable}
                onClick={() => go(dir.path)}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent"
              >
                <span className="break-all">{dir.name}</span>
                {dir.marks.length > 0 && <span className="shrink-0 text-xs text-muted-foreground">{dir.marks.map((mark) => DIR_MARK_LABEL[mark]).join(' · ')}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {data?.truncated === true && <Note>{T.cut}</Note>}

      {data !== undefined && !dirs.isError && (
        here === null ? (
          <Note>{T.root}</Note>
        ) : (
          <div className="space-y-2">
            <div className="max-w-sm space-y-1">
              <label htmlFor={nameId} className="text-sm font-medium">
                {T.name}
              </label>
              <Input
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={badName || undefined}
                aria-describedby={badName ? `${nameId}-bad` : undefined}
              />
              {badName && (
                <p id={`${nameId}-bad`} role="alert" className="text-xs text-destructive">
                  {T.badName}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <SoftButton type="button" size="sm" blocked={moving || badName} onClick={() => target !== null && onPick(target)}>
                {T.use}
              </SoftButton>
              <code className="min-w-0 text-xs break-all" data-testid="folder-pick-target">
                {target}
              </code>
            </div>
          </div>
        )
      )}
    </div>
  )
}
