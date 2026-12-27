/**
 * /api/v1/llm — LLM 연결과 보강. 사용자가 자기 키로 자기 토큰을 씁니다.
 *
 *   GET    /api/v1/llm                       연결 상태(키가 있는 곳 · 모델 · '다시 묻지 않기' · 쓴 토큰)
 *   PUT    /api/v1/llm/keys/:provider        키 넣기 · 바꾸기 { key }  (키는 데이터 폴더의 파일에만 두고, 응답에 싣지 않습니다)
 *   DELETE /api/v1/llm/keys/:provider        키 지우기
 *   POST   /api/v1/llm/keys/:provider/test   연결 확인(자료 없이 짧은 글 하나만 보냅니다)
 *   PATCH  /api/v1/llm/settings              쓸 곳 · 모델 바꾸기
 *   DELETE /api/v1/llm/consents/:kind        '다시 묻지 않기' 풀기
 *   POST   /api/v1/llm/plan                  보내기 전에: 무엇을 몇 건, 대략 몇 토큰, 어디로
 *   POST   /api/v1/llm/run                   보내기(승인이 있어야 합니다). 결과를 장부에 두고 돌려줍니다
 *   POST   /api/v1/llm/results               받아 둔 제안 읽기 { kind, subjects } (조회입니다. 대상 이름에 쉼표 등이 들 수 있어 본문으로 받습니다)
 *
 * LLM 이 낸 것은 제안입니다. 근거(reason) · 확신 정도(confidence) · 어느 모델인지를 함께 싣고, 받아들이는 것은 사람이 합니다.
 * 비밀 값 의심 · 격리 자료는 보내지 않습니다. 모든 호출은 전송 관문을 거치고 전송 기록에 남습니다.
 */
import { z } from 'zod'
import { DOC_KIND_KEYS } from './project-docs.ts'

const count = z.number().int().nonnegative()

export const LLM_PROVIDERS = ['anthropic', 'openai'] as const
export type LlmProvider = (typeof LLM_PROVIDERS)[number]
export const LLM_PROVIDER_LABEL: Record<LlmProvider, string> = { anthropic: 'Anthropic (Claude)', openai: 'OpenAI (ChatGPT)' }

/** LLM 이 있으면 좋아지는 기능의 종류. 기능 등급 등록부의 key 와 같습니다 */
export const LLM_KINDS = ['question-suggest', 'category-polish', 'item-summary', 'drift-fix', 'doc-kind'] as const
export type LlmKind = (typeof LLM_KINDS)[number]
export const LLM_KIND_LABEL: Record<LlmKind, string> = {
  'question-suggest': '질문함의 답 제안',
  'category-polish': '카테고리 이름 · 설명 다듬기',
  'item-summary': '자료의 한 줄 요약',
  'drift-fix': '문서 어긋남의 고칠 문장 제안',
  'doc-kind': '문서의 갈래 제안',
}
/** 종류마다 무엇을 보내는지 한 줄. 사용자는 이 글을 보고 승인합니다. 여기 없는 것은 보내지 않습니다 */
export const LLM_KIND_SENDS: Record<LlmKind, string> = {
  'question-suggest': '질문의 낱말, 있는 카테고리 이름, 보기 자료의 파일 이름과 글 앞부분',
  'category-polish': '카테고리 이름과 낱말(폴더나 저장소 이름에서 온 것일 수 있음), 든 자료의 파일 이름(자료의 글과 경로는 보내지 않음)',
  'item-summary': '자료의 파일 이름과 읽어 낸 글(길면 앞부분만)',
  'drift-fix': '문서의 파일 이름, 어긋난 줄과 그 앞뒤 몇 줄, 이름, 도구가 본 근거와 추정(코드의 경로, 주소, 비슷한 이름이 들 수 있음), 코드에서 마지막으로 보인 곳의 경로',
  'doc-kind': '문서의 파일 이름과 첫 제목(글은 보내지 않음), 갈래 이름',
}

export const LlmProviderParam = z.object({ provider: z.enum(LLM_PROVIDERS) }).strict()
export const LlmKindParam = z.object({ kind: z.enum(LLM_KINDS) }).strict()

export const LlmKeyBody = z.object({ key: z.string().trim().min(20, '키가 너무 짧습니다').max(400, '키가 너무 깁니다').regex(/^\S+$/, '키에 빈칸이 있으면 안 됩니다') }).strict()

const modelId = z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, '모델 이름에 쓸 수 없는 글자가 있습니다')
export const LlmSettingsBody = z
  .object({
    activeProvider: z.enum(LLM_PROVIDERS).optional(),
    /** null 이면 기본 모델로 되돌립니다 */
    anthropicModel: modelId.nullable().optional(),
    openaiModel: modelId.nullable().optional(),
  })
  .strict()

export const LlmStatus = z.object({
  /** 지금 LLM 기능을 쓸 수 있는가(쓸 곳에 키가 있음) */
  connected: z.boolean(),
  /** 지금 쓰는 곳. 키가 하나도 없으면 null */
  active: z.enum(LLM_PROVIDERS).nullable(),
  providers: z.array(
    z.object({
      id: z.enum(LLM_PROVIDERS),
      label: z.string(),
      hasKey: z.boolean(),
      /** 키를 넣은 때. 키 자체는 다시 보이지 않습니다 */
      savedAt: z.string().nullable(),
      model: z.string(),
      defaultModel: z.string(),
      /** 고를 수 있는 모델(다른 이름을 직접 적을 수도 있습니다) */
      models: z.array(z.object({ id: z.string(), label: z.string() })),
      /** 보내는 곳의 주소(호스트) */
      host: z.string(),
      note: z.string().nullable(),
    }),
  ),
  /** 키를 둔 파일(이 PC의 경로) */
  keyFile: z.string(),
  kinds: z.array(
    z.object({
      kind: z.enum(LLM_KINDS),
      label: z.string(),
      sends: z.string(),
      /** '다시 묻지 않기'로 정해 둔 때. 아니면 null */
      consentAt: z.string().nullable(),
      /** 지금까지 받아 둔 제안 수 */
      results: count,
    }),
  ),
  usage: z.object({ calls: count, inputTokens: count, outputTokens: count }),
})
export type LlmStatus = z.infer<typeof LlmStatus>

export const LlmTestResponse = z.object({ ok: z.boolean(), message: z.string(), model: z.string(), inputTokens: count, outputTokens: count })
export type LlmTestResponse = z.infer<typeof LlmTestResponse>

const subjects = z.array(z.string().min(1).max(400)).min(1).max(20)
export const LlmPlanBody = z.object({ kind: z.enum(LLM_KINDS), subjects }).strict()
export const LlmRunBody = z
  .object({
    kind: z.enum(LLM_KINDS),
    subjects,
    /** 이번 전송을 승인함. '다시 묻지 않기'가 켜져 있으면 없어도 됩니다 */
    approved: z.boolean().default(false),
    /** 이 종류는 다시 묻지 않기 */
    remember: z.boolean().default(false),
  })
  .strict()

export const LlmPlan = z.object({
  kind: z.enum(LLM_KINDS),
  label: z.string(),
  sends: z.string(),
  provider: z.enum(LLM_PROVIDERS),
  providerLabel: z.string(),
  host: z.string(),
  model: z.string(),
  /** 보낼 건수(호출 수) */
  count,
  /** 그 안에 든 자료 수 */
  items: count,
  chars: count,
  /** 대략의 토큰 수(보내는 글 + 받을 답의 어림) */
  estTokens: count,
  /** '다시 묻지 않기'가 켜져 있는가(켜져 있으면 묻지 않고 보냅니다) */
  standing: z.boolean(),
  lines: z.array(z.object({ subject: z.string(), title: z.string(), chars: count, estTokens: count, items: count, note: z.string().nullable(), /** 보내는 것을 한 줄씩(doc-kind: 파일 이름과 첫 제목). 다른 종류는 없습니다 */ parts: z.array(z.string()).optional() })),
  /** 보내지 않는 것과 까닭(격리 · 비밀 값 의심 · 글 없음 등) */
  skipped: z.array(z.object({ subject: z.string(), title: z.string(), reason: z.string() })),
})
export type LlmPlan = z.infer<typeof LlmPlan>

/** 종류마다 다른 제안의 내용. 쓰지 않는 칸은 null */
export const LlmSuggestion = z.object({
  /** question-suggest: create(새 카테고리) · existing(있는 카테고리) · unplaced(자리 없이 둠) */
  action: z.enum(['create', 'existing', 'unplaced']).nullable(),
  /** question-suggest · category-polish: 제안하는 이름 */
  name: z.string().nullable(),
  /** question-suggest(existing): 있는 카테고리 */
  categoryId: z.string().nullable(),
  /** category-polish: 한두 문장 설명 */
  description: z.string().nullable(),
  /** item-summary: 한 줄 요약 */
  summary: z.string().nullable(),
  /** drift-fix: 고친 문장 */
  sentence: z.string().nullable(),
  /** doc-kind: 문서마다 제안하는 갈래(가릴 수 없으면 null). 기본값이 없으면 앞서 저장한 제안을 읽지 못합니다 */
  docKinds: z.array(z.object({ itemId: z.string(), kind: z.enum(DOC_KIND_KEYS).nullable() })).nullable().default(null),
  /** 왜 그렇게 봤는지 한두 문장 */
  reason: z.string(),
})
export type LlmSuggestion = z.infer<typeof LlmSuggestion>

export const LlmResult = z.object({
  id: z.string(),
  kind: z.enum(LLM_KINDS),
  subject: z.string(),
  suggestion: LlmSuggestion,
  confidence: z.enum(['high', 'medium', 'low']),
  /** 누가 냈나 — 늘 'llm' */
  decidedBy: z.literal('llm'),
  provider: z.string(),
  model: z.string(),
  inputTokens: count,
  outputTokens: count,
  at: z.string(),
  /** 자료의 내용이 그 뒤에 바뀌었는가(앞선 판을 보고 낸 제안) */
  stale: z.boolean(),
})
export type LlmResult = z.infer<typeof LlmResult>

export const LlmRunResponse = z.object({
  results: z.array(LlmResult),
  failed: z.array(z.object({ subject: z.string(), title: z.string(), reason: z.string() })),
  skipped: z.array(z.object({ subject: z.string(), title: z.string(), reason: z.string() })),
  inputTokens: count,
  outputTokens: count,
})
export type LlmRunResponse = z.infer<typeof LlmRunResponse>

export const LlmResultsBody = z.object({ kind: z.enum(LLM_KINDS), subjects: z.array(z.string().min(1).max(400)).max(300) }).strict()
export const LlmResultsResponse = z.object({ results: z.array(LlmResult) })
export type LlmResultsResponse = z.infer<typeof LlmResultsResponse>
