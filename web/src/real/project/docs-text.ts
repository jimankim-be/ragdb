import { PROJECT_TYPES, type DocClue, type DocGroup, type DocKindKey, type DocKindValue, type DocPlace, type DocsSpace } from '../api/project-docs'
import { josa } from '../starter/text'

/**
 * 「프로젝트 › 문서」에 나오는 문장과, 까닭 · 갈래를 글로 바꾸는 함수.
 * 수는 화면이 formatCount 로 글로 만들어 넘긴다.
 */

/** 이 · 가. 로마자로 끝나면 소리를 어림한다(안내문을 짓는 서버의 규칙과 같다) */
function subject(word: string): string {
  if (/[a-z]$/i.test(word)) return /(?:[bklmnp]|ng)$/i.test(word) ? '이' : '가'
  const topic = josa(word, '은')
  return topic === '은' ? '이' : topic === '는' ? '가' : '이(가)'
}

export const DOCS = {
  all: '모든 문서',
  none: '갈래 없음',
  other: '그 밖의 문서',
  /** 고르기 상자에서 고르는 말. 고르면 '그 밖의 문서'에 든다 */
  setOther: '갈래 두지 않음',
  nav: '문서의 갈래',
  retry: '다시 시도',
  oldServer: '프로그램을 다시 켜면 문서를 갈래로 볼 수 있습니다.',
  empty: '이 프로젝트에 문서가 없습니다',
  addFolder: '폴더 더하기',
  reading: (n: string) => `문서를 읽는 중 — 남은 것 ${n}`,
  stalled: (n: string) => `문서 읽기가 멈췄습니다 — 남은 것 ${n}`,
  resume: '이어서 읽기',
  unlinkAt: '이 프로젝트에서 빼기는',
  unlinkLink: '「자료」',
  unlinkTail: '에서',
  autoLine: (n: string) => `알아서 나눈 문서 ${n}`,
  toAuto: '한 일 보기',

  type: {
    line: (name: string) => `이 프로젝트의 형식: ${name}`,
    open: '형식 보기',
    close: '닫기',
    note: '문서를 나누는 갈래가 달라집니다',
    suggest: '저장소가 있습니다',
    suggestGo: '개발 형식으로 바꾸기',
    title: '프로젝트의 형식',
    pick: '형식',
    changeNote: '보이는 갈래만 바뀝니다. 나눠 둔 것은 남습니다',
    names: '갈래 이름',
    nameLabel: (original: string) => `${original}의 이름`,
    nameTaken: '다른 갈래가 쓰는 이름입니다. 다른 이름을 적어 주세요.',
    namesNote: '비우고 저장하면 원래 이름으로 돌아갑니다.',
    save: '저장',
    saveLabel: (original: string) => `${original}의 이름 저장`,
    notNeeded: '필요 없음',
    notNeededLabel: (name: string) => `${name} 문서가 이 프로젝트에는 필요 없음`,
    notNeededNote: '필요 없음으로 두면 문서가 없어도 「빠진 것」에 올리지 않습니다.',
    askAll: '확실한 것도 묻기',
    askAllNote: '끄면 확실한 문서는 알아서 나누고 한 일 보기에 적습니다',
  },

  groups: {
    title: (n: string) => `갈래를 고를 문서 ${n}개`,
    /** 까닭이 있는 묶음 없이 폴더 묶음만 있을 때 */
    titleFolders: (n: string) => `폴더끼리 묶은 문서 ${n}개`,
    /** 가까운 문서를 보고 짐작한 묶음만 있을 때(폴더 묶음이 함께 있어도) */
    titleNear: (n: string) => `가까운 문서를 보고 짐작한 문서 ${n}개`,
    nearFinding: '가까운 문서로 갈래를 짐작하는 중…',
    nearFailed: (reason: string) => `가까운 문서로 갈래를 짐작하지 못했습니다. ${reason}`,
    nearRetry: '다시 찾기',
    colCheck: '고르기',
    colGroup: '묶음',
    colWhy: '까닭',
    colCount: '개수',
    colKind: '갈래',
    colAnswer: '답',
    sure: '확실',
    likely: '아마',
    yes: '맞음',
    no: '아님',
    yesFirst: (n: string) => `앞의 ${n}개 맞음`,
    noFirst: (n: string) => `앞의 ${n}개 아님`,
    yesSome: (n: string) => `고른 ${n}개 맞음`,
    noSome: (n: string) => `고른 ${n}개 아님`,
    split: (n: string) => `${n}개 나누기`,
    pickKind: '갈래 고르기',
    pickKindLabel: (what: string) => `${what} — 갈래 고르기`,
    check: (what: string) => `${what} 고르기`,
    checkItem: (name: string) => `${name} 고르기`,
    row: (what: string, n: string, kind: string) => `${what} ${n}개${kind === '' ? '' : `, ${kind}`}`,
    more: (n: string) => `그 밖에 ${n}`,
    fold: '접기',
    checked: (n: string) => `체크한 ${n}개 나누기`,
    cut: (n: string) => `앞의 ${n}개만 보입니다.`,
    keys: '줄에서 1 맞음 · 2 아님 · 빈칸 체크 · Enter 펼치기',
    done: (n: string, name: string) => `${n}개를 ${name}${josa(name, '로')} 나눴습니다`,
    doneOther: (n: string) => `${n}개를 갈래를 두지 않는 문서로 정했습니다`,
    doneNone: (n: string) => `${n}개를 갈래 없음으로 돌렸습니다`,
    doneMany: (n: string) => `체크한 문서 ${n}개를 나눴습니다`,
    donePart: (n: string, left: string) => `체크한 문서 가운데 ${n}개를 나눴습니다. 묶음 ${left}개는 나누지 못해 체크를 남겨 두었습니다`,
    refused: (n: string, name: string) => `${n}개는 ${name}${subject(name)} 아니라고 적었습니다`,
    unchanged: '바뀐 문서가 없습니다',
    undone: (n: string) => `되돌렸습니다. 문서 ${n}개가 앞의 갈래로 돌아갔습니다`,
  },

  rest: {
    line: (n: string, foldered: string | null, near: string | null = null) => {
      const up = [...(near === null ? [] : [`${near}개는 위에 가까운 문서를 보고 짐작해 두었습니다.`]), ...(foldered === null ? [] : [`${foldered}개는 위에 폴더끼리 묶었습니다.`])]
      return `남은 ${n}개는 파일 이름과 내용으로는 갈래를 알 수 없습니다.${up.length === 0 ? '' : ` 이 가운데 ${up.join(' ')}`}`
    },
    ask: (who: string, n: string) => `${who}에 물어보기 — ${n}개의 파일 이름과 첫 제목`,
    cut: (n: string) => `앞의 ${n}개만 묻습니다.`,
    counting: '보낼 것을 세는 중…',
    amount: (n: string, times: string) => `문서 ${n}개를 ${times}번에 나누어`,
    amountOne: (n: string) => `문서 ${n}개를`,
    progress: (all: string, done: string) => `묻는 중 — ${all}개 가운데 ${done}개`,
    stop: '그만',
    stopping: '지금 보낸 것까지만 받고 멈춥니다',
    got: (n: string, unsure: string | null) => `${n}개의 갈래를 제안받아 위의 표에 올렸습니다.${unsure === null ? '' : ` ${unsure}개는 알 수 없다는 답이었습니다.`}`,
    gotNone: (n: string) => `물어본 ${n}개 모두 알 수 없다는 답이었습니다.`,
    nothing: '보내지 않았습니다.',
    problem: (reason: string) => `제안을 다 받지 못했습니다. ${reason}`,
  },

  table: {
    colDoc: '문서',
    colPlace: '있는 곳',
    colSections: '절',
    colChanged: '고친 날',
    colStale: '낡은 것',
    colKind: '갈래',
    find: '이름으로 찾기',
    findGo: '찾기',
    findClear: '찾기 지우기',
    found: (word: string, n: string) => `「${word}」${josa(word, '로')} 찾은 것 ${n}개`,
    findNone: '그 이름의 문서가 없습니다.',
    checkAll: '이 쪽 모두',
    check: (name: string) => `${name} 고르기`,
    kindOf: (name: string) => `${name}의 갈래`,
    moveHead: (n: string) => `고른 ${n}개를`,
    moveKind: '옮길 갈래',
    moveTail: '로',
    move: '바꾸기',
    vanished: '원본에서 사라짐',
    open: (n: string) => `코드와 다를 수 있음 ${n}곳`,
    days: (n: string) => `코드가 ${n}일 뒤에 바뀜`,
    maybe: (name: string) => `아마 ${name}`,
    auto: (why: string) => `알아서 나눔 — ${why}`,
    emptyKind: (name: string) => `${name}${josa(name, '로')} 나눈 문서가 없습니다`,
    emptyNone: '갈래를 정하지 않은 문서가 없습니다',
    emptyOther: '갈래를 두지 않기로 한 문서가 없습니다',
    toAll: '모든 문서에서 고르기',
    range: (from: string, to: string, all: string) => `${all}개 가운데 ${from}–${to}`,
    prev: '이전',
    next: '다음',
    switchTo: (name: string) => `바꿔서 ${name} 보기`,
  },

  auto: {
    title: (n: string) => `알아서 나눈 문서 ${n}개`,
    back: '문서로 돌아가기',
    none: '알아서 나눈 문서가 없습니다.',
    all: '모두 되돌리기',
    ask: (n: string) => `${n}개를 갈래 없음으로 돌립니다. 이 문서들은 다시 저절로 나뉘지 않습니다.`,
    askAll: '앞으로도 묻기',
    no: '그만두기',
    colDoc: '문서',
    colKind: '갈래',
    colWhy: '까닭',
    colWhen: '때',
    colAct: '되돌리기',
    undo: '되돌리기',
    undoLabel: (name: string) => `${name} 되돌리기`,
    undone: '되돌림',
    redo: '다시 나누기',
    redoLabel: (name: string) => `${name} 다시 나누기`,
    now: (name: string) => `지금은 ${name}`,
    done: (n: string, asking: boolean) => `${n}개를 갈래 없음으로 돌렸습니다${asking ? '. 앞으로는 확실한 문서도 묻습니다' : ''}`,
    redone: (n: string) => `되돌렸습니다. ${n}개를 다시 나눴습니다`,
    /** '앞으로도 묻기'를 방금 켰으면 함께 끈다 */
    redoneAskOff: (n: string) => `되돌렸습니다. ${n}개를 다시 나눴고, 앞으로도 확실한 문서는 묻지 않고 나눕니다`,
  },
} as const

/** 열쇠의 이름. 이 프로젝트에서 고친 이름이 먼저이고, 지금 형식에 없는 갈래는 원래 이름이다 */
export function kindName(kind: DocKindValue | null, space: DocsSpace | undefined): string {
  if (kind === null) return DOCS.none
  if (kind === 'other') return DOCS.setOther
  return space?.kinds.find((one) => one.key === kind)?.label ?? originalName(kind)
}

function originalName(kind: DocKindKey): string {
  for (const type of Object.values(PROJECT_TYPES)) {
    const found = type.kinds.find((one) => one.key === kind)
    if (found !== undefined) return found.label
  }
  return kind
}

export function placeLine(place: DocPlace | null): string {
  if (place === null) return '—'
  const parts = [place.repo ?? place.source, place.folder].filter((part): part is string => part !== null && part !== '')
  return parts.length === 0 ? '—' : parts.join(' › ')
}

/** 폴더 묶음의 이름. 저장소나 수집 경로의 맨 위면 '바로 아래'라고 적는다 */
function folderText(place: DocPlace | null): string {
  if (place === null || placeLine(place) === '—') return '맨 위 폴더의 문서'
  return place.folder === '' ? `${placeLine(place)} 바로 아래의 문서` : `${placeLine(place)} 폴더의 문서`
}

const quoted = (words: readonly string[]) => words.map((word) => `'${word}'`).join(' · ')

/** 문서가 왜 그 갈래인지. 묶음의 이름과 알아서 나눈 까닭이 함께 쓴다 */
export function clueText(clue: DocClue, words: readonly string[] = [], sure = true): string {
  const last = words.at(-1) ?? ''
  switch (clue) {
    case 'spec-openapi':
      return 'openapi나 swagger 명세 파일'
    case 'spec-proto':
      return sure ? 'service 와 rpc 가 든 proto 파일' : 'proto 파일'
    case 'spec-graphql':
      return '스키마를 적은 graphql 파일'
    case 'folder-design':
      return '설계 폴더에 든 문서'
    case 'mail-outside':
      return '바깥에서 메일로 받은 첨부'
    case 'mail-unknown':
      return '보낸이를 가리지 못한 메일의 첨부'
    case 'name':
      return words.length === 0 ? '이름으로 짐작한 문서' : `이름에 ${quoted(words)}${subject(last)} 든 문서`
    case 'title':
      return words.length === 0 ? '첫 제목으로 짐작한 문서' : `첫 제목에 ${quoted(words)}${subject(last)} 든 문서`
    case 'name-received':
      return words.length === 0 ? '이름이 받은 자료 같은 문서' : `이름이 ${quoted(words)}${josa(last.replace(/_+$/, ''), '로')} 시작하는 문서`
    case 'shape-terms':
      return '낱말과 뜻이 표로 적힌 문서'
    case 'shape-flow':
      return '순서도가 든 문서'
    case 'shape-design':
      return '클래스 그림이나 ERD가 든 문서'
    case 'shape-routes':
      return 'API 주소가 여럿 적힌 문서'
    case 'llm':
      return 'LLM의 제안'
    case 'pick':
      return '직접 고름'
  }
}

/** 까닭 칸 — 무엇을 보고 묶었나 */
function basisOf(clue: DocClue): string {
  if (clue === 'name' || clue === 'name-received') return '이름'
  if (clue === 'title') return '첫 제목'
  if (clue === 'folder-design') return '폴더'
  if (clue === 'mail-outside' || clue === 'mail-unknown') return '받은 곳'
  return '안의 꼴'
}

/** 묶음의 이름과 까닭. who 는 물어본 LLM 을 부르는 말 */
export function groupText(group: DocGroup, space: DocsSpace, who: string): { what: string; why: string } {
  if (group.source === 'folder') return { what: folderText(group.place), why: '같은 폴더' }
  if (group.source === 'llm' || group.source === 'near' || group.clue === null) {
    const name = kindName(group.kind, space)
    return { what: `${name}${josa(name, '로')} 보이는 문서`, why: group.source === 'near' ? '가까운 문서를 보고 짐작' : `${who}의 제안` }
  }
  return { what: clueText(group.clue, group.words, group.confidence === 'sure'), why: basisOf(group.clue) }
}

/** 한 번에 보낼 수 있는 만큼만 보이는 묶음인가 */
export function isCut(group: DocGroup): boolean {
  return group.count > group.itemIds.length
}
