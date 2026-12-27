/**
 * 글이 몇 토큰쯤인지 넉넉히 어림합니다: ASCII 글자는 0.5, 그 밖의 글자(한글 등)는 1.5. 순수 함수입니다.
 */
export const costOf = (code: number): number => (code < 128 ? 0.5 : 1.5)

export function textCost(text: string): number {
  let cost = 0
  for (let at = 0; at < text.length; at += 1) cost += costOf(text.charCodeAt(at))
  return cost
}
