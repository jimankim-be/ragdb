/**
 * 「시작하기」(선반 · 틀 '프로젝트 만들기' · 끝 화면 · 되돌리기)에 나오는 **모든 문장**.
 * 화면은 여기 것만 쓴다 — 같은 문장을 다른 파일에 다시 적지 않는다(guide/text.ts 와 같은 방식).
 *
 * 적지 않는 것: 걸리는 시간의 어림, 권하는 낱말, 프로그램이 모르는 수.
 * 수는 화면이 formatCount 로 글로 만들어 넘긴다.
 */

/** 고른 자료가 이 수를 넘으면 '자료가 많습니다' 한 줄을 보인다 */
export const STARTER_MANY = 5000

/** '저장소 N개와 폴더 M곳' — 0인 쪽은 뺀다 */
function picksOf(repos: string | null, sources: string | null): string {
  return [repos === null ? null : `저장소 ${repos}개`, sources === null ? null : `폴더 ${sources}곳`].filter(Boolean).join('와 ')
}

/** '의 자료 N개를' — 수를 세지 못했으면 수를 적지 않는다 */
function itemsOf(items: string | null): string {
  return items === null ? '의 자료를' : `의 자료 ${items}개를`
}

const DIGIT_JONG = [true, true, false, true, false, false, true, true, true, false]
const DIGIT_RIEUL = [false, true, false, false, false, false, false, true, true, false]

/**
 * 이름 뒤에 붙는 조사를 마지막 글자의 받침으로 고른다(사용자가 지은 프로젝트 이름 뒤에 쓴다).
 * 한글도 숫자도 아닌 글자로 끝나면 고르지 못하므로 둘을 함께 적는다.
 */
export function josa(word: string, kind: '을' | '은' | '로'): string {
  const last = word.trim().slice(-1)
  const code = last.charCodeAt(0)
  let jong: boolean | null = null
  let rieul = false
  if (code >= 0xac00 && code <= 0xd7a3) {
    const tail = (code - 0xac00) % 28
    jong = tail !== 0
    rieul = tail === 8
  } else if (last >= '0' && last <= '9') {
    jong = DIGIT_JONG[Number(last)] ?? null
    rieul = DIGIT_RIEUL[Number(last)] ?? false
  }
  if (kind === '을') return jong === null ? '을(를)' : jong ? '을' : '를'
  if (kind === '은') return jong === null ? '은(는)' : jong ? '은' : '는'
  return jong === null ? '(으)로' : jong && !rieul ? '으로' : '로'
}

export const STARTER = {
  menu: '시작하기',

  shelf: {
    title: '시작하기',
    lead: '틀을 고르면 이 프로그램의 기능을 엮어 그 일을 한 번에 끝냅니다. 끝나면 남는 것은 그때 묶인 결과뿐이고, 숨은 규칙은 남지 않습니다.',
    draft: (name: string | null, step: string) =>
      `하다 만 것 — 프로젝트 만들기${name === null ? '' : ` · 「${name}」`} · ${step}에서 멈춤 · 아직 아무것도 바뀌지 않았습니다`,
    draftMade: (name: string) => `하다 만 것 — 프로젝트 만들기 · 「${name}」 · 프로젝트는 만들었고 잇기가 남았습니다`,
    resume: '이어서',
    discard: '버리기',
    discarded: '하다 만 것을 버렸습니다. 바뀐 것은 없습니다.',
    /** 묶기를 눌렀지만 프로젝트가 만들어졌는지 확인하지 못한 초안 */
    draftTried: (name: string | null) =>
      `하다 만 것 — 프로젝트 만들기${name === null ? '' : ` · 「${name}」`} · 묶기를 눌렀지만 프로젝트가 만들어졌는지 확인하지 못했습니다. 이어서 들어가 다시 누르면 확인합니다`,
    discardedTried:
      '하다 만 것을 버렸습니다. 묶기를 누른 적이 있어, 같은 이름의 빈 프로젝트가 만들어져 남아 있을 수 있습니다. 있으면 위쪽 띠의 프로젝트 고르기에 보입니다.',
    /** 프로젝트를 만든 뒤의 초안을 내려놓기(서버는 바꾸지 않고 이 브라우저의 하다 만 것만 치운다) */
    setAside: '내려놓기',
    setAsideDone: (name: string) =>
      `하다 만 것을 내려놓았습니다. 프로젝트 「${name}」${josa(name, '은')} 남아 있고, 아직 이은 자료는 없습니다.`,
    setAsideKept: (name: string) =>
      `하다 만 것을 내려놓았습니다. 프로젝트 「${name}」${josa(name, '은')} 남아 있고, 이미 이은 자료도 그대로 있습니다. 아래 '최근에 끝낸 것'의 끝 화면에서 되돌릴 수 있습니다.`,
    restart: '새로 시작',
    soonLine: '곧 생길 틀 — 내 Claude에 붙일 데이터세트 만들기 · 코드와 어긋난 문서 찾기 · 다운로드 폴더 한 번 정리. 아직 쓸 수 없습니다.',
    doneTitle: '최근에 끝낸 것',
    doneLine: (name: string, when: string, linked: string) => `프로젝트 만들기 · 「${name}」 · ${when} · 새로 이은 것 ${linked}개`,
    doneUndone: ' · 되돌림',
    doneOpen: '끝 화면 보기',
    doneProject: '묶인 것 보기',
    browserNote: '하다 만 것과 끝낸 것의 기록은 이 브라우저에만 있습니다. 다른 브라우저에서는 보이지 않습니다.',
  },

  card: {
    title: '프로젝트 만들기',
    what: '프로젝트를 만들고, 확실히 그 프로젝트 것인 저장소와 폴더를 잇고, 다른 곳에 흩어진 그 프로젝트의 자료를 찾아 함께 잇습니다.',
    asksLabel: '묻는 것',
    asks: '세 가지 — 이름, 저장소와 폴더, 흩어진 것 가운데 이 프로젝트 것',
    usesLabel: '엮는 기능',
    uses: '프로젝트 만들기 · 자료를 프로젝트에 잇기 · 흩어진 것 찾기',
    resultLabel: '끝나면',
    result: '프로젝트 하나와, 거기에 이어진 자료',
    start: '시작',
    needData: '먼저 자료를 넣어야 합니다. 이 틀은 이미 받은 자료를 묶습니다.',
    toAdd: '넣기로',
  },

  frame: {
    title: '시작하기 › 프로젝트 만들기',
    bandLabel: '프로젝트 만들기의 걸음',
    steps: ['이름', '뼈대', '흩어진 것 찾기', '묶기'],
    doneSpoken: '(마침)',
    picked: (repos: string, sources: string) => `저장소 ${repos} · 폴더 ${sources}`,
    pickedScatter: (n: string) => `흩어진 것 ${n}개`,
    promise: '묶기를 누르기 전에는 아무것도 바뀌지 않습니다.',
    /** 묶기를 눌렀고 프로젝트가 만들어졌는지 아직 모를 때의 머리 줄 */
    afterTry: '묶기를 누른 적이 있습니다. 프로젝트가 만들어졌는지는 아래에서 다시 눌러 확인합니다.',
    afterCreate: '프로젝트는 이미 만들었습니다. 남은 것은 자료를 잇는 일입니다.',
    otherProject: (viewing: string, base: string) =>
      `위쪽 띠에서 「${viewing}」${josa(viewing, '을')} 보고 있지만, 이 틀은 「${base}」의 자료에서 고릅니다. 위쪽 띠는 바꾸지 않습니다.`,
    later: '나중에 — 하다 만 것으로 두기',
    /** 아직 남길 것이 없을 때(이름을 「다음」으로 넘기기 전) */
    toShelf: '시작하기로 돌아가기',
    projectGone: '이 브라우저가 기억하던 프로젝트가 서버에 없습니다(데이터 폴더가 바뀌었을 수 있습니다). 그 기억을 지웠습니다.',
    /** 서버의 이름을 아직 받지 못했을 때 이름 자리에 적는 말 */
    nameUnknown: '이름을 받지 못함',
  },

  name: {
    title: '프로젝트의 이름은 무엇인가요?',
    effect: '이름은 직접 지어 주세요. 프로그램이 지어 주지 않습니다. 이 걸음에서는 아직 만들지 않습니다.',
    label: '프로젝트 이름',
    limit: '80자까지 적을 수 있습니다.',
    clash: (name: string) => `같은 이름의 프로젝트가 이미 있습니다: ${name}. 다른 이름을 적어 주세요.`,
    openTaken: '이미 있는 프로젝트 열기',
    typeLine: '형식 — 저장소를 고르면 개발, 아니면 기본',
    typeChange: '바꾸기',
    typeChangeLabel: '형식 바꾸기',
    type: '형식',
    typeAuto: '알아서',
    typeNote: '문서를 나누는 갈래가 달라집니다. 알아서로 두면 저장소를 고를 때 개발, 아니면 기본이 됩니다.',
    next: '다음: 뼈대 고르기 →',
  },

  frame2: {
    title: '이 프로젝트의 저장소와 폴더는 어느 것인가요?',
    effect: '통째로 이 프로젝트의 것이 확실한 것만 체크해 주세요. 체크한 것의 자료가 이 프로젝트에 이어집니다.',
    scopeNote: '이미 받은 자료에서만 고릅니다. 다른 프로젝트를 고른 채 받아서 기본 프로젝트에 없는 자료는 여기에 나오지 않습니다.',
    findRepo: '저장소 찾기',
    shown: (all: string, shown: string) => `${all}개 가운데 ${shown}개 보임`,
    checkRepo: (name: string) => `저장소 ${name} 고르기`,
    remote: '원격 주소',
    noRemote: '없음(이 PC에만 있는 저장소)',
    noCommit: '없음',
    repoCount: (n: string) => `자료 ${n}개`,
    alreadyLinked: '이미 이었습니다',
    checkSource: (name: string) => `폴더 ${name} 고르기`,
    sourceCount: (n: string) => `저장소 밖의 자료 ${n}개`,
    countUnknown: '수를 세지 못했습니다',
    more: '아직 받지 않은 저장소나 폴더는 여기서 받지 않습니다. 먼저 받아 주세요 —',
    moreLink: '넣기',
    picked: (repos: string, sources: string, items: string) => `고른 것 — 저장소 ${repos} · 폴더 ${sources} · 자료 ${items}개`,
    none: "저장소나 폴더를 하나 이상 체크해 주세요. 빈 프로젝트만 만들려면 위쪽 띠의 프로젝트 고르기에서 '새 프로젝트 만들기…'를 쓰면 됩니다.",
    many: '자료가 많습니다. 저장소나 폴더 하나를 요청 한 번으로 잇습니다. 도중에 멈춰도 한 데까지는 남고, 돌아와 이어 할 수 있습니다.',
    maxPicks: (repos: string, sources: string) => `한 번에 저장소 ${repos}개 · 폴더 ${sources}곳까지 고를 수 있습니다. 더 고르려면 먼저 이만큼을 묶어 주세요.`,
    picksDropped: (n: string) => `전에 고른 것 가운데 ${n}개는 이제 목록에 없어 뺐습니다.`,
    empty: '받은 자료가 없습니다. 저장소나 폴더를 먼저 넣어 주세요.',
    noRepos: '받은 자료 안에서 찾은 git 저장소가 없습니다. 저장소가 있는 폴더를 넣으면 여기에 나옵니다 —',
    back: '← 이름 고치기',
    next: '다음: 흩어진 것 찾기 →',
  },

  scatter: {
    title: '다른 곳에 흩어진 이 프로젝트의 자료를 골라 주세요',
    effect: '뼈대에서 뽑은 단서로, 이미 받은 자료 가운데 뼈대에 들지 않은 것을 찾습니다. 여기서는 고르기만 합니다. 잇는 것은 마지막 「묶기」에서 합니다.',
    scopeNote: '기본 프로젝트의 자료에서만 찾습니다. 저장소 안의 파일, 격리 구역의 자료, 정리 대상이 아닐 수 있는 것(설치 파일 따위)은 올리지 않습니다.',
    loading: '뼈대에서 단서를 뽑아 찾는 중입니다.',
    cluesHead: '쓴 단서',
    clueCopy: '내용이 같은 파일',
    clueTicket: '번호 꼴',
    clueRepo: '저장소 이름',
    clueFolder: '폴더 이름',
    clueName: '이름의 낱말',
    clueWords: (n: string, words: string) => (words === '' ? `자주 나오는 낱말 ${n}개` : `자주 나오는 낱말 ${n}개(${words} …)`),
    cluesDropped: (list: string) => `너무 흔해서 쓰지 않은 낱말 — ${list}`,
    cluesNone: '뼈대에서 쓸 만한 단서를 뽑지 못했습니다. 저장소 이름이 흔한 낱말뿐이거나, 뼈대에 문서가 없을 때 그렇습니다.',
    legend: '확실 · 아마 · 물어봐야 함은 무엇인가요?',
    legendSure: '확실 — 고유한 단서가 닿았거나, 서로 다른 단서가 둘 이상 닿았습니다. 처음부터 체크돼 있습니다.',
    legendLikely: '아마 — 단서가 한 종류만 닿았습니다. 체크하지 않았습니다.',
    legendAsk: '물어봐야 함 — 단서가 짧거나 흐리거나, 다른 프로젝트에 이미 이어져 있습니다. 체크하지 않았습니다.',
    legendNote: '프로그램이 틀릴 수 있습니다. 묶음을 열어 보고 골라 주세요.',
    sure: '확실',
    likely: '아마',
    ask: '물어봐야 함',
    whyCopy: '뼈대의 파일과 내용이 같음',
    whyTicket: (text: string) => `번호 꼴 ${text} — 파일 이름이나 제목에 들어 있음`,
    whyRepo: (text: string) => `저장소 이름 ${text} — 파일 이름 · 폴더 이름 · 제목에 들어 있음`,
    whyFolder: (text: string) => `폴더 이름 ${text} — 뼈대의 폴더와 이름이 같음`,
    whyName: (text: string) => `이름의 낱말 ${text} — 파일 이름이나 제목에 들어 있음`,
    /** words 는 서버가 실어 준 낱말 몇 개('대출 · 연체 · 반납'). 없으면 빈 글 */
    whyWords: (words: string) => (words === '' ? '뼈대 문서에 자주 나오는 낱말이 셋 이상 겹침' : `뼈대 문서에 자주 나오는 낱말이 셋 이상 겹침 — ${words} 가운데`),
    whyMore: '다른 종류의 단서도 함께 닿음',
    askOther: (names: string) => `다른 프로젝트에 이미 이어져 있음: ${names}`,
    askWeak: '단서가 짧거나 흐려서 프로그램이 가르지 못함',
    count: (n: string) => `${n}개`,
    places: (list: string) => `있는 곳 — ${list}`,
    placeOne: (name: string, n: string) => `${name} ${n}`,
    yes: '이 프로젝트 것',
    no: '아님',
    yesLabel: (why: string) => `이 프로젝트 것 — ${why}`,
    noLabel: (why: string) => `아님 — ${why}`,
    open: '열어서 낱개로 고르기',
    openCount: (picked: string, all: string) => `${all}개 가운데 ${picked}개 고름`,
    itemCheck: (name: string) => `${name} 고르기`,
    itemOther: (names: string) => `${names}에도 이어져 있음`,
    itemsFailed: '이 묶음의 목록을 받지 못했습니다.',
    bundleGone: '이 묶음은 이제 나오지 않습니다. 그 사이 자료가 바뀌었습니다. 다시 찾아 주세요.',
    bundleCut: (all: string, shown: string) =>
      `이 묶음은 ${all}개 가운데 앞의 ${shown}개만 고를 수 있습니다. 나머지는 묶은 뒤 「프로젝트」 화면의 '흩어진 것 다시 찾기'에서 나옵니다.`,
    bundlesCut: (shown: string, hidden: string, items: string) =>
      `묶음이 많아 ${shown}개만 보입니다. 보이지 않는 묶음 ${hidden}개(자료 ${items}개)는 묶은 뒤 다시 찾으면 나옵니다.`,
    scanCut: (n: string) => `자료가 많아, 저장소 밖 자료 가운데 가장 최근에 받은 ${n}개만 살폈습니다. 그보다 오래된 자료는 이 찾기에 나오지 않습니다.`,
    picked: (all: string, sure: string, mine: string) => `들어갈 것 — ${all}개(확실 ${sure} · 내가 맞다고 한 것 ${mine})`,
    pickedHint: '아마와 물어봐야 함의 묶음은 「이 프로젝트 것」을 눌러야 들어갑니다.',
    pickedDropped: (n: string) => `전에 고른 것 가운데 ${n}개는 이제 나오지 않아 뺐습니다.`,
    maxPicked: (n: string) => `한 번에 ${n}개까지 고를 수 있습니다. 더 고르려면 먼저 이만큼을 묶은 뒤 「프로젝트」 화면에서 다시 찾아 주세요.`,
    empty: '뼈대 밖에서 이 프로젝트 것으로 보이는 자료를 찾지 못했습니다. 이대로 넘어가면 됩니다.',
    emptyNote: '자료를 더 받은 뒤에는 「프로젝트」 화면에서 다시 찾을 수 있습니다. 저절로 다시 찾지는 않습니다.',
    failed: '흩어진 것을 찾지 못했습니다. 다시 찾거나, 고르지 않고 넘어갈 수 있습니다. 넘어가도 저장소와 폴더는 그대로 묶입니다.',
    again: '다시 찾기',
    back: '← 뼈대 고치기',
    next: '다음: 묶기 전에 확인 →',
    skip: '고르지 않고 넘어가기',
    skipNote: '넘어가면 여기서 체크된 것도 잇지 않습니다. 나중에 「프로젝트」 화면에서 다시 찾을 수 있습니다.',
  },

  bind: {
    title: '이렇게 묶습니다',
    /** items 가 null 이면(수를 세지 못함) 수를 적지 않는다 */
    summary: (name: string, repos: string | null, sources: string | null, items: string | null) =>
      `프로젝트 「${name}」${josa(name, '을')} 만들고, ${picksOf(repos, sources)}${itemsOf(items)} 잇습니다.`,
    summaryLinkOnly: (name: string, repos: string | null, sources: string | null, items: string | null) =>
      `이미 만든 프로젝트 「${name}」에, ${picksOf(repos, sources)}${itemsOf(items)} 잇습니다.`,
    listTitle: '고른 것',
    listRepo: '저장소',
    listSource: '폴더',
    listScattered: '흩어진 데서 고른 것',
    scatterLine: (n: string) => `흩어진 데서 고른 자료 ${n}개도 함께 잇습니다.`,
    scatterNone: '흩어진 데서 고른 자료는 없습니다.',
    /** 다시 들어온 초안에서 흩어진 것을 이미 이었을 때 */
    scatterAlready: (n: string) => `흩어진 데서 고른 자료 ${n}개는 이미 이었습니다.`,
    backScatter: '← 흩어진 것 고치기',
    assure: [
      '자료를 옮기거나 복사하지 않습니다. 프로젝트는 자료를 가리키기만 합니다.',
      '이은 자료는 기본 프로젝트에도 그대로 남습니다.',
      '규칙은 만들지 않습니다. 새로 받는 자료가 저절로 이 프로젝트로 가지 않습니다.',
      '끝난 뒤 이 틀이 이은 자료만 다시 뺄 수 있습니다. 만든 프로젝트는 비어 있으면 「프로젝트」 화면에서 지울 수 있습니다.',
    ],
    back: '← 뼈대 고치기',
    go: '프로젝트 만들고 묶기 →',
    goLinkOnly: '이어서 묶기 →',
  },

  run: {
    lead: '묶는 중입니다. 다른 화면으로 가면 멈춥니다. 멈춰도 한 데까지는 남고, 시작하기에서 이어 할 수 있습니다.',
    create: '프로젝트 만들기',
    created: '만들었습니다',
    creating: '만드는 중',
    wait: '차례를 기다리는 중',
    linking: '잇는 중',
    /** 흩어진 줄이 2,000개를 넘어 여러 번에 나눠 보낼 때 */
    link: (sent: string, total: string) => `잇는 중 (${sent}/${total})`,
    rowDone: (changed: string) => `이었습니다 — 새로 이은 것 ${changed}개`,
    rowDoneNone: '새로 이을 것이 없었습니다(이미 이어져 있었습니다)',
    rowFailed: '잇지 못했습니다',
    progress: (rowsDone: string, rowsAll: string) => `${rowsAll}줄 가운데 ${rowsDone}줄 이음`,
    stop: '멈추기',
    stopping: '멈추는 중…',
  },

  partial: {
    lead: '끝까지 묶지 못했습니다. 한 데까지는 그대로 남아 있습니다.',
    sofar: (rowsDone: string, rowsAll: string, linked: string) =>
      `여기까지 했습니다 — 프로젝트 만들기 ✓ · ${rowsAll}줄 가운데 ${rowsDone}줄 이음 · 새로 이은 것 ${linked}개`,
    nothing: '프로젝트를 만들지 못했습니다. 바뀐 것은 없습니다.',
    /** 만들기 요청의 답을 받지 못했고, 목록으로도 확인하지 못했을 때 */
    createUnknown: '프로젝트가 만들어졌는지 확인하지 못했습니다. 다시 누르면 같은 이름의 프로젝트가 있는지부터 봅니다.',
    resume: '이어서 묶기 →',
    undo: '한 데까지 되돌리기',
    edit: '뼈대 고치기',
    note: '이어서 묶으면 남은 것만 더 잇습니다. 이미 이은 것은 다시 세지 않습니다.',
  },

  clash: {
    ask: (name: string) =>
      `「${name}」 프로젝트가 이미 있습니다(자료 0개). 방금 묶기를 누르다 끊겼다면 그때 만들어진 것일 수 있습니다.`,
    title: '같은 이름의 프로젝트가 있습니다',
    adopt: '이 프로젝트에 이어서 묶기',
    rename: '이름 바꾸기',
  },

  done: {
    title: (name: string) => `프로젝트 「${name}」${josa(name, '을')} 묶었습니다`,
    titleUndone: (name: string) => `프로젝트 「${name}」에서 이은 자료를 뺐습니다`,
    counts: (repos: string, items: string, docs: string) =>
      `지금 이 프로젝트에는 — 저장소 ${repos}개 · 자료 ${items}개(그 가운데 문서 ${docs}개)`,
    differs: (expected: string, items: string) =>
      `고를 때 센 수는 ${expected}개였고, 지금 이 프로젝트에 이어진 자료는 ${items}개입니다. 그 사이 자료가 바뀌었거나, 전부터 이어져 있던 것이 있습니다.`,
    items: '자료 목록 보기',
    toShelf: '시작하기로',
    unknown: '이 브라우저에 이 끝 화면의 기록이 없습니다.',
  },

  undo: {
    title: '되돌리기',
    what: '이 틀이 이은 자료를 이 프로젝트에서 뺍니다. 프로젝트는 남습니다.',
    open: '되돌리기 — 이은 자료 빼기',
    /** 실행 표시가 있는 끝낸 줄: 이 틀이 이은 것만 뺀다 */
    askRun: (name: string) => [
      `프로젝트 「${name}」에서, 이 틀이 이은 자료만 뺍니다(저장소 · 폴더째 이은 것과 흩어진 데서 찾아 이은 것).`,
      '이 틀을 쓰기 전부터 이어져 있던 자료와, 다른 길로 이은 자료는 그대로 둡니다.',
      '프로젝트 자체는 남습니다. 비어 있으면 「프로젝트」 화면에서 지울 수 있습니다.',
      '자료는 지워지지 않고, 기본 프로젝트에도 그대로 있습니다. 다시 이으면 돌아옵니다 — 흩어진 데서 고른 것은 「흩어진 것 찾기」 걸음에 다시 올라옵니다.',
    ],
    /** 실행 표시가 없는 옛 끝낸 줄: 저장소 · 폴더째 뺀다 */
    ask: (name: string, repos: string, sources: string) => [
      `프로젝트 「${name}」에서, 이 틀로 고른 저장소 ${repos}개 · 폴더 ${sources}곳의 자료를 뺍니다.`,
      '묶은 뒤에 다른 길로 이 프로젝트에 이어진 같은 저장소 · 폴더의 자료도 함께 빠집니다. 서버가 이 틀이 이은 것만 가려 주지 못합니다.',
      '프로젝트 자체는 남습니다. 비어 있으면 「프로젝트」 화면에서 지울 수 있습니다.',
      '자료는 지워지지 않고, 기본 프로젝트에도 그대로 있습니다. 다시 이으면 돌아옵니다.',
    ],
    yes: '빼기',
    no: '그만두기',
    running: (n: string) => `빼는 중입니다 — 지금까지 ${n}개`,
    done: (n: string, name: string) => `${n}개를 뺐습니다. 프로젝트 「${name}」${josa(name, '은')} 남아 있습니다.`,
    failed: '끝까지 빼지 못했습니다. 한 데까지는 빠졌습니다.',
    again: '다시 빼기',
    relink: '같은 것을 다시 잇기',
    relinkBlocked: '하다 만 것이 있어 여기서 다시 이을 수 없습니다. 시작하기에서 그것을 먼저 끝내거나 내려놓아 주세요.',
    toProject: '「프로젝트」 화면에서 이 프로젝트 보기',
  },
} as const
