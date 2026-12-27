/** 프로젝트를 폴더로 받기 — 요청과 응답. */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const Dir = z.string().trim().min(1).max(4096)

/** 받을 것과 권하는 자리. 폴더를 보지만 쓰지 않음.  GET /api/v1/projects/:id/folder */
export const ProjectFolderPlan = z.object({
  projectId: z.string(),
  /** 고르지 않아도 들어가는 문서의 수(글이 없는 것은 받을 때 빠질 수 있음) */
  docs: count,
  repos: count,
  /** 비밀 의심 · 격리 · 정리에서 뺀 문서(셋을 합친 수. 화면도 셋을 함께 적음) */
  held: count,
  /** 하나씩 골라야 들어가는 것. 200개까지 */
  choose: z.array(z.object({ itemId: z.string(), name: z.string(), path: z.string(), why: z.enum(['mail', 'talk']) })),
  chooseTotal: count,
  /** 권하는 자리. 검사를 통과한 것만. last 가 먼저 */
  places: z.array(z.object({ dir: z.string(), /** beside 는 윗 폴더가 막혔을 때 그 옆의 새 폴더 */ why: z.enum(['last', 'parent', 'beside']), repos: count })),
  /** 저장소들의 윗 폴더를 쓸 수 없거나 권하지 않는 까닭 */
  blocked: z.object({ dir: z.string(), message: z.string() }).nullable(),
  /** 지난번에 받은 것. picked 는 그 폴더의 표지에서(표지가 없거나 읽지 못하면 빈 목록이고 heldThere 는 0. 조회는 실패하지 않음) */
  last: z.object({
    dir: z.string(), at: z.string(), picked: z.array(z.string()),
    /** 지금은 내보내지 않는(격리 · 비밀 의심 · 정리에서 뺀) 문서인데 그 폴더에 파일이 남은 수 */
    heldThere: count,
  }).nullable(),
})

export const ProjectFolderBody = z.object({ dir: Dir, picked: z.array(z.string().regex(/^itm_[0-9a-z_]+$/)).max(200).default([]) }).strict()

export const FolderKept = z.object({ path: z.string(), why: z.enum(['held', 'locked', 'edited', 'foreign', 'gone']), behind: z.boolean() })
export const FolderReach = z.object({ label: z.string(), /** 이 폴더에서의 상대 경로. 밖이면 null */ at: z.string().nullable() })
/** 우리 지도 때문에 AGENTS.md 가 읽히지 않게 되는 자리. at 이 빈 글이면 고른 폴더 자신. mine 은 이 프로젝트의 저장소인가 */
export const FolderSilenced = z.object({ at: z.string(), mine: z.boolean() })
/** 고른 폴더의 CLAUDE.md. new 없음 · ours 우리 구역이 그대로 · edited 구역을 고침 · foreign 우리 구역이 없음(붙이기 전에는 지도가 없음) */
export const FolderMapState = z.enum(['new', 'ours', 'edited', 'foreign'])
export const FolderLeft = z.object({ noText: count, unread: count, failed: count, large: count, secret: count, over: count, unpicked: count, boilerplate: count })

/** 그 폴더에 받으면 어떻게 되나. 쓰지 않음.  POST /api/v1/projects/:id/folder/check   (본문 ProjectFolderBody) */
export const ProjectFolderCheck = z.object({
  /** 실제 자리로 푼 절대 경로 */
  dir: z.string(),
  exists: z.boolean(),
  /** 전에 이 프로젝트를 받은 폴더 */
  again: z.boolean(),
  map: FolderMapState,
  docs: count,
  left: FolderLeft,
  /** 덮지 않을 것(behind 는 늘 거짓. 글을 짓기 전이라 모름). held 먼저, 200개까지 */
  kept: z.array(FolderKept),
  keptTotal: count,
  /** 지울 것(우리가 쓴 그대로인 것만) */
  removes: count,
  repos: z.array(FolderReach),
  /** 100개까지. 이 프로젝트의 것이 아닌 저장소도 듦 */
  silenced: z.array(FolderSilenced),
  /** 고른 폴더 바로 아래의 git 저장소 가운데 이 프로젝트의 것이 아닌 수. 지도가 거기서도 읽힘 */
  otherRepos: count,
})

/** 쓴다.  POST /api/v1/projects/:id/folder   (본문 ProjectFolderBody) */
export const ProjectFolderResult = z.object({
  dir: z.string(),
  at: z.string(),
  /** 다 쓴 뒤의 상태. foreign 이면 snippet 을 붙여야 지도가 읽힘 */
  map: FolderMapState,
  written: count, same: count, removed: count,
  docs: count,
  links: z.object({ sure: count, maybe: count, unfinished: count }),
  left: FolderLeft,
  /** 받으면서 첫 제목을 보고 새로 뺀 통화 · 회의 문서(left.unpicked 에도 셈) */
  newlyHeld: count,
  kept: z.array(FolderKept), keptTotal: count,
  repos: z.array(FolderReach),
  silenced: z.array(FolderSilenced),
  /** 폴더 밖에 있는 이 프로젝트 저장소의 절대 경로. --add-dir 명령에만 씀(파일에는 적지 않음). 20개까지 */
  outside: z.array(z.string()),
  /** 전부터 있던 CLAUDE.md 에 붙일 글. 필요 없으면 null */
  snippet: z.string().nullable(),
})

export type ProjectFolderPlan = z.infer<typeof ProjectFolderPlan>
export type ProjectFolderCheck = z.infer<typeof ProjectFolderCheck>
export type ProjectFolderResult = z.infer<typeof ProjectFolderResult>
export type FolderMapState = z.infer<typeof FolderMapState>
export type ProjectFolderBody = z.infer<typeof ProjectFolderBody>
export type FolderKept = z.infer<typeof FolderKept>
export type FolderReach = z.infer<typeof FolderReach>
export type FolderSilenced = z.infer<typeof FolderSilenced>
export type FolderLeft = z.infer<typeof FolderLeft>
