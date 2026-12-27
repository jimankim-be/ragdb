/**
 * 넣기 화면은 pages/survey/Places.tsx 로 옮겼다 — 첫 자리가 '이 PC에서 찾은 곳'이고,
 * 여기 있던 '위치를 글로 적는 칸'은 그 화면의 접힌 '경로를 직접 적기'(pages/survey/PathBox.tsx)가 됐다.
 * 이 이름으로 가져오던 곳을 위해 같은 화면을 다시 내보낸다.
 */
export { Places as AddPath } from './survey/Places'
