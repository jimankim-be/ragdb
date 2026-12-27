/**
 * 살펴보기 — 무더기 나누기 규칙. 모두 순수 함수입니다(디스크와 장부를 보지 않습니다. 시험은 표로 합니다).
 *
 *   classifyFile     파일 한 줄을 어느 무더기에 둘지(먼저 맞는 데서 멈춤). 내용은 보지 않고 이름·확장자·크기·고친 날만 봅니다.
 *   isDocCandidate   겹침(복사본·이미 가진 것) 확인의 후보인지 — 문서·표·발표 자료·메일만
 *   copyBaseOf       ' (1)' · ' - 복사본' · ' - Copy' · '의 복사본' 꼴 이름에서 본디 이름
 *   personalWordIn   개인 서류로 보이는 낱말(이름만 보고 판단)
 *   judgeVerdict     섞인 폴더인지와 그 까닭 한 줄
 *   bundleNote · whyText   화면에 보일 쉬운 말
 *
 * 차례: system → personal → installers → media → archives → unreadable → unknown → duplicates → mail-export → docs-recent / docs-old
 * 개인 서류를 겹침보다 먼저 보는 까닭: 복사본 무더기를 체크했을 때 개인 서류가 딸려 오지 않게, 그리고 개인 서류의 내용을 읽지 않게.
 */
import { entryReasonLabel, v1 } from '@ragdb/contract'

export type BundleKey = v1.BundleKey
export type TypeGroup = v1.TypeGroup

export const YEAR_MS = 365 * 24 * 60 * 60 * 1000

/** 받다 만 파일의 확장자 */
export const PARTIAL_DOWNLOAD_EXT: ReadonlySet<string> = new Set(['crdownload', 'part', 'partial', 'download', 'tmp'])

export interface FileFacts {
  /** 파일 이름(확장자 포함, 원래 모양) */
  name: string
  /** 확장자(점 없이, 소문자). 없으면 빈 글자 */
  extension: string
  sizeBytes: number | null
  mtimeMs: number | null
  typeGroup: TypeGroup
  /** 링크(심볼릭 링크, 정션) */
  isLink?: boolean
  /** 보통 파일이 아님(장치, 소켓 등) */
  notRegular?: boolean
  /** 기본 이름 규칙에 걸린 사유(secret-file · lock-file · os-temp-file …). 없으면 null */
  nameRule?: string | null
}

export interface DupFinding {
  why: 'copy-name' | 'same-content' | 'already-have' | 'already-received'
  detail: string | null
}

export interface Placement {
  bundle: BundleKey
  why: string
  whyDetail: string | null
}

/** 이름에 있으면 개인 서류로 보는 낱말(소문자). 확장자를 뺀 이름에서 찾습니다 */
export const PERSONAL_WORDS: readonly string[] = [
  '급여명세서',
  '급여 명세',
  '월급명세',
  '원천징수',
  '연말정산',
  '주민등록',
  '등본',
  '초본',
  '가족관계',
  '통장사본',
  '통장 사본',
  '여권',
  '신분증',
  '운전면허',
  '이력서',
  '자기소개서',
  '건강검진',
  '진단서',
  '처방전',
  '임대차',
  'payslip',
  'passport',
  'resume',
  // 증명서·등록증·명세서·계약 서류
  '증명서',
  '등록증',
  '명세서',
  '근로계약',
  '고용계약',
  '연봉계약',
  '인감',
  '보험증권',
  // 비밀번호·계정·인증 정보로 보이는 이름
  '비밀번호',
  '비번',
  '패스워드',
  '계정',
  '로그인 정보',
  '로그인정보',
  '복구 코드',
  '복구코드',
  '복구 키',
  '복구키',
  '백업 코드',
  '백업코드',
  '인증서',
  '공인인증',
  '공동인증',
  '보안카드',
  'password',
  'passwd',
  'credential',
  'recovery',
  'mnemonic',
  'keystore',
]

/** 낱말로 따로 떨어져 있을 때만 개인 서류로 보는 짧은 영어 낱말(다른 낱말의 일부로는 흔합니다: tokenizer, seedling …) */
export const PERSONAL_WHOLE_WORDS: readonly string[] = ['cv', 'otp', 'token', 'tokens', 'secret', 'secrets', 'seed', 'wallet', 'pin', 'ssn', '2fa', 'apikey', 'api key', 'api-key', 'api_key']

function stemOf(name: string): string {
  const at = name.lastIndexOf('.')
  return at <= 0 ? name : name.slice(0, at)
}

/** 개인 서류로 보이는 낱말을 돌려줍니다. 없으면 null. 이름만 봅니다(내용을 읽지 않습니다) */
export function personalWordIn(name: string): string | null {
  const stem = stemOf(name).normalize('NFC').toLowerCase()
  for (const word of PERSONAL_WORDS) if (stem.includes(word)) return word
  // '계약서'는 전세·월세와 함께일 때만(업무 계약서가 걸리지 않게)
  if (stem.includes('계약서') && (stem.includes('전세') || stem.includes('월세'))) return '계약서'
  // 짧은 영어 낱말은 따로 떨어져 있을 때만
  for (const word of PERSONAL_WHOLE_WORDS) {
    const at = stem.indexOf(word)
    if (at === -1) continue
    for (let from = at; from !== -1; from = stem.indexOf(word, from + 1)) {
      const before = from === 0 ? '' : (stem[from - 1] as string)
      const after = stem[from + word.length] ?? ''
      if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return word
    }
  }
  return null
}

const COPY_MARKS: readonly RegExp[] = [
  // '이름 - 복사본', '이름 - 복사본 (2)', '이름 - Copy', '이름 - Copy (2)'
  /^(.+) - (?:복사본|copy)(?: \(\d+\))?$/i,
  // '이름의 복사본'
  /^(.+)의 복사본$/,
  // '이름 (1)', '이름 (2)' — 브라우저와 탐색기가 같은 이름에 붙이는 번호
  /^(.+) \(\d{1,3}\)$/,
]

/** 복사본 꼴의 이름이면 본디 이름(확장자 포함)을, 아니면 null 을 돌려줍니다 */
export function copyBaseOf(name: string): string | null {
  const stem = stemOf(name)
  const ext = name.slice(stem.length)
  for (const mark of COPY_MARKS) {
    const hit = mark.exec(stem)
    if (hit !== null && (hit[1] as string).trim() !== '') return `${hit[1] as string}${ext}`
  }
  return null
}

function systemReason(file: FileFacts): Placement | null {
  if (file.isLink === true) return { bundle: 'system', why: 'link', whyDetail: null }
  if (file.notRegular === true) return { bundle: 'system', why: 'unreadable', whyDetail: '보통 파일이 아닙니다' }
  if (file.nameRule != null) return { bundle: 'system', why: `rule:${file.nameRule}`, whyDetail: null }
  if (PARTIAL_DOWNLOAD_EXT.has(file.extension)) return { bundle: 'system', why: 'partial-download', whyDetail: null }
  if (file.name.startsWith('~$')) return { bundle: 'system', why: 'rule:os-temp-file', whyDetail: null }
  if (file.sizeBytes === 0) return { bundle: 'system', why: 'rule:empty-file', whyDetail: null }
  return null
}

/** 이름·확장자만으로 정해지는 자리(차례 1~7). 여기서 정해지지 않으면 null — 문서·표·발표 자료·메일입니다 */
function byNameAndType(file: FileFacts): Placement | null {
  const system = systemReason(file)
  if (system !== null) return system
  const word = personalWordIn(file.name)
  if (word !== null) return { bundle: 'personal', why: 'name-word', whyDetail: word }
  const group = file.typeGroup
  if (group === 'installer') return { bundle: 'installers', why: 'ext', whyDetail: null }
  if (group === 'image' || group === 'video' || group === 'audio') return { bundle: 'media', why: 'ext', whyDetail: null }
  if (group === 'archive') return { bundle: 'archives', why: 'ext', whyDetail: null }
  if (group === 'font' || group === 'design' || group === 'shortcut') return { bundle: 'unreadable', why: 'ext', whyDetail: null }
  if (file.extension === '') return { bundle: 'unknown', why: 'no-ext', whyDetail: null }
  if (group !== 'document' && group !== 'sheet' && group !== 'slides' && group !== 'mail') return { bundle: 'unknown', why: 'ext', whyDetail: null }
  return null
}

/** 겹침 확인의 후보인지: 이름·확장자로는 받을 만한 것(문서·표·발표 자료·메일) */
export function isDocCandidate(file: FileFacts): boolean {
  return byNameAndType(file) === null
}

/**
 * 파일 한 줄의 무더기. dup 은 겹침 확인의 결과(해시가 같다고 확인된 것만 줍니다. 확인하지 않은 후보는 null).
 * nowMs 는 주입한 시계의 지금 — '최근 1년'의 기준입니다.
 */
export function classifyFile(file: FileFacts, context: { nowMs: number; dup?: DupFinding | null }): Placement {
  const fixed = byNameAndType(file)
  if (fixed !== null) return fixed
  const dup = context.dup ?? null
  if (dup !== null) return { bundle: 'duplicates', why: dup.why, whyDetail: dup.detail }
  if (file.typeGroup === 'mail') return { bundle: 'mail-export', why: 'ext', whyDetail: null }
  const recent = file.mtimeMs !== null && context.nowMs - file.mtimeMs <= YEAR_MS
  return recent ? { bundle: 'docs-recent', why: 'recent', whyDetail: null } : { bundle: 'docs-old', why: 'old', whyDetail: null }
}

// ───────────────────────────── 섞인 폴더 판단 ─────────────────────────────

export interface VerdictInput {
  /** 뿌리에 .git 이 있음 */
  rootIsRepo: boolean
  /** 파일 줄의 종류 묶음별 수(임시·잠금·비밀 값 파일은 빼고) */
  filesByGroup: Readonly<Partial<Record<TypeGroup, number>>>
  /** 안에 든 저장소 수 */
  repos: number
  /** 알려진 곳(다운로드·바탕 화면·문서)인지 */
  knownPlace: boolean
  /** 맨 위 층의 파일 수 */
  topFiles: number
  /** 개인 서류로 보이는 줄 수(이름만 보고 가른 것) */
  personal?: number
}

export const VERDICT_LIMITS = { kinds: 5, junkRatio: 0.3, repos: 2, looseFiles: 20, topFiles: 50 } as const

export function judgeVerdict(input: VerdictInput): { verdict: v1.SurveyVerdict; reason: string } {
  if (input.rootIsRepo) return { verdict: 'repo', reason: '뿌리에 .git 이 있어 저장소로 보입니다.' }
  const groups = Object.entries(input.filesByGroup).filter(([, n]) => (n ?? 0) > 0) as Array<[TypeGroup, number]>
  const files = groups.reduce((sum, [, n]) => sum + n, 0)
  const kinds = groups.length
  const junk = groups.filter(([group]) => group === 'installer' || group === 'image' || group === 'video' || group === 'audio').reduce((sum, [, n]) => sum + n, 0)
  const ratio = files === 0 ? 0 : junk / files
  const percent = Math.round(ratio * 100)

  const why: string[] = []
  if (kinds >= VERDICT_LIMITS.kinds) why.push(`종류가 ${kinds}가지`)
  if (files > 0 && ratio >= VERDICT_LIMITS.junkRatio) why.push(`설치 파일과 그림·영상이 ${percent}%`)
  if (input.repos >= VERDICT_LIMITS.repos && files >= VERDICT_LIMITS.looseFiles) why.push(`안에 든 저장소가 ${input.repos}개이고 낱개 파일이 ${files}개`)
  if (input.knownPlace && input.topFiles >= VERDICT_LIMITS.topFiles) why.push(`맨 위 층에 파일이 ${input.topFiles}개`)
  // 개인 서류로 보이는 것이 하나라도 있으면 '정돈된 폴더'로 보지 않습니다 — 통째로 받기가 첫 단추로 나오지 않게.
  if ((input.personal ?? 0) > 0) why.push(`개인 서류로 보이는 것이 ${input.personal}개`)
  if (why.length > 0) return { verdict: 'mixed', reason: `${why.join('이고 ')}입니다.` }
  if (files === 0) return { verdict: 'tidy', reason: input.repos > 0 ? `낱개 파일은 없고 안에 든 저장소가 ${input.repos}개입니다.` : '받을 파일이 보이지 않습니다.' }
  return { verdict: 'tidy', reason: `종류가 ${kinds}가지이고 설치 파일과 그림·영상이 ${percent}%입니다.` }
}

// ───────────────────────────── 화면에 보일 말 ─────────────────────────────

export interface BundleStats {
  /** 확장자별 수(많은 것부터 쓰입니다) */
  extCounts: ReadonlyArray<{ extension: string; count: number }>
  oldestMs: number | null
  newestMs: number | null
}

function monthKst(ms: number): string {
  const shifted = new Date(ms + 9 * 60 * 60 * 1000)
  return `${shifted.getUTCFullYear()}년 ${shifted.getUTCMonth() + 1}월`
}

function extLine(stats: BundleStats, fallback: string): string {
  const top = [...stats.extCounts].filter((row) => row.extension !== '').sort((a, b) => b.count - a.count || (a.extension < b.extension ? -1 : 1))
  if (top.length === 0) return fallback
  const shown = top.slice(0, 4).map((row) => `${row.extension} ${row.count}`)
  return top.length > 4 ? `${shown.join(' · ')} 등` : shown.join(' · ')
}

/** 무더기 줄의 한 줄 설명 */
export function bundleNote(key: BundleKey, stats: BundleStats): string {
  switch (key) {
    case 'docs-recent':
      return extLine(stats, '최근 1년 안에 고친 문서입니다')
    case 'repos':
      return '파일 낱개가 아니라 저장소로 받습니다'
    case 'mail-export':
      return extLine(stats, '메일 내보내기 파일입니다')
    case 'installers':
      return '읽을 글이 없습니다'
    case 'media':
      return '지금은 읽지 못하는 종류입니다'
    case 'duplicates':
      return '내용이 같은 것을 확인했습니다'
    case 'personal':
      return '이름만 보고 판단했습니다 — 급여명세서, 등본, 비밀번호 따위'
    case 'docs-old': {
      if (stats.oldestMs === null || stats.newestMs === null) return '1년 넘게 고치지 않았습니다'
      const from = monthKst(stats.oldestMs)
      const to = monthKst(stats.newestMs)
      return from === to ? from : `${from} ~ ${to}`
    }
    case 'archives':
      return '안을 보지 않았습니다'
    case 'unreadable':
      return '글꼴·디자인 파일·바로가기처럼 글을 읽어 낼 수 없는 종류입니다'
    case 'unknown':
      return '이름과 종류로는 알 수 없습니다'
    case 'system':
      return '받지 않습니다'
    case 'chunks':
      return '의존성·빌드 폴더는 안을 보지 않고 하나로 셉니다'
  }
}

/** 줄이 그 무더기에 든 까닭(쉬운 말) */
export function whyText(why: string, detail: string | null, extension: string): string {
  if (why.startsWith('rule:')) return entryReasonLabel(why.slice('rule:'.length))
  switch (why) {
    case 'ext':
      return extension === '' ? '확장자가 없습니다' : `확장자 .${extension}`
    case 'no-ext':
      return '확장자가 없습니다'
    case 'name-word':
      return `이름에 '${detail ?? ''}'`
    case 'copy-name':
      return detail === null ? '복사본(내용이 같음)' : `'${detail}'의 복사본(내용이 같음)`
    case 'same-content':
      return detail === null ? '다른 파일과 내용이 같음' : `'${detail}'와 내용이 같음`
    case 'already-have':
      return detail === null ? '이미 가진 자료와 내용이 같음' : `이미 가진 '${detail}'와 내용이 같음`
    case 'already-received':
      return '이 곳에서 이미 받았고 그 뒤로 그대로임'
    case 'old':
      return '1년 넘게 고치지 않음'
    case 'recent':
      return '최근 1년 안에 고침'
    case 'repo-root':
      return 'git 저장소(.git 이 있음)'
    case 'pruned-dir':
      return detail ?? '안을 보지 않는 폴더'
    case 'link':
      return '링크(따라가지 않음)'
    case 'partial-download':
      return '받다 만 파일'
    case 'unreadable':
      return detail === null ? '읽을 수 없음' : `읽을 수 없음(${detail})`
    default:
      return why
  }
}
