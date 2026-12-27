/**
 * /api/v1/projects/:id — 프로젝트 공간의 조회. 모두 읽기만 합니다.
 *
 *   GET /api/v1/projects/:id/overview   한눈에: 종류별 수와 '코드와 다를 수 있는 문서'
 *   GET /api/v1/projects/:id/repos      저장소: 이 프로젝트에 이어진 저장소마다 장부에서 뽑은 한 장
 *   GET /api/v1/projects/:id/contents   더하고 뺄 것: 받아 둔 저장소 · 폴더마다 이어진 수, 뺀 수, 이어지지 않은 수, 새 파일 수
 *   GET /api/v1/projects/:id/missing    한눈에의 '빠진 것' 한 줄이 센 것의 목록(?kind=apis|envs|repos)
 *   GET /api/v1/projects/:id/repos/:repoId/names  저장소 한 장의 API 주소 · 환경 변수와, 문서에 적혔는지
 *   GET /api/v1/projects/todo           홈: 할 일이 있는 프로젝트(많은 다섯). ':id' 보다 먼저 잡히는 고정 주소입니다
 *   GET /api/v1/projects/:id/connect    내 Claude 에 붙이기: 이 프로젝트만 내주는 설정 글과 안내문
 *
 * 범위는 요청의 X-Project 가 아니라 주소의 프로젝트입니다. 주소의 검사는 classify.ts 의 ProjectIdParam 을 씁니다.
 * 화면의 손 사본은 web/src/real/api/projects.ts 입니다.
 *
 * 화면의 사본에서 선택(optional)인 칸은 새 화면이 옛 서버와 붙을 수 있게 둔 것입니다.
 */
import { z } from 'zod'
import { McpSetupResponse } from './egress.ts'
import { OverviewDocs } from './project-docs.ts'

const count = z.number().int().nonnegative()
const isoTime = z.string()

const status = z.enum(['gone', 'absent'])
const confidence = z.enum(['high', 'medium', 'low'])

/**
 * '빠진 것' 한 줄의 갈래.
 *   apis      등록한 API 주소 가운데 어느 문서에도 없는 것 count 개
 *   apis-none 등록한 API 주소가 count 개 있는데, 이 프로젝트의 문서가 API 주소를 하나도 적지 않음(주소마다 세지 않습니다)
 *   repo      어느 문서도 말하지 않는 저장소 하나(repoId · name)
 *   envs      코드가 읽는 환경 변수 가운데 문서에 없는 것 count 개(문서가 환경 변수를 하나도 적지 않으면 줄을 내지 않습니다)
 */
export const PROJECT_MISSING_KINDS = ['apis', 'apis-none', 'repo', 'envs'] as const
export type ProjectMissingKind = (typeof PROJECT_MISSING_KINDS)[number]

/** pending: 견주기가 남아 단정하지 않음(rows 는 빈 목록) · no-code · no-docs: 견줄 한쪽이 없음 · ready */
export const PROJECT_MISSING_STATES = ['pending', 'no-code', 'no-docs', 'ready'] as const
export type ProjectMissingState = (typeof PROJECT_MISSING_STATES)[number]

export const ProjectConnectResponse = z.object({
  projectId: z.string(),
  /** 이름과 args 에 프로젝트가 든 설정 글 */
  mcp: McpSetupResponse,
  /** 이어진 자료 / 내주는 자료 / 내주지 않는 자료(비밀 의심 · 격리 · 뺀 것). held = total - given */
  scope: z.object({ total: count, given: count, held: count }),
  /** project_guide 도구가 주는 글과 글자까지 같습니다 */
  guide: z.string(),
})
export type ProjectConnectResponse = z.infer<typeof ProjectConnectResponse>

export const ProjectOverviewResponse = z.object({
  projectId: z.string(),
  /** docs + code + other = ProjectDetail.project.items */
  counts: z.object({ repos: count, docs: count, code: count, other: count }),
  /** counts 의 자료 가운데 원본에서 사라진 것 */
  vanished: count,
  /** counts 의 자료 가운데 원본에 있지만 글을 내주지 않는 것(비밀 의심 · 격리 · 뺀 것) */
  held: count,
  /** 원본에 있고 글을 내주는 것만 센 수. 안내문에 적히는 수와 같습니다. 세 수의 합 = counts 의 합 - vanished - held */
  given: z.object({ docs: count, code: count, other: count }),
  /** 이은 저장소 · 폴더에 새로 받았지만 이 프로젝트에 이어지지 않은 파일 수와, 그런 저장소 · 폴더 수 */
  fresh: z.object({ files: count, repos: count, folders: count }),
  drift: z.object({
    /** 아직 살피지 않은 것(코드 · 문서 · 견주기의 남은 걸음의 합. 문서 수가 아닙니다) */
    pending: count,
    /** 자르지 않은 수 */
    docs: count,
    findings: count,
    high: count,
    stale: count,
    /** 코드에서 확인하지 못했을 뿐인 이름의 수와, 그런 이름이 든 문서의 수(위의 수와 rows 에 들지 않습니다) */
    unsure: count,
    unsureDocs: count,
    /** 확신 높은 것이 많은 문서부터, 50개까지 */
    rows: z.array(
      z.object({
        itemId: z.string(),
        fileName: z.string(),
        path: z.string(),
        repoName: z.string().nullable(),
        open: count,
        high: count,
        /** 확신이 가장 높고 줄이 가장 앞인 것. '오래됐을 수 있음'만 있으면 null */
        first: z
          .object({
            name: z.string(),
            line: z.number().int().positive(),
            status,
            confidence,
            /** 그 줄이 든 절의 제목. 읽어 낸 글에서 그때 뽑습니다. 제목이 없거나 글을 내주지 않으면 null */
            section: z.string().nullable(),
          })
          .nullable(),
        /** 90일이 안 되거나 무시했으면 null */
        staleDays: count.nullable(),
      }),
    ),
    truncated: z.boolean(),
  }),
  /** 이 프로젝트의 코드나 문서를 마지막으로 견준 때. 견준 적이 없으면 null */
  checkedAt: isoTime.nullable(),
  /** 이어진 자료의 저장소 · 폴더를 마지막으로 받은 때. 없으면 null */
  receivedAt: isoTime.nullable(),
  /** 코드에는 있는데 문서에 없는 것 가운데 근거가 확실한 것. 기본 프로젝트는 서로 상관없는 자료가 함께 있어 세지 않습니다(null) */
  missing: z
    .object({
      state: z.enum(PROJECT_MISSING_STATES),
      /** 자르지 않은 줄 수 */
      total: count,
      /** apis · apis-none → repo → envs 차례로 20줄까지 */
      rows: z.array(
        z.object({
          kind: z.enum(PROJECT_MISSING_KINDS),
          count,
          /** 본보기 이름 하나('GET /loans/overdue' · 'LOAN_DB_URL' · 저장소의 label) */
          name: z.string(),
          /** kind 가 repo 일 때만 */
          repoId: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
  /** 이 프로젝트만 붙인 Claude 가 마지막으로 읽어 간 때(전송 기록). 전체를 붙여 읽은 것은 알 수 없어 들지 않습니다. 없으면 null */
  lastRead: z.object({ at: isoTime }).nullable(),
  /** 문서 갈래. 기본 프로젝트는 null */
  docs: OverviewDocs.nullable(),
})
export type ProjectOverviewResponse = z.infer<typeof ProjectOverviewResponse>

export const ProjectReposResponse = z.object({
  projectId: z.string(),
  /** ProjectDetail.repos 와 같은 집합 · 같은 차례(200개까지) */
  repos: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** 저장소를 가리는 이름. 같은 이름이 또 있을 때만 수집 경로 안의 길이 붙습니다('teamA/loan-common') */
      label: z.string(),
      sourceName: z.string(),
      /** 저장소의 자리(이 PC 의 경로) */
      location: z.string(),
      /** 원격 주소(자격 정보를 지운 것) */
      remoteUrl: z.string().nullable(),
      provider: z.string().nullable(),
      branch: z.string().nullable(),
      headCommit: z.string().nullable(),
      lastCommitAt: isoTime.nullable(),
      /** 마지막으로 다시 받으며 훑은 때 */
      seenAt: isoTime,
      /** 이 프로젝트에 이어졌고 원본에 있는 파일 수. 0 일 수 있습니다 */
      files: count,
      /** 이어졌지만 원본에서 사라진 파일 수. files + vanished = ProjectDetail.repos 의 items */
      vanished: count,
      /** 이은 뒤에 새로 받았지만 이어지지 않은 파일 수(사용자가 뺀 파일은 세지 않습니다) */
      fresh: count,
      /** 많은 차례로 3개까지 */
      languages: z.array(z.object({ name: z.string(), files: count })),
      /** 뿌리의 꾸림 파일 이름 */
      manifests: z.array(z.string()),
      /** 뿌리 바로 아래 폴더. 많은 차례로 6개까지 */
      folders: z.array(z.object({ path: z.string(), files: count })),
      /** README 의 첫 문단 그대로, 300자까지 */
      readme: z.object({ itemId: z.string(), excerpt: z.string() }).nullable(),
      /** 코드에서 찾은 API 주소의 수(겹침 없이) */
      apis: count,
      /** 이 저장소 안의 문서 가운데 코드와 다를 수 있는 것 */
      driftDocs: count,
      /** 이 프로젝트의 문서 가운데 이 저장소를 말하는 것의 수(이 저장소 안의 README · 문서도 셉니다) */
      docs: count,
      /** 다시 받기에 쓰는 수집 경로와 그 안의 자리(POST /api/v1/sources/:id/receive 의 scope). 저장소가 수집 경로의 뿌리면 scope 는 null. 뗀 수집 경로면 이 칸이 없습니다 */
      source: z.object({ id: z.string(), scope: z.string().nullable() }).optional(),
      /** 원격 주소가 같은 다른 벌(받아 둔 것). 이 프로젝트에 이어졌는지도 함께 */
      copies: z.array(z.object({ id: z.string(), label: z.string(), location: z.string(), lastCommitAt: isoTime.nullable(), linked: z.boolean() })),
    }),
  ),
  truncated: z.boolean(),
  /** 아직 견주지 않은 것이 남았는가. 참이면 docs · driftDocs 는 지금까지의 수입니다 */
  pending: z.boolean(),
  /** 원격 그룹이 같은데 이 프로젝트에 이어지지 않은 받아 둔 저장소. label 차례로 50개까지. 이어진 저장소의 다른 벌은 들지 않습니다(copies 에 있음) */
  siblings: z
    .object({
      total: count,
      rows: z.array(z.object({ id: z.string(), label: z.string(), location: z.string(), group: z.string(), lastCommitAt: isoTime.nullable(), files: count })),
    }),
})
export type ProjectReposResponse = z.infer<typeof ProjectReposResponse>

// ───────────────────────────── GET /api/v1/projects/:id/missing ─────────────────────────────

export const PROJECT_MISSING_LISTS = ['apis', 'envs', 'repos'] as const
export const ProjectMissingQuery = z.object({ kind: z.enum(PROJECT_MISSING_LISTS) }).strict()
export type ProjectMissingQuery = z.infer<typeof ProjectMissingQuery>

export const ProjectMissingResponse = z.object({
  projectId: z.string(),
  kind: z.enum(PROJECT_MISSING_LISTS),
  state: z.enum(PROJECT_MISSING_STATES),
  /** 자르지 않은 수. 한눈에의 같은 줄의 count 와 같습니다(repos 는 줄 수와 같습니다) */
  total: count,
  /** 저장소 → 파일 → 줄 차례로 200개까지. repos 는 저장소마다 한 줄이고 itemId · path · line 이 null */
  rows: z.array(
    z.object({
      name: z.string(),
      repoId: z.string().nullable(),
      repoLabel: z.string().nullable(),
      itemId: z.string().nullable(),
      path: z.string().nullable(),
      line: z.number().int().positive().nullable(),
    }),
  ),
  truncated: z.boolean(),
})
export type ProjectMissingResponse = z.infer<typeof ProjectMissingResponse>

// ───────────────────────────── GET /api/v1/projects/:id/repos/:repoId/names ─────────────────────────────

export const ProjectRepoParam = z
  .object({
    id: z.string().regex(/^prj_[0-9a-z_]+$/, 'prj_ 로 시작하는 ID 여야 합니다'),
    repoId: z.string().regex(/^repo_[0-9a-z_]+$/, 'repo_ 로 시작하는 ID 여야 합니다'),
  })
  .strict()
export type ProjectRepoParam = z.infer<typeof ProjectRepoParam>

/** yes: 문서에 있음 · no: 어느 문서에도 없음 · unsure: 비슷한 것이 있어 어느 쪽으로도 말하지 않음 */
export const NAME_IN_DOCS = ['yes', 'no', 'unsure'] as const
export type NameInDocs = (typeof NAME_IN_DOCS)[number]

const namesOf = z.object({
  total: count,
  inDocs: count,
  missing: count,
  /** 문서에 없는 것부터 100개까지 */
  rows: z.array(z.object({ name: z.string(), itemId: z.string(), path: z.string(), line: z.number().int().positive().nullable(), inDocs: z.enum(NAME_IN_DOCS) })),
})

export const ProjectRepoNamesResponse = z.object({
  projectId: z.string(),
  repoId: z.string(),
  /** ready 가 아니면 inDocs 를 단정하지 않습니다(모두 unsure, missing 0) */
  state: z.enum(PROJECT_MISSING_STATES),
  apis: namesOf,
  envs: namesOf,
})
export type ProjectRepoNamesResponse = z.infer<typeof ProjectRepoNamesResponse>

// ───────────────────────────── GET /api/v1/projects/todo ─────────────────────────────

export const ProjectTodoResponse = z.object({
  /** 할 일이 많은 차례로 5개까지. 기본 프로젝트는 들지 않습니다 */
  rows: z.array(
    z.object({
      projectId: z.string(),
      name: z.string(),
      /** 낡은 것: 코드와 다를 수 있는 문서 수 */
      drift: count,
      /** 빠진 것: 한눈에의 missing.total. emptyKinds 는 들지 않습니다. 견주기가 남았거나 견줄 것이 없으면 null */
      missing: count.nullable(),
      /** 새로 들어온 것: 이은 저장소 · 폴더의 새 파일 수. 흩어진 것 찾기는 느려서 세지 않습니다 */
      fresh: count,
      /** 하나는 있어야 하는데 빈 갈래의 수. 한눈에의 docs.empty 의 수와 같습니다. 화면은 missing 과 더해 보입니다 */
      emptyKinds: count,
    }),
  ),
  /** 할 일이 있는 프로젝트 모두의 수 */
  total: count,
})
export type ProjectTodoResponse = z.infer<typeof ProjectTodoResponse>

/** all: 이을 것이 남지 않음 · part: 일부만 이어짐 · none: 이어진 것이 없음 */
export const PROJECT_CONTENT_STATES = ['all', 'part', 'none'] as const
export type ProjectContentState = (typeof PROJECT_CONTENT_STATES)[number]

const contentCounts = {
  state: z.enum(PROJECT_CONTENT_STATES),
  /** 원본에 있는 파일 수 = linked + removed + unlinked */
  total: count,
  linked: count,
  /** 이어졌지만 원본에서 사라진 파일 수(total 에 들지 않습니다) */
  vanished: count,
  /** 사용자가 이 프로젝트에서 뺀 파일 수. 통째로 다시 이으면 되살아납니다 */
  removed: count,
  /** 이은 적도 뺀 적도 없는 파일 수(fresh 를 포함합니다) */
  unlinked: count,
  /** 통째로 이은 뒤에 새로 받은 파일 수. 골라서 이은 저장소 · 폴더에서는 0 입니다 */
  fresh: count,
}

export const ProjectContentsResponse = z.object({
  projectId: z.string(),
  fresh: z.object({ files: count, repos: count, folders: count }),
  /** 받아 둔 저장소 모두(이어지지 않은 것 포함). label 차례 */
  repos: z.array(
    z.object({
      /** 잇기 · 빼기의 repoId */
      id: z.string(),
      name: z.string(),
      label: z.string(),
      sourceName: z.string(),
      location: z.string(),
      /** 원격 주소(암호 · 토큰을 지운 것). 없으면 null */
      remoteUrl: z.string().nullable(),
      branch: z.string().nullable(),
      lastCommitAt: isoTime.nullable(),
      ...contentCounts,
    }),
  ),
  /** 저장소 밖 자료가 있는 수집 경로 모두. 수는 저장소 밖 자료만 셉니다 */
  folders: z.array(
    z.object({
      /** 잇기 · 빼기의 sourceId */
      id: z.string(),
      label: z.string(),
      location: z.string(),
      ...contentCounts,
    }),
  ),
  truncated: z.boolean(),
})
export type ProjectContentsResponse = z.infer<typeof ProjectContentsResponse>
