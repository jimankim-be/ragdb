/**
 * /api/v1 — 저장소 목록과, 자료 하나에 딸린 것(최근 커밋 · 바로가기 주소 · 압축 파일).
 *
 *   GET /api/v1/repos              수집 경로 안에서 찾은 git 저장소(마지막으로 훑었을 때의 사실. git 을 부르지 않습니다)
 *   GET /api/v1/items/:id/extras   자료 하나의 최근 커밋(git log 읽기 명령 하나), 바로가기가 가리키는 주소, 압축 파일의 안팎
 *
 * 원격 주소는 자격 정보(user:token@)를 지운 것만 나갑니다. 고치는 요청은 없습니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const isoTime = z.string()

export const RepoRow = z.object({
  id: z.string(),
  /** 폴더 이름 */
  name: z.string(),
  /** 저장소를 가리는 이름. 같은 이름이 또 있을 때만 수집 경로 안의 길이 붙습니다 */
  label: z.string(),
  sourceId: z.string(),
  sourceName: z.string(),
  /** 저장소의 자리(이 PC 의 경로) */
  location: z.string(),
  /** 원격 주소(자격 정보를 지운 것). 없으면 null */
  remoteUrl: z.string().nullable(),
  /** 'github' | 'gitlab' | 'bitbucket' | 'local'. 모르면 null */
  provider: z.string().nullable(),
  /** 마지막으로 훑었을 때의 가지. 커밋이 없는 저장소면 null */
  branch: z.string().nullable(),
  /** 마지막으로 훑었을 때의 HEAD 커밋(전체 해시) */
  headCommit: z.string().nullable(),
  lastCommitAt: isoTime.nullable(),
  /** 이 저장소에서 받아 원본에 있는 파일 수. 어느 프로젝트를 보든 같습니다 */
  fileCount: count,
  /** 그 가운데 지금 보는 프로젝트(X-Project, 없으면 기본)에 이어진 수 */
  projectFileCount: count,
  /** 마지막으로 훑은 시각 */
  seenAt: isoTime,
})
export type RepoRow = z.infer<typeof RepoRow>

export const RepoListResponse = z.object({ repos: z.array(RepoRow) })
export type RepoListResponse = z.infer<typeof RepoListResponse>

export const FileCommitRow = z.object({
  hash: z.string(),
  at: isoTime.nullable(),
  author: z.string(),
  subject: z.string(),
})
export type FileCommitRow = z.infer<typeof FileCommitRow>

export const ItemExtrasParam = z.object({ id: z.string().regex(/^itm_[0-9a-z_]+$/, 'itm_ 로 시작하는 ID 여야 합니다') }).strict()

export const ItemExtrasResponse = z.object({
  itemId: z.string(),
  /** 저장소 안의 파일이면 최근 커밋. 아니면 null */
  history: z
    .object({
      repoId: z.string(),
      repoName: z.string(),
      branch: z.string().nullable(),
      /** 저장소 안의 경로. git 이 추적하지 않는 파일이면 null */
      path: z.string().nullable(),
      /** 새것부터, 많아야 20개 */
      commits: z.array(FileCommitRow),
      /** 커밋을 읽지 못한 까닭(읽었으면 null) */
      note: z.string().nullable(),
    })
    .nullable(),
  /** 바로가기 파일이면 가리키는 주소(찾지 못했으면 url 이 null). 아니면 null */
  shortcut: z.object({ url: z.string().nullable() }).nullable(),
  /** 압축 파일에서 꺼낸 자료면 그 압축 파일. 아니면 null */
  archiveParent: z.object({ itemId: z.string(), path: z.string(), innerPath: z.string() }).nullable(),
  /** 압축 파일이면 거기서 꺼낸 자료(많아야 200개). 아니면 null */
  archiveMembers: z
    .object({
      total: count,
      rows: z.array(z.object({ itemId: z.string(), innerPath: z.string(), vanished: z.boolean() })),
    })
    .nullable(),
})
export type ItemExtrasResponse = z.infer<typeof ItemExtrasResponse>
