/**
 * 호환 요청의 표 — 화면의 훅(web/src/api)이 부르는 요청 27개와, 그 응답이 따라야 하는 스키마 정의의 이름.
 *
 * 이 표 하나를 세 곳이 읽습니다:
 *   scripts/gen-schema.ts      어떤 형식을 스키마의 뿌리로 뽑을지
 *   check/route-check.ts       앱에 등록된 요청을 부르고 응답을 어느 정의로 검사할지
 *   scripts/contract-check.ts  web 이 바뀌었을 때 어느 요청이 영향을 받는지
 *
 * stage: 'first' 는 첫 구현에서 내는 요청(빈 목록으로 내는 것 포함),
 * 'later' 는 첫 구현에서 내지 않는 요청(대화 대본, 데이터세트 하나, 질문에 답하기).
 * 검사는 stage 가 아니라 실제로 등록됐는지를 봅니다 — 등록되지 않은 요청은 건너뜁니다.
 */

export type CompatMethod = 'GET' | 'POST'

/** 주소에 ID 가 들어가는 요청: 어느 목록 응답에서 ID 를 얻는지와, 없는 ID 의 본보기 */
export interface RouteParam {
  /** 주소의 자리 이름. 예: itemId */
  name: string
  /** ID 를 얻을 목록 요청의 id */
  listRoute: string
  /** 목록 응답에서 첫 ID 를 꺼내는 길. 예: ['rows', 0, 'id'] */
  pick: ReadonlyArray<string | number>
  /** 없는 ID(404 와 { message } 를 확인하는 데 씁니다) */
  missing: string
}

export interface CompatRoute {
  id: string
  method: CompatMethod
  /** 등록되는 주소 모양. 예: /api/items/:itemId */
  path: string
  /** 응답이 따라야 하는 스키마 정의의 이름(화면의 형식 이름 그대로) */
  response: string
  /** 요청 본문의 정의 이름(POST) */
  request?: string
  stage: 'first' | 'later'
  /** 조건을 붙여 한 번 더 부를 주소(쿼리 문자열 포함) */
  samples?: readonly string[]
  param?: RouteParam
  /** 상태를 바꾸는 요청은 있는 ID 로 부르지 않습니다 */
  mutates?: boolean
  note?: string
}

export const COMPAT_ROUTES: readonly CompatRoute[] = [
  { id: 'summary', method: 'GET', path: '/api/summary', response: 'Summary', stage: 'first' },
  { id: 'home', method: 'GET', path: '/api/home', response: 'HomeOverview', stage: 'first' },
  {
    id: 'items',
    method: 'GET',
    path: '/api/items',
    response: 'ItemListResponse',
    stage: 'first',
    // q 는 제목·파일 이름·경로 일치입니다(본문 검색은 /api/v1/search).
    samples: ['/api/items?page=1&pageSize=5&sort=title', '/api/items?q=%EC%97%B0%EC%B2%B4%EB%A3%8C', '/api/items?quarantine=any&state=waiting'],
  },
  {
    id: 'item',
    method: 'GET',
    path: '/api/items/:itemId',
    response: 'ItemDetail',
    stage: 'first',
    param: { name: 'itemId', listRoute: 'items', pick: ['rows', 0, 'id'], missing: 'itm_contract_check_missing' },
  },
  { id: 'duplicates', method: 'GET', path: '/api/duplicates', response: 'DuplicatesResponse', stage: 'first' },
  { id: 'categories', method: 'GET', path: '/api/categories', response: 'CategoryTree', stage: 'first' },
  {
    id: 'category',
    method: 'GET',
    path: '/api/categories/:categoryId',
    response: 'CategoryDetail',
    stage: 'first',
    param: { name: 'categoryId', listRoute: 'categories', pick: ['categories', 0, 'id'], missing: 'cat_contract_check_missing' },
  },
  { id: 'questions', method: 'GET', path: '/api/questions', response: 'QuestionInbox', stage: 'first' },
  { id: 'suggestions', method: 'GET', path: '/api/suggestions', response: 'SuggestionList', stage: 'first' },
  { id: 'rules', method: 'GET', path: '/api/rules', response: 'Rulebook', stage: 'first' },
  { id: 'assumptions', method: 'GET', path: '/api/assumptions', response: 'AssumptionList', stage: 'first' },
  { id: 'dialogues', method: 'GET', path: '/api/dialogues', response: 'DialogueList', stage: 'later', note: '대화 대본은 가짜 서버 전용이라 첫 구현은 404 입니다' },
  {
    id: 'dialogue',
    method: 'GET',
    path: '/api/dialogues/:dialogueId',
    response: 'DialogueScript',
    stage: 'later',
    param: { name: 'dialogueId', listRoute: 'dialogues', pick: ['dialogues', 0, 'id'], missing: 'dlg_contract_check_missing' },
  },
  { id: 'sources', method: 'GET', path: '/api/sources', response: 'SourceList', stage: 'first' },
  {
    id: 'source',
    method: 'GET',
    path: '/api/sources/:sourceId',
    response: 'SourceDetail',
    stage: 'first',
    param: { name: 'sourceId', listRoute: 'sources', pick: ['sources', 0, 'id'], missing: 'src_contract_check_missing' },
  },
  { id: 'batches', method: 'GET', path: '/api/batches', response: 'BatchList', stage: 'first' },
  {
    id: 'batch',
    method: 'GET',
    path: '/api/batches/:batchId',
    response: 'Batch',
    stage: 'first',
    param: { name: 'batchId', listRoute: 'batches', pick: ['batches', 0, 'id'], missing: 'bat_contract_check_missing' },
  },
  { id: 'datasets', method: 'GET', path: '/api/datasets', response: 'DatasetList', stage: 'first' },
  {
    id: 'dataset',
    method: 'GET',
    path: '/api/datasets/:datasetId',
    response: 'DatasetDetail',
    stage: 'later',
    param: { name: 'datasetId', listRoute: 'datasets', pick: ['datasets', 0, 'id'], missing: 'ds_contract_check_missing' },
  },
  {
    id: 'readiness',
    method: 'GET',
    path: '/api/datasets/:datasetId/readiness',
    response: 'ReadinessResponse',
    stage: 'later',
    param: { name: 'datasetId', listRoute: 'datasets', pick: ['datasets', 0, 'id'], missing: 'ds_contract_check_missing' },
  },
  { id: 'outbox', method: 'GET', path: '/api/outbox', response: 'Outbox', stage: 'first' },
  { id: 'llm', method: 'GET', path: '/api/llm', response: 'LlmStatus', stage: 'first' },
  { id: 'settings', method: 'GET', path: '/api/settings', response: 'Settings', stage: 'first' },
  { id: 'activity', method: 'GET', path: '/api/activity', response: 'ActivityList', stage: 'first', samples: ['/api/activity?tab=ingest&limit=3'] },
  { id: 'members', method: 'GET', path: '/api/members', response: 'MemberList', stage: 'first' },
  { id: 'directory', method: 'GET', path: '/api/directory', response: 'Directory', stage: 'first' },
  {
    id: 'answer',
    method: 'POST',
    path: '/api/questions/:questionId/answer',
    response: 'AnswerResult',
    request: 'AnswerRequest',
    stage: 'later',
    mutates: true,
    param: { name: 'questionId', listRoute: 'questions', pick: ['questions', 0, 'id'], missing: 'q_contract_check_missing' },
  },
]

/** 스키마의 뿌리로 뽑을 형식 이름(응답과 요청 본문). 겹치는 이름은 한 번만 */
export function schemaRootTypes(routes: readonly CompatRoute[] = COMPAT_ROUTES): string[] {
  const names = new Set<string>()
  for (const route of routes) {
    names.add(route.response)
    if (route.request !== undefined) names.add(route.request)
  }
  return [...names].sort()
}

/** 스키마에 꼭 있어야 하는 여섯 정의 */
export const REQUIRED_DEFINITIONS = ['Summary', 'HomeOverview', 'ItemListResponse', 'ItemDetail', 'SourceList', 'BatchList'] as const

/** 주소 모양의 `:자리` 를 값으로 바꿉니다 */
export function fillPath(path: string, name: string, value: string): string {
  return path.replace(`:${name}`, encodeURIComponent(value))
}

/** 정의 이름 → 그 정의를 응답이나 본문으로 쓰는 요청 */
export function routesUsing(definition: string, routes: readonly CompatRoute[] = COMPAT_ROUTES): CompatRoute[] {
  return routes.filter((route) => route.response === definition || route.request === definition)
}
