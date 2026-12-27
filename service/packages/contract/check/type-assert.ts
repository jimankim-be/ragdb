/**
 * 형식 수준의 단언 도구 — 실행되는 코드가 없습니다.
 *
 *   Equal<A, B>               두 형식이 '같은 형식'인가(형식 검사기의 동일성 판정).
 *   MutuallyAssignable<A, B>  서로 넣어지는가(동일성보다 느슨함).
 *   Expect<true>              참이 아니면 형식 오류.
 *
 * Equal 이 잡는 것(type-selftest.ts 에서 확인): 접두어 글자값(`itm_${string}` ↔ string), 판별 합집합의 갈래 빠짐·칸 바뀜,
 * null ↔ 칸 없음(`a: T | null` ↔ `a?: T`), 선택 칸 ↔ 필수 칸, 남는 칸, any.
 * Equal 이 못 잡는 것: 주석에만 적힌 약속(0~100, 날짜 모양), `a?: T` ↔ `a?: T | undefined`(JSON 에서는 같음),
 * 실행 시점에 실제로 실려 나가는 남는 칸. 이쪽은 실행 시점 스키마 검사(validate.ts)가 맡습니다.
 */

/** 두 형식이 같은가. 조건부 형식의 동일성 판정을 빌립니다 */
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false

/** 서로 넣어지는가 */
export type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

/** 참이어야 합니다 */
export type Expect<T extends true> = T

/** 거짓이어야 합니다(단언 도구의 자체 확인에 씁니다) */
export type ExpectFalse<T extends false> = T

/**
 * 같은 이름의 형식 한 쌍을 견줍니다: 동일성과 서로 넣어짐을 둘 다 봅니다.
 * 동일성만 보면 교차 형식(`A & B`)을 펼쳐 적은 것과 다르다고 나오는 경우가 있어, 그런 형식은 `SameShape` 를 씁니다.
 */
export type Same<A, B> = Equal<A, B> extends true ? MutuallyAssignable<A, B> : false

/** 한 겹 펼친 뒤 견줍니다(교차 형식과 펼쳐 적은 객체 형식을 같은 것으로 봅니다) */
export type Flatten<T> = T extends object ? { [K in keyof T]: T[K] } : T
export type SameShape<A, B> = Same<Flatten<A>, Flatten<B>>
