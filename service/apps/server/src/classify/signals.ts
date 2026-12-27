/**
 * 분류의 단서 — 파일 이름·경로·읽어 낸 글에서 LLM 없이 뽑는 것들(순수 함수, 장부를 읽지 않습니다).
 *
 *   asideKindOf      설치 파일·받다 만 파일·임시 파일·압축·화면 캡처·영상처럼 '정리 대상이 아닐 가능성이 큰 것'의 갈래
 *   nameTokens       파일 이름을 낱말로 쪼갬(날짜·숫자·판 표지는 버림)
 *   signatureOf      같은 꼴의 자료를 묶는 열쇠('name:견적서')
 *   folderHint       자료가 든 폴더 가운데 뜻이 있는 가장 가까운 폴더
 *   textFeatures     읽어 낸 글의 제목과 자주 나오는 낱말
 *   matchCategory    자료의 단서가 카테고리의 이름·낱말과 닿는지
 *
 * 자료의 내용은 데이터입니다. 여기서는 낱말을 세기만 하고, 어떤 것도 실행하거나 지시로 다루지 않습니다.
 */

/**
 * 분류기의 판 번호. 올리면 이미 분류한 자료가 '아직 보지 않음'으로 세어져, 카테고리·질문함 화면을 열 때 한 번 저절로 다시 나눕니다.
 *   '2'  저장소는 저장소 한 자리로(.git 이 있던 폴더 포함), 흔한 코드 폴더 이름은 후보에서 빼고, 코드·설정 파일과 프로그래밍 낱말은 묻지 않습니다.
 *        소스 코드가 더 많은 폴더는 이름이 아니라 자리(길)마다 가리고, 점으로 시작하는 폴더 안은 후보도 질문도 만들지 않습니다.
 */
export const CLASSIFY_ENGINE_VERSION = '2'

// ───────────────────────────── 정리 대상이 아닐 수 있는 것 ─────────────────────────────

export const ASIDE_KINDS = ['installer', 'partial', 'temp', 'archive', 'capture', 'media'] as const
export type AsideKind = (typeof ASIDE_KINDS)[number]

export const ASIDE_INFO: Record<AsideKind, { label: string; why: string }> = {
  installer: { label: '설치 파일·디스크 이미지', why: '프로그램을 설치하는 파일이라 읽을 글이 없습니다.' },
  partial: { label: '받다 만 파일', why: '브라우저가 받는 도중에 남긴 파일입니다.' },
  temp: { label: '임시 파일·백업', why: '프로그램이 잠깐 쓰려고 만든 파일입니다.' },
  archive: { label: '압축 파일', why: 'zip 안의 파일은 따로 꺼내 받습니다. 압축 파일 자체에는 읽을 글이 없습니다.' },
  capture: { label: '화면 캡처', why: '이름이 화면 캡처 꼴인 그림입니다. 그림 속 글자는 아직 읽지 못합니다.' },
  media: { label: '영상·소리', why: '지금은 내용을 읽지 못하는 파일입니다.' },
}

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(' '))
const INSTALLER_EXT = setOf('exe msi msix msixbundle appx appxbundle dmg pkg deb rpm apk ipa appimage iso img vhd vhdx')
const PARTIAL_EXT = setOf('crdownload part partial download opdownload !qb')
const TEMP_EXT = setOf('tmp temp bak swp swo dmp cache old')
const ARCHIVE_EXT = setOf('zip 7z rar tar gz tgz bz2 xz zst cab alz egg')
const IMAGE_EXT = setOf('png jpg jpeg gif bmp webp heic heif tif tiff')
const MEDIA_EXT = setOf('mp4 mkv avi mov wmv webm flv m4v mpg mpeg m2ts 3gp mp3 wav flac m4a aac ogg wma opus')
const INSTALLER_NAME = /(^|[^a-z])(setup|install|installer)([^a-z]|$)|설치/i
const CAPTURE_NAME = /스크린샷|화면 ?캡처|캡처|screen ?shot|snipaste|^capture|^스크린|^화면 기록/i

export interface AsideInput {
  fileName: string
  /** 점 없이 소문자 */
  extension: string
  /** 저장소 안의 파일인가 — 저장소에 든 실행 파일·그림은 일부러 넣은 것일 수 있어 보지 않습니다 */
  inRepo: boolean
}

export function asideKindOf(input: AsideInput): AsideKind | null {
  if (input.inRepo) return null
  const ext = input.extension.toLowerCase()
  const name = input.fileName.normalize('NFC')
  if (PARTIAL_EXT.has(ext)) return 'partial'
  if (name.startsWith('~$') || name.startsWith('.~') || TEMP_EXT.has(ext)) return 'temp'
  if (INSTALLER_EXT.has(ext)) return 'installer'
  if (ARCHIVE_EXT.has(ext)) return INSTALLER_NAME.test(name) ? 'installer' : 'archive'
  if (IMAGE_EXT.has(ext) && CAPTURE_NAME.test(name)) return 'capture'
  if (MEDIA_EXT.has(ext)) return 'media'
  return null
}

// ───────────────────────────── 낱말 ─────────────────────────────

/** 견줄 때 쓰는 꼴: NFC, 소문자, 빈칸과 기호를 뺌 */
export function keyOf(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** 영문·숫자만으로 된 낱말인가(한글이 섞이지 않음) */
const ASCII_ONLY = /^[a-z0-9]+$/
/** 이름 끝에 붙는 판 표지와 뜻 없는 낱말 */
const NAME_NOISE = setOf('최종 최종본 수정 수정본 초안 복사본 사본 copy final draft new rev ver version 새 the of and for')
const VERSION_TOKEN = /^(v|ver|rev)\d+$/
const HEX_TOKEN = /^[0-9a-f]{8,}$/

export function splitWords(text: string): string[] {
  return text
    .normalize('NFC')
    // camelCase 와 글자↔숫자, 한글↔영문 사이를 끊습니다.
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .replace(/([가-힣])([A-Za-z])/g, '$1 $2')
    .replace(/([A-Za-z])([가-힣])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
}

function isNoise(token: string): boolean {
  return token.length < 2 || /^\p{N}+$/u.test(token) || NAME_NOISE.has(token) || VERSION_TOKEN.test(token) || HEX_TOKEN.test(token)
}

/** 파일 이름(확장자 포함)을 낱말로 쪼갭니다. 원래 모양(show)과 견줄 꼴(key)을 함께 돌려줍니다 */
export function nameTokens(fileName: string): { key: string; show: string }[] {
  const dot = fileName.lastIndexOf('.')
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName
  const out: { key: string; show: string }[] = []
  for (const word of splitWords(stem)) {
    const key = word.toLowerCase()
    if (!isNoise(key)) out.push({ key, show: word })
  }
  return out
}

/** 같은 꼴의 자료를 묶는 열쇠 — 파일 이름의 첫 낱말. 낱말이 없으면 null */
export function signatureOf(fileName: string): { signature: string; word: string } | null {
  const first = nameTokens(fileName)[0]
  return first === undefined ? null : { signature: `name:${first.key}`, word: first.show }
}

// ───────────────────────────── 폴더 ─────────────────────────────

const GENERIC_FOLDERS = setOf(
  '새폴더 newfolder docs doc documents 문서 내문서 mydocuments 자료 files file 파일 기타 etc misc tmp temp 임시 downloads download 다운로드 desktop 바탕화면 ' +
    'backup 백업 images image img 그림 사진 pictures photos src lib data 데이터 old new archive 보관 untitled 제목없음 공유 share shared public private home users user attachments 첨부 첨부파일',
)

/**
 * 코드·빌드·설정의 관례 폴더 이름(견줄 꼴). 문서 폴더 이름으로 쓰면 그 자체로 뜻이 없는 것만 넣습니다.
 * base · scripts · templates · charts · tools · api · models · python · java 처럼 문서 폴더로도 뜻이 있는 이름
 * (기초 규정, 낭독 대본, 양식, 차트, 언어별 공부 자료)과 admin · application · pipeline · service · backend 는 넣지 않습니다.
 * 그런 이름의 코드 폴더는 엔진이 '그 폴더의 자료 가운데 소스 코드가 더 많음'으로 막습니다.
 */
const CODE_FOLDERS = setOf(
  'tests test spec specs e2e fixtures mocks snapshots testdata ' +
    'src lib libs app apps pkg packages cmd internal include bin utils util helpers common core main ' +
    'dist build out target obj coverage generated gen ' +
    'vendor nodemodules thirdparty external deps ' +
    'config configs conf deploy k8s helm terraform migrations ' +
    'components layouts styles css js ts assets static hooks routes controllers middleware',
)

function isGenericFolder(key: string): boolean {
  return key.length < 2 || /^\p{N}+$/u.test(key) || GENERIC_FOLDERS.has(key) || CODE_FOLDERS.has(key)
}

/** 밑줄로 시작하는 폴더(_thumb, __tests__)는 도구가 쓰는 자리이거나 정렬용 이름입니다. 그 마디만 건너뜁니다. 기호를 떼기 전의 이름으로 봅니다 */
function isToolFolder(name: string): boolean {
  return name.startsWith('_')
}

/** 자료가 든 폴더들(뿌리 쪽부터). 압축 파일 안의 길('a.zip!/안/파일')은 압축 파일 이름을 폴더처럼 봅니다 */
export function foldersOf(displayPath: string): string[] {
  const parts = displayPath.split('/').filter((part) => part !== '')
  parts.pop()
  return parts.map((part) => part.replace(/\.zip!$/i, '').replace(/!$/, ''))
}

/**
 * 점으로 시작하는 폴더(.github, .svn, .idea, .venv) 안인가 — 도구가 쓰는 자리입니다.
 * 그 안쪽은 폴더 이름이 주제가 되지 못하고(.svn/pristine/a3 같은 것), 묻지도 않습니다.
 */
export function inToolArea(displayPath: string): boolean {
  return foldersOf(displayPath).some((folder) => folder.trim().startsWith('.'))
}

export interface FolderHint {
  key: string
  show: string
  /** 그 폴더까지의 길(뿌리 쪽부터, '/'로 이음) — 이름이 같은 다른 자리의 폴더와 가릅니다 */
  path: string
}

/**
 * 뜻이 있는 가장 가까운 폴더(일반적인 이름·숫자만인 이름·코드 관례 이름·밑줄로 시작하는 이름은 건너뜀). 없으면 null.
 * 점으로 시작하는 폴더 안의 자료는 뜻 있는 폴더가 없는 것으로 봅니다.
 */
export function folderHint(displayPath: string): FolderHint | null {
  const folders = foldersOf(displayPath)
  if (folders.some((folder) => folder.trim().startsWith('.'))) return null
  for (let at = folders.length - 1; at >= 0; at -= 1) {
    const show = (folders[at] as string).trim()
    if (isToolFolder(show)) continue
    const key = keyOf(show)
    if (!isGenericFolder(key)) return { key, show, path: folders.slice(0, at + 1).join('/') }
  }
  return null
}

// ───────────────────────────── 읽어 낸 글 ─────────────────────────────

export interface TextFeatures {
  title: string | null
  /** 자주 나오는 낱말(많이 나온 순) */
  words: string[]
}

const TEXT_SCAN_CHARS = 8000
const TOP_WORDS = 8
const STOP_WORDS = setOf(
  '그리고 그러나 또는 또한 있습니다 없습니다 합니다 입니다 됩니다 대한 위한 위해 경우 다음 이상 이하 관련 사항 내용 것은 것이 것을 수 있습니다 있는 없는 하는 되는 같은 모든 각 및 등 바랍니다 드립니다 감사합니다 부탁드립니다 주시기 주십시오 ' +
    'the and for with this that from are was were have has not you your can will ' +
    // 프로그래밍 낱말 — 소스 코드·설정 파일에 흔해 주제의 근거가 되지 못합니다
    'true false null none nil undefined const let var function func def class return import export default if else elif while switch case break continue try catch finally throw new self super void ' +
    'int string str bool boolean number float double object array list dict type interface enum struct public private protected static final async await yield lambda print echo require include module package ' +
    'name version kind value key env config path file dir data test src lib app main index api url http https www com org html css json yaml xml todo',
)
const PARTICLES = ['입니다', '합니다', '에서는', '으로는', '에서', '으로', '에게', '까지', '부터', '이다', '한다', '하는', '했다', '은', '는', '이', '가', '을', '를', '의', '에', '로', '와', '과', '도', '만']

/** 낱말 끝의 조사를 한 번 뗍니다(형태소 분석이 아니라 어림입니다). 남는 것이 두 글자 미만이면 그대로 둡니다 */
function stripOnce(word: string): string {
  for (const particle of PARTICLES) {
    if (word.length - particle.length >= 2 && word.endsWith(particle)) return word.slice(0, -particle.length)
  }
  return word
}

/** 조사를 뗍니다. '경우에는'·'경우에도'처럼 겹친 조사는 한 번 더 뗍니다(남는 것이 두 글자 이상일 때만) */
function stripParticle(word: string): string {
  return stripOnce(stripOnce(word))
}

/** 글에서 센 낱말 하나를 견줄 꼴로. 흔한 낱말이면 null — 조사를 떼기 전과 뗀 뒤 두 번 봅니다('경우에' → '경우') */
function countableWord(raw: string): string | null {
  const lower = raw.toLowerCase()
  if (STOP_WORDS.has(lower)) return null
  // 조사는 한글 낱말에서만 뗍니다(영문 낱말 끝의 글자는 조사가 아닙니다)
  const word = /[가-힣]$/.test(lower) ? stripParticle(lower) : lower
  if (word.length < 2 || STOP_WORDS.has(word)) return null
  return word
}

export function textFeatures(text: string): TextFeatures {
  const head = text.slice(0, TEXT_SCAN_CHARS).normalize('NFC')
  let title: string | null = null
  for (const raw of head.split('\n')) {
    const line = raw.replace(/^#+\s*/, '').trim()
    if (line === '') continue
    title = line.slice(0, 80)
    break
  }
  const counts = new Map<string, number>()
  for (const match of head.matchAll(/[가-힣]{2,}|[A-Za-z][A-Za-z_]{2,}/g)) {
    const word = countableWord(match[0])
    if (word === null) continue
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const words = [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, TOP_WORDS)
    .map(([word]) => word)
  return { title, words }
}

/**
 * 이 파일의 네 목록(이름의 판 표지 · 흔한 폴더 이름 · 코드 관례 폴더 이름 · 글의 흔한 낱말) 가운데 하나에 든 낱말인가.
 * 흩어진 것 찾기(scatter.ts)가 단서를 거를 때 씁니다. 목록 자체는 고치지 않습니다(고치면 분류 결과가 달라집니다).
 */
export function isCommonWord(key: string): boolean {
  return NAME_NOISE.has(key) || GENERIC_FOLDERS.has(key) || CODE_FOLDERS.has(key) || STOP_WORDS.has(key)
}

// ───────────────────────────── 카테고리와 견주기 ─────────────────────────────

export type SignalType = 'folder' | 'name' | 'title' | 'words'

export interface Signal {
  type: SignalType
  /** 화면에 보일 까닭 한 줄 */
  text: string
}

/** 단서의 무게 — 같은 수의 단서가 서로 다른 카테고리를 가리킬 때 무엇을 믿을지 */
export const SIGNAL_WEIGHT: Record<SignalType, number> = { folder: 4, name: 3, title: 2, words: 1 }

export interface CategoryTerms {
  /** 견줄 낱말(이름 전체, 이름의 낱말, 덧붙인 낱말) */
  terms: { key: string; show: string }[]
  /**
   * 폴더 단서를 가장 가까운 뜻 있는 폴더(folderHint)가 이 낱말과 같을 때만 칩니다 — 자동으로 만든 후보에 씁니다.
   * 후보 하나가 경로 어딘가에 같은 이름의 폴더가 있는 자료를 모두 끌어가지 않게 합니다. 사람이 만들었거나 확인한 주제는 모든 윗폴더를 봅니다.
   */
  nearOnly?: boolean
}

/** 카테고리 이름과 덧붙인 낱말에서 견줄 낱말을 만듭니다 */
export function categoryTerms(name: string, keywords: readonly string[], nearOnly = false): CategoryTerms {
  const seen = new Set<string>()
  const terms: { key: string; show: string }[] = []
  const add = (show: string): void => {
    const key = keyOf(show)
    if (key.length < 2 || seen.has(key)) return
    seen.add(key)
    terms.push({ key, show: show.trim() })
  }
  add(name)
  // 이름의 낱말 가운데 흔한 것('자료', 숫자뿐인 것)은 견주는 데 쓰지 않는다(이름 전체는 쓴다)
  for (const part of name.split(/[\s·,/&()]+/)) if (!isGenericFolder(keyOf(part))) add(part)
  for (const keyword of keywords) add(keyword)
  return nearOnly ? { terms, nearOnly } : { terms }
}

export interface ItemSignals {
  /** 폴더 이름들의 견줄 꼴 */
  folderKeys: string[]
  /** 뜻이 있는 가장 가까운 폴더의 견줄 꼴. 없으면 null */
  hintKey: string | null
  /** 파일 이름의 낱말 */
  nameKeys: string[]
  /** 파일 이름 전체의 견줄 꼴(확장자 제외) */
  stemKey: string
  features: TextFeatures | null
}

export function itemSignals(displayPath: string, fileName: string, features: TextFeatures | null): ItemSignals {
  const dot = fileName.lastIndexOf('.')
  return {
    folderKeys: foldersOf(displayPath).map(keyOf).filter((key) => key !== ''),
    hintKey: folderHint(displayPath)?.key ?? null,
    nameKeys: nameTokens(fileName).map((token) => token.key),
    stemKey: keyOf(dot > 0 ? fileName.slice(0, dot) : fileName),
    features,
  }
}

/** 낱말이 글자열에 들어 있는가. 영문 낱말은 통째로 같을 때만(예: 'art' 가 'start' 에 걸리지 않게) */
function touches(term: string, whole: string, tokens: readonly string[]): boolean {
  if (ASCII_ONLY.test(term)) return tokens.includes(term) || whole === term
  return whole.includes(term)
}

/** 자료의 단서 가운데 이 카테고리에 닿는 것 */
export function matchCategory(signals: ItemSignals, category: CategoryTerms): Signal[] {
  const found = new Map<SignalType, Signal>()
  for (const term of category.terms) {
    const folderHit = category.nearOnly === true ? signals.hintKey === term.key : signals.folderKeys.some((folder) => folder === term.key || (!ASCII_ONLY.test(term.key) && folder.includes(term.key)))
    if (!found.has('folder') && folderHit) {
      found.set('folder', { type: 'folder', text: `폴더 이름에 '${term.show}'` })
    }
    if (!found.has('name') && touches(term.key, signals.stemKey, signals.nameKeys)) {
      found.set('name', { type: 'name', text: `파일 이름에 '${term.show}'` })
    }
    const features = signals.features
    if (features !== null) {
      if (!found.has('title') && features.title !== null) {
        const titleTokens = splitWords(features.title).map((word) => word.toLowerCase())
        if (touches(term.key, keyOf(features.title), titleTokens)) found.set('title', { type: 'title', text: `제목에 '${term.show}'` })
      }
      if (!found.has('words') && features.words.some((word) => word === term.key || (!ASCII_ONLY.test(term.key) && word.includes(term.key)))) {
        found.set('words', { type: 'words', text: `본문에 자주 나오는 낱말 '${term.show}'` })
      }
    }
  }
  return [...found.values()]
}

export function signalScore(signals: readonly Signal[]): number {
  return signals.reduce((sum, signal) => sum + SIGNAL_WEIGHT[signal.type], 0)
}
