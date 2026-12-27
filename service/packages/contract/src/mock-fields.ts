/**
 * 가짜 서버 전용 칸에 넣는 값 — 이 파일 한 곳에서만 채웁니다.
 *
 * 화면의 형식에는 예시 데이터(가짜 서버) 때문에 생긴 칸이 섞여 있습니다. 화면을 고칠 수 없는 동안에는
 * 실제 서버도 그 칸을 채워야 형식이 맞습니다. 화면이 칸을 없애면 이 파일과 부르는 곳만 지웁니다.
 */
import type { LlmText, SceneId } from './web-model.ts'

/** ItemListRow.represents — 실제 서버에서는 한 줄이 한 건입니다 */
export const MOCK_REPRESENTS = 1
/** ItemRow.featured — '본문까지 쓴 대표 자료' 구분은 예시 전용입니다 */
export const MOCK_FEATURED = false
/** ItemDetail.hasBody — 실제 자료에는 늘 원본이 있습니다 */
export const MOCK_HAS_BODY = true
/** ItemDetail.why — 대표로 고른 까닭은 예시 전용입니다 */
export const MOCK_WHY = null
/** HomeOverview.moment — 장면 설명은 예시 전용입니다(빈 값) */
export const MOCK_MOMENT = ''

/** Summary.scene, HomeOverview.scene — 자료가 0건이면 'empty', 아니면 'first-ingest' */
export function mockScene(itemCount: number): SceneId {
  return itemCount === 0 ? 'empty' : 'first-ingest'
}

/** Paged.available — 실제 서버에서는 total 과 같습니다 */
export function mockAvailable(total: number): number {
  return total
}

/** SourceView.listRows, CategoryView.listRows, DatasetView.listRows — 건수와 같습니다 */
export function mockListRows(count: number): number {
  return count
}

/** LlmText({ off, on? }) — 지금 값 하나를 off 에 넣습니다 */
export function mockLlmText(value: string): LlmText {
  return { off: value }
}
