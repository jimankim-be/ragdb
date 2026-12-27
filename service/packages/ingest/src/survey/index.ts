/**
 * 살펴보기 — 받기 전에 폴더를 읽기만 하며 훑어 무더기로 나누는 부품들.
 *
 *   places.ts    이 PC의 알려진 곳(다운로드 · 바탕 화면 · 문서) 찾기, 맨 위 층 개수
 *   browse.ts    화면 안의 폴더 탐색기(폴더 이름만), 살펴볼 경로의 검사
 *   walk.ts      폴더 걷기(이름·크기·고친 날만. 의존성·빌드 폴더와 안에 든 저장소는 내려가지 않음)
 *   bundles.ts   무더기 나누기 규칙(순수 함수)
 *   dup.ts       겹침 확인(크기가 같은 후보만 해시)
 *
 * 장부에 쓰지 않습니다(쓰는 것은 apps/server/src/survey/service.ts). 원본을 옮기거나 고치거나 지우지 않습니다.
 */
export * from './places.ts'
export * from './browse.ts'
export * from './walk.ts'
export * from './bundles.ts'
export * from './dup.ts'
