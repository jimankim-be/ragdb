/**
 * /api/v1 — 임베딩의 쓸모: 준비 n/m, 글이 거의 같은 문서, 가까운 자료로 짐작한 자리와 갈래.
 *
 *   GET  /api/v1/embedding/coverage?project= · ?dataset=   뜻으로 찾기 준비 n/m. 둘 다 없으면 부른 프로젝트(X-Project)
 *   GET  /api/v1/near-text                                 글이 거의 같은 문서(모델 없이). 임베딩이 꺼져 있어도 됩니다
 *   POST /api/v1/near-text/start                           견줄 준비(글마다의 서명) 시작
 *   GET  /api/v1/classify/near?limit=                      아직 자리 없는 자료마다, 가까운 자료가 모인 카테고리
 *   GET  /api/v1/projects/:id/docs/near                    갈래 없는 문서를 가까운 문서의 갈래로 묶은 것. 범위는 주소의 프로젝트입니다
 *
 * 제안은 저장하지도 확정하지도 않습니다. 받아들이는 것은 있는 요청(classify/assign, docs/kind)입니다.
 * state 의 off 는 뜻으로 찾기가 꺼져 있다는 것이고, 화면은 그 자리를 그리지 않습니다. 세거나 견주지 못했으면 0 이나 빈 목록 대신 오류입니다.
 * 화면의 손 사본은 web/src/real/api/embedding-more.ts 입니다.
 */
import { z } from 'zod'
import { ProjectIdParam } from './classify.ts'
import { DatasetIdParam } from './datasets.ts'
import { NearDuplicateGroup } from './embedding.ts'
import { DocGroup } from './project-docs.ts'

const count = z.number().int().nonnegative()
const state = z.enum(['ready', 'off'])

// ───────────────────────────── 준비 n/m ─────────────────────────────

export const EmbeddingCoverageQuery = z
  .object({
    project: ProjectIdParam.shape.id.optional(),
    /** 데이터세트에 실제로 실릴 글로 셉니다 */
    dataset: DatasetIdParam.shape.id.optional(),
  })
  .strict()
  .refine((query) => query.project === undefined || query.dataset === undefined, 'project 와 dataset 은 함께 줄 수 없습니다')
export type EmbeddingCoverageQuery = z.infer<typeof EmbeddingCoverageQuery>

/** 같은 내용은 한 번만 셉니다. 아직 만들지 않은 글 = total − ready − failed. off 면 모두 0 */
export const EmbeddingCoverageResponse = z.object({ state, ready: count, total: count, failed: count })
export type EmbeddingCoverageResponse = z.infer<typeof EmbeddingCoverageResponse>

// ───────────────────────────── 글이 거의 같은 문서 ─────────────────────────────

/** 겹친 정도의 기준. 이보다 짧은 글(빈칸을 세지 않음)은 견주지 않습니다 */
export const NEAR_TEXT = { threshold: 0.8, minChars: 200 } as const

export const NearTextGroup = NearDuplicateGroup.extend({ decidedBy: z.literal('text') })
export type NearTextGroup = z.infer<typeof NearTextGroup>

/** NearDuplicatesResponse 와 같은 칸에 ready · total · running 을 더한 것. similarity 는 글이 겹친 정도(min 은 묶음 안에서 가장 먼 짝)입니다 */
export const NearTextResponse = z.object({
  state: z.literal('ready'),
  model: z.null(),
  threshold: z.number(),
  /** 견준 글의 수(짧은 글은 빼고) */
  docs: count,
  /** 머리말이 같은 글이 너무 많아 일부를 견주지 않음 */
  capped: z.boolean(),
  /** total − ready */
  pendingDocs: count,
  groups: z.array(NearTextGroup),
  /** 부른 범위의 글 total 개 가운데 준비를 마친 수(짧은 글도 듭니다). ready 가 0 이고 total 이 있으면 '거의 같은 글이 없음'이 아닙니다 */
  ready: count,
  total: count,
  /** 준비가 지금 돌고 있는가. 모자라고 돌지 않으면 화면이 start 를 한 번 부릅니다 */
  running: z.boolean(),
})
export type NearTextResponse = z.infer<typeof NearTextResponse>

export const NearTextStartBody = z.object({}).strict()
/** 이미 돌고 있거나 할 일이 없으면 started 는 false */
export const NearTextStartResponse = z.object({ started: z.boolean(), pendingDocs: count })
export type NearTextStartResponse = z.infer<typeof NearTextStartResponse>

// ───────────────────────────── 가까운 자료로 짐작한 자리 ─────────────────────────────

/** 가까운 글 of 개까지 보고, votes 개 이상이면서 share 이상이 같은 자리일 때만 냅니다 */
export const NEAR_VOTE = { of: 8, votes: 3, share: 0.6 } as const

export const NearCategoriesQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(500) }).strict()
export type NearCategoriesQuery = z.infer<typeof NearCategoriesQuery>

export const NearCategoriesResponse = z.object({
  state,
  /** '아직 자리 없음'의 자료마다 많아야 한 줄. 사람이 뗀 카테고리(내용이 같은 사본에서 뗀 것도)와, '늘 자리 없이 둔다'고 답한 자료는 나오지 않습니다 */
  items: z.array(
    z.object({
      itemId: z.string(),
      categoryId: z.string(),
      /** 카테고리의 이름 */
      name: z.string(),
      /** 가까운 글 of 개 가운데 votes 개가 이 카테고리에 있음. 사본은 한 표이고, 확인하지 않은 가정은 세지 않습니다 */
      votes: z.number().int().positive(),
      of: z.number().int().positive(),
      /** 그 표를 준 자료의 파일 이름. 가까운 차례로 셋까지 */
      nearest: z.array(z.string()).max(3),
    }),
  ),
})
export type NearCategoriesResponse = z.infer<typeof NearCategoriesResponse>

// ───────────────────────────── 가까운 문서로 짐작한 갈래 ─────────────────────────────

/** 열쇠는 'near:<갈래>'. GET …/docs/list 의 ?group= 도 이 열쇠를 받습니다 */
export const NearDocGroup = DocGroup.extend({ source: z.literal('near'), kind: DocGroup.shape.kind.unwrap(), clue: z.null(), confidence: z.literal('ask'), place: z.null() })
export type NearDocGroup = z.infer<typeof NearDocGroup>

/** 단서도 LLM 의 제안도 없는 문서만. 그래서 DocsResponse.rest 의 일부이고 따로 더하지 않습니다 */
export const NearDocsResponse = z.object({ state, groups: z.array(NearDocGroup) })
export type NearDocsResponse = z.infer<typeof NearDocsResponse>
