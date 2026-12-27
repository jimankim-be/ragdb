/**
 * 여러 형식이 함께 쓰는 작은 형식.
 */

/** 날짜. 'YYYY-MM-DD' */
export type IsoDate = string
/** 날짜와 시각. 'YYYY-MM-DDTHH:mm:ss+09:00' (한국 시각으로 적는다) */
export type IsoDateTime = string
/** 연·월. 'YYYY-MM' */
export type YearMonth = string

/** 기간. 끝이 null 이면 "지금까지" */
export interface Period {
  from: YearMonth
  to: YearMonth | null
}

/**
 * 기능 등급(기능 배지와 같은 값).
 * none: 모델 없이 됨 · local: 내 컴퓨터의 모델(임베딩·문자 인식) · llm: 사용자가 연결한 LLM
 */
export type Capability = 'none' | 'local' | 'llm'

/**
 * LLM 스위치에 따라 달라지는 값.
 * off 는 반드시 있어야 한다(LLM 없이도 화면이 서야 하므로). on 이 없으면 off 를 그대로 쓴다.
 * 예: 카테고리 후보 이름 { off: '임대차·보증금', on: '사무실 임대' }
 */
export interface ByLlm<T> {
  off: T
  on?: T
}

/** 임베딩 스위치에 따라 달라지는 값. on 이 기본이다. off 가 없으면 on 을 그대로 쓴다. */
export interface ByEmbedding<T> {
  on: T
  off?: T
}

/** LLM 스위치에 따라 달라지는 글 */
export type LlmText = ByLlm<string>

export function pickByLlm<T>(value: ByLlm<T>, llm: 'off' | 'on'): T {
  return llm === 'on' && value.on !== undefined ? value.on : value.off
}

export function pickByEmbedding<T>(value: ByEmbedding<T>, embedding: 'off' | 'on'): T {
  return embedding === 'off' && value.off !== undefined ? value.off : value.on
}

/**
 * 목록 응답의 공통 모양.
 * "화면에 보일 전체 건수"와 "실제로 넘겨 볼 수 있는 건수"를 따로 준다.
 */
export interface Paged<T> {
  rows: T[]
  /** 화면에 보일 전체 건수. 예: 38,012 */
  total: number
  /** 실제로 넘겨 볼 수 있는 건수 */
  available: number
  page: number
  pageSize: number
}

/** 건수와 이름이 붙은 한 줄. 깔때기의 이유, 실패 사유, 면 필터 등에 쓴다 */
export interface CountLine<K extends string = string> {
  key: K
  label: string
  count: number
}
