/**
 * 문서의 절 ↔ 코드의 이음에서 함께 쓰는 형식. 규칙은 rules.ts 에 있습니다.
 * 이음도 방향도 장부에 적지 않고 읽을 때 셈합니다. 화면과 HTTP 응답에는 싣지 않으므로 contract 에 두지 않습니다.
 *
 *   links.ts      linksOfDoc(문서의 절 → 코드) · sectionsOfCode(코드 → 문서의 절)
 *   direction.ts  addNotes(절은 그대로인데 코드가 뒤에 바뀜 · 새로 적힌 주소를 찾지 못함)
 *   notice.ts     sectionsNotice(내 Claude 가 읽는 글)
 */
import type { ItemId } from '@ragdb/contract'
import type { Clock, Extractor } from '@ragdb/core'
import type { Store } from '@ragdb/store'

/** 세 파일이 함께 받는 부품. 읽기만 합니다 */
export interface SectionDeps {
  store: Pick<Store, 'db'>
  extractor: Pick<Extractor, 'readText'>
  clock: Clock
}

export type LinkWhy = 'path' | 'file-name' | 'api' | 'name-in-file' | 'path-end' | 'name-only' | 'many' | 'other-repo'
/** 확실한 까닭. 나머지는 아마입니다 */
export const SURE_WHY: ReadonlySet<LinkWhy> = new Set(['path', 'file-name', 'api', 'name-in-file'])

/** 줄은 1부터이고 from 과 to 를 모두 포함합니다 */
export interface Section {
  /** 첫 제목 앞의 글이거나 제목이 없는 글이면 null */
  title: string | null
  /** 윗 제목부터 이 제목까지의 길 */
  trail: string
  /** 제목의 깊이(1~6). title 이 null 이면 0 */
  level: number
  from: number
  to: number
  /** 절의 글이 같은지 견주는 표지 */
  bodyKey: string
}

export interface CodePlace {
  itemId: ItemId
  /** 저장소 밖의 파일이면 null */
  repoLabel: string | null
  /** item.display_path 그대로 */
  path: string
  /** 모르거나 여럿이면 null */
  line: number | null
  /** 원격이 같은 더 새 벌이 프로젝트에 있음 */
  olderCopy: boolean
}

export interface SectionLink {
  kind: 'file' | 'function' | 'class' | 'api'
  /** 문서에 적힌 그대로. 글로 내보낼 때 plainLine 을 거칩니다 */
  name: string
  nameKey: string
  /** 문서에서 이 이름이 적힌 줄 */
  line: number
  why: LinkWhy
  /** 확실이면 하나, many 면 2~5 */
  at: CodePlace[]
  /** 정의가 하나로 정해져 방향을 볼 수 있음 */
  traceable: boolean
}

export type SectionNote =
  /** 절은 그대로인데 since 에 받은 코드부터 정의가 다름. itemId 는 그 코드 */
  | { kind: 'code-later'; name: string; line: number; itemId: ItemId; since: number }
  /** 새로 적힌 API 주소를 받은 코드에서 찾지 못함 */
  | { kind: 'not-found'; name: string; line: number }

export interface LinkedSection extends Section {
  links: SectionLink[]
  notes: SectionNote[]
  /** 시간이 모자라 이 절의 이음을 다 보지 못함 */
  skipped?: true
}

/** 읽는 문서의 지금 판 */
export interface DocRef {
  itemId: ItemId
  revisionId: string
  /** item.display_path 그대로 */
  path: string
  extension: string
  sourceId: string
  repoId: string | null
  /** 읽어 낸 글 전체(readText 가 준 그대로) */
  text: string
}

export interface DocLinks {
  sections: LinkedSection[]
  /** 아직 받거나 읽거나 이름을 뽑지 않은 코드가 있거나, 이 문서를 아직 견주지 않음 */
  pending: boolean
  /** 시간이 모자라 절을 다 잇지 못함 */
  short: boolean
  /** 시간이 모자라 방향을 다 못 봄 */
  cut: boolean
}

/** 자료의 한 판. 새것이 뒤. no · at 은 판이 처음 생긴 묶음의 번호와 시작입니다. 다시 받으면 덮이는 seen_at 은 싣지 않습니다 */
export interface RevisionRef {
  sha256: string
  no: number
  at: number
  sourceId: string
}
