/**
 * /api/v1/drift — 오래된 문서와 어긋남 찾기(LLM 없이). 받은 코드에서 뽑은 이름과 문서에 적힌 이름을 견준 결과입니다.
 *
 *   GET  /api/v1/drift          문서별 어긋남 후보(문서의 몇 번째 줄, 어떤 이름, 코드에서 마지막으로 보인 곳)와 '오래됐을 수 있음'
 *   POST /api/v1/drift/sync     새로 받은 코드와 문서를 살핍니다(한 번에 몇 초만 하고 남은 수를 답함)
 *   POST /api/v1/drift/ignore   후보 하나를 무시하거나(이 문서에서 · 모든 문서에서) 되돌림
 *
 * 후보는 둘로 갈립니다. sure = 틀렸다고 볼 근거가 있음(전에 있던 이름이 없어짐 · 파일이 옮겨짐 · 한 낱말만 다른 정의가 있음 ·
 * 같은 주소가 다른 메서드로만 있음 …). 그 밖은 찾지 못했을 뿐이라 '확인 안 된 이름'으로 세어 두고, 첫 화면에는 sure 만 씁니다.
 * 판정은 후보입니다. 근거(evidence) · 확신 정도(confidence) · 누가 정했나(decidedBy)를 함께 냅니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const isoTime = z.string()
const itemId = z.string().regex(/^itm_[0-9a-z_]+$/, 'itm_ 로 시작하는 ID 여야 합니다')

export const DRIFT_MENTION_KINDS = ['file', 'function', 'class', 'api', 'config', 'env'] as const
export const DRIFT_KIND_LABEL: Record<(typeof DRIFT_MENTION_KINDS)[number], string> = {
  file: '파일 경로',
  function: '함수 이름',
  class: '클래스 이름',
  api: 'API 주소',
  config: '설정 키',
  env: '환경 변수',
}

/** open = 무시하지 않은 것 모두 · sure = 그 가운데 확실한 것만 · unsure = 확인 안 된 것만 · ignored = 무시한 것 */
export const DriftQuery = z.object({ show: z.enum(['open', 'sure', 'unsure', 'ignored']).default('open') }).strict()

export const DriftFinding = z.object({
  seq: count,
  kind: z.enum(DRIFT_MENTION_KINDS),
  /** 문서에 적힌 모양 */
  name: z.string(),
  /** 견줄 때 쓴 모양(무시하기 요청에 그대로 돌려보냅니다) */
  nameKey: z.string(),
  /** 문서의 읽어 낸 글에서 몇 번째 줄인가(1부터) */
  line: z.number().int().positive(),
  /** 그 줄의 글(앞 240자). 읽지 못했으면 null */
  lineText: z.string().nullable(),
  /** gone = 전에는 코드에 있었는데 없어짐 · absent = 받은 코드에서 본 적이 없음 */
  status: z.enum(['gone', 'absent']),
  /** high = 확실함(sure) · low = 확인 안 됨. medium 은 다시 견주기 전의 옛 판정에만 있습니다 */
  confidence: z.enum(['high', 'medium', 'low']),
  /** 틀렸다고 볼 근거가 있음. false 면 찾지 못했을 뿐입니다 */
  sure: z.boolean(),
  /** 판정의 근거(사람이 읽는 한두 문장) */
  evidence: z.string(),
  /** 코드에서 마지막으로 보인 곳. 본 적이 없으면 null */
  lastSeen: z.object({ itemId: z.string(), path: z.string(), line: z.number().int().nullable(), goneAt: isoTime.nullable() }).nullable(),
  /** 바뀐 이름일 수 있는 후보 한 줄. 없으면 null */
  suggestion: z.string().nullable(),
  /** rule = 규칙이 정함 */
  decidedBy: z.string(),
  /** 무시했다면 범위: doc = 이 문서에서 · all = 모든 문서에서 */
  ignored: z.enum(['doc', 'all']).nullable(),
})
export type DriftFinding = z.infer<typeof DriftFinding>

export const DriftDoc = z.object({
  itemId: z.string(),
  fileName: z.string(),
  path: z.string(),
  sourceName: z.string(),
  repoName: z.string().nullable(),
  /** 이 문서에 적힌 이름의 수와, 그 가운데 지금 코드에 있는 것 */
  mentions: count,
  present: count,
  /** 무시하지 않은 후보 · 무시한 후보 */
  open: count,
  ignored: count,
  /** open 가운데 확실한 것 · 확인 안 된 것 */
  sure: count,
  unsure: count,
  findings: z.array(DriftFinding),
  /** findings 는 많아야 60개입니다. 전체 수 */
  findingsTotal: count,
  /** 문서보다 문서가 가리키는 코드가 한참 뒤에 바뀌었을 때. 아니면 null */
  stale: z
    .object({
      docAt: isoTime,
      /** commit = 그 파일의 마지막 커밋 · mtime = 파일을 고친 시각 */
      docBasis: z.string(),
      codeAt: isoTime,
      codeBasis: z.string(),
      codeItemId: z.string().nullable(),
      codePath: z.string().nullable(),
      gapDays: count,
      /** 문서에 적힌 이름의 정의가 실제로 바뀐 것을 봄. false 면 그 파일이 나중에 바뀌었다는 것뿐입니다 */
      sure: z.boolean(),
      ignored: z.boolean(),
    })
    .nullable(),
})
export type DriftDoc = z.infer<typeof DriftDoc>

export const DriftResponse = z.object({
  state: z.object({
    /** 이름을 뽑은 코드 파일 수 · 지금 있는 이름 수 · 살핀 문서 수(고른 프로젝트가 있으면 그 프로젝트의 것) */
    codeFiles: count,
    names: count,
    docs: count,
    /** 아직 살피지 않은 자료 수(0 이 아니면 POST /drift/sync 를 부릅니다) */
    pending: count,
    /** 코드가 문서보다 며칠 뒤면 '오래됐을 수 있음'으로 보는가 */
    staleGapDays: count,
  }),
  summary: z.object({
    docs: count,
    findings: count,
    high: count,
    stale: count,
    ignored: count,
    /** 확실한 것의 수(high 와 같음) · 확인 안 된 이름의 수 */
    sure: count,
    unsure: count,
    /** 확실한 것(이름이나 '오래됐을 수 있음')이 있는 문서 · 확인 안 된 이름이 있는 문서(겹칠 수 있습니다) */
    sureDocs: count,
    unsureDocs: count,
    /** stale 가운데 확실한 것 */
    sureStale: count,
  }),
  /** 조건에 맞는 문서 수(docs 는 많아야 100개) */
  total: count,
  docs: z.array(DriftDoc),
})
export type DriftResponse = z.infer<typeof DriftResponse>

export const DriftSyncResponse = z.object({ code: count, docs: count, resolved: count, pending: count })
export type DriftSyncResponse = z.infer<typeof DriftSyncResponse>

export const DriftIgnoreBody = z
  .object({
    /** 문서의 자료 ID. null 이면 모든 문서에서 이 이름을 무시합니다 */
    itemId: itemId.nullable(),
    /** 이름의 종류. '오래됐을 수 있음'을 무시할 때는 'stale' (nameKey 는 '-') */
    kind: z.enum([...DRIFT_MENTION_KINDS, 'stale']),
    nameKey: z.string().min(1).max(300),
    name: z.string().max(300).default(''),
    /** true = 무시 · false = 되돌리기 */
    ignored: z.boolean(),
  })
  .strict()
export type DriftIgnoreBody = z.infer<typeof DriftIgnoreBody>

export const DriftIgnoreResponse = z.object({ changed: z.boolean() })
export type DriftIgnoreResponse = z.infer<typeof DriftIgnoreResponse>
