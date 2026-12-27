import { josa } from './text'

/** 틀 '프로젝트 만들기'의 끝 화면에 나오는 문장. 되돌리기의 물음과 결과는 text.ts 의 undo */
export const DONE = {
  line: (name: string, when: string) => `프로젝트 「${name}」${josa(name, '을')} 만들고 묶었습니다 · ${when}`,
  undoAll: '되돌리기 — 이 틀이 한 일 전부',
  undoTaken: '되돌리기 — 이 프로젝트에서 빼기',

  repos: '저장소',
  docs: '문서',
  scattered: '흩어진 데서 찾은 것',
  growing: '받는 중이라 늘어납니다.',
  linked: (n: string) => `새로 이은 자료 ${n}개 · 규칙은 만들지 않았습니다. 새로 받는 자료가 저절로 들어오지 않습니다.`,
  linkedTaken: (n: string) => `이미 받아 둔 것에서 새로 이은 자료 ${n}개 · 규칙은 만들지 않았습니다.`,

  scatterLinked: (picked: string, linked: string) => `흩어진 데서 고른 ${picked}개 가운데 새로 이은 것은 ${linked}개입니다.`,

  didHead: '묶으면서 해 둔 것',
  resultHead: '결과',
  todoHead: '할 일',
  receive: '저장소 받기',
  receiving: (all: string, done: string, files: string) => `${all}개 가운데 ${done}개 끝남 · 파일 ${files}개 받음`,
  received: (n: string) => `${n}개 받음`,
  /** 끝났지만 읽지 못한 파일이 있을 때 */
  receiveUnread: (n: string, names: string) => `읽지 못한 파일 ${n}개 — ${names}. 받는 사이에 없어졌거나 옮겨졌거나, 읽을 권한이 없는 파일입니다.`,
  receiveFailed: (n: string, why: string | null) => `${n}개 실패${why === null ? '' : ` — ${why}`}`,
  receiveSkipped: (n: string, why: string | null) => `${n}개는 시작하지 못함${why === null ? '' : ` — ${why}`}`,
  /** 다시 열어 까닭을 모를 때: 이름만, 또는 이름도 모름 */
  skipAgain: '「넣기」에서 받은 뒤 더할 수 있습니다',
  skipGone: '폴더가 없어졌거나 그 사이 다시 살펴본 것입니다. 「넣기」에서 다시 살펴보면 고를 수 있습니다',
  toDrop: '넣기',
  closeNote: '창을 닫아도 이어집니다.',
  toBatch: '묶음 보기',
  drift: '코드와 문서 견주기',
  driftFound: (n: string) => `다를 수 있는 문서 ${n}`,
  driftNone: '확실히 다른 문서를 찾지 못함',
  driftPending: (n: string) => `견주는 중 — 남은 것 ${n}`,
  driftSoFar: (n: string) => `지금까지 다를 수 있는 문서 ${n}`,
  driftMore: '받는 것이 끝나면 더 견줍니다',
  toOverview: '한눈에',
  docKinds: '문서를 갈래로 나누기',
  docReading: (n: string) => `읽는 중 — 남은 것 ${n}`,
  docStalled: (n: string) => `문서 읽기가 멈췄습니다 — 남은 것 ${n}`,
  /** 0 인 것은 null 로 넘겨 적지 않는다 */
  docSorted: (type: string, sure: string | null, groups: string | null, none: string | null) =>
    [`${type} 형식`, sure === null ? null : `확실한 ${sure}개를 나눔`, groups === null ? null : `고를 묶음 ${groups}개`, none === null ? null : `갈래를 정하지 않은 문서 ${none}개`].filter((part) => part !== null).join(' · '),
  toDocs: '문서 보기',

  nextHead: '이제 할 수 있는 것',
  connect: '이 프로젝트만 내 Claude에 붙이기',
  connectWhat: '붙이면 이 프로젝트의 자료만 찾습니다',
  connectGo: '붙이기',
  add: '빠진 저장소나 폴더 더하기',
  addWhat: '받아 둔 것 가운데서 더 잇습니다',
  addRepo: '저장소',
  addFolder: '폴더',
  find: '흩어진 것 다시 찾기',
  findWhat: '다른 곳에 있는 이 프로젝트의 자료를 다시 찾습니다',
  findGo: '찾기',

  record: '끝낸 기록은 이 브라우저의 「시작하기」에 남습니다. 되돌리기도 여기서만 할 수 있습니다.',
  open: '프로젝트 열기 →',
} as const
