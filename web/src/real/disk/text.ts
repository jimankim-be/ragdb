import type {
  CleanupItemsShow,
  DiskCleanupOutcome,
  DiskCleanupStatus,
  DiskCleanupStep,
  DiskCleanupWay,
  DiskConfidence,
  DiskDriveWalk,
  DiskGroup,
  DiskNotEnteredArea,
  DiskRule,
  DiskScanStep,
  DiskSizeTab,
  DiskState,
} from '../api/disk'

/**
 * 「디스크 정리」 화면들의 모든 문장. 화면은 `const T = DISK.home` 꼴로만 쓴다.
 * 규칙 · 확실함 · 묶음의 값은 화면에 그대로 내지 않고 여기 이름표로만 보인다.
 * 원래 파일을 바꾸는 단추는 [비우기] 하나다(고른 것 판). 그 글은 DISK.cleanup 에 모여 있다.
 */

export const DISK_MENU = { group: '내 PC', item: '디스크 정리' } as const

/** 묶음 머리 줄 */
export const GROUP_HEAD: Record<DiskGroup, string> = {
  remake: '다시 만들 수 있는 것 — 코드 폴더에서 · 명령 한 줄이면 다시 생깁니다',
  redownload: '다시 받을 수 있는 것 — 내려받은 곳에서 다시 받으면 됩니다',
  duplicate: '같은 것이 또 있는 것 — 내용을 끝까지 견줘 같다고 확인했습니다',
  leftover: '쓰다 만 것 · 빈 것',
}
export const GROUP_NAME: Record<DiskGroup, string> = {
  remake: '다시 만들 수 있는 것',
  redownload: '다시 받을 수 있는 것',
  duplicate: '같은 것이 또 있는 것',
  leftover: '쓰다 만 것 · 빈 것',
}

export const CONFIDENCE_LABEL: Record<DiskConfidence, string> = { sure: '확실', likely: '아마', ask: '물어봐야 함' }

/** 규칙의 이름표와 덧말 */
export const RULE_LABEL: Record<DiskRule, { what: string; hint: string }> = {
  'parts-dir': { what: '내려받은 부품 폴더', hint: 'node_modules · .venv' },
  'parts-dir-unsure': { what: '확인이 더 필요한 부품 폴더', hint: '' },
  'build-dir': { what: '빌드 결과 폴더', hint: 'dist · build · target' },
  'build-dir-unsure': { what: '빌드 결과일 수도 있는 폴더', hint: '' },
  installer: { what: '설치 파일 · 디스크 이미지', hint: '.exe · .msi · .iso' },
  'dup-copy': { what: '같은 폴더의 복사본', hint: '"… (1)" · "… - 복사본"' },
  'dup-elsewhere': { what: '다른 폴더에 있는 똑같은 파일', hint: '묶음마다 한 벌은 남깁니다' },
  'archive-extracted': { what: '압축 파일과 이미 푼 폴더', hint: '' },
  'partial-download': { what: '받다 만 파일', hint: '.crdownload · .part' },
  'temp-file': { what: '임시 파일', hint: '~$… · .tmp' },
  'empty-file': { what: '내용이 없는 파일', hint: '' },
}

/** 남은 파일 셋(빈 파일 · 임시 파일 · 받다 만 파일)의 알아보는 법 끝에 붙는 말 */
const KNOWN_ONLY = '다운로드 · 바탕 화면 · 문서 폴더 안에서만 올립니다'

function days(n: number): string {
  return n === 1 ? '하루' : `${n}일`
}

/** 규칙 줄의 「왜 비워도 되나」. 낱개 줄의 까닭은 서버가 지은 문장(why)을 그대로 쓴다 */
export function ruleWhy(rule: DiskRule, limits: { repoIdleDays: number; leftoverAgeDays: number }): string {
  switch (rule) {
    case 'parts-dir':
      return `잠금 파일이 있고, ${days(limits.repoIdleDays)} 넘게 손대지 않은 저장소`
    case 'parts-dir-unsure':
      return '잠금 파일이 없거나, 요즘 쓰는지 확인하지 못함'
    case 'build-dir':
      return '.gitignore 가 빼 둔 폴더 — 버전 관리에 든 파일이 있는지는 확인하지 못함'
    case 'build-dir-unsure':
      return '이름은 맞지만 버전 관리에서 뺐는지 확인하지 못함'
    case 'installer':
      return '프로그램을 까는 데 한 번 쓰는 파일'
    case 'dup-copy':
      return '본디 파일이 바로 옆에 있음'
    case 'dup-elsewhere':
      return '내용이 같은 파일이 다른 폴더에 있음'
    case 'archive-extracted':
      return '이름이 같은 폴더가 옆에 있음 — 안의 목록은 견주지 않았습니다'
    case 'partial-download':
      return `받다 만 파일 · ${days(limits.leftoverAgeDays)} 넘게 그대로`
    case 'temp-file':
      return `임시 파일 · ${days(limits.leftoverAgeDays)} 넘게 그대로`
    case 'empty-file':
      return '내용이 없는 파일'
  }
}

/** 걸린 시간. 예: 192000 → "3분 12초" */
export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return `${total}초`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}분 ${total % 60}초`
  return `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`
}

/** 훑은 드라이브의 이름표들. 예: 「C: · D:」 */
export function driveNames(labels: readonly string[]): string {
  return labels.join(' · ')
}

/** 찾은 뒤 · 확인한 뒤 지난 시간. 예: 「5분」 · 「3시간」 · 「2일」(1분이 안 되면 「1분」) */
export function agoText(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000))
  if (minutes < 60) return `${minutes}분`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간`
  return `${Math.floor(hours / 24)}일`
}

/**
 * 서버가 적은 한 문장(비우기가 멈춘 까닭 따위) 뒤에 다른 글을 이을 때 — 끝에 마침표가 없으면 하나 붙인다.
 * 서버의 글은 마침표가 있는 것도 없는 것도 있다. 이미 문장으로 끝났으면 그대로 둔다(두 번 찍지 않는다).
 */
export function asSentence(text: string): string {
  const trimmed = text.trim()
  return trimmed === '' || /[.!?…。]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/**
 * 고를 수 없는 줄(올린 줄이 아닌 것)의 곁글 — 줄 목록 · 코드 폴더 · 똑같은 파일 · 크기와 나이가 같은 글을 쓴다.
 * listed 는 고를 수 있는 줄이라 곁글이 없다.
 */
export const STATE_NOTE: Record<Exclude<DiskState, 'listed'>, string> = {
  removed: '이 프로그램이 비움',
  changed: '찾은 뒤 바뀌었거나 없어졌습니다 — 다시 찾아야 고를 수 있습니다',
  partial: '이 프로그램이 일부만 지웠습니다 —',
  unverified: '비웠지만 휴지통에 들어갔는지 확인하지 못했습니다 —',
  dismissed: '뺀 줄',
  kept: '남길 벌',
  'held-recent': '최근에 손댄 저장소의 것',
  'held-cloud': '동기화 폴더에 있음',
}
/** 정리 기록으로 잇는 곁글(주의 빛)인 상태 */
export const STATE_NOTE_TO_LOG: readonly DiskState[] = ['partial', 'unverified']

/** 길의 이름표 */
export const WAY_LABEL: Record<DiskCleanupWay, string> = { purge: '바로 지움', trash: '휴지통으로' }

/** 줄 하나를 어떻게 했는가(정리 기록) */
export const OUTCOME_LABEL: Record<DiskCleanupOutcome, string> = {
  pending: '차례를 기다림',
  started: '하는 중',
  purged: '바로 지움',
  trashed: '휴지통으로 보냄',
  skipped: '건너뜀',
  failed: '지우지 못함',
  partial: '일부만 지움',
  unverified: '확인하지 못함',
  'not-run': '손대지 않음',
}

/** 들어가지 않은 곳의 갈래 */
export const NOT_ENTERED_AREA: Record<DiskNotEnteredArea, string> = {
  system: '윈도우 · 프로그램 폴더 · 휴지통',
  'own-data': '이 프로그램의 폴더',
  'other-user': '다른 사용자의 폴더',
  mount: '다른 디스크를 붙인 자리',
}

export const SIZES_TAB_LABEL: Record<DiskSizeTab, string> = { big: '큰 파일', old: '오래된 큰 파일', shots: '화면 갈무리', folders: '큰 폴더' }
/** 「크기와 나이로 보기」에서 고른 줄의 까닭(목록 내보내기의 '까닭' 칸). 폴더는 고르지 못하므로 쓰이지 않는다 */
export const SIZES_TAB_WHY: Record<DiskSizeTab, string> = { big: '큰 파일', old: '2년 넘게 그대로', shots: '화면 갈무리', folders: '큰 폴더' }

export const DISK = {
  common: {
    crumbHome: '디스크 정리',
    rulesLink: '기준 보기',
    notScanned: '아직 비울 것을 찾아보지 않았습니다.',
    toHome: '디스크 정리로 가기',
    serverOld: '서버를 다시 켜면 디스크 정리를 쓸 수 있습니다.',
    more: '더 보기',
    unknown: '—',
    copy: '위치 복사',
    copyFileLabel: (name: string) => `${name}이(가) 있는 폴더의 위치 복사`,
    copyDirLabel: (name: string) => `${name} 폴더의 위치 복사`,
    copied: (n: string) => `폴더 ${n}곳의 위치를 복사했습니다`,
    /** 줄의 [위치 복사] — 누른 단추가 잠깐 이 글이 된다 */
    copiedShort: '복사했습니다',
    copyFailedShort: '복사하지 못했습니다',
    /** 읽개용 — 이름이 들어가 줄마다 달라진다 */
    copiedFile: (name: string) => `${name}이(가) 있는 폴더의 위치를 복사했습니다`,
    copiedDir: (name: string) => `${name} 폴더의 위치를 복사했습니다`,
    copyFailedOne: (name: string) => `${name}의 위치를 복사하지 못했습니다`,
    copiedCut: (all: string, max: string) => `${all}곳 가운데 ${max}곳만 복사했습니다`,
    copyFailed: '복사하지 못했습니다. 목록을 파일로 내보내 주세요.',
    dismiss: '비울 것이 아님',
    restore: '되돌리기',
    dismissNote: '다음에 찾을 때 이 자리는 다시 올리지 않습니다.',
    pickLabel: (name: string) => `${name} 고르기`,
    sizeFloor: '이보다 큽니다',
    shared: (bytes: string) => `이 가운데 ${bytes}는 다른 곳과 함께 써서 지워도 돌아오지 않습니다`,
    noRows: '줄이 없습니다.',
    retry: '다시 불러오기',
    colCheck: '고르기',
    colSize: '크기',
    colModified: '고친 날',
    /** 개수 칸 — 곁의 크기 칸과 이어 읽히지 않게 단위를 붙인다 */
    count: (n: string) => `${n}개`,
    /** 날짜 — 올해면 날과 때, 올해가 아니면 해와 날(해를 빼면 몇 해 전 것이 올해 것으로 읽힌다) */
    dayThisYear: (month: number, day: number) => `${month}월 ${day}일`,
    dayOtherYear: (year: number) => `${year}년`,
    /** 찾은 지 오래된 결과 — 확실한 줄도 처음에 체크해 두지 않는다 */
    oldResult: (n: string) => `찾은 지 ${n}일 지났습니다. 그래서 처음에 체크해 둔 것이 없습니다. 다시 찾은 뒤에 고르세요.`,
    again: '다시 찾기',
    /** 드라이브 고르개(코드를 두는 폴더 · 똑같은 파일 · 크기와 나이 · 규칙을 펼친 줄 목록) */
    drive: '드라이브',
    allDrives: '모든 드라이브',
    close: '닫기',
    /** 아래 화면(똑같은 파일 · 크기와 나이로 보기)에서 찾기가 도는 동안의 한 줄 */
    rescanning: '드라이브를 다시 훑는 중입니다 — 아래는 앞서 찾은 결과입니다.',
    rescanningLink: '진행 보기 ›',
  },
  home: {
    title: '디스크 정리',
    /** 찾기 전 상자 */
    lead: '고른 드라이브를 통째로 훑어 비워도 되는 것을 찾습니다. 찾는 동안에는 읽기만 합니다.',
    drivesLegend: '훑을 드라이브',
    driveUse: (used: string, free: string) => `쓴 양 ${used} · 남은 공간 ${free}`,
    driveNetwork: '네트워크 드라이브는 훑지 않습니다.',
    driveAlias: (target: string) => `${target} 의 다른 이름입니다. 훑지 않습니다.`,
    drivesHint: 'USB · 외장 디스크도 목록에 나옵니다. 훑지 않을 것은 체크를 빼 주세요.',
    startNote: '파일이 많으면 수십 분 걸릴 수 있습니다. 도중에 멈출 수 있고 다른 화면으로 가도 됩니다.',
    pickDrive: '드라이브를 하나 이상 골라 주세요.',
    noDrives: '훑을 수 있는 드라이브를 찾지 못했습니다.',
    drivesToggle: '훑을 드라이브 바꾸기',
    lastTook: (elapsed: string) => `지난번에는 ${elapsed} 걸렸습니다.`,
    lastFailed: (error: string) => `지난 찾기가 끝나지 못했습니다 — ${error}`,
    start: '비울 것 찾기',
    starting: '시작하는 중…',
    /** 걸음의 이름 — 걸음이 바뀔 때만 달라진다(읽개에 알리는 것은 이 글뿐이다) */
    stepHead: {
      reading: '준비하는 중…',
      walking: '드라이브를 훑는 중…',
      comparing: '내용이 같은 파일을 견주는 중…',
      saving: '결과를 적는 중…',
    } satisfies Record<DiskScanStep, string>,
    /** 걸음 이름 뒤의 숫자 — 1초마다 바뀐다(읽개에 알리지 않는다). 막대는 그리지 않는다(들어가지 않는 곳 때문에 끝까지 차지 않는다) */
    stepDetail: {
      walking: (p: { drive: string; n: string; total: string; used: string | null; seen: string; entries: string; found: string }) =>
        `${p.drive} (${p.n}/${p.total}) · ${p.used === null ? '' : `쓴 양 ${p.used} 가운데 `}약 ${p.seen} 봄 · 항목 ${p.entries}개 · 지금까지 찾은 것 ${p.found}`,
      comparing: (p: { candidates: string; compared: string }) => `${p.candidates}개 가운데 ${p.compared}개`,
    },
    current: (where: string) => `지금 보는 곳: ${where}`,
    driveDone: (label: string, entries: string, found: string) => `${label} 끝 · 항목 ${entries}개 · 찾은 것 ${found}`,
    keep: '여기까지만 보고 끝내기',
    /** [여기까지만 보고 끝내기]를 누른 뒤 — 결과를 적을 때까지 */
    keeping: '끝내는 중…',
    /** 견주는 중의 같은 단추 — 이때 누르면 남은 견주기를 건너뛴다 */
    keepCompare: '남은 견주기는 건너뛰고 끝내기',
    /** 훑는 중에 [여기까지만 보고 끝내기]를 누른 찾기가 견주는 걸음으로 넘어왔을 때 */
    keptWalk: '훑기는 끝냈습니다. 지금은 찾은 데까지의 파일을 견주고 있습니다 — 이것도 건너뛰려면 한 번 더 누르세요.',
    discard: '버리고 그만',
    stopNote:
      "'여기까지만 보고 끝내기'는 지금까지 훑은 것으로 결과를 내고 앞선 결과를 대신합니다. '버리고 그만'은 이번 것을 버리고 앞선 결과를 남깁니다.",
    progressLost: '진행을 받아 오지 못했습니다. 찾기는 서버에서 계속 돌고 있을 수 있습니다. 잠시 뒤 저절로 다시 묻습니다.',
    stopping: '멈추는 중…',
    earlier: '아래는 앞서 찾은 결과입니다',
    againNote: (elapsed: string) => `드라이브를 처음부터 다시 훑습니다 · 지난번에는 ${elapsed} 걸렸습니다.`,
    sub: (labels: string, entries: string, elapsed: string, when: string) =>
      `${labels} 를 훑어 찾았습니다 · 항목 ${entries}개 · ${elapsed} 걸림 · ${when}에 찾음`,
    /** 머리 줄 — 실제로 훑은 드라이브가 하나도 없을 때(모두 끊겼다) */
    subNone: (entries: string, elapsed: string, when: string) => `훑은 드라이브가 없습니다 · 항목 ${entries}개 · ${elapsed} 걸림 · ${when}에 찾음`,
    /** 머리 줄 곁 — 고르기는 했지만 훑지 못한 드라이브(도중에 끝냈거나 끊겼다) */
    subUnseen: (labels: string) => `${labels} 는 훑지 못했습니다`,
    /** 머리 줄 곁 — 드라이브를 어디까지 훑었는가(끝까지 훑은 것 · 훑는 도중 끊긴 것은 글이 따로 없다) */
    walk: {
      cut: (label: string) => `${label} 는 도중까지만 훑었습니다`,
      'not-started': (label: string) => `${label} 는 훑지 못했습니다`,
      'no-answer': (label: string) => `${label} 가 답하지 않아 훑지 못했습니다`,
      unreadable: (label: string) => `${label} 는 읽을 수 없어 훑지 못했습니다`,
      interrupted: (label: string) => `${label} 는 훑지 못했습니다`,
    } satisfies Record<Exclude<DiskDriveWalk, 'full'>, (label: string) => string>,
    untouchedLink: (n: string) => `훑지 않은 곳 ${n}군데 ›`,
    /** 표 위의 알림 — 합계를 믿지 못하게 하는 것만 */
    stoppedLimit: (max: string, drive: string) =>
      `항목이 ${max}개를 넘어 ${drive} 에서 훑기를 끝냈습니다. 그 뒤는 보지 못했습니다. 합계는 실제보다 작습니다.`,
    stoppedUser: (drive: string) => `${drive} 를 훑다가 여기까지만 보고 끝냈습니다. 그 뒤는 보지 못했습니다. 합계는 실제보다 작습니다.`,
    overflow: (n: string, bytes: string) => `찾은 줄이 너무 많아 큰 것부터 담았습니다. 작은 것 ${n}개(${bytes})는 합계에 들지 않았습니다.`,
    interruptedBold: (label: string) => `${label} 는 훑는 도중 연결이 끊겨 뺐습니다.`,
    interruptedRest: '아래에는 그 드라이브의 것이 없습니다.',
    absent: (label: string) => `${label} 는 지금 연결돼 있지 않습니다. 아래에는 그 드라이브에서 찾은 것도 들어 있습니다.`,
    receivedSince: '그 뒤에 받은 자료가 있습니다. 받은 것은 목록에서 뺐습니다. 합계는 다시 찾아야 맞습니다.',
    canceled: '찾기를 멈췄습니다.',
    sureNote: '처음부터 체크돼 있습니다',
    sureNoteOld: '찾은 지 오래돼 체크해 두지 않았습니다',
    likelyNote: '보고 고르세요',
    free: (drive: string) => `${drive} 남은 공간`,
    freeNote: '(찾은 때의 값)',
    freeNoteCleaned: '(마지막으로 비운 뒤의 값)',
    /** 드라이브마다 한 줄: 훑은 파일의 합과 그 밖(대략) */
    usage: (label: string, bytes: string) => `${label} — 훑은 파일 ${bytes}`,
    usageOther: (other: string) => ` · 그 밖 약 ${other}`,
    usageNote: '그 밖 = 훑지 않은 곳 · 읽지 못한 곳 · 디스크가 스스로 쓰는 자리',
    usageLink: '큰 폴더 보기 ›',
    sharedNote: (bytes: string) => `부품 폴더 가운데 ${bytes}는 다른 곳과 함께 쓰는 파일이라 합계에 넣지 않았습니다.`,
    cols: { what: '무엇', why: '왜 비워도 되나', confidence: '얼마나 확실한가', count: '개수', size: '크기' },
    groupEmpty: '찾은 것이 없습니다',
    held: (bytes: string) => `최근에 손댄 저장소의 것 ${bytes}는 올리지 않았습니다`,
    pickAll: (what: string) => `${what} 모두 고르기`,
    pickedSome: (all: string, on: string) => `${all}개 가운데 ${on}개 고름`,
    lookAndPick: '보고 고르기',
    byRepo: '저장소별로 보기 ›',
    byGroup: '묶음으로 보기 ›',
    colNamePath: '이름과 경로',
    never:
      '여기에 올리지 않는 것 — 개인 서류로 보이는 것 · 비밀 값 파일 · 받은 자료의 원본 · 저장소 안의 소스 · 프로그램이 깔린 폴더 · 프로그램이 자료를 두는 자리',
    neverLink: '왜 없나요',
    unjudged: (big: string, old: string, shots: string) =>
      `판정하지 않은 것 — 큰 파일 ${big} · 2년 넘게 그대로인 큰 파일 ${old} · 화면 갈무리 ${shots}`,
    unjudgedPart: (n: string, bytes: string) => `${n}개 ${bytes}`,
    unjudgedLink: '크기와 나이로 보기 ›',
    dismissed: (n: string) => `비울 것이 아니라고 뺀 것 ${n}개`,
    dismissedNote: '다음에 찾을 때도 이 자리들은 올리지 않습니다. [되돌리기]를 누르면 다시 올립니다.',
    dismissedNone: '뺀 줄이 없습니다.',
    heldCloud: (n: string, bytes: string) =>
      `동기화 폴더에 있어 올리지 않은 것 ${n}개 ${bytes} — 지우면 다른 기기에서도 지워집니다`,
    show: '보이기',
    hide: '접기',
    /** 「훑지 않았거나 덜 본 곳」 — 펼치면 0 이 아닌 줄만 */
    untouched: (n: string) => `훑지 않았거나 덜 본 곳 ${n}군데`,
    notEntered: (n: string) => `들어가지 않은 곳 ${n}군데 — 윈도우 · 프로그램 폴더 · 휴지통 · 다른 사용자의 폴더 · 이 프로그램의 폴더 · 다른 디스크를 붙인 자리`,
    notEnteredMore: (n: string) => `… 외 ${n}군데`,
    sizedOnly: (n: string, bytes: string) =>
      `크기만 잰 곳 ${n}군데 ${bytes} — 프로그램 · 도구가 자료를 두는 자리. 비울 것으로 올리지 않습니다.`,
    programDirs: (n: string) => `프로그램이 깔린 것으로 보이는 폴더 ${n}군데`,
    otherUsers: (n: string) => `다른 사용자의 폴더 ${n}군데 — 들어가지 않았습니다.`,
    unreadable: (n: string) => `권한이 없어 읽지 못한 곳 ${n}군데`,
    hugeDirs: (n: string) => `항목이 너무 많아 크기만 센 폴더 ${n}군데`,
    partialRepos: (n: string) => `다 재지 못한 저장소 ${n}개`,
    leftoverElsewhere: (n: string) => `다운로드 · 바탕 화면 · 문서 밖의 빈 파일 · 임시 파일 ${n}개는 올리지 않았습니다.`,
    gone: (n: string) => `견주기 전에 바뀌었거나 없어진 것 ${n}개`,
    links: (n: string) => `링크 · 접합점 ${n}개는 따라가지 않았습니다.`,
  },
  tray: {
    title: '고른 것',
    sum: (n: string, bytes: string) => `${n}개 · ${bytes}`,
    part: (what: string, n: string, bytes: string) => `${what} ${n}개 ${bytes}`,
    export: '목록을 파일로 내보내기',
    exporting: (n: string, total: string) => `목록을 만드는 중… ${n}/${total}`,
    copy: '위치 복사',
    promise:
      '원래 파일을 바꾸는 곳은 이 화면의 [비우기] 하나뿐입니다. 누를 때만 지우고, 저절로 지우지 않으며, 한 일은 모두 정리 기록에 남습니다. 이 창을 닫으면 고른 것은 사라집니다.',
    logLink: '정리 기록 ›',
    none: '고른 것이 없습니다.',
    noneWhy: '고른 것이 있어야 비우거나 내보낼 수 있습니다.',
    cut: (n: string) => `${n}줄까지만 담았습니다`,
    exported: (n: string) => `${n}줄을 파일로 내보냈습니다`,
    scanChanged: '결과가 새로 바뀌었습니다. 다시 골라 주세요.',
    keptOne: (n: string) => `묶음 ${n}개에서 한 벌씩은 남겼습니다`,
    picked: '직접 고름',
    csvHead: ['폴더', '이름', '온 경로', '크기(바이트)', '고친 날', '까닭', '확실함'],
    fileName: (ymd: string) => `디스크-정리-고른-것-${ymd}.csv`,
  },
  rules: {
    title: '디스크 정리 › 기준',
    here: '기준',
    sub: '"불필요한 파일"이라는 한 낱말 대신 비워도 되는 까닭으로 나눕니다. 처음에 체크되는 것은 확실한 줄뿐입니다.',
    cols: { what: '무엇', how: '무엇으로 알아보나', confidence: '확실함', lose: '틀리면 잃는 것', first: '처음에', way: '비우면' },
    /** 「비우면」 칸 — 내려받은 부품 폴더만 바로 지운다(명령을 모르면 휴지통으로) */
    wayPurge: '바로 지움 (명령을 모르면 휴지통으로)',
    wayNone: '비우지 않음',
    ways:
      '바로 지우는 것은 내려받은 부품 폴더 가운데 확실하고 다시 만드는 명령을 아는 것(node_modules · .venv · venv)뿐입니다. 빌드 결과 폴더와 그 밖의 것은 휴지통으로 보냅니다. 휴지통을 쓸 수 없는 드라이브에서는 지우지 않습니다.',
    first: { check: '체크', show: '보여만', never: '올리지 않음' },
    rows: {
      'parts-dir': {
        how: (d: string) =>
          `저장소 안의 폴더 이름(node_modules · .venv · venv) + 같은 자리에 설정 파일 + 같은 자리나 윗폴더에 잠금 파일 + 저장소를 ${d} 넘게 고치지 않음 + 저장소를 다 살폈음. 사용자 폴더 밖의 저장소는 '${CONFIDENCE_LABEL.ask}'으로 올립니다`,
        lose: '다시 까는 시간',
      },
      'parts-dir-unsure': {
        how: () => '이름과 설정 파일은 맞지만 — 잠금 파일이 없음 / 저장소 밖 / 저장소를 다 살피지 못함',
        lose: '다른 판이 깔릴 수 있음 · 쓰는 중일 수 있음',
      },
      'build-dir': {
        how: (d: string) =>
          `저장소 안의 폴더 이름(dist · build · target · out · .next) + 같은 자리에 설정 파일 + 무시 규칙이 빼 둠 + ${d} + 다 살폈음. 사용자 폴더 밖의 저장소는 '${CONFIDENCE_LABEL.ask}'으로 올립니다`,
        lose: '버전 관리에 든 소스일 수 있음',
      },
      'build-dir-unsure': {
        how: () => '이름과 설정 파일은 맞지만 무시 규칙에 없거나 알 수 없음, 저장소 밖, 다 살피지 못함',
        lose: '소스일 수 있음',
      },
      installer: {
        how: () =>
          '확장자가 설치 파일 · 디스크 이미지(.exe · .msi · .iso …) + 다운로드 폴더 안(내 다운로드 폴더, 또는 드라이브 바로 아래의 Downloads · 다운로드 폴더)',
        lose: '다시 못 구하는 옛 판 · 사내 전용 파일',
      },
      'dup-copy': {
        how: () => '이름 꼴 + 같은 폴더에 크기가 같은 본디 파일 + 내용을 끝까지 견줘 같음',
        lose: '없음(한 벌이 남음)',
      },
      'dup-elsewhere': {
        how: () => '크기 → 앞부분 → 전체가 같음. 남길 벌이 아닌 벌',
        lose: '그 자리를 가리키던 바로가기 · 프로젝트',
      },
      'archive-extracted': {
        how: () => '확장자가 압축 + 같은 자리에 이름이 같은 폴더',
        lose: '푼 쪽을 고쳤다면 처음 판',
      },
      'partial-download': {
        how: (_d: string, a: string) => `확장자(.crdownload · .part · .partial · .download) + ${a} 넘게 그대로. ${KNOWN_ONLY}`,
        lose: '이어 받으려던 파일',
      },
      'temp-file': {
        how: (_d: string, a: string) => `이름 꼴(~$…) 또는 확장자 .tmp + ${a} 넘게 그대로. ${KNOWN_ONLY}`,
        lose: '저장하지 않은 글의 복구본 · 열어 둔 문서의 잠금 파일',
      },
      'empty-file': { how: (_d: string, a: string) => `크기 0 + ${a} 넘게 그대로. ${KNOWN_ONLY}`, lose: '표시로 둔 빈 파일' },
    } satisfies Record<DiskRule, { how: (d: string, a: string) => string; lose: string }>,
    unjudgedHead: '판정하지 않는 것 — 「크기와 나이로 보기」에서 직접 고릅니다',
    unjudged: { what: '큰 파일 · 오래된 큰 파일 · 화면 갈무리', how: '크기 · 고친 날 · 이름 꼴', lose: '하나뿐인 사진 · 녹화 · 계약서' },
    neverHead: '절대 올리지 않는 것',
    neverCols: { what: '무엇', why: '까닭' },
    never: [
      ['개인 서류로 보이는 것', '이름만 보고 가렸습니다. 내용을 읽지 않습니다'],
      ['비밀 값 파일', '다시 만들 수 없는 열쇠일 수 있습니다'],
      ['링크와 접합점', '따라가지 않습니다. 가리키는 곳이 다른 드라이브나 네트워크일 수 있습니다'],
      ['받은 자료의 원본', '이 프로그램이 그 자리를 기억하고 있습니다. 복사해 둔 것도, 위치만 기억한 것도 올리지 않습니다'],
      ['받은 저장소의 소스와 .git', '그 안의 부품 · 빌드 폴더만 올립니다. 받은 파일이 든 폴더는 올리지 않습니다'],
      ['저장소 안의 파일', '저장소 안에서는 부품 · 빌드 폴더만 봅니다'],
      ['프로그램이 깔린 폴더 · 운영체제 폴더 · 휴지통 · 백업 폴더', '들어가지 않습니다. 지우면 프로그램이 깨집니다'],
      ['프로그램이 깔린 것으로 보이는 폴더(게임 보관함 · 파이썬 · 실행 파일과 DLL 이 함께 든 폴더)', '크기만 잽니다'],
      ['프로그램 · 도구가 자료를 두는 자리(AppData · 홈의 .gradle · .nuget 따위)', '크기만 잽니다. 그 프로그램의 정리 기능으로 비워야 합니다'],
      ['프로그램이 쓰는 자료 파일(가상 머신 디스크 · 데이터베이스 · 메일 저장 파일)', '고를 수 없습니다. 그 프로그램에서 정리해야 합니다'],
      ['다른 사용자의 폴더', '들어가지 않습니다. 안의 파일 이름도 읽지 않습니다'],
      [
        '동기화 폴더에 있는 것',
        '지우면 다른 기기에서도 지워지고, 읽으면 내려받아집니다. 따로 보여 주기만 합니다. 이름(OneDrive · Dropbox · Google Drive · iCloud Drive · Synology Drive · MEGA · Nextcloud · Box · MYBOX)과 동기화 표식으로 알아봅니다',
      ],
      ['이 프로그램의 자료 폴더', '지우면 받은 자료와 찾아보기가 망가집니다'],
      ['비울 것이 아니라고 직접 뺀 것', '직접 남기기로 한 것입니다. 되돌리기 전에는 다시 올리지 않습니다'],
    ] as ReadonlyArray<readonly [string, string]>,
    age: '나이는 모두 고친 날로 잽니다. 연 날은 쓰지 않습니다.',
    values: (idle: string, age: string) =>
      `지금 값 — 저장소를 ${idle} 넘게 손대지 않으면 올립니다 · 받다 만 파일과 임시 파일은 ${age} 넘게 그대로면 올립니다. 이 두 값은 아직 바꿀 수 없습니다.`,
    ignore:
      '무시 규칙은 저장소의 .gitignore 글만 읽어 맞춥니다. git 을 부르지 않으므로 빌드 폴더는 가장 확실해도 「아마」이고, 처음에 체크되지 않습니다.',
    recheck: '내용을 견주는 파일은 읽기 직전에 한 번 더 봅니다. 그 사이 바뀌었거나 없어진 것은 올리지 않습니다.',
    days,
  },
  code: {
    title: '디스크 정리 › 코드를 두는 폴더',
    here: '코드를 두는 폴더',
    sub: (repos: string, dirs: string, bytes: string, elapsed: string) =>
      `저장소 ${repos}개 · 부품 · 빌드 폴더 ${dirs}개 ${bytes} · 드라이브를 훑는 데 ${elapsed}`,
    /** 드라이브 하나로 거른 동안 — 수는 모두 그 드라이브 것이다(서버가 그렇게 준다). 걸린 시간은 찾기 전체의 값이라 적지 않는다 */
    subDrive: (drive: string, repos: string, dirs: string, bytes: string) => `${drive} · 저장소 ${repos}개 · 부품 · 빌드 폴더 ${dirs}개 ${bytes}`,
    noneDrive: '이 드라이브에는 올린 저장소가 없습니다.',
    noRepos: '저장소(.git 이 든 폴더)를 찾지 못했습니다.',
    idleHead: (d: string, idle: string, withDirs: string) =>
      `${d} 넘게 손대지 않은 저장소 · ${idle}개 가운데 부품 · 빌드 폴더가 있는 것 ${withDirs}개`,
    cols: { repo: '저장소', dirs: '폴더 수', size: '크기', touched: '저장소를 마지막으로 고친 날', sure: '확실한 것' },
    dirCols: { dir: '폴더', size: '크기', remake: '다시 만드는 법', confidence: '확실함' },
    partial: '다 재지 못함 — 이보다 큽니다',
    remakeNote: '명령은 적어 드리기만 합니다. 이 프로그램은 실행하지 않습니다.',
    none: '올린 저장소가 없습니다.',
    recent: (d: string, n: string) =>
      `최근 ${d} 안에 손댄 저장소 · ${n}개 · 여기 것은 올리지 않았습니다(지우면 내일 다시 깔아야 합니다)`,
    show: '보이기',
    hide: '접기',
    toolsTitle: '이 프로그램이 비울 것으로 올리지 않는 것 — 도구의 정리 명령을 쓰세요',
    tools:
      '컨테이너 이미지와 볼륨(Docker) · 가상 디스크 · 꾸러미 도구의 전역 캐시(npm · pip · gradle). 파일을 직접 지우면 그 도구가 깨집니다. 도구마다 정리 명령이 따로 있습니다.',
    /** 이 자리들의 크기는 이제 잰다 — 어디서 보는지 잇는다 */
    toolsSizes: '얼마나 쓰는지는',
    toolsSizesLink: '「큰 폴더」에서 볼 수 있습니다 ›',
    toolsShow: '명령 보기',
    commands: [
      ['docker system df', '먼저 얼마나 쓰는지 보기'],
      ['docker image prune', ''],
      ['npm cache verify', ''],
      ['pip cache info', '얼마나 쓰는지 보기'],
      ['pip cache purge', ''],
    ] as ReadonlyArray<readonly [string, string]>,
    windowsTemp: "윈도우의 임시 파일은 윈도우의 '설정 › 시스템 › 저장소'에서 정리합니다.",
    windowsOld: "윈도우의 옛 판(Windows.old)과 휴지통은 윈도우의 '설정 › 시스템 › 저장소'에서 비웁니다.",
  },
  dups: {
    title: '디스크 정리 › 다른 폴더에 있는 똑같은 파일',
    here: '다른 폴더에 있는 똑같은 파일',
    sub: (groups: string, files: string, bytes: string) =>
      `${groups}묶음 · ${files}개 ${bytes} · 내용이 같다는 것은 확실하고, 어느 자리가 필요 없는지는 짐작입니다`,
    skipped: (n: string) => `크기가 같은 묶음 ${n}개는 읽을 양이 많아 내용을 견주지 않았습니다.`,
    filterLabel: '묶음 거르기',
    filter: {
      all: () => '모두',
      undecided: (n: string) => `남길 벌을 못 정한 것 ${n}`,
      downloads: () => '다운로드에 있는 것',
    },
    groupHead: (no: string, copies: string, spare: string, bytes: string) =>
      `묶음 ${no} · ${copies}벌 · 내용이 같음 · ${spare}벌이면 ${bytes}`,
    cols: { file: '파일', where: '있는 곳', size: '크기', modified: '고친 날' },
    keep: '남김',
    keepWhy: { received: '받은 자료의 원본', tidy: '정돈된 폴더에 있음', earliest: '가장 먼저 고친 것' },
    undecided: (why: string) => `어느 쪽을 남길지 정하지 못했습니다 — ${why}`,
    lastOne: '한 벌은 남깁니다',
    none: '묶음이 없습니다.',
    order:
      '남길 벌을 정하는 차례 — 받은 자료의 원본 › 정돈된 폴더에 있는 것 › 가장 먼저 고친 것. 다운로드 · 바탕 화면 · "임시"에 있는 벌은 남길 벌로 치지 않습니다. 한 묶음의 벌을 모두 고를 수는 없습니다.',
    notCompared: (floor: string) =>
      `동기화 폴더 · 프로그램 폴더의 파일과 ${floor} 보다 작은 파일은 견주지 않았습니다. 같은 폴더의 복사본은 작아도 견줍니다.`,
  },
  sizes: {
    title: '디스크 정리 › 크기와 나이로 보기',
    here: '크기와 나이로 보기',
    sub: "판정하지 않고 크기와 나이만 보여 줍니다. 처음에는 아무것도 골라 두지 않습니다. '디스크 정리에 올라 있음'이라 적힌 줄은 [비우기]에 함께 들고, 그 밖에 여기서 직접 고른 파일은 목록 내보내기에만 담깁니다.",
    /** 비운 뒤에는 윗폴더의 크기가 그대로다 */
    afterClean: '비운 뒤에는 다시 찾아야 여기의 크기가 맞습니다.',
    listedClean: ' · 비우기에 듦',
    tabsLabel: '갈래',
    sum: (drive: string, tab: string, n: string, bytes: string) => `${drive} · ${tab} ${n}개 · ${bytes}`,
    sumFolders: (drive: string, n: string) => `${drive} · 큰 폴더 ${n}개`,
    stored: (n: string) => `큰 것부터 ${n}개만 담아 두었습니다.`,
    oldNote: (min: string) => `2년 넘게 고치지 않은 ${min} 이상의 파일입니다. 큰 것부터 보입니다.`,
    foldersNote: (min: string) =>
      `드라이브 바로 아래 두 층과, 사용자 폴더 아래 세 층(AppData 는 네 층)까지의 폴더 가운데 ${min} 넘는 것입니다. 폴더는 여기서 고르지 않습니다.`,
    fileCount: (n: string) => `파일 ${n}개`,
    colsFolders: { file: '폴더', size: '크기', modified: '든 파일' },
    cols: { file: '파일', size: '크기', modified: '고친 날' },
    /** 서버가 폴더 줄마다 적어 보내는 흔한 까닭 — 표 위 설명이 이미 말하므로 줄마다 되풀이하지 않는다(서버 문장의 사본) */
    folderLocked: '폴더는 여기서 고르지 않습니다',
    listed: '디스크 정리에 올라 있음',
    listedLink: '디스크 정리에서 보기 ›',
    none: '이 갈래에는 줄이 없습니다.',
    media: '이 프로그램은 영상 · 그림의 내용을 모릅니다. 필요 없는지 판단할 근거가 없어 권하지 않습니다.',
  },
  /** 비우기 — 켜기 묻기 · 확인 한 장 · 비우는 중 · 끝난 뒤 · 정리 기록 */
  cleanup: {
    // 고른 것 판의 단추
    button: (n: string) => `${n}개 비우기`,
    buttonNone: '비우기',
    collecting: (n: string) => `확인하는 중… ${n}줄`,
    planning: '확인하는 중…',
    ownOnly: (m: string) => `'크기와 나이로 보기'에서 직접 고른 ${m}개는 여기서 비우지 않습니다. 목록 내보내기로 직접 정리해 주세요.`,
    offScanning: '찾는 중에는 비우지 않습니다.',
    offCleaning: '비우는 중입니다.',
    offStale: (days: string) => `찾은 지 ${days}일이 지났습니다. 다시 찾은 뒤에 비워 주세요.`,
    unreachable: '서버에 닿지 못했습니다. 잠시 뒤 다시 눌러 주세요.',
    nothing: '비울 수 있는 것이 없습니다.',

    // 처음 켜기 묻기
    enableTitle: '이 화면에서 원래 파일을 지울 수 있게 할까요?',
    enableLead: '켜도 [비우기]를 누를 때만 지웁니다.',
    enablePoints: [
      '내려받은 부품 폴더 가운데 확실하고 다시 만드는 명령을 아는 것은 바로 지웁니다. 휴지통에 남지 않고, 저장소에서 그 명령으로 다시 만듭니다.',
      '그 밖의 것은 모두 휴지통으로 보냅니다. 윈도우의 휴지통에서 되살릴 수 있습니다.',
      '[비우기]를 누를 때만 지웁니다. 지우기 전에 무엇을 얼마나 지우는지 한 번 더 보여 드립니다.',
    ] as readonly string[],
    enableNote: "넣기와 살펴보기는 지금처럼 원래 파일을 건드리지 않습니다. 나중에 '기준'에서 다시 끌 수 있습니다.",
    cancel: '취소',
    enable: '지우기 켜기',
    enabling: '켜는 중…',

    // 확인 한 장
    confirmTitle: (n: string, bytes: string) => `비우기 전 확인 — ${n}개 · ${bytes}`,
    confirmLead: '바로 지우는 것과 휴지통으로 보내는 것을 갈라 보여 드립니다.',
    pickedOf: (picked: string, n: string) => `고른 ${picked}개 가운데 ${n}개를 비웁니다.`,
    pickedAsk: (n: string) => ` '물어봐야 함' ${n}개는 아래에서 체크해야 함께 보냅니다.`,
    pickedSkipped: (n: string) => ` ${n}개는 지금 비울 수 없어 뺐습니다.`,
    pickedLeft: (n: string) => ` 바로 지우는 폴더 ${n}개는 다음에 다시 눌러 주세요.`,
    cols: { what: '무엇', where: '있는 곳', count: '개수', size: '크기', way: '어떻게', undo: '되돌리려면' },
    tableLabel: '비우려는 것',
    wherePlaces: (example: string, places: string) => `${example} 등 저장소 ${places}곳`,
    whereMore: (example: string) => `${example} 등`,
    askOff: '체크하면 듦',
    undoPurge: '되돌릴 수 없습니다. 저장소에서 다시 만듭니다 — 명령은 아래 목록과 정리 기록에 있습니다',
    undoTrash: '윈도우의 휴지통에서 되살리기',
    askCheck: (n: string, bytes: string) => `'물어봐야 함' ${n}개 · ${bytes}도 휴지통으로 보냅니다`,
    askOffNote: '체크하지 않으면 이 줄들은 그대로 둡니다.',
    nowSum: (n: string, bytes: string) => `이제 ${n}개 · ${bytes}를 비웁니다.`,
    purgeWarnBold: (n: string, bytes: string) => `바로 지우는 폴더 ${n}개 · ${bytes}는 휴지통에 남지 않습니다.`,
    purgeWarnRest: (sample: string | null) =>
      `되돌릴 수 없고, 저장소에서 명령${sample === null ? '' : `(${sample} 따위)`}으로 다시 만들어야 합니다. 저장소마다의 명령은 아래 목록과 정리 기록에 있습니다.`,
    purgeDirsShow: (n: string) => `바로 지우는 폴더 ${n}개 보기`,
    purgeLeft: (max: string, n: string, bytes: string) =>
      `바로 지우는 폴더는 한 번에 ${max}개까지입니다. 큰 것부터 담았고 나머지 ${n}개 · ${bytes}는 끝난 뒤 다시 눌러 주세요.`,
    noRemake: (n: string) => `다시 만드는 명령을 알지 못하는 부품 폴더 ${n}개는 바로 지우지 않고 휴지통으로 보냅니다.`,
    trashNote: (n: string, bytes: string) =>
      `휴지통으로 보내는 ${n}개 · ${bytes}는 휴지통에서 되살릴 수 있습니다. 공간은 윈도우에서 휴지통을 비워야 생깁니다.`,
    trashDirs: (n: string) =>
      `폴더 ${n}개는 보내기 직전에 안을 다시 살핍니다. 경로가 너무 길거나, 안에 링크가 있거나, 비밀 값 · 개인 서류로 보이는 파일이 있으면 건너뜁니다. 폴더가 많으면 오래 걸립니다.`,
    skippedHead: (n: string) => `지금은 비울 수 없어 뺀 것 ${n}개 — `,
    whyPart: (text: string, n: string) => `${text} ${n}개`,
    trashOff: (label: string, text: string) => `${label} 에서는 휴지통을 쓸 수 없습니다 — ${text}. 이 드라이브의 휴지통 대상은 지우지 않습니다.`,
    over: (max: string, over: string) => `한 번에 ${max}개까지 비웁니다. 큰 것부터 ${max}개만 담았습니다. 나머지 ${over}개는 끝난 뒤 다시 눌러 주세요.`,
    keptOne: (n: string) => `묶음 ${n}개에서 한 벌씩은 남겼습니다.`,
    foot: (ago: string) =>
      `찾은 뒤 ${ago}이 지났습니다. 비우기 직전에 하나씩 다시 확인해, 그 사이 바뀐 것은 건너뜁니다. 이 프로그램이 받은 자료의 원본은 비우지 않습니다.`,
    go: (n: string) => `${n}개 비우기`,
    /** [N개 비우기]를 누른 뒤 서버가 답할 때까지 — 서버가 들머리에서 다시 확인하는 동안이고, 아직 비우기 시작 전이다 */
    goChecking: '확인하는 중…',
    planChanged: '확인하는 사이에 바뀐 것이 있습니다. 숫자를 다시 보고 눌러 주세요.',
    planExpired: '확인한 지 오래됐습니다. 다시 확인해 주세요.',

    // 비우는 중
    step: {
      checking: '비우기 전에 다시 확인하는 중…',
      trash: '휴지통으로 보내는 중…',
      purge: '부품 폴더를 지우는 중…',
      finishing: '기록을 적는 중…',
    } satisfies Record<DiskCleanupStep, string>,
    progress: (done: string, total: string) => `${done} / ${total}개`,
    progressNow: (current: string) => ` · 지금: ${current}`,
    slow: '폴더가 많으면 오래 걸립니다.',
    stop: '그만',
    stopping: '멈추는 중…',
    stopNote: '지금 하던 것까지만 하고 멈춥니다. 이미 비운 것은 그대로입니다 — 휴지통으로 간 것은 휴지통에 있습니다.',
    stopFailed: '멈추라는 말을 전하지 못했습니다. 다시 눌러 주세요.',
    progressLost: '진행을 받아 오지 못했습니다. 비우기는 계속 돌고 있을 수 있습니다. 잠시 뒤 저절로 다시 묻습니다.',
    /** 비우는 동안 [비울 것 찾기] · [다시 찾기] · [비울 것이 아님] · [되돌리기] 곁에 */
    busy: '비우는 중입니다.',

    // 끝난 뒤
    done: (n: string) => `${n}개를 비웠습니다.`,
    doneSkipped: (m: string) => ` ${m}개는 건너뛰었습니다.`,
    stopped: (n: string, m: string) => `멈췄습니다. ${n}개를 비웠고 ${m}개는 손대지 않았습니다.`,
    haltedRest: (m: string) => `남은 ${m}개는 손대지 않았습니다.`,
    /** failed 인데 서버가 까닭을 주지 않았을 때만 쓴다. 꺼졌다고 잘라 말하지 않는다(도는 중 오류로도 failed 가 된다) */
    failed: '비우기를 끝내지 못했습니다. 어디까지 했는지는 정리 기록에 있습니다.',
    /** failed 의 까닭(run.error) 뒤에 붙인다 */
    failedRest: '어디까지 했는지는 정리 기록에 있습니다.',
    partialBold: (n: string) => `일부만 지운 폴더 ${n}개`,
    partialRest: ' — 저장소에서 다시 만드는 명령을 돌려야 합니다.',
    unverified: (n: string) => `휴지통에 들어갔는지 확인하지 못한 것이 ${n}개 있습니다. 정리 기록에서 무엇인지 봐 주세요.`,
    freed: (bytes: string, n: string) => `방금 생긴 공간 ${bytes} — 바로 지운 폴더 ${n}개`,
    binned: (bytes: string, n: string) => `윈도우에서 휴지통을 비우면 +${bytes} — 휴지통으로 보낸 ${n}개`,
    driveFree: (label: string, free: string, total: string) => `${label} 남은 공간 ${free} / ${total}`,
    driveBefore: (before: string) => ` · 비우기 전에는 ${before}`,
    still: (bytes: string) => `아직 남은 비울 것 ${bytes}`,
    failedCount: (n: string) => `지우지 못한 것 ${n}개 — 그대로 있습니다`,
    skippedCount: (n: string) => `건너뛴 것 ${n}개 — `,
    andMore: ' 등',
    logLinkLong: '정리 기록 보기 ›',
    // 결과 표 아래
    resultRemoved: (n: string, bytes: string) => `이 결과에서 비운 것 ${n}개 ${bytes}`,
    resultChanged: (m: string) => `찾은 뒤 바뀌어 고를 수 없게 된 것 ${m}개 — 다시 찾으면 목록이 새로 맞춰집니다.`,
    resultBroken: (k: string) => `이 프로그램이 비우다 만 것 ${k}개 — 정리 기록에서 무엇인지 봐 주세요.`,
    // 규칙을 펼친 줄 목록 아래
    removedRows: (n: string) => `이 프로그램이 비운 줄 ${n}개`,
    changedRows: (m: string) => `바뀌었거나 비우다 만 줄 ${m}개`,

    // 「기준」의 켜고 끄는 한 줄
    settingChecking: '확인하는 중…',
    settingOn: (when: string) => `이 화면에서 지우기: 켜 둠(${when})`,
    settingOff: '이 화면에서 지우기: 꺼 둠',
    turnOff: '끄기',
    turnOffBusy: '비우는 중입니다. 끝난 뒤에 끌 수 있습니다.',
    turnedOff: '지우기를 껐습니다.',

    // 정리 기록
    log: {
      title: '디스크 정리 › 정리 기록',
      here: '정리 기록',
      sub: '이 프로그램이 이 PC 의 원래 파일에 손댄 것은 모두 여기에 남습니다.',
      loading: '정리 기록을 불러오는 중…',
      empty: '아직 비운 것이 없습니다.',
      tableLabel: '비우기마다 한 줄',
      cols: { when: '언제', purged: '바로 지움', trashed: '휴지통으로', missed: '건너뜀 · 못 함', status: '상태', open: '펼치기' },
      sum: (n: string, bytes: string) => `${n}개 ${bytes}`,
      /** 「건너뜀 · 못 함」 칸: 멈춘 비우기에서 차례가 오지 않은 줄 */
      notRun: (n: string) => `손대지 않음 ${n}개`,
      workspace: (name: string) => `작업 공간: ${name}`,
      status: { running: '비우는 중', done: '', stopped: '멈춤', halted: '도중에 멈춤', failed: '끝내지 못함' } satisfies Record<DiskCleanupStatus, string>,
      open: '펼치기',
      close: '접기',
      openLabel: (when: string) => `${when}의 비우기 펼치기`,
      closeLabel: (when: string) => `${when}의 비우기 접기`,
      itemsLoading: '불러오는 중…',
      filterLabel: '줄 거르기',
      filter: {
        all: '모두',
        purged: '바로 지움',
        trashed: '휴지통으로',
        skipped: '건너뜀',
        'not-run': '손대지 않음',
        trouble: '살펴볼 것',
      } satisfies Record<CleanupItemsShow, string>,
      troubleNote: '지우지 못했거나, 일부만 지웠거나, 끝을 확인하지 못한 것입니다.',
      itemCols: { name: '이름 · 경로 · 까닭', size: '크기', outcome: '어떻게 한 것' },
      itemsLabel: (when: string) => `${when}의 비우기에 든 줄`,
      itemsNone: '이 갈래에는 줄이 없습니다.',
      remake: (repo: string) => `다시 만들려면 — ${repo} 에서 `,
      remakeNoRepo: '다시 만들려면 — ',
      copyCommand: '명령 복사',
      copyCommandLabel: (name: string) => `${name} 을(를) 다시 만드는 명령 복사`,
      trashedNote: '윈도우의 휴지통에서 되살릴 수 있습니다. 이 프로그램이 대신 되살리지는 않습니다.',
    },
  },
  notice: {
    running: '디스크 정리가 드라이브를 훑는 중입니다 ›',
    found: (bytes: string) => `이 PC 드라이브에서 찾은 비워도 되는 것 ${bytes}`,
    link: '디스크 정리에서 보기 ›',
  },
} as const
