import { remoteKey } from '../lib/repo-copies'

/**
 * 걸음 2의 '이름 닿기' — 프로젝트 이름과 저장소 · 폴더의 이름을 낱말로 견준다. 서버를 부르지 않는 순수 함수다.
 * 여기서 닿은 것만 미리 체크하므로, 흔한 낱말 하나로 상관없는 것이 닿지 않게 하는 쪽을 고른다.
 */

/** 서버의 흔한 낱말 목록(classify/scatter.ts 의 SCATTER_COMMON)에, 프로젝트 이름에 흔한 한글 낱말을 더한 것 */
const COMMON = new Set(
  (
    'web api app apps server client admin test tests doc docs demo sample example temp tmp new old final backup copy project proj work dev prod stage staging main master release common util utils core base service services front frontend back backend mobile ios android db data file files report note notes memo ' +
    'homepage website site dashboard template templates tutorial tutorials portfolio scripts script tools tool toolkit platform gateway manager system library practice study hello world code samples examples starter boilerplate playground ' +
    'readme guide manual spec design meeting minutes plan review summary agenda todo changelog license notice image photo scan ' +
    '보고서 회의 회의록 문서 자료 정리 메모 최종 수정 초안 참고 공유 양식 서식 계획 계획서 결과 목록 안내 공지 일정 견적 견적서 제안 제안서 요약 검토 업무 작업 ' +
    '주간보고 월간보고 일일보고 요구사항 화면설계 설계서 기획서 명세서 매뉴얼 가이드 회의자료 일정표 발표자료 ' +
    '개편 개선 신규 구축 개발 운영 관리 시스템 서비스 프로젝트 화면 앱 웹 서버 이관 전환'
  ).split(' '),
)

const HANGUL = /^[가-힣]+$/

/** 기호 · 빈칸 · camelCase · 글자와 숫자 사이 · 한글과 영문 사이에서 자른 조각(소문자) */
export function partsOf(text: string): string[] {
  return text
    .normalize('NFC')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .replace(/([가-힣])([A-Za-z])/g, '$1 $2')
    .replace(/([A-Za-z])([가-힣])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
    .map((word) => word.toLowerCase())
}

/** 견주는 데 쓸 낱말. 흔한 낱말, 짧은 낱말(영문 3글자 · 한글 2글자보다 짧은 것), 숫자는 버린다 */
export function reachWords(name: string): string[] {
  const long = (word: string) => word.length >= (/[가-힣]/.test(word) ? 2 : 3)
  return [...new Set(partsOf(name))].filter((word) => long(word) && !/^\p{N}+$/u.test(word) && !COMMON.has(word))
}

/** 이름에 닿은 낱말. 조각과 같으면 닿고, 한글은 조각의 앞머리여도 닿는다('대출' → '대출관리') */
export function touchedWords(words: readonly string[], name: string): string[] {
  const parts = partsOf(name)
  return words.filter((word) => parts.some((part) => part === word || (HANGUL.test(word) && part.startsWith(word))))
}

/** 저장소 label 의 마지막 마디('work/loan-api' → 'loan-api'). 윗폴더 이름으로는 닿지 않는다 */
export function lastPart(label: string): string {
  return label.split(/[/\\]/).filter(Boolean).pop() ?? label
}

/** 원격 주소의 그룹(호스트와, 마지막 마디를 뺀 길). 원격이 없거나 이 PC 의 길이거나 그룹이 없으면 null */
export function remoteGroup(url: string | null): string | null {
  if (url === null || url.trim() === '' || /^(?:file:|[a-z]:[\\/]|[\\/.])/i.test(url.trim())) return null
  const parts = remoteKey(url).split('/')
  return parts.length < 3 ? null : parts.slice(0, -1).join('/')
}

export interface ReachSeed {
  words: string[]
  group: string | null
}

/** 처음 체크한 저장소에서 뽑은 단서. 프로젝트 이름과 저장소 이름의 말이 다를 때(대출 ↔ loan)를 메운다 */
export function seedOf(repo: { name: string; label?: string | null; remoteUrl: string | null }): ReachSeed {
  return { words: reachWords(lastPart(repo.label ?? repo.name)), group: remoteGroup(repo.remoteUrl) }
}

export interface Reach {
  words: string[]
  /** 같은 그룹이면 그룹의 이름(마지막 마디) */
  group: string | null
}

/** 닿았으면 까닭을, 아니면 null 을 준다 */
export function reachOf(words: readonly string[], seed: ReachSeed | null, target: { name: string; remoteUrl?: string | null }): Reach | null {
  const all = [...new Set([...words, ...(seed?.words ?? [])])]
  const hit = touchedWords(all, lastPart(target.name))
  const group = seed !== null && seed.group !== null && remoteGroup(target.remoteUrl ?? null) === seed.group ? (seed.group.split('/').pop() ?? null) : null
  return hit.length === 0 && group === null ? null : { words: hit, group }
}
