/** 여러 화면이 함께 쓰는 기준 수. 한 곳에서만 고친다 */

/** 받을 것이 이만큼이면 '많은 양' 경고를 보인다 */
export const BIG_RECEIVE_COUNT = 10_000
export const BIG_RECEIVE_BYTES = 1_000_000_000

/** 찾기 한 쪽의 줄 수 */
export const SEARCH_PAGE_SIZE = 20
/** 자료 목록 한 쪽의 줄 수 */
export const ITEMS_PAGE_SIZE = 50
/** 찾는 낱말의 최대 길이(서버의 q 한도) */
export const SEARCH_MAX_LENGTH = 200

/** 자료 상세에서 한꺼번에 그리는 줄 수. 넘으면 '더 보기'로 넓힌다 */
export const BODY_WINDOW_LINES = 2_000
export const BODY_WINDOW_HALF = 1_000

/** 상태 응답에서 jobs.active 가 0 인 답이 이만큼 이어지면 '멈춤'으로 본다 */
export const STALL_ANSWERS = 2

/** 서버에 다시 묻는 간격(밀리초). 시험에서는 줄여서 쓴다 */
export interface Polling {
  /** 움직이는 묶음이 있을 때: 직전 응답 시간의 3배를 이 둘 사이로 자른다 */
  statusMinMs: number
  statusMaxMs: number
  /** 움직이는 묶음이 없을 때(비었거나 멈춘 묶음뿐)와 멈춘 묶음의 조회 */
  idleMs: number
  /** 끝나지 않은 묶음의 조회(GET /api/batches/:batchId) */
  batchMs: number
}

export const DEFAULT_POLLING: Polling = {
  statusMinMs: 1_000,
  statusMaxMs: 5_000,
  idleMs: 10_000,
  batchMs: 5_000,
}
