/** 틀 '프로젝트 만들기'의 걸음 띠 · 걸음 2(뼈대) · 받지 않은 저장소에 나오는 문장. 그 밖의 문장은 text.ts */

/** 있는 것만 가운뎃점으로 잇는다 */
export const dotted = (parts: (string | null)[]) => parts.filter((part) => part !== null).join(' · ')

/** '2026-12-22' → '12월 22일'. 올해가 아니면 '2024년 2월' */
export function commitDay(value: string | null, now: Date = new Date()): string {
  if (value === null) return '—'
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return value
  return time.getFullYear() === now.getFullYear() ? `${time.getMonth() + 1}월 ${time.getDate()}일` : `${time.getFullYear()}년 ${time.getMonth() + 1}월`
}

export const FRAME = {
  headLine: (name: string) => `프로젝트 「${name}」 · 묶기를 누르기 전에는 아무것도 바뀌지 않습니다`,
  effect: '통째로 이 프로젝트 것인 저장소와 폴더를 가리킵니다.',
  prechecked: '이름이 닿는 것만 미리 체크했습니다.',
  folderNote: '여러 일의 자료가 섞인 폴더는 체크하지 마세요.',

  colName: '저장소 · 폴더',
  colWhere: '있는 곳',
  colCommit: '마지막 커밋',
  colFiles: '파일',
  colWhy: '까닭',

  reposGroup: '받아 둔 저장소',
  surveyGroup: '이 PC에 있고 아직 받지 않은 것',
  sourcesGroup: '폴더',
  /** byName: 이름으로만 닿았는가(처음 고른 저장소의 그룹으로도 닿았으면 false) */
  groupCount: (reached: string, all: string, byName: boolean) => `${byName ? '이름이 닿는 것' : '닿는 것'} ${reached} / 모두 ${all}`,
  received: '받아 둔 폴더',

  whyWords: (...words: string[]) => `이름에 ${words.join(' · ')}`,
  whyGroup: (group: string) => `같은 그룹 ${group}`,
  whyReceive: '묶을 때 받음',
  whyMine: '직접 고름',
  whyEmpty: '받은 파일이 없습니다. 넣기에서 받으면 고를 수 있습니다',
  filesUnknown: '세지 못함',

  noneReached: '이름이 닿는 저장소가 없습니다.',
  showAll: '모든 저장소 보기',
  showReached: '닿는 것만 보기',
  pickReached: (n: string) => `닿는 ${n}개 고르기`,
  surveyTruncated: '받지 않은 저장소가 많아 앞의 1,000개만 보입니다.',
  checkSurvey: (name: string) => `받을 저장소 ${name} 고르기`,

  picked: (repos: string, take: string | null, sources: string, items: string | null) =>
    `고른 것 — ${dotted([`저장소 ${repos}`, take === null ? null : `받을 저장소 ${take}`, `폴더 ${sources}`, items === null ? null : `받아 둔 파일 ${items}`])}`,
  /** 띠에 적는 답. 칸이 좁으므로 받아 둔 저장소와 받을 저장소를 더해 적는다 */
  bandPicked: (repos: string, sources: string) => dotted([`저장소 ${repos}`, `폴더 ${sources}`]),
  bandScatterNone: '고르지 않음',
  /** 걸음 2에 있을 때 띠의 이름에 붙인다 */
  bandNow: '저장소와 폴더',
  scopeNote: '받아 둔 것은 기본 프로젝트에 있는 자료만 보입니다. 다른 프로젝트를 고른 채 받은 자료는 여기에 나오지 않습니다.',
  takeMax: (n: string) => `받을 저장소는 한 번에 ${n}개까지 고를 수 있습니다.`,
  takeLost: (n: string) => `다시 살펴봐서 고른 것 ${n}개를 다시 골라 주세요.`,
  back: '← 이전',
  next: '다음 — 흩어진 것 찾기 →',

  /** 다른 폴더 살펴보기 */
  survey: {
    open: '다른 폴더 살펴보기',
    title: '저장소를 찾을 폴더',
    note: '파일의 이름과 크기만 읽습니다. 받는 것은 묶기를 누른 뒤입니다.',
    close: '닫기',
    crumbs: '지금 위치',
    root: '이 PC',
    choose: '폴더를 골라 주세요',
    noDirs: '이 안에는 폴더가 없습니다.',
    truncated: '폴더가 많아 앞의 2,000개만 보입니다.',
    driveOnly: '드라이브 전체는 살펴보지 않습니다. 그 안의 폴더를 골라 주세요.',
    start: '이 폴더 살펴보기',
    starting: '시작하는 중…',
    running: (files: string, folders: string) => `살펴보는 중 — 파일 ${files}개 · 폴더 ${folders}개를 봄. 걸음을 옮겨도 이어집니다.`,
    stop: '그만 살펴보기',
    done: (n: string) => `살펴봤습니다. 아직 받지 않은 저장소는 모두 ${n}개입니다.`,
    failed: '끝까지 살펴보지 못했습니다.',
    canceled: '살펴보기를 그만두었습니다.',
    again: '처음으로',
  },

  /** 걸음 3에서, 받아 둔 것 없이 받을 저장소만 골랐을 때 */
  scatterNoFrame: '받을 저장소만 골라서 아직 찾을 단서가 없습니다. 다 받은 뒤 「프로젝트」 화면에서 흩어진 것을 찾을 수 있습니다.',

  /** 걸음 4 */
  bindTakeOnly: (name: string, made: boolean) => (made ? `이미 만든 프로젝트 「${name}」에 잇습니다.` : `프로젝트 「${name}」 하나를 만듭니다.`),
  bindTake: (n: string) => `저장소 ${n}개를 받기 시작합니다. 파일은 이 PC 안에서만 읽습니다. 받는 동안 창을 닫아도 이어집니다.`,
  /** 되돌린 뒤 다시 묶을 때: 이미 받은 것이라 받지 않고 잇기만 한다 */
  bindRetake: (n: string) => `묶으면서 받았던 저장소 ${n}개도 다시 잇습니다.`,
  dropRetake: '빼기',
  listTake: '받을 저장소',
  listRetake: (n: string) => `묶으면서 받았던 저장소 · ${n}개`,
  runTake: (n: string) => `저장소 받기 · ${n}개`,
  runTaking: '받기를 시작하는 중',
  runTaken: (n: string) => `${n}개를 맡겼습니다`,
  undoTaken: (n: string | null) =>
    `이 프로젝트에서 빼기만 합니다. 이번에 받은 저장소${n === null ? '' : ` ${n}개`}의 자료는 지우지 않고 기본 프로젝트에 남습니다.`,
} as const
