/**
 * 디스크 정리 — 비워도 되는 것을 찾는 읽기 전용 부품들. 보여 주기만 합니다.
 *
 *   rules.ts     규칙(순수 함수): 절대 올리지 않는 것, 파일 규칙, 부품 · 빌드 폴더 규칙, 무시 규칙 읽기, 남길 벌, 까닭 문장
 *   measure.ts   크기 재기(저장소 하나 · 저장소 밖의 부품/빌드 폴더 하나)
 *   same.ts      똑같은 파일 찾기(크기 → 앞부분 → 전체)
 *   check.ts     남은 공간
 *   drives.ts    이 PC의 드라이브 목록(시험용 울타리 안에서는 가짜 드라이브)
 *   walk.ts      드라이브 하나를 통째로 훑기
 *
 * 장부에 쓰지 않습니다(쓰는 것은 apps/server/src/disk/service.ts 이고, 그것도 이 프로그램의 장부뿐입니다).
 * 원래 파일을 지우거나 옮기거나 이름을 바꾸거나 고치는 호출이 없습니다 — node:fs 에서 가져오는 이름을
 * scripts/rules.test.ts 가 허용 목록(lstat · readdir · opendir · createReadStream · realpath · statfs)으로 못 박습니다.
 * git 도, 꾸러미 도구도 부르지 않습니다.
 */
export * from './rules.ts'
export * from './measure.ts'
export * from './same.ts'
export * from './check.ts'
export * from './drives.ts'
export * from './walk.ts'
export * from './cleanup-check.ts'
export * from './purge.ts'
export * from './recycle.ts'
