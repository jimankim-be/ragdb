import { REAL_PATHS } from '../screens'

/**
 * 길 지도(홈) · 네 걸음 띠(넣기 · 살펴보기 · 묶음) · 영수증 끝의 '이제 할 수 있는 것'에 나오는 **모든 문장**.
 * 화면은 여기 것만 쓴다 — 같은 문장을 다른 파일에 다시 적지 않는다(화면마다 말이 달라지지 않게).
 *
 * 적지 않는 것: 걸리는 시간의 어림, 권하는 낱말, 프로그램이 모르는 수.
 */

export const NUMBER_MARKS = ['①', '②', '③', '④', '⑤'] as const
export const LLM_FREE = 'LLM 없이 됩니다'
export const NEEDS_DATA = '자료를 넣으면 열립니다'
export const EFFECT_LEAD = '이걸 하면'
export const DONE_MARK = '✓'

export type PlaceKey = 'add' | 'search' | 'organize' | 'dataset' | 'claude'

export interface PlaceText {
  key: PlaceKey
  name: string
  /** '하면 되는 것' 한 줄 */
  effect: string
  llmFree: boolean
  action: string
  to: string
  second?: { action: string; to: string }
}

/** 길 지도의 다섯 곳. 차례와 번호는 왼쪽 메뉴의 묶음(REAL_MENU 의 step)과 같다 */
export const PLACES: readonly PlaceText[] = [
  {
    key: 'add',
    name: '자료 넣기',
    effect: '하면 낱말로 찾을 수 있고, 알아서 카테고리로 나뉩니다',
    llmFree: true,
    action: '자료 넣기',
    to: REAL_PATHS.drop,
  },
  {
    key: 'search',
    name: '찾아보기',
    effect: '하면 받은 글에서 낱말이 든 자리를 바로 찾습니다',
    llmFree: true,
    action: '찾아보기',
    to: REAL_PATHS.search,
  },
  {
    key: 'organize',
    name: '정리 확인',
    effect: '하면 잘못 나뉜 것을 바로잡을 수 있습니다',
    llmFree: false,
    action: '카테고리 보기',
    to: REAL_PATHS.categories,
    second: { action: '질문함 열기', to: REAL_PATHS.inbox },
  },
  {
    key: 'dataset',
    name: '데이터세트 만들기',
    effect: '하면 쓸 자료만 골라 담은 묶음이 생깁니다',
    llmFree: false,
    action: '데이터세트 만들기',
    to: REAL_PATHS.datasetCompose,
  },
  {
    key: 'claude',
    name: '내 Claude에 붙이기',
    effect: '하면 내 Claude가 이 자료를 찾아 읽고 답합니다',
    llmFree: false,
    action: '붙이는 방법 보기',
    to: REAL_PATHS.connectClaude,
  },
]

/** 곳의 번호 표시(①~⑤) */
export function placeMark(key: PlaceKey): string {
  return NUMBER_MARKS[PLACES.findIndex((place) => place.key === key)] ?? ''
}

/** 체크가 켜졌을 때 칸에 적는 말. 서버 값인지 이 브라우저의 기억인지가 말에 드러난다 */
export const PLACE_DONE = {
  add: '받은 자료가 있습니다',
  search: '이 브라우저에서 찾아봤습니다',
  organizeAnswered: '이 브라우저에서 질문에 답했습니다',
  organizeSeen: '이 브라우저에서 카테고리를 열어 봤습니다',
  dataset: '만든 데이터세트가 있습니다',
  claude: '내 Claude가 읽어 간 기록이 있습니다',
  claudeRemembered: '내 Claude가 읽어 간 기록을 이 브라우저가 전에 봤습니다',
} as const

const COUNT_WORDS = ['한', '두', '세', '네', '다섯'] as const

export const MAP = {
  title: '길 지도',
  lead: '아래 다섯 곳을 차례로 지나면 내 Claude가 내 자료로 답하게 됩니다.',
  now: '지금',
  loading: '길 지도를 불러오는 중…',
  /** 개수는 한글로 적는다(서버가 센 값이 아니다). 1~5 밖이면 빈 글 */
  count: (n: number) => (COUNT_WORDS[n - 1] === undefined ? '' : `다섯 곳 가운데 ${COUNT_WORDS[n - 1]} 곳 지남`),
  /** 접힌 길 지도에서 지금 할 하나의 머리말 */
  goal: '다음 할 일',
  /** 화면 읽개용. 지난 곳의 알약에 붙인다 */
  passed: '(지남)',
  /** 확인하지 못한 곳만 적는다(확인한 곳까지 '못 했다'고 하지 않는다) */
  unknown: (keys: readonly PlaceKey[]) =>
    keys.length === 0 ? '' : `${keys.map(placeMark).join('와 ')}는 지금 확인하지 못했습니다`,
  browserNote: '②와 ③의 표시는 이 브라우저가 기억하는 것입니다. 다른 브라우저에서는 꺼져 보입니다.',
  claudeLink: '전송 기록 보기',
  open: '펼치기',
  fold: '접기',
  dismiss: '치우기',
  skip: '길 지도 없이 쓰기',
  dismissed: "길 지도를 치웠습니다. 홈 맨 아래의 '길 지도 다시 보기'로 돌아옵니다.",
  allDone: "다섯 곳을 모두 지났습니다. 길 지도는 다음부터 보이지 않습니다. 홈 맨 아래의 '길 지도 다시 보기'로 돌아옵니다.",
  bringBack: '길 지도 다시 보기',
} as const

export type StepNumber = 1 | 2 | 3 | 4

/** 넣기의 네 걸음. 끝 숫자 4는 바뀌지 않는다 */
export const STEPS = [
  { name: '어디를 볼까요', effect: '고른 곳을 읽기만 해서 살펴봅니다. 아직 아무것도 받지 않습니다.', llmFree: false },
  { name: '살펴보기', effect: '무엇이 얼마나 있는지 받기 전에 압니다.', llmFree: false },
  { name: '받을 것 정하기', effect: '받은 글을 읽어 낱말로 찾을 수 있게 하고, 카테고리로 나눕니다.', llmFree: true },
  { name: '받기', effect: '받기가 끝나면 찾기 · 질문함 · 카테고리에서 이 자료를 볼 수 있습니다.', llmFree: false },
] as const

export const BAND = {
  label: '넣기의 네 걸음',
  /** 화면 읽개용. '끝남'이라고 적지 않는다 — 묶음 화면의 알약 줄이 그 글자를 쓴다 */
  doneSpoken: '(마침)',
  started: '받기를 시작한 묶음이 있습니다. 진행과 영수증은 아래 묶음 줄에서 봅니다.',
  inside: '받기 안에서 하는 일',
  /** 화면 읽개용. 알약 줄에서 지금 하는 일 뒤에 붙인다(눈에는 색과 굵기로 보인다) */
  insideNow: '(지금)',
  /** 묶음 화면의 막대 셋(받기 안의 일). 번호를 붙이지 않는다 — '④ 받기' 옆에 '1. 받기'가 서지 않게 */
  bars: { receive: '파일 받기', read: '글 읽어 내기', index: '찾을 수 있게 색인' },
} as const

/** '이걸 하면' 한 줄의 글 */
export function effectLine(step: StepNumber): string {
  const one = STEPS[step - 1]
  // 'LLM 없이 됩니다'를 붙일 때는 문장 끝의 마침표를 뗀다('…나눕니다. · LLM …'이 되지 않게).
  return one.llmFree ? `${EFFECT_LEAD} — ${one.effect.replace(/\.$/, '')} · ${LLM_FREE}` : `${EFFECT_LEAD} — ${one.effect}`
}

/** 문장 몇 개는 길 지도 밖의 화면도 쓴다 */
export const SHORT = {
  placesHint: '체크하고 아래 단추를 누르면 됩니다.',
  receiveHint: '체크한 것만 받습니다. 받지 않은 것은 둔 것 목록에 남습니다.',
  /** 새로 들어온 자료가 있는 영수증에만 적는다. 나누는 일이 끝났는지는 말하지 않는다(아래 구역이 말한다) */
  receiptNote: "새로 받은 자료는 카테고리로 나뉩니다. 어떻게 나뉘었는지는 아래 '이제 할 수 있는 것'에서 봅니다.",
} as const

/**
 * 넣기에서 여러 곳을 한 번에 살펴보고 받는 화면(걸음 ① 의 체크 · 걸음 ② · ③ · 받은 뒤)의 문장.
 * 수는 화면이 글로 만들어 넘긴다. 걸리는 시간의 어림, 권하는 낱말, 프로그램이 모르는 수는 적지 않는다.
 */
export const MULTI = {
  // 걸음 ① 넣기
  checkLabel: (label: string) => `${label} 살펴볼 곳에 넣기`,
  start: (n: string) => `${n}곳 살펴보기 →`,
  startNone: '살펴보기 →',
  startWhy: '살펴볼 곳을 하나 이상 체크해 주세요.',
  startQueue: '한 번에 2곳씩 살펴봅니다. 나머지는 차례를 기다립니다.',
  readOnly: '살펴보기는 읽기만 합니다. 받기 전까지는 아무것도 바뀌지 않습니다.',
  /** 한 번에 살펴볼 수 있는 곳의 수를 넘겨 체크했을 때(단추를 끄고 적는다) */
  startTooMany: (max: string) => `한 번에 ${max}곳까지 살펴볼 수 있습니다. 체크를 줄여 주세요.`,
  /** n 은 아직 할 것이 남은 곳의 수(받기를 보내지 않았고, 받을 것이 없어 마무리한 곳도 아닌 곳) */
  resume: (n: string) => `살펴보던 곳이 ${n}곳 있습니다.`,
  resumeAction: '이어 보기',
  /** 살펴보던 묶음이 있는데 새로 시작하려 할 때 한 번 묻는다 */
  restartAsk: (n: string) =>
    `살펴보던 ${n}곳을 그만두고 새로 살펴봅니다. 같은 곳을 다시 살펴보면 앞의 살펴본 결과와 [직접 고르기]에서 고른 것은 지워집니다. 받은 것과 원래 파일은 그대로입니다.`,
  restartYes: '새로 살펴보기',
  restartNo: '그만두기',

  // 새 화면 공통
  title: '여러 곳 살펴보기',
  /** 묶음에 곳이 하나뿐일 때의 제목 */
  titleOne: '살펴보기',
  nameUnknown: '(이름을 아직 모릅니다)',
  backToAdd: '넣기로 돌아가기',
  /** 이 목록(묶음의 기억)을 지우고 넣기로 간다. 살펴본 결과와 받은 것은 그대로다 */
  closeToAdd: '이 목록 닫고 넣기로',
  /** 줄마다 되풀이되는 단추의 이름(화면 읽개용) — 어느 곳의 단추인지 앞에 붙인다 */
  rowAction: (label: string, action: string) => `${label} — ${action}`,
  empty: '살펴보던 곳이 없습니다.',
  allGone: '살펴보던 곳의 결과가 모두 지워졌습니다. 같은 곳을 다시 살펴봤거나 데이터 폴더가 바뀌었습니다.',
  emptyAction: '넣기에서 곳 고르기',

  // 걸음 ② 살펴보는 중
  progress: (total: string, done: string) => `${total}곳 가운데 ${done}곳을 다 살펴봤습니다.`,
  lookReadOnly: '읽기만 합니다. 이름·크기·고친 날만 보고, 아무것도 받거나 옮기지 않습니다.',
  rowQueued: '차례를 기다리는 중입니다. 한 번에 2곳까지 살펴봅니다.',
  rowStarting: '시작하는 중…',
  rowBlocked: '다른 살펴보기가 끝나기를 기다리는 중입니다. 끝나면 저절로 시작합니다.',
  rowStartFailed: '살펴보기를 시작하지 못했습니다.',
  rowLost: '이 곳을 다시 찾지 못했습니다. 넣기에서 다시 골라 주세요.',
  rowLoading: '불러오는 중…',
  rowGone: '이 살펴보기의 결과가 없습니다. 같은 곳을 다시 살펴봤다면 앞의 결과는 지워집니다.',
  /** 화면은 파일 수를 굵게 적으려고 앞 · 뒤를 따로 쓴다 */
  rowRunning: {
    head: (step: string) => `${step} · 지금까지 파일 `,
    tail: (folders: string) => ` · 폴더 ${folders}`,
  },
  /** 막 시작해 아직 센 것이 없을 때(파일 0 · 폴더 0 이라고 적지 않는다) */
  rowRunningStart: (step: string) => `${step} · 세기 시작하는 중`,
  rowDone: (total: string, pick: string, leave: string) => `${total}개 — 받을 만한 것 ${pick} · 두는 것 ${leave}`,
  /** 이미 받기로 넘긴 것이 있는 끝난 줄(N = H + M + K 가 글에서도 맞게) */
  rowDoneHanded: (total: string, handed: string, pick: string, leave: string) =>
    `${total}개 — 받기로 넘긴 것 ${handed} · 받을 만한 것 ${pick} · 두는 것 ${leave}`,
  rowFailed: '살펴보기를 끝내지 못했습니다. 아무것도 받지 않았습니다.',
  rowFailedUnknown: '까닭을 알 수 없습니다.',
  rowCanceled: '살펴보기를 멈췄습니다. 아무것도 받지 않았습니다.',
  cancel: '그만 살펴보기',
  canceling: '멈추는 중…',
  again: '다시',
  againGone: '다시 살펴보기',
  reload: '다시 불러오기',
  remove: '빼기',
  lookNext: '다 살펴보면 이 화면이 받을 것을 정하는 모습으로 바뀝니다.',
  lookLeave:
    "다른 화면에 다녀와도 됩니다. 넣기의 '이어 보기'로 돌아옵니다. 차례를 기다리는 곳은 이 화면이 열려 있을 때 시작합니다.",
  lookDone: '살펴보기가 끝났습니다. 받을 곳을 정해 주세요.',
  noneDone: '살펴본 곳이 없습니다. 실패한 곳은 [다시]로 다시 살펴보거나, 넣기에서 다른 곳을 골라 주세요.',

  // 걸음 ③ 받을 것 정하기
  pickLead: (n: string) => `${n}곳을 다 살펴봤습니다. 받을 곳을 체크해 주세요.`,
  pickFailed: (n: string) =>
    `살펴보지 못한 곳이 ${n}곳 있습니다. [다시]로 다시 살펴보는 동안에는 받기가 잠깐 멈춥니다. 체크와 고른 것은 그대로 남습니다.`,
  rowCheckLabel: (label: string) => `${label}에서 받기`,
  /** 화면은 pick 을 굵게 적으려고 앞 · 가운데 · 뒤를 따로 쓴다 */
  rowPick: { head: (total: string) => `${total}개 가운데 `, pick: (pick: string) => `${pick}개`, tail: '를 받습니다' },
  rowPickMore: {
    head: (total: string, handed: string) => `${total}개 가운데 ${handed}개는 받기로 넘겼고 `,
    pick: (pick: string) => `${pick}개`,
    tail: '를 더 받습니다',
  },
  rowPickNone: (total: string) => `${total}개 가운데 받을 만한 것이 없습니다`,
  rowPickNoneHanded: (total: string, handed: string) => `${total}개 가운데 ${handed}개는 받기로 넘겼고 더 받을 것이 없습니다`,
  rowLeave: (leave: string) => `두는 것 ${leave}`,
  rowAlready: (already: string) => `(이 곳에서 이미 받은 것 ${already} 포함)`,
  /** 받으려는 수 안에 저장소가 한 줄씩 들어 있을 때 줄 끝에 붙인다 */
  rowRepos: (repos: string) => `저장소 ${repos}개 포함`,
  rowTruncated: '파일이 너무 많아 30만 줄에서 멈췄습니다. 그 뒤의 것은 살펴보지 못했습니다.',
  rowRepoLimit: (repos: string, max: string) =>
    `저장소 ${repos}개 가운데 ${max}개까지만 한 번에 시작합니다. 남은 저장소는 「둔 것」에 남고, '이 곳만 따로 열기'에서 이어서 받습니다.`,
  rowShort: '이 곳만으로도 남은 공간이 모자랍니다.',
  expand: '직접 고르기 ▸',
  fold: '접기 ▾',
  openAlone: '이 곳만 따로 열기',
  receiveTitle: '받기',
  sum: { head: (places: string) => `${places}곳에서 `, pick: (pick: string) => `${pick}개`, tail: '를 받으려고 합니다' },
  sumLeave: (leave: string) => `두는 것 ${leave}`,
  sumUnchecked: (n: string) => `나머지 ${n}곳은 받지 않습니다`,
  /** 단추의 '개'와 받은 뒤의 건수가 달라지는 까닭을 미리 적는다 */
  sumRepos: (repos: string) =>
    `저장소 ${repos}개 포함 — 저장소는 여기서 1개로 세지만, 받으면 안의 파일 수만큼 받아집니다. 그래서 받은 뒤의 수는 더 많을 수 있습니다.`,
  estimateWaiting: '용량을 어림하는 중…',
  estimate: { head: '복사하면 데이터 폴더에 약 ', mid: ' 이 더 듭니다. 데이터 폴더가 있는 디스크의 남은 공간은 ', tail: ' 입니다.' },
  estimateNoFree: '잴 수 없었습니다',
  estimateReposUnknown: '저장소의 크기는 세지 않았습니다(더 들 수 있습니다)',
  storageNote:
    "보관 방식은 기본값대로입니다(보통 파일은 복사, 저장소의 파일은 위치만 기억). 바꾸려면 '이 곳만 따로 열기'에서 받아 주세요.",
  short: (copy: string, free: string) =>
    `남은 공간이 모자랍니다. 복사하면 약 ${copy} 이 더 드는데 남은 공간은 ${free} 입니다. 곳의 체크를 끄거나 [직접 고르기]에서 받을 것을 줄여 주세요. 위치만 기억하는 방식으로 받으려면 '이 곳만 따로 열기'에서 받아 주세요.`,
  receive: (pick: string) => `${pick}개 받기 →`,
  receiveWhy: '받을 곳을 체크해 주세요. 받을 만한 것이 없는 곳은 [직접 고르기]에서 골라야 체크할 수 있습니다.',
  finish: '살펴보기만 하고 끝내기',
  finishNote: '살펴본 결과는 「둔 것」에 남습니다.',
  assure: [
    '받지 않은 것은 「둔 것」에 남습니다.',
    '받은 뒤에도 묶음째 되돌릴 수 있습니다.',
    '원래 파일은 건드리지 않습니다.',
  ],

  // 받기를 누른 뒤
  sending: (done: string, total: string) =>
    `받기를 시작하는 중입니다(${done}/${total}). 이 화면을 닫지 말아 주세요. 곳마다 다시 확인한 뒤에 시작하므로 조금 걸릴 수 있습니다.`,
  receiveSending: '받기를 시작하는 중…',
  rowSendWaiting: '차례를 기다리는 중',
  rowSending: '받기를 시작하는 중…',
  rowSent: '받기를 시작했습니다',
  rowSentNoBatch: '받기로 넘겼습니다. 시작한 묶음은 넣기의 받는 중에서 봅니다.',
  rowBatchName: (no: string, label: string) => `묶음 #${no} · ${label}`,
  rowBatchCount: (n: string) => ` · ${n}개`,
  rowBatch: '누르면 진행과 영수증이 보입니다',
  rowSkipped: '시작하지 못한 것이 있습니다. 나머지는 시작했습니다.',
  rowReceiveFailed: '받기를 시작하지 못했습니다. 이 곳은 아무것도 받지 않았습니다.',
  sentLead: (total: string, started: string) => `${total}곳 가운데 ${started}곳의 받기를 시작했습니다.`,
  sentFailed: (n: string) => `시작하지 못한 곳이 ${n}곳 있습니다.`,
  sentAll: '넣기에서 받는 중인 묶음 모두 보기',
  sentLeft: '둔 것 보기',
} as const

export const NEXT = {
  title: '이제 할 수 있는 것',
  /** 받았지만 모두 이미 있던 자료일 때(영수증의 '이미 있던 것'이 1 이상) */
  nothingNew: '이번 묶음으로 새로 들어온 자료는 없습니다. 아래는 이미 받아 둔 자료로 할 수 있는 일입니다.',
  /** 이번 묶음이 받은 것이 없을 때. 받아 둔 자료가 있는지는 이 화면이 모르므로 말하지 않는다 */
  nothingReceived: '이번 묶음으로 받은 자료가 없습니다.',
  searchLine: '받은 글에서 낱말로 찾습니다.',
  searchAction: '찾기 열기',
  questions: (n: string) => `질문 ${n}건에 답하기`,
  questionsLine: '어디에 둘지 못 정한 자료를 묻는 질문입니다.',
  inboxAction: '질문함 열기',
  categories: (n: string) => `카테고리 ${n}개에 자료가 있습니다`,
  categoriesPlain: '카테고리로 나뉜 모습 보기',
  categoriesAction: '카테고리 보기',
  sorting: '카테고리로 나누는 일이 아직 남아 있습니다. 카테고리나 질문함을 열면 이어서 나눕니다.',
  /** 다시 묻기를 그친 뒤. 지금도 남았다고 하지 않고, 마지막으로 본 것만 적는다 */
  sortingLast: '마지막으로 확인했을 때는 카테고리로 나누는 일이 남아 있었습니다. 지금은 끝났을 수 있습니다. 카테고리나 질문함을 열면 지금 모습이 보입니다.',
  scope: '질문과 카테고리의 수는 이 묶음만이 아니라 지금 보는 프로젝트 전체의 것입니다.',
  readFailed: (n: string) => `이번에 읽지 못한 것 ${n}개`,
  readFailedAction: '보기',
} as const
