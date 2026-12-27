/**
 * 버전 묶음 추정 — 이름이 비슷한 판(…_v2, …최종, (1), 복사본)을 규칙으로 묶습니다. LLM 을 쓰지 않습니다.
 *
 * 방법
 *   1. 파일 이름(확장자 뺀 것)을 낱말로 쪼개고, 판 표지(v2 · 최종 · 수정 · 초안 · 복사본 · (1) …)를 떼어 '바탕 이름'을 만듭니다.
 *   2. 바탕 이름과 확장자 갈래(doc=docx 등)가 같은 자료를 한 후보로 모읍니다.
 *   3. 표지가 붙은 자료가 하나라도 있고, 내용이 서로 다른 것이 둘 이상이면 묶음으로 냅니다.
 *
 * 일부러 하지 않는 것
 *   - 날짜(…_20240105)와 뒤의 맨 숫자(…_2)는 표지로 보지 않습니다. 주마다 쓰는 회의록이나 '사진_1, 사진_2' 같은 연속물이
 *     한 묶음이 되어 버리기 때문입니다.
 *   - git 저장소 안의 파일은 보지 않습니다(판은 git 이 관리합니다. README·index 같은 같은 이름이 폴더마다 있습니다).
 *
 * 추정이라 틀릴 수 있어 근거·살펴볼 점·확신 정도를 함께 냅니다. 사람이나 LLM 의 판정이 얹힐 자리입니다.
 */
import { createHash } from 'node:crypto'

export type MarkKind = 'version' | 'final' | 'edit' | 'draft' | 'copy' | 'old'

export interface NameMark {
  kind: MarkKind
  /** 화면에 보일 표기(이름에 적힌 모양) */
  label: string
  /** version 이면 번호(1.2 → [1, 2]), copy 면 [n] */
  numbers: number[]
}

export interface ParsedName {
  /** 표지를 뗀 바탕 이름(소문자, 낱말 사이 한 칸). 묶음의 열쇠 */
  base: string
  marks: NameMark[]
}

const FINAL_WORD = /^(?:진짜|진|찐|최|완전|real|진짜진짜)*최종(?:본|안|판)?(\d*)$/
const FINAL_PLAIN = new Set(['fin', '완성', '완성본', '확정', '확정본', '제출', '제출본', '제출용', '최최종'])
const EDIT_WORD = /^(?:재)?수정(?:본|안|중)?(\d*)$/
const EDIT_PLAIN = new Set(['revised', 'edited', '검토', '검토본', '보완', '보완본', '새버전'])
const DRAFT_PLAIN = new Set(['초안', 'draft', '임시', '작성중', 'wip', '가안'])
const OLD_PLAIN = new Set(['old', '구버전', 'backup', 'bak', '백업', '이전', '예전'])
const COPY_PLAIN = new Set(['복사본', '사본', 'copy'])
// 숫자 사이의 점은 쪼개기 전에 '·' 로 바꿔 둡니다(v1.2 가 'v1' 과 '2' 로 갈리지 않게).
const VERSION_WORD = /^(?:v|ver|version|버전|rev)(\d+(?:·\d+)*)$/
const FINAL_EN = /^final(\d*)$/

/** 낱말 하나가 판 표지인지 */
function markOf(token: string): NameMark | null {
  const version = VERSION_WORD.exec(token)
  if (version !== null) return { kind: 'version', label: token.replaceAll('·', '.'), numbers: (version[1] as string).split('·').map(Number) }
  const copy = /^§copy(\d+)$/.exec(token)
  if (copy !== null) return { kind: 'copy', label: `(${copy[1]})`, numbers: [Number(copy[1])] }
  if (COPY_PLAIN.has(token)) return { kind: 'copy', label: token, numbers: [] }
  const final = FINAL_WORD.exec(token) ?? FINAL_EN.exec(token)
  if (final !== null) return { kind: 'final', label: token, numbers: final[1] === '' || final[1] === undefined ? [] : [Number(final[1])] }
  if (FINAL_PLAIN.has(token)) return { kind: 'final', label: token, numbers: [] }
  const edit = EDIT_WORD.exec(token)
  if (edit !== null) return { kind: 'edit', label: token, numbers: edit[1] === '' || edit[1] === undefined ? [] : [Number(edit[1])] }
  if (EDIT_PLAIN.has(token)) return { kind: 'edit', label: token, numbers: [] }
  if (DRAFT_PLAIN.has(token)) return { kind: 'draft', label: token, numbers: [] }
  if (OLD_PLAIN.has(token)) return { kind: 'old', label: token, numbers: [] }
  return null
}

/** 띄어 쓰지 않고 붙여 쓴 표지: '보고서최종', '보고서수정본2', '보고서v2'(v 앞이 영문자가 아닐 때만) */
const GLUED_KO = /^(.{2,}?)((?:진짜|찐|최)?최종(?:본|안|판)?\d*|(?:재)?수정(?:본|안|중)?\d*|복사본|사본|초안)$/
const GLUED_VERSION = /^(.*[^a-z0-9·])v(\d+(?:·\d+)*)$/

function splitGlued(token: string): string[] {
  if (markOf(token) !== null) return [token]
  const ko = GLUED_KO.exec(token)
  if (ko !== null && markOf(ko[2] as string) !== null) return [ko[1] as string, ko[2] as string]
  const version = GLUED_VERSION.exec(token)
  if (version !== null && (version[1] as string).length >= 2) return [version[1] as string, `v${version[2]}`]
  return [token]
}

/** 파일 이름에서 확장자를 뗀 것 */
export function stemOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(0, dot) : fileName
}

export function parseName(fileName: string): ParsedName {
  const stem = stemOf(fileName)
    .normalize('NFC')
    .toLowerCase()
    // Windows 의 '이름 (1)', '이름 - 복사본 (2)'
    .replace(/\((\d{1,3})\)/g, ' §copy$1 ')
    .replace(/(\d)\.(?=\d)/g, '$1·')
  const tokens = stem
    .split(/[\s_\-.,()[\]{}+~]+/)
    .filter((token) => token !== '')
    .flatMap(splitGlued)
  const base: string[] = []
  const marks: NameMark[] = []
  for (const token of tokens) {
    const mark = markOf(token)
    if (mark === null) base.push(token)
    else marks.push(mark)
  }
  return { base: base.join(' '), marks }
}

/** 같은 문서로 보는 확장자 갈래 */
const EXT_FAMILY: Record<string, string> = { doc: 'docx', xls: 'xlsx', xlsm: 'xlsx', ppt: 'pptx', hwpx: 'hwp', jpeg: 'jpg', markdown: 'md', htm: 'html', tiff: 'tif' }

export function extensionFamilyOf(extension: string): string {
  return EXT_FAMILY[extension] ?? extension
}

export interface ChainCandidate {
  id: string
  fileName: string
  extension: string
  /** 수집 경로 ID + 폴더(같은 자리인지 보는 데 씁니다) */
  folderKey: string
  sha256: string
  mtimeMs: number | null
  receivedAt: number
  inRepo: boolean
}

export type Confidence = 'high' | 'medium' | 'low'

export interface ChainMemberGuess<T extends ChainCandidate> {
  item: T
  marks: NameMark[]
  sameAsPrevious: boolean
  latestCandidate: boolean
}

export interface ChainGuess<T extends ChainCandidate> {
  id: string
  title: string
  extension: string
  confidence: Confidence
  basis: string[]
  cautions: string[]
  /** 고친 날짜 순서(옛것 → 새것) */
  members: ChainMemberGuess<T>[]
}

function timeOf(candidate: ChainCandidate): number {
  return candidate.mtimeMs ?? candidate.receivedAt
}

function compareNumbers(a: readonly number[], b: readonly number[]): number {
  for (let at = 0; at < Math.max(a.length, b.length); at += 1) {
    const diff = (a[at] ?? 0) - (b[at] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function versionOf(marks: readonly NameMark[]): number[] | null {
  return marks.find((mark) => mark.kind === 'version')?.numbers ?? null
}

export function chainIdOf(key: string): string {
  return `vc_${createHash('sha256').update(key).digest('hex').slice(0, 16)}`
}

/** 바탕 이름으로 쓸 만한가: 두 글자 이상이고 글자가 하나는 있어야 합니다(숫자뿐인 이름은 묶지 않습니다) */
function usableBase(base: string): boolean {
  return base.length >= 2 && /\p{L}/u.test(base)
}

/** 자료들에서 버전 묶음을 추정합니다. 돌려주는 순서: 묶음의 가장 나중 판이 새로운 것부터 */
export function guessChains<T extends ChainCandidate>(candidates: readonly T[]): ChainGuess<T>[] {
  const pools = new Map<string, { item: T; parsed: ParsedName }[]>()
  for (const item of candidates) {
    if (item.inRepo) continue
    const parsed = parseName(item.fileName)
    if (!usableBase(parsed.base)) continue
    const key = `${parsed.base}\u0000${extensionFamilyOf(item.extension)}`
    const pool = pools.get(key)
    if (pool === undefined) pools.set(key, [{ item, parsed }])
    else pool.push({ item, parsed })
  }

  const chains: ChainGuess<T>[] = []
  for (const [key, pool] of pools) {
    if (pool.length < 2) continue
    const marked = pool.filter((entry) => entry.parsed.marks.length > 0)
    if (marked.length === 0) continue
    const plain = pool.filter((entry) => entry.parsed.marks.length === 0)
    // 표지 없는 같은 이름이 여러 폴더에 있으면(README 등) 표지 붙은 것과 같은 폴더에 있는 것만 넣습니다.
    const markedFolders = new Set(marked.map((entry) => entry.item.folderKey))
    const keptPlain = plain.length <= 1 ? plain : plain.filter((entry) => markedFolders.has(entry.item.folderKey))
    const droppedPlain = plain.length - keptPlain.length
    const picked = [...marked, ...keptPlain]
    if (picked.length < 2) continue
    if (new Set(picked.map((entry) => entry.item.sha256)).size < 2) continue // 내용이 모두 같으면 '같은 내용 묶음'이지 판이 아닙니다

    picked.sort((a, b) => timeOf(a.item) - timeOf(b.item) || a.item.receivedAt - b.item.receivedAt || (a.item.id < b.item.id ? -1 : 1))
    const last = picked[picked.length - 1] as (typeof picked)[number]

    const folders = new Set(picked.map((entry) => entry.item.folderKey))
    const basis: string[] = [`표지(${[...new Set(picked.flatMap((entry) => entry.parsed.marks.map((mark) => mark.label)))].join(', ')})를 뗀 이름이 같습니다.`]
    basis.push(folders.size === 1 ? '모두 같은 폴더에 있습니다.' : `폴더 ${folders.size}곳에 흩어져 있습니다.`)

    const cautions: string[] = []
    let confidence: Confidence = folders.size === 1 ? 'high' : 'medium'

    // 이름의 판 번호 순서와 고친 날짜 순서가 맞는지
    const versions = picked.map((entry) => versionOf(entry.parsed.marks)).filter((numbers): numbers is number[] => numbers !== null)
    let versionOrderOk = true
    for (let at = 1; at < versions.length; at += 1) {
      if (compareNumbers(versions[at - 1] as number[], versions[at] as number[]) > 0) versionOrderOk = false
    }
    if (!versionOrderOk) {
      cautions.push('이름의 판 번호 순서와 파일을 고친 날짜 순서가 다릅니다.')
      confidence = 'low'
    }
    // '최종'이 붙은 것보다 나중에 고친 파일이 있는지
    const finals = picked.filter((entry) => entry.parsed.marks.some((mark) => mark.kind === 'final'))
    if (finals.length > 0 && !last.parsed.marks.some((mark) => mark.kind === 'final')) {
      cautions.push(`이름에 '최종'이 붙은 파일보다 나중에 고친 파일(${last.item.fileName})이 있습니다.`)
      if (confidence === 'high') confidence = 'medium'
    }
    const finalContents = new Set(finals.map((entry) => entry.item.sha256)).size
    if (finalContents > 1) cautions.push(`'최종'이 붙은 파일이 내용이 다른 것으로 ${finalContents}개 있습니다.`)
    if (picked.some((entry) => entry.item.mtimeMs === null)) {
      cautions.push('고친 날짜를 모르는 파일이 있어 받은 때로 순서를 정했습니다.')
      if (confidence === 'high') confidence = 'medium'
    }
    if (droppedPlain > 0) cautions.push(`다른 폴더에 표지 없는 같은 이름의 파일 ${droppedPlain}개가 더 있습니다(묶지 않았습니다).`)

    const members = picked.map((entry, index) => ({
      item: entry.item,
      marks: entry.parsed.marks,
      sameAsPrevious: index > 0 && (picked[index - 1] as (typeof picked)[number]).item.sha256 === entry.item.sha256,
      latestCandidate: entry === last,
    }))
    const shortest = picked.reduce((a, b) => (b.item.fileName.length < a.item.fileName.length ? b : a))
    chains.push({
      id: chainIdOf(key),
      title: plain[0] !== undefined ? stemOf(plain[0].item.fileName) : shortest.parsed.base,
      extension: extensionFamilyOf(last.item.extension),
      confidence,
      basis,
      cautions,
      members,
    })
  }
  chains.sort((a, b) => {
    const at = timeOf((a.members[a.members.length - 1] as ChainMemberGuess<T>).item)
    const bt = timeOf((b.members[b.members.length - 1] as ChainMemberGuess<T>).item)
    return bt - at || (a.id < b.id ? -1 : 1)
  })
  return chains
}
