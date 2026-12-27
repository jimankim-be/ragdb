/**
 * /api/v1/quarantine — 격리 구역(비밀 값·민감정보 검사에 걸린 자료와 사용자의 결정).
 *
 *   GET  /api/v1/quarantine            걸린 자료 목록(무엇이 왜 걸렸는지 — 값은 가린 꼴만, 읽어 낸 글의 줄 번호)
 *   POST /api/v1/quarantine/decide     자료 여럿에 결정: keep(괜찮음 — 검색에 넣음) · mask(계속 가림) · pending(결정 되돌리기)
 *   POST /api/v1/quarantine/rules      수집 경로에서 규칙 하나를 끄거나 다시 켬
 *   POST /api/v1/quarantine/rescan     아직 지금 규칙으로 검사하지 않은 자료를 검사(한 번에 몇 초만 하고 남은 수를 답함)
 */
import { z } from 'zod'

const itemId = z.string().regex(/^itm_[0-9a-z_]+$/, 'itm_ 로 시작하는 ID 여야 합니다')
const sourceId = z.string().regex(/^src_[0-9a-z_]+$/, 'src_ 로 시작하는 ID 여야 합니다')
const ruleId = z.string().regex(/^[a-z0-9-]{1,64}$/, '규칙 이름은 영문 소문자·숫자·줄표입니다')

export const QUARANTINE_STATES = ['pending', 'masked', 'kept'] as const
export const QUARANTINE_DECISIONS = ['keep', 'mask', 'pending'] as const

export const QuarantineQuery = z
  .object({
    /** pending = 결정 전(기본) · masked = 계속 가림 · kept = 괜찮음으로 푼 것 */
    state: z.enum(QUARANTINE_STATES).default('pending'),
    source: sourceId.optional(),
    rule: ruleId.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()
export type QuarantineQuery = z.infer<typeof QuarantineQuery>

export const QuarantineFinding = z.object({
  ruleId: z.string(),
  /** 사람이 읽는 규칙 이름 */
  label: z.string(),
  /** 화면의 SensitiveType. 모르는 옛 규칙이면 null */
  type: z.string().nullable(),
  kind: z.enum(['secret', 'sensitive']),
  /** 걸린 자리 수 */
  count: z.number().int(),
  /** 서로 다른 값의 수 */
  distinct: z.number().int(),
  /** 확신 정도: high | medium | low */
  confidence: z.string(),
  /** 걸린 자리의 본보기. line 은 읽어 낸 글의 줄 번호(1부터), masked 는 가린 값. 원본 바이트에서만 찾은 것은 빈 배열 */
  samples: z.array(z.object({ line: z.number().int(), masked: z.string() })),
})

export const QuarantineRow = z.object({
  itemId,
  fileName: z.string(),
  /** 수집 경로 안에서의 길 */
  path: z.string(),
  sourceId,
  sourceName: z.string(),
  state: z.enum(QUARANTINE_STATES),
  /** 결정한 때(ISO). 결정 전이면 null */
  decidedAt: z.string().nullable(),
  /** 격리 구역에 들어온 때(ISO) */
  quarantinedAt: z.string().nullable(),
  findings: z.array(QuarantineFinding),
})
export type QuarantineRow = z.infer<typeof QuarantineRow>

export const QuarantineResponse = z.object({
  counts: z.object({ pending: z.number().int(), masked: z.number().int(), kept: z.number().int() }),
  /** 고른 상태 안에서 규칙별 자료 수 */
  rules: z.array(z.object({ ruleId: z.string(), label: z.string(), kind: z.enum(['secret', 'sensitive']), items: z.number().int() })),
  /** 고른 상태 안에서 수집 경로별 자료 수 */
  sources: z.array(z.object({ sourceId, name: z.string(), items: z.number().int() })),
  /** 가려져 있는 자료의 수집 경로 × 규칙. onlyThis = 그 규칙만 끄면 풀리는 자료 수 */
  ruleSources: z.array(z.object({ sourceId, ruleId: z.string(), items: z.number().int(), onlyThis: z.number().int() })),
  /** 꺼 둔 규칙 */
  rulesOff: z.array(z.object({ sourceId, sourceName: z.string(), ruleId: z.string(), label: z.string(), offAt: z.string() })),
  /** 아직 지금 규칙으로 검사하지 않은 내용의 수 */
  unscreened: z.number().int(),
  /** 조건에 맞는 자료 수(쪽 나누기 전) */
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  rows: z.array(QuarantineRow),
})
export type QuarantineResponse = z.infer<typeof QuarantineResponse>

export const QuarantineDecideBody = z
  .object({
    itemIds: z.array(itemId).min(1).max(500),
    decision: z.enum(QUARANTINE_DECISIONS),
  })
  .strict()
export type QuarantineDecideBody = z.infer<typeof QuarantineDecideBody>

export const QuarantineDecideResponse = z.object({
  decision: z.enum(QUARANTINE_DECISIONS),
  /** 결정을 적은 자료 수 */
  changed: z.number().int(),
  /** 건너뛴 자료 수(걸린 것이 없거나 되돌릴 결정이 없음) */
  skipped: z.number().int(),
  /** 낱말 색인에 넣은 자료 수 */
  indexed: z.number().int(),
  /** 낱말 색인에서 뺀 자료 수 */
  unindexed: z.number().int(),
})
export type QuarantineDecideResponse = z.infer<typeof QuarantineDecideResponse>

export const QuarantineRuleBody = z.object({ sourceId, ruleId, off: z.boolean() }).strict()
export type QuarantineRuleBody = z.infer<typeof QuarantineRuleBody>

export const QuarantineRuleResponse = z.object({
  sourceId,
  ruleId: z.string(),
  off: z.boolean(),
  /** 풀려서 검색에 들어간 자료 수 */
  released: z.number().int(),
  /** 다시 가려진 자료 수 */
  requarantined: z.number().int(),
})
export type QuarantineRuleResponse = z.infer<typeof QuarantineRuleResponse>

export const QuarantineRescanResponse = z.object({
  checked: z.number().int(),
  quarantined: z.number().int(),
  remaining: z.number().int(),
})
export type QuarantineRescanResponse = z.infer<typeof QuarantineRescanResponse>
