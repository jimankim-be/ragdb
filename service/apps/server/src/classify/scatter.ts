/**
 * 흩어진 것 찾기의 계산 — 뼈대(저장소 · 문서)에서 단서를 뽑아, 뼈대 밖의 자료 가운데 같은 프로젝트 것으로 보이는 것을 묶습니다.
 * 순수 함수입니다: 장부를 읽지 않고, 본문을 읽지 않고, 아무것도 적지 않습니다. 장부에서 읽어 넘기는 일은 scatter-service.ts 가 합니다.
 *
 *   extractClues     뼈대에서 단서를 뽑음(흔한 낱말은 버리고 무엇을 버렸는지 적음)
 *   matchCandidates  후보마다 닿은 단서를 셈(너무 많은 후보에 닿는 단서는 버림)
 *   bundleUp         자료마다 확실함과 가장 센 단서를 정해 묶음으로
 *
 * 단서 여섯: 내용이 같음(copy) · 번호 꼴(ticket) · 저장소 이름(repo) — 고유 / 폴더 이름(folder) · 이름의 낱말(name) · 자주 나오는 낱말(words) — 여림.
 * 확실 = 고유한 단서 하나, 또는 종류가 다른 여린 단서 둘 이상(같은 낱말이 폴더와 이름에 한 번씩 나온 것은 한 종류). 아마 = 여린 단서 한 종류, 또는 같은 출처의 짧은 낱말 둘.
 * 물어봐야 함 = 짧은 낱말뿐 · 원격 그룹의 낱말뿐 · 낱말 겹침뿐 · 다른 프로젝트에 이미 이어짐.
 * 저장소 이름은 낱말 경계에 맞춰 닿습니다('mailer' 는 'email-error' 에 닿지 않습니다). 뼈대 밖의 저장소 이름에도 닿는 자료에서는 고유한 단서로 치지 않습니다.
 * 틀리게 거는 것을 줄이는 쪽이 먼저입니다. 문턱 값은 아래 SCATTER 한 곳에 있습니다(지어낸 자료로 맞춘 값).
 *
 * 자료의 이름과 낱말은 데이터입니다. 견주기만 하고, 어떤 것도 실행하거나 지시로 다루지 않습니다.
 */
import { createHash } from 'node:crypto'
import type { v1 } from '@ragdb/contract'
import { remoteGroupOf } from '../remote-url.ts'
import { folderHint, foldersOf, isCommonWord, keyOf, nameTokens, splitWords, type TextFeatures } from './signals.ts'

type ClueKind = v1.ScatterClueKind
type Confidence = v1.ScatterConfidence
type AskReason = 'other-project' | 'weak' | null

/** 문턱 값(한 곳). 고치면 scatter.test.ts 의 본보기 표가 함께 달라집니다 */
export const SCATTER = {
  /** 이보다 작은 파일은 내용이 같아도 단서로 보지 않습니다(빈 파일, .gitkeep) */
  minCopyBytes: 512,
  /** 저장소 이름의 견줄 꼴이 이 글자 수 이상이어야 고유한 단서입니다(한글이 든 이름은 strongRepoKeyLengthHangul) */
  strongRepoKeyLength: 6,
  strongRepoKeyLengthHangul: 4,
  /** 자주 나오는 낱말 단서의 까닭으로 보여 줄 낱말 수 */
  wordsShown: 5,
  /** 단서 하나가 후보의 이 몫을 넘게 닿으면 버립니다(바닥은 rareFloor). 저장소의 온전한 이름(repo)에는 걸지 않습니다 */
  rareShare: 0.05,
  rareFloor: 20,
  /** 자주 나오는 낱말이 이만큼 겹쳐야 닿은 것으로 봅니다 */
  wordsOverlap: 3,
  /** 뼈대에서 뽑는 낱말 수의 윗선 */
  wordClues: 12,
  nameClues: 200,
  folderClues: 100,
  /** 한글 낱말이 이 글자 수 이상이면 앞머리가 같아도 닿습니다 */
  prefixLength: 4,
  samples: 3,
  places: 3,
} as const

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(' '))

/** signals.ts 의 네 목록에 더해, 프로젝트를 가르지 못하는 낱말 */
const SCATTER_COMMON = setOf(
  'web api app apps server client admin test tests doc docs demo sample example temp tmp new old final backup copy project proj work dev prod stage staging main master release common util utils core base service services front frontend back backend mobile ios android db data file files report note notes memo ' +
    // 흔한 저장소 이름
    'homepage website site dashboard template templates tutorial tutorials portfolio scripts script tools tool toolkit platform gateway manager system library practice study hello world code sample samples examples starter boilerplate playground ' +
    // 흔한 문서 이름
    'readme guide manual spec design meeting minutes plan review summary agenda todo changelog license notice image photo scan ' +
    '보고서 회의 회의록 문서 자료 정리 메모 최종 수정 초안 참고 공유 양식 서식 계획 계획서 결과 목록 안내 공지 일정 견적 견적서 제안 제안서 요약 검토 업무 작업 ' +
    '주간보고 월간보고 일일보고 요구사항 화면설계 설계서 기획서 명세서 매뉴얼 가이드 회의자료 일정표 발표자료',
)

/** 번호 꼴처럼 보이지만 일감 번호가 아닌 머리(표준 · 인코딩 · 판 이름) */
const TICKET_BLOCK = setOf(
  'UTF ISO IEC RFC SHA MD CVE KS IEEE HTTP HTTPS TLS SSL AES RSA MP H X V A B WIN PY ES CP EUC GB COVID CP949 UTF8 ' +
    // 사진 · 그림 · 문서의 흔한 머리, 차례 · 기간을 세는 머리(일감 번호가 아닙니다)
    'IMG DSC DSCN DSCF PXL SCAN FIG PIC VID MOV IMAGE PHOTO PAGE TABLE ADR PEP JEP STEP PART CH CHAPTER SECTION VOL DAY WEEK MONTH LAB FY Q1 Q2 Q3 Q4 H1 H2 VER REV PR NO NUM ITEM PHASE SPRINT ROUND BUILD BATCH',
)
/** 네 자리 해(19xx · 20xx)는 번호로 세지 않습니다('REPORT-2024 · REPORT-2025' 는 일감 번호가 아닙니다) */
const YEAR_NO = /^(19|20)\d\d$/
const TICKET = /(?<![A-Za-z0-9])([A-Z][A-Z0-9]{1,9})-(\d{1,6})(?![A-Za-z0-9])/g

const SCORE: Record<ClueKind, number> = { copy: 10, ticket: 10, repo: 10, folder: 4, name: 3, words: 1 }
const KIND_ORDER: readonly ClueKind[] = ['copy', 'ticket', 'repo', 'folder', 'name', 'words']
const CONFIDENCE_ORDER: Record<Confidence, number> = { sure: 0, likely: 1, ask: 2 }

const ASCII_ONLY = /^[a-z0-9]+$/
const HANGUL_WORD = /^[가-힣]+$/

function isCommon(key: string): boolean {
  return isCommonWord(key) || SCATTER_COMMON.has(key)
}

/** 저장소 이름의 견줄 꼴이 고유한 단서가 되기에 충분히 긴가: 영문 · 숫자만이면 6글자, 한글이 든 이름은 4글자 */
function strongRepoKey(key: string): boolean {
  return key.length >= (ASCII_ONLY.test(key) ? SCATTER.strongRepoKeyLength : SCATTER.strongRepoKeyLengthHangul)
}

/** 글을 기호 · camelCase · 글자↔숫자 사이에서 자른 조각(소문자). 버리는 낱말 없이 그대로 */
function partsOf(text: string): string[] {
  return splitWords(text).map((word) => word.toLowerCase())
}

/**
 * 견줄 꼴이 조각의 경계에 맞춰 들어 있는가: 이어진 조각 몇 개를 붙인 것이 통째로 같아야 합니다(loan,api ↔ 'loanapi').
 * 'email-error' 안의 mailer, 'unnoticed' 안의 notice 처럼 낱말 사이 · 낱말 안에 우연히 생긴 글자열에는 닿지 않습니다.
 * 한글뿐인 꼴은 조각의 앞머리가 같아도 닿습니다('대출시스템' ↔ '대출시스템설계').
 */
export function touchesWhole(parts: readonly string[], key: string): boolean {
  if (key === '') return false
  const headOk = HANGUL_WORD.test(key)
  for (let from = 0; from < parts.length; from += 1) {
    let joined = ''
    for (let to = from; to < parts.length && joined.length < key.length; to += 1) joined += parts[to] as string
    if (joined === key || (headOk && joined.startsWith(key))) return true
  }
  return false
}

/** 단서가 되기에 충분히 긴가: 영문 · 숫자만이면 3글자, 그 밖(한글이 든 낱말)은 2글자 */
function longEnough(key: string): boolean {
  return key.length >= (ASCII_ONLY.test(key) ? 3 : 2)
}

/** 짧은 낱말인가: 영문 · 숫자 3~4글자, 그 밖 2글자. 이것 하나만 닿은 자료는 '물어봐야 함'입니다 */
function isShort(key: string): boolean {
  return ASCII_ONLY.test(key) ? key.length <= 4 : key.length <= 2
}

/** 이름이 아닌 글(저장소 이름 · 제목 · 프로젝트 이름)을 파일 이름과 같은 규칙으로 낱말로 쪼갭니다(끝의 점은 확장자 떼기를 막는 자리) */
function wordsOf(text: string): { key: string; show: string }[] {
  return nameTokens(`${text}.`)
}

function stemOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(0, dot) : fileName
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// ───────────────────────────── 입력 ─────────────────────────────

export interface FrameRepo {
  name: string
  remoteUrl: string | null
  branch: string | null
}

export interface FrameFile {
  fileName: string
  sha256: string
  sizeBytes: number
}

export interface FrameDoc extends FrameFile {
  displayPath: string
  features: TextFeatures | null
}

export interface ScatterFrame {
  projectName: string | null
  repos: readonly FrameRepo[]
  /** 뼈대 저장소의 파일(이름에서 번호 꼴을, 내용 지문에서 같은 내용을 봅니다) */
  repoFiles: readonly FrameFile[]
  /** 뼈대의 저장소 밖 문서 */
  docs: readonly FrameDoc[]
  /** 뼈대로 고른 수집 경로의 이름(뿌리 경로는 받지 않습니다). 폴더 바로 아래 파일뿐인 뼈대에서 가장 뚜렷한 단서입니다 */
  sourceNames?: readonly string[]
}

export interface ScatterCandidate {
  id: string
  sourceId: string
  displayPath: string
  fileName: string
  sha256: string
  sizeBytes: number
  features: TextFeatures | null
}

// ───────────────────────────── 단서 ─────────────────────────────

export interface Clue {
  kind: ClueKind
  /** 견줄 꼴. copy 와 words 는 빈 글 */
  key: string
  /** 보이는 글 */
  text: string
  from: v1.ScatterClue['from']
  strong: boolean
  /** 짧은 이름 낱말인가 */
  short: boolean
  /** 이 줄에 든 낱개 수(words: 낱말 수, copy: 내용 지문 수, 그 밖은 1) */
  count: number
  /** 닿은 후보 수(matchCandidates 가 채웁니다) */
  matched: number
}

export interface ClueSet {
  /** 뽑은 단서 모두 */
  list: Clue[]
  /** 쓰지 않은 것(글 → 까닭) */
  dropped: Map<string, 'common' | 'frequent'>
  /** 뼈대의 내용 지문(작은 파일은 뺌) */
  shas: Set<string>
  copy: Clue | null
  tickets: Map<string, Clue>
  repos: Clue[]
  folders: Map<string, Clue>
  names: Map<string, Clue>
  words: Set<string>
  wordsClue: Clue | null
}

function ticketsIn(text: string | null, into: (prefix: string, no: string, year: boolean) => void): void {
  if (text === null || text === '') return
  for (const match of text.normalize('NFC').matchAll(TICKET)) into(match[1] as string, String(Number(match[2])), YEAR_NO.test(match[2] as string))
}

/** 뼈대에서 단서를 뽑습니다 */
export function extractClues(frame: ScatterFrame): ClueSet {
  const list: Clue[] = []
  const dropped = new Map<string, 'common' | 'frequent'>()
  const make = (kind: ClueKind, key: string, text: string, from: Clue['from'], count = 1): Clue => {
    const clue: Clue = { kind, key, text, from, strong: kind === 'copy' || kind === 'ticket' || kind === 'repo', short: kind === 'name' && isShort(key), count, matched: 0 }
    list.push(clue)
    return clue
  }
  // 같은 낱말은 대소문자가 달라도 한 번만 적습니다('api · API').
  const droppedKeys = new Set<string>()
  const common = (show: string): void => {
    const key = show.normalize('NFC').toLowerCase()
    if (droppedKeys.has(key)) return
    droppedKeys.add(key)
    dropped.set(show, 'common')
  }

  // 이름의 낱말 — 먼저 넣은 쪽의 출처가 남습니다(저장소 이름 → 원격 그룹 → 프로젝트 이름 → 뼈대 문서).
  const names = new Map<string, Clue>()
  const addName = (key: string, show: string, from: Clue['from']): void => {
    if (!longEnough(key) || names.has(key)) return
    if (isCommon(key)) return common(show)
    names.set(key, make('name', key, show, from))
  }

  // 저장소 이름
  const repos: Clue[] = []
  const repoKeys = new Set<string>()
  for (const repo of frame.repos) {
    const key = keyOf(repo.name)
    if (strongRepoKey(key)) {
      // 이름 통째가 흔한 낱말이거나, 이름의 낱말이 모두 흔한 낱말이면('web-test') 고유한 단서가 아닙니다.
      if (isCommon(key) || !wordsOf(repo.name).some((token) => longEnough(token.key) && !isCommon(token.key))) common(repo.name)
      else if (!repoKeys.has(key)) {
        repoKeys.add(key)
        repos.push(make('repo', key, repo.name, 'repo'))
      }
    } else if (key !== '') addName(key, repo.name, 'repo')
    for (const token of wordsOf(repo.name)) addName(token.key, token.show, 'repo')
  }
  // 원격 주소의 그룹(주소 자체는 어디에도 싣지 않습니다)
  for (const repo of frame.repos) {
    const group = repo.remoteUrl === null ? null : remoteGroupOf(repo.remoteUrl)
    if (group !== null) for (const token of wordsOf(group)) addName(token.key, token.show, 'remote')
  }
  // 이름 통째(빈칸을 뗀 꼴)와 낱말. '대출 개편' 은 '대출개편' 으로도 견줍니다.
  const addWhole = (text: string, from: Clue['from']): void => {
    const tokens = wordsOf(text)
    const key = keyOf(text)
    // 통째 꼴은 낱말 하나로 보일 수 있을 때만(한글뿐이거나 영문뿐) 넣습니다 — 섞인 꼴은 어떤 이름의 낱말과도 같아질 수 없습니다.
    if (tokens.length >= 2 && (HANGUL_WORD.test(key) || /^[a-z]+$/.test(key)) && tokens.some((token) => longEnough(token.key) && !isCommon(token.key))) addName(key, text.trim(), from)
    for (const token of tokens) addName(token.key, token.show, from)
  }
  if (frame.projectName !== null) addWhole(frame.projectName, 'project')
  for (const name of frame.sourceNames ?? []) addWhole(name, 'docs')

  // 뼈대 문서 둘 이상의 이름에 나오는 낱말
  const nameCount = new Map<string, { show: string; docs: number }>()
  const folderCount = new Map<string, { show: string; docs: number }>()
  const wordCount = new Map<string, number>()
  for (const doc of frame.docs) {
    for (const key of new Set(nameTokens(doc.fileName).map((token) => token.key))) {
      const entry = nameCount.get(key)
      if (entry === undefined) nameCount.set(key, { show: nameTokens(doc.fileName).find((token) => token.key === key)?.show ?? key, docs: 1 })
      else entry.docs += 1
    }
    const hint = folderHint(doc.displayPath)
    if (hint !== null) {
      const entry = folderCount.get(hint.key)
      if (entry === undefined) folderCount.set(hint.key, { show: hint.show, docs: 1 })
      else entry.docs += 1
    }
    for (const word of new Set(doc.features?.words ?? [])) wordCount.set(word, (wordCount.get(word) ?? 0) + 1)
  }
  const shared = <T extends { docs: number }>(counts: Map<string, T>, max: number): [string, T][] =>
    [...counts.entries()]
      .filter(([, entry]) => entry.docs >= 2)
      .sort((a, b) => b[1].docs - a[1].docs || byText(a[0], b[0]))
      .slice(0, max)
  for (const [key, entry] of shared(nameCount, SCATTER.nameClues)) addName(key, entry.show, 'docs')

  // 폴더 이름
  const folders = new Map<string, Clue>()
  // 뼈대로 고른 수집 경로의 이름: 그 이름의 폴더가 다른 곳에도 있으면 같은 프로젝트 것으로 봅니다.
  for (const name of frame.sourceNames ?? []) {
    const key = keyOf(name)
    if (!longEnough(key) || folders.has(key)) continue
    if (isCommon(key) || !wordsOf(name).some((token) => longEnough(token.key) && !isCommon(token.key))) common(name.trim())
    else folders.set(key, make('folder', key, name.trim(), 'docs'))
  }
  for (const [key, entry] of shared(folderCount, SCATTER.folderClues)) {
    if (!longEnough(key) || folders.has(key)) continue
    if (isCommon(key)) common(entry.show)
    else folders.set(key, make('folder', key, entry.show, 'docs'))
  }

  // 번호 꼴: 머리가 뼈대에서 서로 다른 번호 둘 이상으로 보여야 합니다
  const ticketNos = new Map<string, { nos: Set<string>; from: Clue['from'] }>()
  const seeTicket = (from: Clue['from']) => (prefix: string, no: string, year: boolean): void => {
    if (year) return
    const entry = ticketNos.get(prefix)
    if (entry === undefined) ticketNos.set(prefix, { nos: new Set([no]), from })
    else entry.nos.add(no)
  }
  for (const file of frame.repoFiles) ticketsIn(file.fileName, seeTicket('repo'))
  for (const repo of frame.repos) ticketsIn(repo.branch, seeTicket('repo'))
  for (const doc of frame.docs) {
    ticketsIn(doc.fileName, seeTicket('docs'))
    ticketsIn(doc.features?.title ?? null, seeTicket('docs'))
  }
  const tickets = new Map<string, Clue>()
  for (const [prefix, entry] of [...ticketNos.entries()].sort((a, b) => byText(a[0], b[0]))) {
    // 표준 · 사진 · 차례의 머리와 흔한 낱말('TEST-1', 'DOCS-2', 'REPORT-3')은 일감 번호의 머리가 아닙니다.
    if (entry.nos.size >= 2 && !TICKET_BLOCK.has(prefix) && !isCommon(prefix.toLowerCase())) tickets.set(prefix, make('ticket', prefix, `${prefix}-숫자`, entry.from))
  }

  // 자주 나오는 낱말
  const words = new Set(
    [...wordCount.entries()]
      .filter(([word, docs]) => docs >= 2 && longEnough(word) && !isCommon(word))
      .sort((a, b) => b[1] - a[1] || byText(a[0], b[0]))
      .slice(0, SCATTER.wordClues)
      .map(([word]) => word),
  )
  // 보이는 글에는 어떤 낱말인지 몇 개를 싣습니다(견줄 꼴은 빈 글 그대로 — 묶음의 열쇠가 낱말에 따라 달라지지 않습니다).
  const wordsClue = words.size >= SCATTER.wordsOverlap ? make('words', '', [...words].slice(0, SCATTER.wordsShown).join(' · '), 'docs', words.size) : null

  // 내용이 같음
  const shas = new Set<string>()
  for (const file of frame.repoFiles) if (file.sizeBytes >= SCATTER.minCopyBytes) shas.add(file.sha256)
  for (const doc of frame.docs) if (doc.sizeBytes >= SCATTER.minCopyBytes) shas.add(doc.sha256)
  const copy = shas.size > 0 ? make('copy', '', '', frame.repoFiles.length > 0 ? 'repo' : 'docs', shas.size) : null

  return { list, dropped, shas, copy, tickets, repos, folders, names, words, wordsClue }
}

/** 후보 가운데 뼈대와 내용 지문이 같은 것의 지문들 — 뼈대 밖의 저장소에도 있는 내용인지 장부에 물을 때 씁니다 */
export function overlappingShas(clues: ClueSet, candidates: readonly ScatterCandidate[]): string[] {
  const out = new Set<string>()
  if (clues.shas.size === 0) return []
  for (const candidate of candidates) if (candidate.sizeBytes >= SCATTER.minCopyBytes && clues.shas.has(candidate.sha256)) out.add(candidate.sha256)
  return [...out]
}

// ───────────────────────────── 닿기 ─────────────────────────────

export interface ScatterHit {
  candidate: ScatterCandidate
  /** 이 자료에 닿은 단서(겹치지 않음) */
  clues: Clue[]
}

export interface MatchResult {
  hits: ScatterHit[]
  /** 드묾 검사에 걸려 버린 것을 뺀 단서 */
  clues: Clue[]
  dropped: { text: string; why: 'common' | 'frequent' }[]
}

/**
 * 후보마다 닿은 단서를 셉니다. sharedShas 는 뼈대 밖의 저장소에도 있는 내용(LICENSE 같은 함께 쓰는 파일)입니다 — 그 내용은 단서가 아닙니다.
 * 단서 하나가 후보의 5%(바닥 20)를 넘게 닿으면 그 단서를 버립니다. 저장소의 온전한 이름은 많이 닿아도 버리지 않습니다 —
 * 중심 저장소일수록 관련 문서가 많은 것이지 이름이 흔한 것이 아닙니다(흔한 낱말뿐인 이름은 extractClues 가 이미 뺐습니다).
 */
export function matchCandidates(clues: ClueSet, candidates: readonly ScatterCandidate[], sharedShas: ReadonlySet<string> = new Set(), otherRepoNames: readonly string[] = []): MatchResult {
  // 뼈대 밖의 저장소 이름(견줄 꼴). 뼈대 저장소의 이름과 같은 것은 가리지 못하므로 뺍니다.
  const frameRepoKeys = new Set(clues.repos.map((clue) => clue.key))
  const otherRepoKeys = [...new Set(otherRepoNames.map(keyOf))].filter((key) => key.length >= 3 && !frameRepoKeys.has(key))
  const raw: { candidate: ScatterCandidate; clues: Set<Clue>; copySha: string | null }[] = []
  const shaCount = new Map<string, number>()
  const prefixable = [...clues.names.keys()].some((key) => key.length >= SCATTER.prefixLength && HANGUL_WORD.test(key))

  for (const candidate of candidates) {
    const found = new Set<Clue>()
    let copySha: string | null = null
    if (clues.copy !== null && candidate.sizeBytes >= SCATTER.minCopyBytes && clues.shas.has(candidate.sha256) && !sharedShas.has(candidate.sha256)) {
      copySha = candidate.sha256
      shaCount.set(copySha, (shaCount.get(copySha) ?? 0) + 1)
    }
    const title = candidate.features?.title ?? null
    if (clues.tickets.size > 0) {
      const see = (prefix: string): void => {
        const clue = clues.tickets.get(prefix)
        if (clue !== undefined) found.add(clue)
      }
      ticketsIn(candidate.fileName, see)
      ticketsIn(title, see)
    }
    const folderKeys = clues.repos.length > 0 || clues.folders.size > 0 ? foldersOf(candidate.displayPath).map(keyOf) : []
    if (clues.repos.length > 0) {
      const stemParts = partsOf(stemOf(candidate.fileName))
      const titleParts = title === null ? [] : partsOf(title)
      const touches = (key: string): boolean => touchesWhole(stemParts, key) || touchesWhole(titleParts, key) || folderKeys.includes(key)
      for (const clue of clues.repos) {
        if (!touches(clue.key)) continue
        // 뼈대 밖의 저장소 이름(더 길거나 같은 길이)에도 닿으면 어느 저장소의 것인지 가릴 수 없습니다('loan-api' ↔ 'loan-api-gateway_설계').
        if (otherRepoKeys.some((key) => key.length >= clue.key.length && touches(key))) continue
        found.add(clue)
      }
    }
    for (const key of folderKeys) {
      const clue = clues.folders.get(key)
      if (clue !== undefined) found.add(clue)
    }
    if (clues.names.size > 0) {
      const tokens = nameTokens(candidate.fileName)
      if (title !== null) tokens.push(...wordsOf(title))
      for (const token of tokens) {
        const same = clues.names.get(token.key)
        if (same !== undefined) found.add(same)
        else if (prefixable && token.key.length > SCATTER.prefixLength && HANGUL_WORD.test(token.key)) {
          // 한글 4글자 이상의 단서는 앞머리가 같아도 닿습니다('대출개편' ↔ '대출개편일정'). 가장 긴 것 하나만.
          for (let length = token.key.length - 1; length >= SCATTER.prefixLength; length -= 1) {
            const head = clues.names.get(token.key.slice(0, length))
            if (head !== undefined) {
              found.add(head)
              break
            }
          }
        }
      }
    }
    if (clues.wordsClue !== null && candidate.features !== null) {
      let overlap = 0
      for (const word of new Set(candidate.features.words)) if (clues.words.has(word)) overlap += 1
      if (overlap >= SCATTER.wordsOverlap) found.add(clues.wordsClue)
    }
    if (found.size > 0 || copySha !== null) raw.push({ candidate, clues: found, copySha })
  }

  // 드묾 검사
  const limit = Math.max(SCATTER.rareFloor, Math.floor(candidates.length * SCATTER.rareShare))
  const count = new Map<Clue, number>()
  for (const row of raw) for (const clue of row.clues) count.set(clue, (count.get(clue) ?? 0) + 1)
  const frequent = new Set<Clue>()
  for (const [clue, matched] of count) if (matched > limit && clue.kind !== 'repo') frequent.add(clue)

  const hits: ScatterHit[] = []
  for (const clue of clues.list) clue.matched = 0
  for (const row of raw) {
    const kept = [...row.clues].filter((clue) => !frequent.has(clue))
    if (row.copySha !== null && clues.copy !== null && (shaCount.get(row.copySha) ?? 0) <= limit) kept.push(clues.copy)
    if (kept.length === 0) continue
    for (const clue of kept) clue.matched += 1
    hits.push({ candidate: row.candidate, clues: kept })
  }

  // 너무 많이 닿아 버린 것을 먼저 적습니다(답은 앞의 몇 개만 싣습니다. 자료를 놓쳤을 수 있는 쪽이 먼저 보여야 합니다).
  const dropped: { text: string; why: 'common' | 'frequent' }[] = []
  for (const clue of clues.list) if (frequent.has(clue) && clue.key !== '') dropped.push({ text: clue.text, why: 'frequent' })
  for (const [text, why] of clues.dropped) dropped.push({ text, why })
  return { hits, clues: clues.list.filter((clue) => !frequent.has(clue)), dropped }
}

// ───────────────────────────── 확실함과 묶음 ─────────────────────────────

/** 닿은 단서로 확실함을 정합니다. otherProject: 기본 말고 다른 프로젝트에 이미 이어져 있는가 */
export function confidenceOf(clues: readonly Clue[], otherProject: boolean): { confidence: Confidence; askReason: AskReason } {
  if (otherProject) return { confidence: 'ask', askReason: 'other-project' }
  if (clues.some((clue) => clue.strong)) return { confidence: 'sure', askReason: null }
  // 짧은 이름 낱말과 원격 주소의 그룹 낱말(사람 계정 · 조직 이름일 수 있음)은 종류로 세지 않습니다(그것만으로는 가르지 못합니다).
  const counted = clues.filter((clue) => !clue.short && !(clue.kind === 'name' && clue.from === 'remote'))
  const kinds = new Set<ClueKind>()
  for (const clue of counted) kinds.add(clue.kind)
  // 같은 낱말이 폴더와 이름에 한 번씩 나온 것은 서로 독립된 근거가 아닙니다 — 한 종류로 셉니다.
  if (kinds.has('folder') && kinds.has('name')) {
    const folderKeys = new Set(counted.filter((clue) => clue.kind === 'folder').map((clue) => clue.key))
    if (counted.every((clue) => clue.kind !== 'name' || folderKeys.has(clue.key))) kinds.delete('name')
  }
  if (kinds.size >= 2) return { confidence: 'sure', askReason: null }
  if (kinds.has('folder') || kinds.has('name')) return { confidence: 'likely', askReason: null }
  // 짧은 낱말이라도 같은 출처(프로젝트 이름 · 저장소 이름)의 낱말이 둘 이상 함께 닿으면 '아마'입니다('대출 개편' ↔ '대출_개편_일정').
  for (const from of ['project', 'repo'] as const) {
    if (clues.filter((clue) => clue.kind === 'name' && clue.short && clue.from === from).length >= 2) return { confidence: 'likely', askReason: null }
  }
  return { confidence: 'ask', askReason: 'weak' }
}

/** 자료에 닿은 단서를 센 것부터: 점수 → 짧지 않은 것 → 더 드문 것 → 글자 순 */
function strongestFirst(a: Clue, b: Clue): number {
  return SCORE[b.kind] - SCORE[a.kind] || Number(a.short) - Number(b.short) || a.matched - b.matched || byText(a.key, b.key)
}

export function bundleKeyOf(confidence: Confidence, askReason: AskReason, kind: ClueKind, key: string): string {
  return `b_${createHash('sha256').update(`${confidence}|${askReason ?? ''}|${kind}|${key}`).digest('hex').slice(0, 16)}`
}

export interface BundleMember {
  candidate: ScatterCandidate
  confidence: Confidence
  /** 닿은 단서(센 것부터) */
  clues: Clue[]
  /** 이미 이어진 다른 프로젝트의 id */
  otherProjects: readonly string[]
}

export interface Bundle {
  key: string
  confidence: Confidence
  askReason: AskReason
  clue: Clue
  more: ClueKind[]
  /** 파일 이름, id 순 */
  members: BundleMember[]
}

export interface Bundled {
  /** 확실 → 아마 → 물어봐야 함, 그 안에서 자료 수 많은 순, 열쇠 순 */
  bundles: Bundle[]
  total: { items: number; sure: number; likely: number; ask: number }
}

/** 자료마다 가장 센 단서 하나를 골라 (확실함, 까닭, 단서)가 같은 것끼리 묶습니다. 자료 하나는 묶음 하나에만 듭니다 */
export function bundleUp(hits: readonly ScatterHit[], otherProjects: ReadonlyMap<string, readonly string[]> = new Map()): Bundled {
  const byKey = new Map<string, Bundle>()
  const total = { items: 0, sure: 0, likely: 0, ask: 0 }
  for (const hit of hits) {
    const clues = [...hit.clues].sort(strongestFirst)
    const top = clues[0]
    if (top === undefined) continue
    const others = otherProjects.get(hit.candidate.id) ?? []
    const { confidence, askReason } = confidenceOf(clues, others.length > 0)
    const key = bundleKeyOf(confidence, askReason, top.kind, top.key)
    let bundle = byKey.get(key)
    if (bundle === undefined) {
      bundle = { key, confidence, askReason, clue: top, more: [], members: [] }
      byKey.set(key, bundle)
    }
    bundle.members.push({ candidate: hit.candidate, confidence, clues, otherProjects: others })
    total.items += 1
    total[confidence] += 1
  }
  const bundles = [...byKey.values()]
  for (const bundle of bundles) {
    bundle.members.sort((a, b) => byText(a.candidate.fileName, b.candidate.fileName) || byText(a.candidate.id, b.candidate.id))
    const kinds = new Set<ClueKind>()
    for (const member of bundle.members) for (const clue of member.clues) if (clue.kind !== bundle.clue.kind) kinds.add(clue.kind)
    bundle.more = KIND_ORDER.filter((kind) => kinds.has(kind))
  }
  bundles.sort((a, b) => CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence] || b.members.length - a.members.length || byText(a.key, b.key))
  return { bundles, total }
}

/** 답에 싣는 단서 줄: 고유한 것 먼저, 닿은 수 많은 순 */
export function clueRows(clues: readonly Clue[], max: number): v1.ScatterClue[] {
  return [...clues]
    .sort((a, b) => Number(b.strong) - Number(a.strong) || b.matched - a.matched || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byText(a.key, b.key))
    .slice(0, max)
    .map((clue) => ({ kind: clue.kind, text: clue.text, from: clue.from, strong: clue.strong, matched: clue.matched, count: clue.count }))
}
