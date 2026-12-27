import { placeText } from '../lib/text'

/**
 * 「프로젝트 › 저장소」의 표 아래 한 장과 오른쪽 칸에 나오는 문장. 전부터 있던 문장은 project/text.ts 의 PROJECTS.repos 를 쓴다.
 * 수는 화면이 formatCount 로 글로 만들어 넘긴다.
 */
export const REPOS = {
  colPlace: '있는 곳',
  colBranch: '가지 · 마지막 커밋',
  colLanguage: '주로',
  colDocs: '말하는 문서',
  note: '말하는 문서는 이 저장소에 들어 있거나 이 저장소를 적은 문서의 수이고, 어긋남은 이 저장소 안의 문서 가운데 코드와 다를 수 있는 것의 수입니다.',
  pending: '견주기가 끝나지 않아 말하는 문서와 어긋남은 지금까지의 수입니다.',

  /** 표 안에서 넘길 때. 창에 따라 스크롤 막대가 보이지 않는다 */
  long: (n: string) => `저장소는 모두 ${n}개입니다. 표 안에서 넘겨 봅니다.`,

  readme: 'README의 첫 문단',
  languages: '언어',
  envs: '환경 변수',
  inDocs: (n: string) => `문서에 있음 ${n}`,
  missing: (n: string) => `문서에 없음 ${n}`,
  unsure: (n: string) => `가리지 못함 ${n}`,
  /** 이름 한 줄의 표시 */
  mark: { yes: '문서에 있음', no: '문서에 없음', unsure: '가리지 못함' },
  more: (n: string) => `그 밖에 ${n}개 보기`,
  moreLabel: (what: string, n: string) => `${what} — 그 밖에 ${n}개 보기`,
  fold: '접기',
  foldLabel: (what: string) => `${what} 접기`,
  cut: (n: string) => `앞의 ${n}개만 보입니다.`,
  pathsOnly: '메서드(GET · POST)는 가르지 않고 주소만 견준 것입니다.',
  namesFailed: 'API 주소와 환경 변수가 문서에 있는지 받지 못했습니다.',

  copies: '같은 저장소',
  copyCommit: (when: string) => `마지막 커밋 ${when}`,
  copyLinked: '이 프로젝트에 이어져 있음',

  seen: '받은 때',
  again: '다시 받기',
  againLabel: (name: string) => `저장소 ${name} 다시 받기`,
  againNote: '이 PC에 있는 파일을 다시 읽습니다. 원격에서 당겨 오지는 않습니다(git pull 은 직접 합니다).',
  receiving: '받는 중입니다. 다른 화면으로 가도 이어집니다.',
  stalled: '받기가 멈춰 있습니다.',
  received: (n: string) => `다시 받았습니다. 새로 받은 자료 ${n}개.`,
  toBatch: '받는 모습 보기',

  siblings: (n: string) => `같은 그룹에 있고 이 프로젝트에 없는 저장소 · ${n}`,
  siblingFiles: '파일',
  link: '잇기',
  linkLabel: (name: string) => `저장소 ${name} 잇기`,
  linked: (name: string, n: string) => `저장소 ${name}의 자료 ${n}개를 새로 이었습니다.`,
  siblingsCut: (n: string) => `앞의 ${n}개만 보입니다. 나머지는 「저장소 더하기」에서 고릅니다.`,
} as const

/** 표에는 날짜까지만 적는다(때는 title 에 있다). "12월 25일 10:02" → "12월 25일" */
export function dayOf(when: string): string {
  return when.replace(/ \d\d:\d\d$/, '')
}

/** 긴 경로는 가운데를 줄인다. 어느 드라이브인지와 마지막 폴더가 남는다 */
export function shortPlace(value: string, max = 34): string {
  const place = placeText(value)
  if (place.length <= max) return place
  const head = Math.floor((max - 1) / 3)
  return `${place.slice(0, head)}…${place.slice(place.length - (max - 1 - head))}`
}
