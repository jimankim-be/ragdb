import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getActiveProject, inProject, useProjects, type ProjectRow } from '../api/classify'
import { fetchLibraryItems, type FacetLine } from '../api/library'
import { fetchScattered, fetchScatteredItems, scatterQuery } from '../api/projects'
import { fetchRepos, type RepoRow } from '../api/repos'
import { clearDraft, forgetDone, useStarter, type StarterDraft } from './memory'

/**
 * 틀 '프로젝트 만들기'만 쓰는 조회.
 *
 * 고를 때는 위쪽 띠에서 무엇을 보고 있든 **기본 프로젝트 범위**로 묻는다(inProject(null, …)).
 * 범위가 다른 값이므로 다른 화면과 함께 쓰는 열쇠(['real','repos'] 따위)에 담지 않고 틀 전용 열쇠에만 담는다.
 */
export const starterKeys = {
  all: ['real', 'starter'] as const,
  repos: ['real', 'starter', 'repos'] as const,
  repoCounts: ['real', 'starter', 'counts', 'repo'] as const,
  sourceCounts: ['real', 'starter', 'counts', 'source'] as const,
  project: (projectId: string) => ['real', 'starter', 'project', projectId] as const,
  /** frame 은 찾기의 조회 글(뼈대의 id 와, 만들기 전이면 이름) */
  scatter: (frame: string) => ['real', 'starter', 'scatter', frame] as const,
  /** stamp 는 그 묶음을 보여 준 찾기의 답이 온 때 — 다시 찾으면 낱개 줄도 새로 받는다 */
  scatterItems: (frame: string, bundle: string, stamp: number) => ['real', 'starter', 'scatter-items', frame, bundle, stamp] as const,
}

/** 묶으면서 받기를 시작하지 못한 저장소와 까닭. 묶기가 끝 화면에 넘기는 자리이고, 요청을 보내지 않는다 */
export const takeSkippedKey = (projectId: string) => ['real', 'starter', 'take-skipped', projectId] as const

/** 초안의 뼈대를 찾기의 조회 글로. 만든 뒤에는 이름 대신 프로젝트 id 를 싣는다 */
export function scatterFrameOf(draft: Pick<StarterDraft, 'repoIds' | 'sourceIds' | 'projectId' | 'name'>): string {
  return scatterQuery({ repoIds: draft.repoIds, sourceIds: draft.sourceIds, projectId: draft.projectId, name: draft.name })
}

/**
 * 걸음 3의 찾기 — **읽기만 하는 GET 하나**다. 걸음에 들어올 때 한 번, 그리고 「다시 찾기」를 누를 때만 묻는다
 * (보고 있는 동안 묶음이 저절로 바뀌지 않게 창을 다시 봐도, 시간이 지나도 다시 묻지 않는다).
 */
export function useScattered(frame: string, enabled = true) {
  return useQuery({
    queryKey: starterKeys.scatter(frame),
    queryFn: () => fetchScattered(frame),
    enabled: enabled && frame !== '',
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

/** 묶음 하나를 열었을 때의 자료 줄. 읽기만 하는 GET 하나 */
export function useScatteredItems(frame: string, bundle: string, stamp: number, enabled: boolean) {
  return useQuery({
    queryKey: starterKeys.scatterItems(frame, bundle, stamp),
    queryFn: () => fetchScatteredItems(frame, bundle),
    enabled: enabled && frame !== '',
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

/** 기본 프로젝트의 자료 전체: all 은 받은 자료 수, facets.repo 는 저장소별 수 */
export function useBaseCounts() {
  return useQuery({ queryKey: starterKeys.repoCounts, queryFn: () => inProject(null, () => fetchLibraryItems({ pageSize: 1 })) })
}

export interface FrameRepo {
  repo: RepoRow
  /** 이 저장소의 자료 수(잇는 것과 같은 조회에서 센 값). 세지 못했으면 null */
  count: number | null
}

export interface FrameSource {
  id: string
  name: string
  /** 이 수집 경로의 저장소 밖 자료 수 */
  count: number
}

function byRecentCommit(a: RepoRow, b: RepoRow): number {
  // 마지막 커밋이 새것부터(없으면 뒤), 같으면 이름.
  if (a.lastCommitAt !== b.lastCommitAt) {
    if (a.lastCommitAt === null) return 1
    if (b.lastCommitAt === null) return -1
    return a.lastCommitAt < b.lastCommitAt ? 1 : -1
  }
  return a.name.localeCompare(b.name, 'ko') || (a.id < b.id ? -1 : 1)
}

/**
 * 뼈대 걸음의 줄: 받은 저장소(와 저장소별 자료 수), 수집 경로의 저장소 밖 자료.
 * 수는 /v1/repos 의 fileCount 가 아니라 잇는 것과 같은 조회(library/items)의 면에서 읽는다.
 */
export function useFrame() {
  const repos = useQuery({ queryKey: starterKeys.repos, queryFn: () => inProject(null, fetchRepos) })
  const repoCounts = useBaseCounts()
  const sourceCounts = useQuery({
    queryKey: starterKeys.sourceCounts,
    queryFn: () => inProject(null, () => fetchLibraryItems({ repoId: 'none', pageSize: 1 })),
  })

  const countOf = new Map<string, number>((repoCounts.data?.facets.repo ?? []).map((line: FacetLine) => [line.key, line.count]))
  // 한 번 받은 값이 있으면 다시 받기가 실패해도 그 값으로 줄을 만든다(묶다 만 화면이 조회 실패로 사라지지 않게).
  const repoRows: FrameRepo[] | null = repos.data !== undefined
    ? [...repos.data.repos].sort(byRecentCommit).map((repo) => ({ repo, count: repoCounts.data !== undefined ? (countOf.get(repo.id) ?? 0) : null }))
    : null
  const sourceRows: FrameSource[] | null = sourceCounts.data !== undefined
    ? sourceCounts.data.facets.source.filter((line) => line.count > 0).map((line) => ({ id: line.key, name: line.label, count: line.count }))
    : null

  return { repos, repoCounts, sourceCounts, repoRows, sourceRows }
}

/** '문서'로 세는 갈래. 표와 발표 자료도 문서다(프로젝트 화면 · 안내문과 같은 셈) */
const DOCUMENT_GROUPS = ['document', 'sheet', 'slides']

/** 끝 화면의 수: 그 프로젝트 범위에서 센 저장소 수와 문서 수 */
export function useProjectCounts(projectId: string, enabled = true) {
  return useQuery({
    queryKey: starterKeys.project(projectId),
    enabled,
    queryFn: async () => {
      const data = await inProject(projectId, () => fetchLibraryItems({ pageSize: 1 }))
      return {
        repos: data.facets.repo.filter((line) => line.key !== 'none' && line.count > 0).length,
        documents: data.facets.group.filter((line) => DOCUMENT_GROUPS.includes(line.key)).reduce((sum, line) => sum + line.count, 0),
      }
    },
  })
}

/** 프로젝트 목록에서 읽은 이름들. 목록을 받지 못했으면 모두 null */
export function useProjectNames(projectId: string | null): {
  list: ProjectRow[] | null
  project: ProjectRow | null
  /** 위쪽 띠에서 보고 있는 프로젝트(고른 것이 없으면 기본 프로젝트) */
  viewing: ProjectRow | null
  base: ProjectRow | null
} {
  const projects = useProjects()
  const list = projects.data?.projects ?? null
  const base = list?.find((row) => row.isDefault) ?? null
  const active = getActiveProject()
  return {
    list,
    project: projectId === null ? null : (list?.find((row) => row.id === projectId) ?? null),
    viewing: active === null ? base : (list?.find((row) => row.id === active) ?? null),
    base,
  }
}

/**
 * 기억의 프로젝트가 서버 목록에 없으면(데이터 폴더가 바뀜) 그 초안 · 끝낸 줄을 지운다. 지웠으면 true.
 * 화면을 연 뒤 받은 목록으로 한 번만 본다 — 묶는 도중(방금 만든 프로젝트가 낡은 목록에 아직 없을 때)에는 보지 않는다.
 */
export function useForgetGoneProjects(): boolean {
  const projects = useProjects()
  const memory = useStarter()
  // undefined: 아직 보지 않음 · null: 봤고 지울 것이 없음
  const [gone, setGone] = useState<{ draft: boolean; done: string[] } | null | undefined>(undefined)
  const list = projects.data?.projects
  if (gone === undefined && projects.isSuccess && !projects.isFetching && list !== undefined) {
    const known = new Set(list.map((row) => row.id))
    const updatedAt = projects.dataUpdatedAt
    // 목록을 받은 뒤에 적힌 기억은 건드리지 않는다(그 목록에 아직 없을 수 있다).
    const draft = memory.draft
    const draftGone = draft !== null && draft.projectId !== null && draft.at <= updatedAt && !known.has(draft.projectId)
    const done = memory.done.filter((row) => row.at <= updatedAt && !known.has(row.projectId)).map((row) => row.projectId)
    setGone(draftGone || done.length > 0 ? { draft: draftGone, done } : null)
  }
  useEffect(() => {
    if (gone === undefined || gone === null) return
    if (gone.draft) clearDraft()
    for (const projectId of gone.done) forgetDone(projectId)
  }, [gone])
  return gone !== undefined && gone !== null
}

/** 고른 줄 하나(화면에 보이는 이름과 수가 붙은 것) */
export interface PickedRow {
  kind: 'repo' | 'source'
  id: string
  name: string
  /** 고를 때 센 수. 세지 못했으면 null */
  count: number | null
}

/** 고른 id 를 화면에 보인 차례(저장소 먼저)의 줄로 바꾼다. 목록에 없는 id 는 빠진다 */
export function pickedRows(
  pick: { repoIds: readonly string[]; sourceIds: readonly string[] },
  repoRows: readonly FrameRepo[],
  sourceRows: readonly FrameSource[],
): PickedRow[] {
  return [
    ...repoRows
      .filter((row) => pick.repoIds.includes(row.repo.id))
      .map((row): PickedRow => ({ kind: 'repo', id: row.repo.id, name: row.repo.label ?? row.repo.name, count: row.count })),
    ...sourceRows
      .filter((row) => pick.sourceIds.includes(row.id))
      .map((row): PickedRow => ({ kind: 'source', id: row.id, name: row.name, count: row.count })),
  ]
}

/** 고른 줄의 자료 수의 합. 하나라도 세지 못했으면 null */
export function totalOf(rows: readonly PickedRow[]): number | null {
  let sum = 0
  for (const row of rows) {
    if (row.count === null) return null
    sum += row.count
  }
  return sum
}
