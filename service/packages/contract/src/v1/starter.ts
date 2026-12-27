/**
 * /api/v1 — 「시작하기 › 프로젝트 만들기」가 쓰는 것: 이 PC 에 있고 아직 받지 않은 저장소와, 묶으면서 받기.
 *
 *   GET  /api/v1/surveys/repos                  끝난 살펴보기가 찾았고 아직 받지 않은 저장소(':id' 보다 먼저 잡히는 고정 주소)
 *   POST /api/v1/projects/:id/receive           고른 저장소를 이 프로젝트를 범위로 받기 시작합니다
 *   GET  /api/v1/projects/:id/receives?runId=   그 실행이 시작한 받기의 지금
 *
 * 되돌리기는 새 주소를 두지 않습니다. POST /api/v1/projects/:id/items { action: 'unlink', runId } 가
 * 그 실행이 이은 것과 그 실행이 받은 묶음의 이음을 함께 빼고, 받는 중이면 뒤에 들어오는 것도 이어지지 않게 합니다. 받은 자료는 지우지 않습니다.
 *
 * 경로는 요청에 싣지 않습니다(살펴보기의 번호와 줄 번호만).
 * 화면의 손 사본은 web/src/real/api/starter.ts 입니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const isoTime = z.string()
const runId = z.string().regex(/^[a-z0-9]{12}$/, '실행 표시는 영문 소문자와 숫자 12자여야 합니다')
const surveyId = z.string().regex(/^svy_[0-9a-z_]+$/, 'svy_ 로 시작하는 ID 여야 합니다')

export const SurveyReposResponse = z.object({
  /** 끝난 살펴보기의 수. 0 이면 아직 살펴본 적이 없습니다 */
  surveys: count,
  /** 이름 차례로 1,000개까지. 이미 받은 저장소 · 수집 경로와 같은 자리, 받기로 넘긴 줄은 들지 않습니다 */
  repos: z.array(
    z.object({
      surveyId: z.string(),
      seq: count,
      /** 폴더 이름 */
      name: z.string(),
      /** 저장소의 자리(이 PC 의 경로) */
      location: z.string(),
      /** 살펴본 때. 커밋 · 크기 · 파일 수는 살펴보기가 모르므로 싣지 않습니다 */
      surveyedAt: isoTime,
    }),
  ),
  truncated: z.boolean(),
})
export type SurveyReposResponse = z.infer<typeof SurveyReposResponse>

export const PROJECT_RECEIVE_MAX = 20

export const ProjectReceiveBody = z
  .object({
    /** 틀의 실행 표시. 되돌리기와 진행을 찾는 데 씁니다 */
    runId,
    repos: z.array(z.object({ surveyId, seq: count }).strict()).min(1).max(PROJECT_RECEIVE_MAX),
  })
  .strict()
export type ProjectReceiveBody = z.infer<typeof ProjectReceiveBody>

const receiveRef = { surveyId: z.string(), seq: count }

/** 같은 runId 로 다시 보내도 안전합니다: 이미 시작한 저장소는 그 묶음을 그대로 답합니다. 되돌린 뒤에 다시 보내면 그 묶음의 자료를 다시 잇습니다 */
export const ProjectReceiveResponse = z.object({
  projectId: z.string(),
  batches: z.array(z.object({ ...receiveRef, batchId: z.string(), batchNo: count, sourceId: z.string(), label: z.string() })),
  /** 시작하지 못한 것. label 은 살펴보기가 지워져 이름을 모르면 null */
  skipped: z.array(z.object({ ...receiveRef, label: z.string().nullable(), message: z.string() })),
})
export type ProjectReceiveResponse = z.infer<typeof ProjectReceiveResponse>

export const ProjectReceivesQuery = z.object({ runId }).strict()
export type ProjectReceivesQuery = z.infer<typeof ProjectReceivesQuery>

export const PROJECT_RECEIVE_STATES = ['receiving', 'done', 'failed'] as const
export type ProjectReceiveState = (typeof PROJECT_RECEIVE_STATES)[number]

export const ProjectReceivesResponse = z.object({
  projectId: z.string(),
  /** 시작한 차례. 시작하지 못한 것(skipped)은 들지 않습니다 */
  rows: z.array(
    z.object({
      /** 고른 줄. 고른 것 가운데 여기에 없는 것이 시작하지 못한 것입니다 */
      ...receiveRef,
      batchId: z.string(),
      batchNo: count,
      sourceId: z.string(),
      label: z.string(),
      state: z.enum(PROJECT_RECEIVE_STATES),
      /** 지금까지 받은 파일 수(이미 있던 것 포함) */
      received: count,
      /** 받은 것 + 남은 것. 제외하거나 읽지 못한 파일은 들지 않으므로 끝나면 received 와 같습니다(읽지 못한 수는 unread). 훑기가 끝나기 전에는 null */
      total: count.nullable(),
      /** 읽지 못한 파일 수(받는 사이에 없어졌거나 권한이 없음). 따라가지 않은 링크는 세지 않습니다. state 가 done 이어도 0보다 클 수 있습니다 */
      unread: count,
      /** failed 일 때의 까닭 */
      message: z.string().nullable(),
      /** 되돌려서, 받아도 이 프로젝트에 이어지지 않음 */
      undone: z.boolean(),
    }),
  ),
})
export type ProjectReceivesResponse = z.infer<typeof ProjectReceivesResponse>
