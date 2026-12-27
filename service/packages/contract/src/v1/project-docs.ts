/**
 * /api/v1/projects/:id/docs · /space — 프로젝트의 형식과 문서 갈래.
 *
 *   GET   /api/v1/projects/:id/docs         형식, 갈래마다의 수, 고를 묶음, 알아서 해 둔 것의 수
 *   GET   /api/v1/projects/:id/docs/list    문서 줄(?kind= · ?group= · ?q=)
 *   GET   /api/v1/projects/:id/docs/auto    한 일 보기: 알아서 나눈 문서
 *   POST  /api/v1/projects/:id/docs/kind    이 갈래로(맞음 · 하나씩 · 고른 것 모두). kind 가 null 이면 갈래 없음으로
 *   POST  /api/v1/projects/:id/docs/refuse  이 갈래가 아님
 *   POST  /api/v1/projects/:id/docs/undo    방금 한 일 되돌리기(changeId)
 *   POST  /api/v1/projects/:id/docs/auto    알아서 나눈 것을 되돌리기 · 다시 나누기
 *   POST  /api/v1/projects/:id/docs/sync    멈춘 읽기 이어서 하기
 *   PATCH /api/v1/projects/:id/space        형식 · '확실한 것도 묻기' · 갈래 이름 · '필요 없음'
 *
 * 범위는 주소의 프로젝트입니다(X-Project 가 아님). 기본 프로젝트면 모두 409 입니다. GET 은 장부를 바꾸지 않습니다.
 * 화면의 손 사본은 web/src/real/api/project-docs.ts 입니다.
 */
import { z } from 'zod'

const count = z.number().int().nonnegative()
const itemId = z.string().regex(/^itm_[0-9a-z_]+$/, 'itm_ 로 시작하는 ID 여야 합니다')

// ───────────────────────────── 형식과 갈래(코드 안의 표) ─────────────────────────────

export const PROJECT_TYPE_KEYS = ['dev', 'basic'] as const
export type ProjectTypeKey = (typeof PROJECT_TYPE_KEYS)[number]

/** 두 형식의 갈래 열쇠 모두. flow · terms · received 는 함께 쓰므로 형식을 바꿔도 이어집니다 */
export const DOC_KIND_KEYS = ['design', 'flow', 'api', 'terms', 'domain', 'decided', 'received'] as const
export type DocKindKey = (typeof DOC_KIND_KEYS)[number]

/** 갈래를 두지 않기로 한 문서('그 밖의 문서'). 갈래가 아니지만 장부에는 갈래처럼 한 줄로 적습니다 */
export const DOC_KIND_OTHER = 'other'
/** 장부의 project_doc_kind.kind 에 들어가는 값 */
export const DOC_KIND_VALUES = [...DOC_KIND_KEYS, DOC_KIND_OTHER] as const
export type DocKindValue = (typeof DOC_KIND_VALUES)[number]

export interface DocKindDef {
  key: DocKindKey
  /** 원래 이름. 프로젝트마다 고칠 수 있습니다 */
  label: string
  /** 하나는 있어야 하는 갈래. 비면 한눈에의 '빠진 것'에 오릅니다 */
  required: boolean
}

export const PROJECT_TYPES: Record<ProjectTypeKey, { label: string; kinds: readonly DocKindDef[] }> = {
  dev: {
    label: '개발',
    kinds: [
      { key: 'design', label: '설계', required: false },
      { key: 'flow', label: '워크플로우', required: false },
      { key: 'api', label: 'API 명세', required: true },
      { key: 'terms', label: '용어', required: true },
      { key: 'domain', label: '업무 · 도메인', required: false },
      { key: 'received', label: '받은 자료', required: false },
    ],
  },
  basic: {
    label: '기본',
    kinds: [
      { key: 'decided', label: '정한 것', required: false },
      { key: 'flow', label: '절차', required: false },
      { key: 'terms', label: '용어', required: false },
      { key: 'received', label: '받은 자료', required: false },
    ],
  },
}

export const DOC_KIND_NAME_MAX = 20

/** 윗선. 화면이 글에 쓰므로 서버와 같은 값을 봅니다 */
export const DOC_LIMITS = {
  /** 한 번에 바꾸는 문서 수, 묶음 하나가 싣는 번호 수 */
  items: 500,
  /** 단서 묶음 · 제안 묶음을 합친 수, 폴더 묶음의 수 */
  groups: 20,
  folders: 20,
  /** 묶음 줄에 늘 보이는 파일 이름 수 */
  samples: 3,
  listPage: 50,
  listMax: 500,
  /** LLM 에 한 번에 묻는 문서 수와, 한 차례에 묻는 횟수 */
  askItems: 40,
  askSubjects: 20,
} as const

// ───────────────────────────── 까닭 ─────────────────────────────

/**
 * 갈래의 까닭. 장부에 남고, 화면과 LLM 이 읽는 글의 열쇠입니다.
 *   spec-*         명세 파일의 꼴                     folder-design  설계 폴더(adr · design · architecture)
 *   mail-outside   바깥 사람이 보낸 메일의 첨부          mail-unknown   메일 첨부인데 보낸 쪽을 가리지 못함
 *   name · title   파일 이름 · 첫 제목의 낱말           name-received  고객사_ · 외부_ · 수신_ 으로 시작하는 이름
 *   shape-*        안의 꼴(용어 표 · 순서도 · 구조 그림 · API 주소 여럿)
 *   pick           사람이 손으로 고름                  llm            LLM 의 제안을 사람이 받아들임
 */
export const DOC_CLUES = [
  'spec-openapi',
  'spec-proto',
  'spec-graphql',
  'folder-design',
  'mail-outside',
  'mail-unknown',
  'name',
  'title',
  'name-received',
  'shape-terms',
  'shape-flow',
  'shape-design',
  'shape-routes',
  'pick',
  'llm',
] as const
export type DocClue = (typeof DOC_CLUES)[number]

/** doc_look.spec */
export const DOC_SPECS = ['openapi', 'proto', 'graphql'] as const
export type DocSpec = (typeof DOC_SPECS)[number]
/** doc_look.shape */
export const DOC_SHAPES = ['terms-table', 'routes', 'flow-chart', 'design-chart'] as const
export type DocShape = (typeof DOC_SHAPES)[number]

const kindKey = z.enum(DOC_KIND_KEYS)
const kindValue = z.enum(DOC_KIND_VALUES)
const clue = z.enum(DOC_CLUES)

/** 문서가 있는 자리. repo 는 저장소의 label, source 는 저장소 밖일 때 수집 경로의 이름(저장소 안이면 null), folder 는 그 안의 폴더(맨 위면 빈 글) */
export const DocPlace = z.object({ repo: z.string().nullable(), source: z.string().nullable(), folder: z.string() })
export type DocPlace = z.infer<typeof DocPlace>

// ───────────────────────────── 형식 ─────────────────────────────

export const DocsSpace = z.object({
  type: z.enum(PROJECT_TYPE_KEYS),
  /** rule: 저장소가 있는지로 정함 · member: 사용자가 고름 */
  typeBy: z.enum(['rule', 'member']),
  /** 저장소가 있는데 저절로 정한 기본 형식에 머물러 있음. '개발 형식으로 바꾸기'를 권할 때 */
  suggestDev: z.boolean(),
  /** 확실한 것도 묻기 */
  askAll: z.boolean(),
  /** 지금 형식의 갈래. 화면의 차례입니다 */
  kinds: z.array(z.object({ key: kindKey, label: z.string(), original: z.string(), required: z.boolean(), notNeeded: z.boolean() })),
})
export type DocsSpace = z.infer<typeof DocsSpace>

/** 이름은 다른 갈래의 지금 이름 · 두 형식의 원래 이름 · 열쇠와 겹치면 400 입니다(서비스가 봅니다) */
export const UpdateSpaceBody = z
  .object({
    type: z.enum(PROJECT_TYPE_KEYS).optional(),
    askAll: z.boolean().optional(),
    /** null 이면 원래 이름으로 */
    names: z.partialRecord(kindKey, z.string().trim().min(1).max(DOC_KIND_NAME_MAX).nullable()).optional(),
    notNeeded: z.partialRecord(kindKey, z.boolean()).optional(),
  })
  .strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined), '바꿀 것을 하나 이상 주어야 합니다')
export type UpdateSpaceBody = z.infer<typeof UpdateSpaceBody>

// ───────────────────────────── 읽기 ─────────────────────────────

/**
 * 고를 묶음 하나.
 *   clue    같은 까닭으로 같은 갈래로 보이는 문서      llm  LLM 의 제안(까닭 칸은 '내 Claude 의 제안')
 *   near    뜻이 가까운 문서의 갈래로 짐작한 것. GET …/docs/near 에만 나오고 이 답(GET …/docs)에는 없습니다. clue 는 null
 *   folder  단서가 없는 문서를 폴더로 묶은 것. 갈래를 권하지 않으므로 kind 와 clue 가 null 입니다
 * confidence 는 시작하기의 묶음과 같은 값이라 화면의 순수 함수(starter/scatter.ts)를 그대로 씁니다. llm · near · folder 는 늘 ask 입니다.
 */
export const DocGroup = z.object({
  /** ?group= 에 그대로 싣습니다. 경로나 이름이 들지 않습니다 */
  key: z.string(),
  source: z.enum(['clue', 'llm', 'near', 'folder']),
  kind: kindKey.nullable(),
  clue: clue.nullable(),
  confidence: z.enum(['sure', 'likely', 'ask']),
  /** 걸린 낱말(name · title 일 때)이나 머리말(name-received 일 때. '고객사_'). 많은 차례로 4개까지 */
  words: z.array(z.string()),
  /** source 가 folder 일 때만 */
  place: DocPlace.nullable(),
  /** 자르지 않은 수 */
  count,
  /** 앞의 500개까지. 답할 때 이 번호를 그대로 보냅니다(보인 적 없는 문서가 끼지 않게) */
  itemIds: z.array(z.string()),
  /** 파일 이름 셋까지 */
  samples: z.array(z.string()),
})
export type DocGroup = z.infer<typeof DocGroup>

/**
 * total = kinds 의 합 + other + none.  reading 이 0 이면 none = groups(clue · llm)의 문서 수 + rest.count.
 * folder 묶음은 rest 를 나눠 보인 것이라 따로 더하지 않습니다.
 */
export const DocsResponse = z.object({
  projectId: z.string(),
  space: DocsSpace,
  /** 한눈에의 counts.docs 와 같습니다 */
  total: count,
  /** 갈래 없음(상투 문서와 '갈래 두지 않음'은 빼고) */
  none: count,
  /** 그 밖의 문서: LICENSE · CHANGELOG 따위와, 사용자가 갈래를 두지 않기로 한 것 */
  other: count,
  /** 남은 파일 수: 아직 읽지 않은 문서와 명세 후보, 확실하지만 아직 나누지 않은 문서 */
  reading: count,
  /** 남은 것이 있는데 맡은 일이 없음. 화면은 다시 묻기를 멈추고 [이어서 읽기]를 보입니다 */
  stalled: z.boolean(),
  /** 저장소에 고친 날을 묻는 중. reading 이 0 이 된 뒤에도 참일 수 있고, 그동안은 문서 줄의 changedAt 이 더 채워집니다 */
  dating: z.boolean(),
  /** space.kinds 의 차례 */
  kinds: z.array(z.object({ key: kindKey, count })),
  /** clue(확실 → 아마) → llm 을 합쳐 20개, 그 뒤에 folder 20개까지 */
  groups: z.array(DocGroup),
  /** 단서도 제안도 없는 문서 */
  rest: z.object({
    count,
    /** 그 가운데 LLM 에 아직 묻지 않았고 물을 수 있는 것 */
    askable: count,
    /** LLM 에 보낼 대상(POST /api/v1/llm/plan · run 의 subjects). 화면은 뜻을 풀지 않고 그대로 보냅니다 */
    subjects: z.array(z.object({ subject: z.string(), items: count })),
  }),
  auto: z.object({ count, undone: count, lastAt: z.string().nullable() }),
})
export type DocsResponse = z.infer<typeof DocsResponse>

export const DocsListQuery = z
  .object({
    /** all: 모든 문서 · none: 갈래 없음 · other: 그 밖의 문서 */
    kind: z.enum([...DOC_KIND_VALUES, 'all', 'none']).default('all'),
    /** DocGroup.key. 주면 그 묶음의 문서만(itemIds 와 같은 차례) */
    group: z.string().regex(/^[a-z0-9:_-]{1,60}$/, '묶음 열쇠의 모양이 아닙니다').optional(),
    q: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(DOC_LIMITS.listMax).default(DOC_LIMITS.listPage),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict()
export type DocsListQuery = z.infer<typeof DocsListQuery>

export const DocRow = z.object({
  itemId: z.string(),
  fileName: z.string(),
  place: DocPlace,
  /** 첫 제목. 없거나, 격리 · 비밀 의심이라 글을 내보이지 않는 문서면 null */
  title: z.string().nullable(),
  kind: kindValue.nullable(),
  /** 사람이나 프로그램이 정했을 때만. 상투 문서는 kind 가 other 이고 by 가 null 입니다 */
  by: z.enum(['rule', 'member']).nullable(),
  clue: clue.nullable(),
  suggestion: z.object({ kind: kindKey, clue, words: z.array(z.string()) }).nullable(),
  /** 절 수. 셀 수 없는 꼴이면 null */
  sections: count.nullable(),
  /** 저장소 안이면 마지막 커밋, 밖이면 파일을 고친 때. 모르면 null */
  changedAt: z.string().nullable(),
  /** 원본에서 사라짐 */
  vanished: z.boolean(),
  /** 코드와 다를 수 있음. open 은 곳의 수, days 는 코드가 며칠 뒤에 바뀌었는가 */
  stale: z.object({ open: count, days: count.nullable() }).nullable(),
})
export type DocRow = z.infer<typeof DocRow>

export const DocsListResponse = z.object({ total: count, rows: z.array(DocRow) })
export type DocsListResponse = z.infer<typeof DocsListResponse>

export const DocsAutoQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) }).strict()
export type DocsAutoQuery = z.infer<typeof DocsAutoQuery>

/** kept: 나눈 그대로 · undone: 되돌려 갈래 없음 · member: 그 뒤에 사람이 정함(now). 단추는 앞의 둘에만 있습니다 */
export const DOC_AUTO_STATES = ['kept', 'undone', 'member'] as const
export type DocAutoState = (typeof DOC_AUTO_STATES)[number]

/** 지금 형식의 갈래로 나눈 것만 셉니다. total = count + undone + member 인 줄 */
export const DocsAutoResponse = z.object({
  total: count,
  /** state 가 kept 인 수. 한눈에의 '알아서 해 둔 것'과 [모두 되돌리기]의 수 */
  count,
  undone: count,
  rows: z.array(z.object({ itemId: z.string(), fileName: z.string(), place: DocPlace, kind: kindKey, clue, at: z.string(), state: z.enum(DOC_AUTO_STATES), now: kindValue.nullable() })),
})
export type DocsAutoResponse = z.infer<typeof DocsAutoResponse>

// ───────────────────────────── 바꾸기 ─────────────────────────────

const itemIds = z.array(itemId).min(1).max(DOC_LIMITS.items)
const changeId = z.string().regex(/^kch_[0-9a-z_]+$/, 'kch_ 로 시작하는 ID 여야 합니다')

/** kind: 갈래 · other(갈래 두지 않음) · null(갈래 없음으로). 지금 형식에 없는 갈래면 400 */
export const DocsKindBody = z.object({ itemIds, kind: kindValue.nullable(), clue: clue.default('pick') }).strict()
export type DocsKindBody = z.infer<typeof DocsKindBody>
export const DocsRefuseBody = z.object({ itemIds, kind: kindKey, clue: clue.default('pick') }).strict()
export type DocsRefuseBody = z.infer<typeof DocsRefuseBody>
export const DocsUndoBody = z.object({ changeId }).strict()
export type DocsUndoBody = z.infer<typeof DocsUndoBody>
export const DocsAutoBody = z
  .object({
    /** undo: 갈래 없음으로 돌리고 다시 저절로 나누지 않음(kept 만) · redo: 되돌린 것을 다시(undone 만. 사람이 다른 갈래로 정한 것은 건드리지 않음) */
    action: z.enum(['undo', 'redo']),
    /** 없으면 모두 */
    itemIds: itemIds.optional(),
    /** undo 와 함께: 앞으로도 묻기. 같은 트랜잭션에서 askAll 을 켭니다 */
    askAll: z.literal(true).optional(),
  })
  .strict()
  .refine((body) => body.askAll === undefined || body.action === 'undo', 'askAll 은 undo 와 함께만 줄 수 있습니다')
export type DocsAutoBody = z.infer<typeof DocsAutoBody>

/** 바뀐 것이 없으면 changeId 는 null. 이 프로젝트에 보이는 문서가 아닌 번호는 조용히 빼고 세지 않습니다 */
export const DocsChangeResponse = z.object({ changeId: changeId.nullable(), changed: count })
export type DocsChangeResponse = z.infer<typeof DocsChangeResponse>
/** 그 뒤에 다시 바꾼 문서는 건드리지 않습니다. 처음의 changed 보다 작으면 그만큼 건너뛴 것입니다 */
export const DocsUndoResponse = z.object({ changed: count })
export type DocsUndoResponse = z.infer<typeof DocsUndoResponse>
export const DocsSyncResponse = z.object({ started: z.boolean(), reading: count })
export type DocsSyncResponse = z.infer<typeof DocsSyncResponse>

// ───────────────────────────── 한눈에의 문서 칸 ─────────────────────────────

/**
 * 하나는 있어야 하는 갈래가 비어 있는 까닭.
 *   waiting   그 갈래로 보이는 묶음이 답을 기다림(waiting 개)
 *   gone      있던 문서가 모두 원본에서 사라짐
 *   unsorted  갈래를 정하지 않은 문서가 남아 있어 그 안에 있을 수 있음(unsorted 개)
 *   none      갈래 없음도 0 인데 없음
 */
export const DOC_EMPTY_WHYS = ['waiting', 'gone', 'unsorted', 'none'] as const
export type DocEmptyWhy = (typeof DOC_EMPTY_WHYS)[number]

export const OverviewDocs = z.object({
  /** counts.docs 와 같습니다 */
  total: count,
  type: z.enum(PROJECT_TYPE_KEYS),
  kinds: z.array(z.object({ key: kindKey, label: z.string(), count })),
  none: count,
  other: count,
  reading: count,
  stalled: z.boolean(),
  /** 답을 기다리는 묶음(clue · llm)의 수와 거기 든 문서 수 */
  groups: z.object({ count, docs: count }),
  auto: z.object({ count, lastAt: z.string().nullable() }),
  empty: z.array(z.object({ kind: kindKey, label: z.string(), why: z.enum(DOC_EMPTY_WHYS), waiting: count, unsorted: count })),
})
export type OverviewDocs = z.infer<typeof OverviewDocs>
