/**
 * /api/v1 — 묶음 되돌리기와 수집 경로 떼기.
 *
 *   GET  /api/v1/batches/:id/revert-plan   되돌리면 무엇이 사라지는지(숫자만, 아무것도 고치지 않음)
 *   POST /api/v1/batches/:id/revert        되돌리기
 *   GET  /api/v1/sources/:id/detach-plan   떼면 무엇이 달라지는지(숫자만)
 *   POST /api/v1/sources/:id/detach        떼기. 받은 자료가 있으면 items('keep' | 'remove')를 골라야 합니다
 *
 * 넣은 자리의 원본 파일은 어느 요청도 건드리지 않습니다. 지워지는 것은 장부의 줄과 이 프로그램 보관소의 복사본뿐입니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const batchId = z.string().regex(/^bat_[0-9a-z_]+$/, 'bat_ 로 시작하는 ID 여야 합니다')
const sourceId = z.string().regex(/^src_[0-9a-z_]+$/, 'src_ 로 시작하는 ID 여야 합니다')

export const BatchIdParam = z.object({ id: batchId }).strict()

/** 물리면 달라지는 것의 숫자 */
export const RemovalNumbers = z.object({
  /** 목록에서 사라지는 자료 */
  itemsRemoved: count,
  /** 앞선 판으로 돌아가는 자료(이 묶음이 바뀐 내용을 들여왔던 것) */
  itemsRolledBack: count,
  /** 지금 판은 그대로이고 지난 판만 지워지는 자료 */
  itemsHistoryOnly: count,
  /** 지워지는 판 */
  revisions: count,
  /** 찾기(낱말 색인)에서 빠지는 자료 */
  indexed: count,
  /** 보관소에서 지워지는 복사본 수와 크기 */
  blobsDeleted: count,
  blobBytes: count,
  /** 다른 자료가 같은 내용을 쓰고 있어 보관소에 남는 내용 */
  contentsKept: count,
})
export type RemovalNumbers = z.infer<typeof RemovalNumbers>

export const BatchRevertPlan = z.object({
  batchId,
  batchNo: z.number().int().positive(),
  label: z.string(),
  sourceId,
  /** 지금 되돌릴 수 있는가. false 면 reason 에 까닭 */
  allowed: z.boolean(),
  reason: z.string().nullable(),
  /** 이미 되돌린 묶음인가 */
  reverted: z.boolean(),
  numbers: RemovalNumbers,
  /** 이 묶음이 들여온 자료를 뒤의 다른 묶음이 '이미 있음'으로 다시 본 줄 수 — 되돌리면 그 자료도 목록에서 빠집니다 */
  seenByLaterBatches: count,
})
export type BatchRevertPlan = z.infer<typeof BatchRevertPlan>

export const BatchRevertResponse = z.object({
  batchId,
  batchNo: z.number().int().positive(),
  numbers: RemovalNumbers,
})
export type BatchRevertResponse = z.infer<typeof BatchRevertResponse>

export const SourceDetachPlan = z.object({
  sourceId,
  name: z.string(),
  location: z.string(),
  /** 이 경로로 받은 적이 있는가. false 면 묻지 않고 바로 뗄 수 있습니다 */
  received: z.boolean(),
  /** 이 경로로 받은 묶음 수 */
  batches: count,
  /** 지금 목록에 보이는 이 경로의 자료 수 */
  items: count,
  allowed: z.boolean(),
  reason: z.string().nullable(),
  /** 자료도 함께 뺄 때의 숫자 */
  numbers: RemovalNumbers,
})
export type SourceDetachPlan = z.infer<typeof SourceDetachPlan>

export const DETACH_ITEM_CHOICES = ['keep', 'remove'] as const

export const SourceDetachBody = z
  .object({
    /** keep: 받은 자료는 남기고 경로만 뗌 · remove: 이 경로에서 받은 자료도 함께 뺌. 받은 적이 없는 경로는 주지 않아도 됩니다 */
    items: z.enum(DETACH_ITEM_CHOICES).optional(),
  })
  .strict()
export type SourceDetachBody = z.infer<typeof SourceDetachBody>

export const SourceDetachResponse = z.object({
  sourceId,
  /** 자료도 함께 뺐는가 */
  removedItems: z.boolean(),
  /** 뗀 때 그 경로에 있던 자료 수 */
  items: count,
  numbers: RemovalNumbers,
})
export type SourceDetachResponse = z.infer<typeof SourceDetachResponse>
