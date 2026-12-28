import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/lib/format'
import { PROJECT_TYPES, projectDocsKeys, useDocsSync, useProjectDocs, useProjectSpaceChange, type DocsListKind, type DocsResponse } from '../../api/project-docs'
import type { ProjectDetail } from '../../api/projects'
import { LINK_TONE } from '../../lib/tone'
import { ErrorNote, Loading, Note, TextLink } from '../../parts'
import { DOCS } from '../../project/docs-text'
import { projectPath } from '../../screens'
import { DocsAuto } from './DocsAuto'
import { DocsGroups } from './DocsGroups'
import { DocsError, SELECT } from './DocsParts'
import { DocsTable } from './DocsTable'
import { DocsType } from './DocsType'
import { OPEN_ADD } from './go'
import { LatestContext, useLatestValue } from './latest'
import { SoftButton } from './SoftButton'

const T = DOCS
const KIND_PARAM = 'kind'
const VIEW_PARAM = 'view'
const VIEW_AUTO = 'auto'

/** 지금 형식에 있는 갈래만 받는다. 모르는 값이면 모든 문서다 */
function readKind(param: string | null, docs: DocsResponse | undefined): DocsListKind {
  if (param === 'none' || param === 'other') return param
  const keys = docs?.space.kinds.map((one) => one.key) ?? Object.values(PROJECT_TYPES).flatMap((type) => type.kinds.map((one) => one.key))
  return keys.find((key) => key === param) ?? 'all'
}

/**
 * 문서 탭 — 왼쪽은 갈래와 수, 오른쪽은 갈래를 고를 묶음과 문서 표. 고른 갈래(?kind=)와 한 일 보기(?view=auto)는 주소에 남는다.
 * 왼쪽과 문서 표는 따로 묻고 따로 실패한다. 프로젝트에서 빼는 일은 「자료」 탭이 한다.
 */
export function DocsTab({ detail, viewing }: { detail: ProjectDetail; viewing: boolean }) {
  const projectId = detail.project.id
  const docs = useProjectDocs(projectId)
  const latest = useLatestValue()
  const [params] = useSearchParams()
  const [typeOpen, setTypeOpen] = useState(false)
  const typeButton = useRef<HTMLButtonElement>(null)

  // 읽는 동안 수가 달라지거나 고친 날을 받는 동안에는 문서 줄도 함께 다시 받는다(다시 묻는 것은 수뿐이다).
  const client = useQueryClient()
  const reading = docs.data?.reading
  const dating = docs.data?.dating ?? false
  const at = docs.dataUpdatedAt
  const before = useRef({ reading, dating, at })
  useEffect(() => {
    const last = before.current
    // 고친 날을 다 받은 뒤에도 한 번 더 받아야 마지막 것이 보인다.
    if (last.reading !== undefined && reading !== undefined && (last.reading !== reading || (last.at !== at && (last.dating || dating)))) {
      const all = projectDocsKeys.all(projectId)
      // 가까운 문서로 짐작한 것은 읽을 것이 달라졌을 때만 다시 묻는다(고친 날과 상관없고 느리다).
      const skip = last.reading === reading ? ['summary', 'near'] : ['summary']
      void client.invalidateQueries({ queryKey: all, predicate: (query) => !skip.includes(String(query.queryKey[all.length])) })
    }
    before.current = { reading, dating, at }
  }, [client, projectId, reading, dating, at])

  if (docs.isPending) return <Loading />
  if (docs.data === null) return <p className="text-sm">{T.oldServer}</p>
  const { data } = docs
  const auto = params.get(VIEW_PARAM) === VIEW_AUTO
  const kind = readKind(params.get(KIND_PARAM), data)

  if (data !== undefined && data.total === 0 && data.reading === 0 && !auto) {
    return (
      <p className="flex flex-wrap gap-x-3 text-sm" data-testid="docs-empty">
        {T.empty}
        <TextLink to={projectPath(projectId, 'items') + OPEN_ADD.folder} className={LINK_TONE}>
          {T.addFolder}
        </TextLink>
      </p>
    )
  }

  return (
    <LatestContext value={latest}>
      <div className="grid gap-5 xl:grid-cols-[210px_minmax(0,1fr)] xl:gap-7" data-testid="project-tab-docs" data-docs-tab="">
        <div className="space-y-3">
          {data === undefined ? (
            <DocsError error={docs.error} onRetry={() => void docs.refetch()} />
          ) : (
            <Side projectId={projectId} docs={data} kind={auto ? null : kind} typeOpen={typeOpen} typeButton={typeButton} onType={() => setTypeOpen((now) => !now)} />
          )}
        </div>
        <div className="min-w-0 space-y-6">
          {typeOpen && data !== undefined && (
            <DocsType
              projectId={projectId}
              space={data.space}
              onClose={() => {
                setTypeOpen(false)
                typeButton.current?.focus()
              }}
            />
          )}
          {data !== undefined && data.reading > 0 && <Reading projectId={projectId} docs={data} />}
          {auto ? (
            <DocsAuto detail={detail} viewing={viewing} space={data?.space} back={docsPath(projectId, 'all')} />
          ) : (
            <>
              {data !== undefined && <DocsGroups projectId={projectId} docs={data} kind={kind} />}
              <DocsTable key={kind} detail={detail} viewing={viewing} space={data?.space} kind={kind} reading={data !== undefined && data.reading > 0} allPath={docsPath(projectId, 'all')} />
            </>
          )}
        </div>
      </div>
    </LatestContext>
  )
}

function docsPath(projectId: string, kind: DocsListKind): string {
  return projectPath(projectId, 'docs') + (kind === 'all' ? '' : `?${KIND_PARAM}=${kind}`)
}

/** 갈래와 수, 형식. kind 가 null 이면(한 일 보기) 고른 줄이 없다 */
function Side({
  projectId,
  docs,
  kind,
  typeOpen,
  typeButton,
  onType,
}: {
  projectId: string
  docs: DocsResponse
  kind: DocsListKind | null
  typeOpen: boolean
  typeButton: React.RefObject<HTMLButtonElement | null>
  onType: () => void
}) {
  const navigate = useNavigate()
  const change = useProjectSpaceChange(projectId)
  const { space, auto } = docs
  const rows: { key: DocsListKind; text: string; count: number }[] = [
    { key: 'all', text: T.all, count: docs.total },
    ...space.kinds.map((one) => ({ key: one.key, text: one.label, count: docs.kinds.find((row) => row.key === one.key)?.count ?? 0 })),
    { key: 'none', text: T.none, count: docs.none },
    { key: 'other', text: T.other, count: docs.other },
  ]
  return (
    <>
      <nav aria-label={T.nav} className="hidden overflow-hidden rounded-xl border bg-card p-1.5 xl:block" data-testid="docs-nav">
        <ul className="text-sm">
          {rows.map((row) => (
            <li key={row.key}>
              <Link
                to={docsPath(projectId, row.key)}
                aria-current={row.key === kind ? 'page' : undefined}
                className={cn('flex justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-muted/50', row.key === kind && 'bg-accent font-bold text-link hover:bg-accent')}
              >
                <span className="min-w-0 break-words">{row.text}</span>
                <span className="font-normal text-muted-foreground tabular-nums">{formatCount(row.count)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <select
        aria-label={T.nav}
        className={cn(SELECT, 'h-8 xl:hidden')}
        value={kind ?? ''}
        onChange={(event) => void navigate(docsPath(projectId, event.target.value as DocsListKind))}
        data-testid="docs-nav-narrow"
      >
        {kind === null && <option value="">{T.toAuto}</option>}
        {rows.map((row) => (
          <option key={row.key} value={row.key}>
            {row.text} {formatCount(row.count)}
          </option>
        ))}
      </select>

      <div className="space-y-1.5 text-sm" data-testid="docs-type-line">
        <p>
          {T.type.line(PROJECT_TYPES[space.type].label)} ·{' '}
          <Button ref={typeButton} type="button" variant="link" className={cn('h-auto min-h-6 p-0 text-sm', LINK_TONE)} aria-expanded={typeOpen} onClick={onType}>
            {T.type.open}
          </Button>
        </p>
        <Note>{T.type.note}</Note>
        {space.suggestDev && (
          <p className="flex flex-wrap items-center gap-2" data-testid="docs-suggest-dev">
            {T.type.suggest}
            {/* 바꾸면 이 줄이 사라지므로 곁의 [형식 보기]로 초점을 옮긴다 */}
            <SoftButton type="button" variant="outline" size="sm" blocked={change.isPending} onClick={() => change.mutate({ type: 'dev' }, { onSuccess: () => typeButton.current?.focus() })}>
              {T.type.suggestGo}
            </SoftButton>
          </p>
        )}
        {change.isError && <ErrorNote error={change.error} />}
        {auto.count + auto.undone > 0 && kind !== null && (
          <p data-testid="docs-auto-line">
            {T.autoLine(formatCount(auto.count))} ·{' '}
            <TextLink to={`${projectPath(projectId, 'docs')}?${VIEW_PARAM}=${VIEW_AUTO}`} className={LINK_TONE}>
              {T.toAuto}
            </TextLink>
          </p>
        )}
      </div>
    </>
  )
}

/** 읽는 중과 멈춤. 읽는 동안의 다시 묻기는 useProjectDocs 가 한다 */
function Reading({ projectId, docs }: { projectId: string; docs: DocsResponse }) {
  const sync = useDocsSync(projectId)
  const left = formatCount(docs.reading)
  const line = useRef<HTMLParagraphElement>(null)
  return (
    <div className="space-y-2 text-sm" data-testid="docs-reading">
      <div className="flex flex-wrap items-center gap-3">
        <p ref={line} tabIndex={-1} role="status" className="outline-none">
          {docs.stalled ? T.stalled(left) : T.reading(left)}
        </p>
        {docs.stalled && (
          <SoftButton type="button" variant="outline" size="sm" blocked={sync.isPending} onClick={() => sync.mutate(undefined, { onSuccess: () => line.current?.focus() })}>
            {T.resume}
          </SoftButton>
        )}
      </div>
      {sync.isError && <ErrorNote error={sync.error} />}
    </div>
  )
}
