import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { getActiveProject, setActiveProject, storedProjectId, useCreateProject, useProjects, useSwitchProject } from '../api/classify'

const NEW_PROJECT = '__new__'

/**
 * 위쪽 띠의 프로젝트 고르기. 고르면 모든 화면이 그 프로젝트에 이어진 자료만 보인다.
 * 자료는 작업 공간에 한 번만 있고, 프로젝트는 그것을 가리키기만 한다. 새로 넣는 자료는 고른 프로젝트에 이어진다.
 */
export function ProjectPicker() {
  const client = useQueryClient()
  const projects = useProjects()
  const create = useCreateProject()
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')

  // 고른 프로젝트가 바뀌면 모든 조회가 달라진다(시작하기의 끝 화면도 같은 것을 쓴다).
  const switchTo = useSwitchProject()

  // 저장해 둔 프로젝트가 서버에 있을 때만 요청에 싣는다(데이터 폴더가 바뀌었으면 기본 프로젝트로 돌아간다).
  const list = projects.data?.projects
  useEffect(() => {
    if (list === undefined || getActiveProject() !== null) return
    const stored = storedProjectId()
    if (stored === null) return
    const found = list.find((row) => row.id === stored)
    if (found === undefined || found.isDefault) setActiveProject(null)
    else {
      setActiveProject(stored)
      void client.invalidateQueries()
    }
  }, [list, client])

  if (list === undefined) return null
  const current = getActiveProject() ?? list.find((row) => row.isDefault)?.id ?? ''

  if (naming) {
    return (
      <form
        className="flex shrink-0 items-center gap-1"
        data-testid="project-new"
        onSubmit={(event) => {
          event.preventDefault()
          const text = name.trim()
          if (text === '') return
          create.mutate(
            { name: text },
            {
              onSuccess: (made) => {
                setNaming(false)
                setName('')
                switchTo(made.id)
              },
            },
          )
        }}
      >
        <input
          autoFocus
          aria-label="새 프로젝트 이름"
          placeholder="새 프로젝트 이름"
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          className="h-8 w-40 rounded-md border bg-background px-2 text-sm"
        />
        <button type="submit" className="rounded-md border px-2 py-1 text-sm hover:bg-muted disabled:opacity-50" disabled={create.isPending || name.trim() === ''}>
          만들기
        </button>
        <button type="button" className="rounded-md px-2 py-1 text-sm hover:bg-muted" onClick={() => setNaming(false)}>
          그만두기
        </button>
        {create.isError && (
          <span role="alert" className="text-xs text-destructive">
            만들지 못했습니다
          </span>
        )}
      </form>
    )
  }

  return (
    <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" data-testid="project-picker">
      프로젝트
      <select
        aria-label="프로젝트 고르기"
        value={current}
        onChange={(event) => {
          const value = event.target.value
          if (value === NEW_PROJECT) setNaming(true)
          else switchTo(list.find((row) => row.id === value)?.isDefault === true ? null : value)
        }}
        className="h-8 max-w-48 rounded-md border bg-background px-2 text-sm text-foreground"
      >
        {list.map((row) => (
          <option key={row.id} value={row.id}>
            {row.name} ({row.items})
          </option>
        ))}
        <option value={NEW_PROJECT}>새 프로젝트 만들기…</option>
      </select>
    </label>
  )
}
