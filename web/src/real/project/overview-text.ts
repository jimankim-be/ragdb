import { josa } from '../starter/text'
import type { DocKindKey } from '../api/project-docs'

/** 그 갈래의 문서가 없으면 내 Claude 가 어떻게 되는지. 하나는 있어야 하는 갈래만 적는다 */
const EMPTY_WHY: Partial<Record<DocKindKey, string>> = {
  api: '내 Claude가 주소의 쓰임을 코드만 보고 짐작하게 됩니다',
  terms: '내 Claude가 낱말의 뜻을 짐작하게 됩니다',
}

/**
 * 프로젝트 화면의 머리 · 「한눈에」의 표와 오른쪽 칸 · 홈의 프로젝트 줄에 나오는 문장.
 * 다른 탭과 함께 쓰는 문장은 text.ts 에 있다. 수는 화면이 formatCount 로 글로 만들어 넘긴다.
 */
export const OVERVIEW = {
  head: {
    crumb: '프로젝트',
    /** 0 인 '그 밖'은 뺀다 */
    counts: (repos: string, docs: string, code: string, other: string | null) => `저장소 ${repos} · 문서 ${docs} · 코드 파일 ${code}${other === null ? '' : ` · 그 밖 ${other}`}`,
    received: (when: string) => ` — 마지막으로 받은 때 ${when}`,
    find: '흩어진 것 다시 찾기',
    /** 위쪽 띠에서 이 프로젝트를 보고 있지 않을 때, 탭 아래의 한 줄 */
    away: "위쪽 띠에서는 다른 프로젝트를 보고 있습니다. '바꿔서 …'를 누르면 이 프로젝트로 바뀌고, 그 동안 처음 받는 자료는 여기에도 이어집니다.",
    awayBase: "위쪽 띠에서는 다른 프로젝트를 보고 있습니다. '바꿔서 …'를 누르면 기본 프로젝트로 바뀝니다.",
    switch: '바꿔서 자료 목록 보기',
  },

  next: {
    title: '다음 할 일',
    first: (group: string, n: string) => `${group} ${n} 가운데 먼저`,
    label: (text: string) => `다음 할 일 — ${text}`,
  },

  table: {
    title: '할 일 모두',
    what: '무엇',
    why: '까닭',
    act: '할 일',
    drift: '낡은 것',
    missing: '빠진 것',
    fresh: '새로 들어온 것',
    group: (name: string, n: string | null) => (n === null ? name : `${name} · ${n}`),
    rest: (n: string) => `그 밖에 ${n}`,
    all: '모두 보기',
    fold: '접기',
    foldLabel: (group: string, text: string) => `${group} — ${text}`,
    see: '보기',
    seeSwitch: '바꿔서 보기',
    link: '마저 잇기',
  },

  missing: {
    apis: (n: string) => `문서에 없는 API 주소 ${n}개`,
    apisNone: 'API 주소를 적은 문서가 없음',
    apisNoneWhy: (n: string) => `코드에는 주소 ${n}개가 있음`,
    envs: (n: string) => `문서에 없는 환경 변수 ${n}개`,
    inCode: '코드에는 있음 — ',
    /** 본보기 이름 뒤에 붙는다 */
    besides: (n: string) => ` 외 ${n}`,
    /** 저장소 이름 뒤에 붙는다. 영문 이름에도 어색하지 않게 조사를 쓰지 않는다 */
    repoAfter: ' — 말하는 문서가 없음',
    repoWhy: '이 프로젝트의 문서 어디에도 이 저장소의 이름이 없음',
    list: '목록 보기',
    hide: '목록 접기',
    repo: '저장소 보기',
    label: (what: string, text: string) => `${what} — ${text}`,
    pending: '다 견준 뒤에 셉니다',
    colName: '이름',
    colRepo: '저장소',
    colPlace: '자리',
    cut: (n: string) => `앞의 ${n}개만 보입니다.`,
    listNone: '지금은 해당하는 것이 없습니다.',
    more: (n: string) => `이런 줄이 ${n}개 더 있습니다. 위의 것을 정리하면 이어서 보입니다.`,
  },

  /** 하나는 있어야 하는 갈래가 비었을 때. label 은 이 프로젝트에서 쓰는 갈래의 이름 */
  empty: {
    none: (label: string) => `${label} 문서가 없음`,
    noneWhy: (kind: DocKindKey) => EMPTY_WHY[kind] ?? null,
    waitingWhy: (label: string, n: string) => `${label}${josa(label, '로')} 보이는 문서 ${n}개가 있음`,
    goneWhy: '있던 문서가 원본에서 사라짐',
    unsorted: (label: string) => `${label}${josa(label, '로')} 나눈 문서가 없음`,
    unsortedWhy: (n: string) => `갈래를 정하지 않은 문서 ${n}개 가운데 있을 수 있습니다`,
    pick: '문서 고르기',
    answer: '묶음에 답하기',
    notNeeded: '필요 없음',
    did: (label: string) => `${label} 문서를 필요 없음으로 두었습니다. 이제 빠진 것으로 세지 않습니다.`,
    undone: (label: string) => `${label} 문서를 다시 빠진 것으로 셉니다.`,
  },

  docs: {
    title: '채워진 정도',
    total: (n: string) => `문서 ${n}`,
    reading: (n: string) => `읽는 중 — 남은 것 ${n}`,
    stalled: (n: string) => `문서 읽기가 멈췄습니다 — 남은 것 ${n}`,
    resume: '「문서」에서 이어 읽기',
    none: (n: string) => `갈래 없음 ${n}`,
    groups: (n: string) => `묶음 ${n}개에 답하기`,
    see: '문서 보기',
    /** 표에 줄이 없고 고를 묶음만 남았을 때 */
    left: (n: string) => `갈래를 고를 문서가 ${n}개 있습니다.`,
    auto: (n: string, when: string | null) => `알아서 해 둔 것 — 갈래가 확실한 문서 ${n}개를 나눔${when === null ? '' : ` · ${when}`}`,
    toAuto: '한 일 보기',
  },

  /** 한눈에의 조회가 실패했을 때 */
  retry: '다시 불러오기',

  foot: {
    checked: (when: string) => `마지막으로 견준 때 ${when}`,
    again: '다시 견주기',
    running: '견주는 중입니다.',
    noDocs: '이 프로젝트에는 코드와 견줄 문서가 없습니다.',
  },

  side: {
    label: '이 프로젝트의 자료',
    scope: '내 Claude가 보는 범위',
    given: '내주는 자료',
    held: '빠진 자료',
    heldWhy: '비밀 값 의심 · 격리',
    vanished: '원본에서 사라진 것',
    read: '마지막으로 읽어 간 때',
    readNone: '이 프로젝트만 붙인 Claude가 읽어 간 것이 최근 기록에 없습니다.',
    base: '자료 전체를 붙이는 곳:',
    made: '자료의 구성',
    repos: '저장소',
    docs: '문서',
    code: '코드 파일',
    other: '그 밖',
  },

  home: {
    title: '프로젝트에서 손볼 것',
    name: '프로젝트',
    drift: '낡은 것',
    missing: '빠진 것',
    fresh: '새 파일',
    unknown: '견주지 않음',
    more: (n: string) => `그 밖에 ${n}개 프로젝트`,
  },
} as const
