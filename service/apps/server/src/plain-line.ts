/**
 * 사용자의 자료에서 온 이름을 한 줄짜리 글로 만듭니다(순수 함수).
 * 줄바꿈 · 제어 글자 · 글의 방향을 바꾸는 보이지 않는 글자를 빈칸으로 바꾸고, 정한 길이로 자릅니다.
 * 이름 속의 줄바꿈이 안내문이나 어긋남 머리에 새 줄을 만들지 못하게 하려는 것입니다.
 */
export function plainLine(text: string, max: number): string {
  const flat = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return [...flat].slice(0, max).join('').trim()
}
