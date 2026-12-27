// 연체료 규칙: 반납 예정일을 넘긴 날마다 100원, 상한 10000원
export const LATE_FEE_PER_DAY = 100
export const LATE_FEE_CAP = 10000

export function lateFeeFor(dueDate: string, today: string): number {
  const late_fee_rule = Math.floor((Date.parse(today) - Date.parse(dueDate)) / 86400000)
  if (late_fee_rule <= 0) return 0
  return Math.min(late_fee_rule * LATE_FEE_PER_DAY, LATE_FEE_CAP)
}
