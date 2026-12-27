import type { FolderChoice, FolderKept, FolderLeft, FolderPlace } from '../api/project-folder'

/** 「프로젝트를 폴더로 받기」의 문장. 수는 화면이 formatCount 로 글로 만들어 넘긴다 */

/** 덮지 않은 파일의 까닭. 보이는 차례대로 */
export type KeptGroup = 'held' | 'locked' | 'behind' | 'edited' | 'foreign' | 'gone'
export const KEPT_ORDER: readonly KeptGroup[] = ['held', 'locked', 'behind', 'edited', 'foreign', 'gone']
export const keptGroup = (one: FolderKept): KeptGroup => (one.why === 'edited' && one.behind ? 'behind' : one.why)

export const FOLDER = {
  jump: '붙이지 않고 폴더로 받기',
  title: '프로젝트를 폴더로 받기',
  purpose: 'Claude Code 같은 도구가 폴더에서 바로 읽게, 지도와 문서를 파일로 씁니다.',
  empty: '넣을 문서나 저장소가 없습니다.',
  /** canReceive 는 그 폴더에 지금도 받을 수 있는가 */
  heldThere: (dir: string, n: string, canReceive: boolean) =>
    `지난번 폴더(${dir})에 지금은 내보내지 않는 문서(격리, 비밀 값 의심, 정리에서 뺀 것)가 ${n}개 남아 있습니다. ${canReceive ? '다시 받으면 지웁니다. 폴더에서 고친 것은 남으니 직접 지워 주세요.' : '지금은 이 폴더에 다시 받을 수 없으니 직접 지워 주세요.'}`,

  where: '어디에',
  placeWhy: {
    last: () => '지난번에 받은 곳',
    parent: (repos) => `저장소 ${repos}개의 윗 폴더`,
    beside: () => '윗 폴더 옆의 새 폴더',
  } satisfies Record<FolderPlace['why'], (repos: string) => string>,
  other: '다른 폴더 고르기',
  chosen: '고른 폴더',
  blocked: (dir: string, message: string) => `저장소들의 윗 폴더 ${dir}: ${message}`,
  pickFirst: '넣을 것을 고르면 받을 수 있습니다.',

  pick: {
    label: '폴더 고르기',
    crumbs: '지금 위치',
    empty: '이 안에는 폴더가 없습니다.',
    cut: '폴더가 많아 앞의 2,000개만 보입니다.',
    root: '드라이브를 골라 주세요.',
    retry: '다시 불러오기',
    toRoot: '처음으로',
    name: '새 폴더 이름(선택)',
    badName: '이름에는 / \\ : 를 쓸 수 없습니다.',
    use: '이 폴더로',
  },

  checking: '살펴보는 중…',
  into: '에 받으면',
  makes: '폴더를 새로 만듭니다.',
  map: '지도',
  agents: '다른 도구가 지도를 찾는 글',
  guide: (n: string) => `문서 ${n}개와 문서마다의 이음`,
  repos: (n: string) => `저장소 ${n}개의 이름과 주소`,
  ignore: '저장소를 이 폴더의 git에서 뺌',
  untouched: '그대로 둠',
  removes: (n: string) => `지난번에 받은 파일 가운데 이제 넣지 않는 ${n}개를 지웁니다.`,
  reached: (names: string) => `지도가 닿는 저장소: ${names}.`,
  unreached: (names: string) => `이 폴더 밖이라 닿지 않는 저장소: ${names}.`,
  otherRepos: (n: string) => `이 프로젝트에 넣지 않은 저장소 ${n}개에서도 지도가 읽힙니다.`,
  foreignMap: '이 폴더에 이미 CLAUDE.md가 있습니다. 받은 뒤에 나오는 글을 그 파일 끝에 붙여야 지도가 읽힙니다.',
  safe: '폴더에서 고친 파일은 덮어쓰지 않습니다. 원본 파일과 저장소 안에는 쓰지 않습니다.',

  left: {
    title: '넣지 않는 것',
    held: (n: string) => `비밀 값 의심, 격리, 정리에서 뺀 것 ${n}개`,
    /** 보이는 차례대로. unpicked 는 고르는 목록이 말한다 */
    lines: [
      ['secret', (n) => `글에 비밀 값이 있는 것으로 의심되는 문서 ${n}개`],
      ['noText', (n) => `글이 없는 문서 ${n}개`],
      ['unread', (n) => `아직 읽는 중인 문서 ${n}개`],
      ['failed', (n) => `읽지 못한 문서 ${n}개`],
      ['large', (n) => `글이 100만 자를 넘는 문서 ${n}개`],
      ['over', (n) => `한 번에 받는 1,000개를 넘은 문서 ${n}개`],
      ['boilerplate', (n) => `라이선스나 변경 기록처럼 어디에나 있는 문서 ${n}개`],
    ] satisfies readonly (readonly [keyof FolderLeft, (n: string) => string])[],
    choose: (n: string) => `메일 · 통화 · 회의에서 나온 것 ${n}개 — 넣을 것만 고릅니다`,
    picked: (total: string, n: string) => `메일 · 통화 · 회의 ${total}개 가운데 ${n}개 고름`,
    chooseNote: '이름, 폴더, 첫 제목과 메일 첨부인지로 가려낸 것입니다. 빠뜨린 것이 있을 수 있으니, 폴더를 여럿이 함께 쓰기 전에 guide/index.md를 확인해 주세요.',
    chooseCut: (n: string) => `앞의 ${n}개만 보입니다.`,
    why: { mail: '메일', talk: '통화 · 회의' } satisfies Record<FolderChoice['why'], string>,
  },

  receive: '여기에 받기',
  again: '다시 받기',
  againNote: '바뀐 것만 다시 씁니다.',
  receiving: '받는 중…',
  receivingNote: '문서가 많으면 1분쯤 걸립니다.',

  kept: {
    title: '덮지 않는 파일',
    why: {
      held: '격리되거나 비밀 값이 의심되는데 고친 파일이라 남겼습니다. 직접 지워 주세요.',
      locked: '다른 프로그램이 열고 있는 파일. 닫고 받아 주세요.',
      behind: '폴더에서 고친 파일. 새 내용이 있습니다. 받으려면 이 파일의 이름을 바꾸고 다시 받습니다.',
      edited: '폴더에서 고친 파일',
      foreign: '전부터 있던 파일',
      gone: '프로젝트에서 빠졌거나 갈래가 바뀌었지만 고친 파일이라 남김',
    } satisfies Record<KeptGroup, string>,
    more: (n: string) => `그 밖에 ${n}개`,
  },

  silenced: {
    repos: (names: string) =>
      `${names}에는 CLAUDE.md가 없습니다. 이 폴더에 지도가 있으면 Claude Code가 그 저장소의 AGENTS.md를 읽지 않습니다. 그 저장소에 아래 한 줄짜리 CLAUDE.md를 넣어 주세요.`,
    self: '이 폴더의 AGENTS.md가 읽히지 않게 됩니다. 받은 뒤 CLAUDE.md의 표시된 구역 밖에 아래 한 줄을 적어 주세요.',
    line: '@AGENTS.md',
    label: 'CLAUDE.md에 넣을 한 줄',
  },

  result: {
    paste: (file: string) => `지도는 아직 읽히지 않습니다. 이 글을 ${file}의 끝에 붙여 주세요. 다음부터 이 부분만 새로 씁니다.`,
    pasteLabel: 'CLAUDE.md에 붙일 글',
    done: '받았습니다.',
    doneDocs: '문서를 받았습니다.',
    written: (n: string) => `새로 썼거나 바뀐 파일 ${n}`,
    same: (n: string) => `그대로인 파일 ${n}`,
    removed: (n: string) => `지운 파일 ${n}`,
    command: '이 폴더에서 Claude Code 켜기',
    newlyHeld: (n: string) => `읽어 보니 통화나 회의로 보이는 문서 ${n}개를 뺐습니다. 문서 읽기가 끝난 뒤 다시 열면 고를 수 있습니다.`,
    unfinished: (n: string) => `문서 ${n}개의 이음은 다 보지 못했습니다. 다시 받으면 이어서 씁니다.`,
  },
} as const
