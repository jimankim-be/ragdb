import { http, HttpResponse, type RequestHandler } from 'msw'
import type { FolderLeft, ProjectFolderBody, ProjectFolderCheck, ProjectFolderPlan, ProjectFolderResult } from '../../api/project-folder'
import { apiAt, fail } from '../../test/render'
import { OTHER_PROJECT } from '../../test/starter-fixtures'

/** 폴더로 받기 시험의 가짜 서버. 값은 모두 지어낸 것이다(도서관 대출 업무) */

export const WORK = 'D:/work'
export const BESIDE = 'D:/work-guide'
export const LAST = 'D:/loan-guide'
export const MAIL = 'itm_mail01'
export const TALK = 'itm_talk01'

const left: FolderLeft = { noText: 4, unread: 0, failed: 0, large: 0, secret: 0, over: 0, unpicked: 2, boilerplate: 0 }

export function folderPlan(over: Partial<ProjectFolderPlan> = {}): ProjectFolderPlan {
  return {
    projectId: OTHER_PROJECT,
    docs: 34,
    repos: 3,
    held: 3,
    choose: [
      { itemId: MAIL, name: '연체 문의 첨부.docx', path: '받은 메일/연체 문의 첨부.docx', why: 'mail' },
      { itemId: TALK, name: '대출 규정 회의록.md', path: 'docs/대출 규정 회의록.md', why: 'talk' },
    ],
    chooseTotal: 2,
    places: [{ dir: WORK, why: 'parent', repos: 2 }],
    blocked: null,
    last: null,
    ...over,
  }
}

export function folderCheck(dir: string, over: Partial<ProjectFolderCheck> = {}): ProjectFolderCheck {
  return {
    dir,
    exists: true,
    again: false,
    map: 'new',
    docs: 34,
    left,
    kept: [],
    keptTotal: 0,
    removes: 0,
    repos: [
      { label: 'loan-api', at: 'loan-api' },
      { label: 'loan-web', at: 'loan-web' },
      { label: 'notice-sender', at: null },
    ],
    silenced: [],
    otherRepos: 0,
    ...over,
  }
}

export function folderResult(dir: string, over: Partial<ProjectFolderResult> = {}): ProjectFolderResult {
  return {
    dir,
    at: '2026-12-27T03:00:00.000Z',
    map: 'ours',
    written: 41,
    same: 0,
    removed: 0,
    docs: 34,
    links: { sure: 12, maybe: 5, unfinished: 0 },
    left,
    newlyHeld: 0,
    kept: [],
    keptTotal: 0,
    repos: folderCheck(dir).repos,
    silenced: [],
    outside: [],
    snippet: null,
    ...over,
  }
}

export interface FolderState {
  plan: ProjectFolderPlan
  /** refuse 를 주면 그 문장으로 409 */
  check: (body: ProjectFolderBody) => Partial<ProjectFolderCheck> & { refuse?: string }
  result: Partial<ProjectFolderResult> & { refuse?: string }
  /** 있으면 받기가 이것을 기다린다 */
  wait: Promise<void> | null
  /** 있으면 살펴보기가 이것을 기다린다 */
  checkWait: Promise<void> | null
  /** 받은 요청의 본문 */
  checks: ProjectFolderBody[]
  writes: ProjectFolderBody[]
  plans: number
}

export function folderState(over: Partial<FolderState> = {}): FolderState {
  return { plan: folderPlan(), check: () => ({}), result: {}, wait: null, checkWait: null, checks: [], writes: [], plans: 0, ...over }
}

export function folderHandlers(state: FolderState): RequestHandler[] {
  return [
    http.get(apiAt('/v1/projects/:id/folder'), () => {
      state.plans += 1
      return HttpResponse.json(state.plan)
    }),
    http.post(apiAt('/v1/projects/:id/folder/check'), async ({ request }) => {
      const body = (await request.json()) as ProjectFolderBody
      state.checks.push(body)
      await state.checkWait
      const answer = state.check(body)
      return answer.refuse !== undefined ? fail(409, answer.refuse) : HttpResponse.json(folderCheck(body.dir, answer))
    }),
    http.post(apiAt('/v1/projects/:id/folder'), async ({ request }) => {
      const body = (await request.json()) as ProjectFolderBody
      state.writes.push(body)
      await state.wait
      return state.result.refuse !== undefined ? fail(409, state.result.refuse) : HttpResponse.json(folderResult(body.dir, state.result))
    }),
  ]
}
