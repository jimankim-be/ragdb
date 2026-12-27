/**
 * 단언 도구의 자체 확인 — 화면 형식에 실제로 나오는 모양에서 `Same` 이 다름을 잡아내는지 형식 수준으로 적어 둡니다.
 * 이 파일이 형식 검사를 통과한다는 것이 곧 '아래의 다름을 전부 잡는다'는 뜻입니다
 * (잡지 못하면 ExpectFalse 가, 같다고 봐야 할 것을 다르다고 하면 Expect 가 형식 오류를 냅니다).
 *
 * 형식은 화면 형식의 사본에서 그대로 가져옵니다: 접두어 글자값(ItemId 등), 판별 합집합(RawItem), null 과 칸 없음.
 */
import type { CountLine, Paged } from '@/model/common.ts'
import type { BuildId, DatasetId, ItemId, PartyId, PersonId, SourceId } from '@/model/ids.ts'
import type { RawCode, RawDocument, RawItem, RawKind, RawMail } from '@/model/item.ts'
import type { Equal, Expect, ExpectFalse, MutuallyAssignable, Same, SameShape } from './type-assert.ts'

// ── 접두어 글자값(`itm_${string}`)
export type PrefixCases = [
  Expect<Same<ItemId, `itm_${string}`>>,
  ExpectFalse<Same<ItemId, string>>,
  ExpectFalse<Same<ItemId, SourceId>>,
  ExpectFalse<Same<{ id: ItemId }, { id: string }>>,
  ExpectFalse<Same<ItemId[], string[]>>,
  // 접두어 형식의 합집합과 그 일부
  ExpectFalse<Same<PartyId, PersonId>>,
  // 접두어 형식을 품은 글자값 형식(`${DatasetId}@v${number}`)
  Expect<Same<BuildId, `${DatasetId}@v${number}`>>,
  ExpectFalse<Same<BuildId, `${DatasetId}@v${string}`>>,
  // 열쇠가 접두어 형식인 Record
  ExpectFalse<Same<Record<ItemId, number>, Record<string, number>>>,
]

// ── 판별 합집합(kind 로 가르는 RawItem = RawMail | RawDocument | RawCode)
type RawItemWithoutCode = RawMail | RawDocument
type RawCodeChanged = Omit<RawCode, 'path'> & { path: string | null }
export type UnionCases = [
  Expect<Same<RawItem, RawMail | RawDocument | RawCode>>,
  // 갈래 하나가 빠짐
  ExpectFalse<Same<RawItem, RawItemWithoutCode>>,
  // 갈래 하나의 칸 형식이 바뀜
  ExpectFalse<Same<RawItem, RawMail | RawDocument | RawCodeChanged>>,
  // 판별 칸의 값 하나가 빠진 글자값 합집합
  ExpectFalse<Same<RawKind, Exclude<RawKind, 'code'>>>,
  ExpectFalse<Same<CountLine<RawKind>, CountLine>>,
  ExpectFalse<Same<Paged<RawItem>, Paged<RawMail>>>,
]

// ── null 과 칸 없음, 선택 칸과 필수 칸, 남는 칸
export type NullCases = [
  ExpectFalse<Same<{ job: string | null }, { job?: string }>>,
  ExpectFalse<Same<{ job: string | null }, { job: string }>>,
  ExpectFalse<Same<{ job: string | null }, { job: string | undefined }>>,
  ExpectFalse<Same<{ job?: string }, { job: string | undefined }>>,
  ExpectFalse<Same<{ job?: string }, { job: string }>>,
  ExpectFalse<Same<{ a: number }, { a: number; b: number }>>,
  ExpectFalse<Same<{ a: number }, { a: number; b?: number }>>,
  ExpectFalse<Same<{ rows: string[] }, { rows: readonly string[] }>>,
  // any 는 무엇과도 서로 넣어지지만 같은 형식은 아닙니다
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ExpectFalse<Same<{ a: any }, { a: number }>>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Expect<MutuallyAssignable<{ a: any }, { a: number }>>,
]

// ── 알고 쓰는 한계
export type KnownLimits = [
  // 선택 칸에 undefined 를 더 적은 것은 같은 형식으로 봅니다(JSON 에서는 둘 다 '칸 없음'이라 차이가 없습니다).
  Expect<Same<{ a?: number }, { a?: number | undefined }>>,
  // 교차 형식과 펼쳐 적은 객체 형식은 동일성 판정에서 다르다고 나옵니다 → 그런 자리는 SameShape 로 견줍니다.
  ExpectFalse<Equal<{ a: number } & { b: number }, { a: number; b: number }>>,
  Expect<SameShape<{ a: number } & { b: number }, { a: number; b: number }>>,
  // 주석으로만 적힌 약속(0~100, 날짜 모양)은 형식에 없으므로 견줄 수 없습니다. 둘 다 number·string 입니다.
  Expect<Same<{ percent: number }, { percent: number }>>,
]
