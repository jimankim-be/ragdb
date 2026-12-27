// 대출 취소 처리 — 도서관 대출 관리 시스템(시험 자료)
import { lateFeeFor } from './late_fee_rule.ts'

export interface Loan {
  loanId: string
  memberId: string
  bookId: string
  dueDate: string
  returnedAt: string | null
}

/** 대출을 취소합니다. 이미 반납된 대출은 취소할 수 없습니다. */
export class LoanCancelService {
  cancel(loan: Loan, today: string): { cancelled: boolean; lateFee: number } {
    if (loan.returnedAt !== null) return { cancelled: false, lateFee: 0 }
    return { cancelled: true, lateFee: lateFeeFor(loan.dueDate, today) }
  }
}
