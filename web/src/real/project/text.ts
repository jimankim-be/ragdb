import { josa } from '../starter/text'

/**
 * 「프로젝트」 화면(목록 · 프로젝트 하나)에 나오는 **모든 문장**.
 * 화면은 여기 것만 쓴다(starter/text.ts 와 같은 방식). 흩어진 것의 묶음 부품이 쓰는 문장은 STARTER.scatter 그대로다.
 * 수는 화면이 formatCount 로 글로 만들어 넘긴다.
 */
const EXCLUDED_NOTE = "뺀 자료는 이 프로젝트의 '흩어진 것 다시 찾기'에 다시 올라오지 않습니다."

export const PROJECTS = {
  menu: '프로젝트',

  list: {
    title: '프로젝트',
    lead: '프로젝트는 자료를 가리키는 묶음입니다. 자료는 한 번만 보관하고, 프로젝트에 이어도 기본 프로젝트에 그대로 남습니다.',
    colName: '이름',
    colItems: '자료',
    colRepos: '저장소',
    colMade: '만든 때',
    base: '(기본)',
    open: '열기',
    openLabel: (name: string) => `프로젝트 ${name} 열기`,
    onlyBase: '아직 만든 프로젝트가 없습니다. 「시작하기」의 틀로 만들 수 있습니다.',
    toStarter: '프로젝트 만들기 틀로',
    deleted: (name: string) => `프로젝트 「${name}」${josa(name, '을')} 지웠습니다. 자료는 지워지지 않았습니다.`,
  },

  page: {
    back: '← 프로젝트 목록',
    counts: (items: string, repos: string, outside: string) => `자료 ${items}개 — 저장소 ${repos}개의 파일과, 저장소 밖 자료 ${outside}개`,
    notFound: '이 프로젝트를 찾지 못했습니다. 지워졌거나 데이터 폴더가 바뀌었을 수 있습니다.',
    baseNote: '기본 프로젝트입니다. 이 화면에서는 이름을 바꾸거나 지우거나 자료를 뺄 수 없습니다.',
    switch: (name: string) => `「${name}」${josa(name, '로')} 바꿔서 자료 목록 보기`,
  },

  tabs: {
    label: '프로젝트 화면',
    overview: '한눈에',
    docs: '문서',
    repos: '저장소',
    items: '자료',
    connect: '내 Claude에 붙이기',
  },

  overview: {
    gone: '전에는 코드에 있었는데 지금은 없음',
    absent: '코드에서 찾지 못함',
    line: (n: string) => `${n}번째 줄`,
    others: (n: string) => `그 밖에 ${n}곳`,
    stale: (days: string) => `이 문서가 가리키는 코드가 문서보다 ${days}일 뒤에 바뀜`,
    seeLabel: (name: string, text: string) => `${name} — ${text}`,
    cut: (all: string, shown: string) => `문서 ${all}개 가운데 앞의 ${shown}개만 보입니다.`,
    toDrift: '「문서 어긋남」에서 더 보기',
    toDriftSwitch: '바꿔서 「문서 어긋남」에서 더 보기',
    toDriftNote: '「문서 어긋남」은 문서를 100개까지 보이고, 세는 법이 달라 수가 조금 다를 수 있습니다.',
    unsure: (n: string) => `코드에서 확인하지 못한 이름이 ${n}개 더 있습니다.`,
    toUnsure: '「문서 어긋남」에서 보기',
    toUnsureSwitch: '바꿔서 「문서 어긋남」에서 보기',
    fresh: (n: string) => `새로 받은 파일 ${n}`,
    freshWhy: '이은 저장소나 폴더에 새로 생겼고, 이 프로젝트에는 들어 있지 않습니다.',
    pending: (n: string) => `아직 살피지 않은 것 ${n} — 다 견주면 코드와 다를 수 있는 문서가 더 나올 수 있습니다.`,
    sync: '이어서 견주기',
    /** 살핀 수를 함께 적는다. 남은 수는 견주는 사이 늘기도 해서, 그것만으로는 멈춘 것처럼 보일 수 있다 */
    syncing: (checked: string, left: string) => `견주는 중입니다 — 지금까지 ${checked}개 살핌 · 남은 것 ${left}`,
    synced: '남은 것을 모두 견줬습니다.',
    stuck: '지금은 더 견줄 수 없습니다. 받는 중인 자료가 있으면 끝난 뒤 다시 눌러 주세요.',
    noCode: '이 프로젝트에는 문서와 견줄 코드가 없습니다.',
    scattered: (n: string) => `이 프로젝트 것으로 보이는 자료 ${n}`,
    /** 0 인 갈래는 null 로 넘겨 적지 않는다 */
    scatteredWhy: (sure: string | null, likely: string | null) =>
      `${[sure === null ? null : `확실 ${sure}`, likely === null ? null : `아마 ${likely}`].filter((part) => part !== null).join(' · ')} — 아직 잇지 않았습니다.`,
    bundles: '묶음으로 보기',
    finding: '이 프로젝트 것으로 보이는 자료를 찾는 중…',
    findFailed: '이 프로젝트 것으로 보이는 자료를 찾지 못했습니다.',
    none: '지금 손볼 것이 없습니다.',
    empty: '이 프로젝트에 이어진 자료가 없습니다. 받아 둔 저장소나 폴더를 더해 주세요.',
    emptyBase: '받아 둔 자료가 없습니다.',
  },

  connect: {
    base: '기본 프로젝트는 따로 붙이지 않습니다. 자료 전체를 붙이는 곳:',
    given: (n: string) => `이 프로젝트의 자료만 내줍니다 — ${n}건.`,
    givenNone: '지금은 내줄 자료가 없습니다.',
    held: (n: string) => `비밀 값 의심과 격리 ${n}건은 빠집니다.`,
    whole: '전체를 이미 붙여 두었으면(ragdb) 그쪽으로는 자료 전체가 보입니다.',
    /** 이름을 바꾸면 이 이름도 바뀐다. 전에 붙인 것은 ID 로 이어져 있어 그대로 돈다 */
    renamed: '프로젝트 이름을 바꾸기 전에 붙여 두었다면 그 이름 그대로 쓸 수 있습니다. 다시 붙이지 않아도 됩니다.',
    desktop: 'Claude Desktop에 붙이기',
    desktopOpen: 'Claude Desktop에서 설정 → 개발자 → 설정 편집을 눌러 claude_desktop_config.json 을 엽니다.',
    desktopPaste: '아래 글을 넣고 저장합니다. 이미 mcpServers 가 있으면 그 안에 이 항목만 더합니다:',
    desktopRestart: 'Claude Desktop을 완전히 껐다가 다시 켭니다.',
    guide: '안내문',
    guideNote: 'Claude가 이 프로젝트에서 먼저 읽는 글입니다. 이어진 자료가 바뀌면 글도 따라 바뀝니다.',
    log: 'Claude가 읽어 간 것은',
    logLink: '전송 기록',
    logTail: '에 남습니다.',
  },

  rename: {
    open: '이름 바꾸기',
    label: '새 이름',
    save: '바꾸기',
    cancel: '그만두기',
    clash: (name: string) => `같은 이름의 프로젝트가 이미 있습니다: ${name}`,
    done: '이름을 바꿨습니다.',
    attach: "이름을 바꾸면 '내 Claude에 붙이기'에 나오는 연결 이름도 바뀔 수 있습니다. 이미 붙여 둔 것은 전의 이름으로 그대로 쓸 수 있습니다.",
  },

  how: {
    title: '어떻게 들어왔나',
    frame: (n: string) => `저장소 · 폴더째 이은 것 ${n}개`,
    scattered: (n: string) => `흩어진 데서 찾아 이은 것 ${n}개`,
    manual: (n: string) => `직접 이은 것 ${n}개`,
    batch: (n: string) => `이 프로젝트를 보는 채로 받아서 들어온 것 ${n}개`,
    rule: (n: string) => `규칙으로 들어온 것 ${n}개`,
    other: (n: string) => `그 밖 ${n}개`,
    none: '이어진 자료가 없습니다.',
    note: '규칙은 직접 만들 때만 생깁니다. 이 화면과 틀은 규칙을 만들지 않습니다. 처음 받는 자료는 이 프로젝트를 고른 채 받을 때만 저절로 이어집니다.',
    excluded: (n: string) => `이 프로젝트에서 뺀 자료 ${n}개 — 다시 찾을 때 올리지 않습니다. 다시 이으려면 저장소 탭의 '저장소 더하기'나 아래의 '폴더 더하기'에서 고릅니다.`,
  },

  repos: {
    title: '저장소',
    none: '이어진 저장소가 없습니다.',
    line: (items: string, total: string) => `이 프로젝트에 ${items}개 · 저장소 전체 ${total}개`,
    whole: '통째로 이어짐',
    cut: (n: string) => `저장소가 많아 ${n}개만 보입니다.`,
    colLanguages: '언어',
    colCommit: '마지막 커밋',
    colFiles: '파일',
    colDrift: '어긋남',
    /** 나머지 칸을 받지 못했을 때, 프로젝트 요약의 수를 적는 칸 */
    colItems: '이 프로젝트의 자료',
    driftNote: '어긋남은 지금까지 견준 것 가운데 코드와 다를 수 있는 문서 수입니다.',
    vanished: (n: string) => `이 가운데 원본에서 사라진 것 ${n}개`,
    failed: '저장소의 언어 · 커밋 · 어긋남을 받지 못했습니다.',
    noCommit: '커밋 없음',
    linked: '이어진 자료',
    place: '위치',
    remote: '원격 주소',
    noRemote: '없음(이 PC에만 있는 저장소)',
    branch: '가지',
    noBranch: '알 수 없음',
    manifests: '꾸림 파일',
    folders: '폴더',
    apis: 'API 주소',
    count: (n: string) => `${n}개`,
    seen: '훑은 때',
    files: '이 저장소의 파일 보기',
    filesSwitch: '바꿔서 이 저장소의 파일 보기',
    unlink: '저장소째 빼기',
    unlinkLabel: (name: string) => `저장소 ${name} 빼기`,
    ask: (name: string, n: string) => `저장소 ${name}의 자료 ${n}개를 이 프로젝트에서 뺍니다. 자료는 지워지지 않고 기본 프로젝트에 그대로 있습니다. ${EXCLUDED_NOTE}`,
    done: (name: string, n: string) => `저장소 ${name}의 자료 ${n}개를 뺐습니다.`,
  },

  /** 받아 둔 저장소 · 폴더를 이 프로젝트에 더하기 */
  add: {
    repo: '저장소 더하기',
    folder: '폴더 더하기',
    repoLead: '받아 둔 저장소 가운데 이 프로젝트에 다 들어 있지 않은 것입니다. 고른 저장소의 파일을 모두 잇습니다.',
    folderLead: '받아 둔 폴더의 저장소 밖 자료를 모두 잇습니다. 여러 일의 자료가 섞인 곳(다운로드 폴더 따위)은 고르지 마세요.',
    repoNone: '더할 저장소가 없습니다. 받아 둔 저장소는 모두 이 프로젝트에 들어 있습니다.',
    folderNone: '더할 폴더가 없습니다. 받아 둔 폴더는 모두 이 프로젝트에 들어 있습니다.',
    repoNothing: '받아 둔 저장소가 없습니다. 먼저 받아 주세요:',
    folderNothing: '받아 둔 폴더가 없습니다. 먼저 받아 주세요:',
    toDrop: '넣기',
    find: '이름으로 찾기',
    findNone: '그 이름이 든 것이 없습니다.',
    check: (name: string) => `${name} 고르기`,
    count: (n: string) => `이을 자료 ${n}개`,
    part: (n: string) => `이미 ${n}개 이어짐`,
    removed: (n: string) => `전에 뺀 ${n}개 포함`,
    cut: '많아서 앞의 것만 보입니다.',
    go: (n: string) => `고른 ${n}곳 잇기`,
    busy: '잇는 중입니다.',
    close: '닫기',
    done: (n: string) => `자료 ${n}개를 새로 이었습니다.`,
    doneNone: '새로 이은 것이 없습니다(이미 이어져 있었습니다).',
  },

  /** 이은 저장소 · 폴더에 새로 생긴 파일 */
  fresh: {
    go: (n: string) => `새 파일 ${n}개 마저 잇기`,
    goFor: (name: string, n: string) => `${name} — 새 파일 ${n}개 마저 잇기`,
  },

  /** 원격 주소가 같은 다른 저장소 */
  copies: {
    same: (names: string) => `원격 주소가 같은 저장소가 더 있습니다: ${names}`,
    older: '이쪽의 마지막 커밋이 더 오래됐습니다',
  },

  undo: {
    go: '되돌리기',
    unlinked: (n: string) => `되돌렸습니다. ${n}개를 다시 뺐습니다.`,
    linked: (n: string) => `되돌렸습니다. ${n}개를 다시 이었습니다.`,
  },

  folders: {
    title: '폴더',
    none: '이 프로젝트에 자료가 이어진 폴더가 없습니다.',
    line: (items: string, total: string) => `이 프로젝트에 ${items}개 · 폴더 전체 ${total}개`,
    unlink: '폴더째 빼기',
    unlinkLabel: (name: string) => `폴더 ${name} 빼기`,
    ask: (name: string, n: string) => `폴더 ${name}의 자료 ${n}개를 이 프로젝트에서 뺍니다. 자료는 지워지지 않고 기본 프로젝트에 그대로 있습니다. ${EXCLUDED_NOTE}`,
    done: (name: string, n: string) => `폴더 ${name}의 자료 ${n}개를 뺐습니다.`,
  },

  items: {
    title: '저장소 밖 자료',
    filterAll: (n: string) => `모두 ${n}`,
    filterScattered: (n: string) => `흩어져 있던 것 ${n}`,
    /** 직접 · 폴더째의 수는 적지 않는다 — 서버가 주는 들어온 길별 수에는 저장소 안의 파일도 들어 있어, 저장소 밖만의 수를 모른다 */
    filterManual: '직접 이은 것',
    filterFrame: '폴더째 이은 것',
    filterLabel: '들어온 길로 거르기',
    none: '이 갈래에는 자료가 없습니다.',
    check: (name: string) => `${name} 고르기`,
    linkFrame: '폴더째',
    linkScattered: '흩어진 데서',
    linkManual: '직접',
    linkBatch: '받을 때',
    linkRule: '규칙',
    linkOther: '그 밖',
    find: '이름이나 경로로 찾기',
    findGo: '찾기',
    findClear: '찾기 지우기',
    found: (word: string, n: string) => `「${word}」${josa(word, '로')} 찾은 것 ${n}개`,
    findNone: '그 이름의 자료가 없습니다.',
    checkAll: (n: string) => `이 쪽의 ${n}개 모두 고르기`,
    range: (from: string, to: string, all: string) => `${all}개 가운데 ${from}–${to}`,
    prev: '이전',
    next: '다음',
    unlink: (n: string) => `고른 ${n}개 빼기`,
    ask: (n: string) => `고른 자료 ${n}개를 이 프로젝트에서 뺍니다. 자료는 지워지지 않고 기본 프로젝트에 그대로 있습니다. ${EXCLUDED_NOTE}`,
    done: (n: string) => `${n}개를 뺐습니다.`,
  },

  again: {
    title: '흩어진 것 다시 찾기',
    lead: '이 프로젝트에 묶인 것에서 단서를 다시 뽑아, 아직 이어지지 않은 자료 가운데 이 프로젝트 것으로 보이는 것을 찾습니다.',
    go: '흩어진 것 다시 찾기',
    link: (n: string) => `고른 ${n}개를 이 프로젝트에 잇기`,
    linked: (n: string) => `${n}개를 새로 이었습니다.`,
    empty: '아직 이어지지 않은 자료 가운데 이 프로젝트 것으로 보이는 것을 찾지 못했습니다.',
    /** 단서를 뽑을 곳이 없을 때(이어진 저장소도, 폴더째 · 직접 이은 문서도 없음) */
    noFrame: "이 프로젝트에 이어진 저장소나 폴더가 없어 단서를 뽑을 수 없습니다. 저장소 탭의 '저장소 더하기'나 이 탭의 '폴더 더하기'로 먼저 이어 주세요.",
    cluesNone: '이 프로젝트에 묶인 것에서 쓸 만한 단서를 뽑지 못했습니다. 저장소 이름이 흔한 낱말뿐이거나, 묶인 문서가 없을 때 그렇습니다.',
    linkedNone: '새로 이은 것이 없습니다(이미 이어져 있었습니다).',
    close: '닫기',
  },

  remove: {
    title: '프로젝트 지우기',
    notEmpty: (n: string) => `자료 ${n}개가 이어져 있습니다. 지우면 이 프로젝트에서 모두 뺀 뒤 프로젝트를 지웁니다.`,
    openAll: '모두 빼고 지우기',
    askAll: (name: string, n: string) => [
      `자료 ${n}개를 모두 빼고, 프로젝트 「${name}」${josa(name, '을')} 지웁니다.`,
      '자료는 하나도 지워지지 않고 기본 프로젝트에 그대로 있습니다.',
      '지운 프로젝트와 무엇이 이어져 있었는지는 되살릴 수 없습니다.',
    ],
    /** 빼기까지는 됐고 지우기가 안 됐을 때 */
    emptied: (n: string) => `자료 ${n}개는 이미 뺐습니다.`,
    open: '빈 프로젝트 지우기',
    ask: (name: string) => [
      `프로젝트 「${name}」${josa(name, '을')} 지웁니다. 이어진 자료가 없는 빈 프로젝트입니다.`,
      '자료는 하나도 지워지지 않습니다.',
      '지운 프로젝트는 되살릴 수 없습니다. 같은 이름으로 다시 만들 수는 있습니다.',
    ],
    yes: '지우기',
    no: '그만두기',
    refused: '지우지 못했습니다.',
    switchedBack: (name: string) => `위쪽 띠의 프로젝트를 다시 「${name}」${josa(name, '로')} 돌려놓았습니다.`,
  },

  confirm: { yes: '빼기', no: '그만두기' },
} as const
