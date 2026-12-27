import { describe, expect, it } from 'vitest'
import { luhnOk, rrnChecksumOk, screenText, type ScreeningFinding } from './sensitive-rules.ts'

/** 검증 숫자가 맞는 가상의 주민등록번호 꼴을 만듭니다(앞 12자리를 주면 끝자리를 붙입니다) */
function fakeRrn(first12: string, hyphen = true): string {
  const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5]
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(first12[i]) * (weights[i] as number)
  const full = `${first12}${(11 - (sum % 11)) % 10}`
  return hyphen ? `${full.slice(0, 6)}-${full.slice(6)}` : full
}

const byRule = (findings: ScreeningFinding[], ruleId: string): ScreeningFinding | undefined => findings.find((finding) => finding.ruleId === ruleId)

describe('격리 검사 규칙', () => {
  it('주민등록번호 꼴은 하나만 있어도 걸리고, 줄 번호와 가린 값만 냅니다', () => {
    const rrn = fakeRrn('900101123456')
    expect(rrnChecksumOk(rrn.replace('-', ''))).toBe(true)
    const found = byRule(screenText(`회원 명부\n이름: 김가상\n주민번호: ${rrn}\n`), 'kr-rrn')
    expect(found).toMatchObject({ type: 'rrn', kind: 'sensitive', count: 1, distinct: 1, active: true, confidence: 'high' })
    expect(found?.samples).toEqual([{ line: 3, masked: '90****-*******' }])
    expect(JSON.stringify(found)).not.toContain(rrn)
  })

  it('줄표 없는 13자리 숫자는 검증 숫자가 맞을 때만 봅니다', () => {
    expect(byRule(screenText(`번호 ${fakeRrn('900101123456', false)}`), 'kr-rrn')?.active).toBe(true)
    const wrong = fakeRrn('900101123456', false).replace(/\d$/, (d) => String((Number(d) + 1) % 10))
    expect(byRule(screenText(`일련번호 ${wrong}`), 'kr-rrn')).toBeUndefined()
  })

  it('카드 번호 꼴은 검증(Luhn)을 통과한 것만 걸립니다', () => {
    expect(luhnOk('4111111111111111')).toBe(true)
    const found = byRule(screenText('결제 수단\n4111-1111-1111-1111\n'), 'card-number')
    expect(found).toMatchObject({ active: true, confidence: 'high', samples: [{ line: 2, masked: '4111-****-****-1111' }] })
    expect(byRule(screenText('4111-1111-1111-1112'), 'card-number')).toBeUndefined()
    // 이어 쓴 16자리는 같은 줄에 '카드'라는 말이 있을 때만
    expect(byRule(screenText('주문 4111111111111111'), 'card-number')).toBeUndefined()
    expect(byRule(screenText('카드 4111111111111111'), 'card-number')?.active).toBe(true)
  })

  it('휴대전화와 전자우편은 서로 다른 값이 5개 이상일 때만 격리 기준을 넘습니다', () => {
    const one = screenText('문의: 010-1234-5678 / help@library.example\n문의: 010-1234-5678')
    expect(byRule(one, 'kr-mobile-phone')).toMatchObject({ count: 2, distinct: 1, active: false, samples: [{ line: 1, masked: '010-****-5678' }] })
    expect(byRule(one, 'email-address')).toMatchObject({ distinct: 1, active: false, samples: [{ line: 1, masked: 'h***@library.example' }] })

    const list = [1, 2, 3, 4, 5].map((n) => `회원${n}, 010-2000-000${n}, member${n}@library.example`).join('\n')
    const many = screenText(list)
    expect(byRule(many, 'kr-mobile-phone')).toMatchObject({ distinct: 5, active: true })
    expect(byRule(many, 'email-address')).toMatchObject({ distinct: 5, active: true })
  })

  it('계좌번호 꼴은 같은 줄에 계좌라는 말이 있을 때만 세고, 3개부터 격리 기준을 넘습니다', () => {
    expect(byRule(screenText('전화 02-1234-5678, 날짜 2026-12-25'), 'kr-bank-account')).toBeUndefined()
    const text = ['계좌 110-234-567890', '입금 계좌: 220-345-678901', '예금주 김가상 330-456-789012'].join('\n')
    expect(byRule(text === '' ? [] : screenText(text), 'kr-bank-account')).toMatchObject({ distinct: 3, active: true, samples: [{ line: 1, masked: '***-***-***890' }, { line: 2 }, { line: 3 }] })
  })

  it('비밀 값 규칙도 같은 형식으로 나옵니다(접두어 네 글자와 길이만)', () => {
    const key = `AKIA${'EXAMPLE'.padEnd(16, 'X')}`
    const found = byRule(screenText(`설정\n\naws_key = ${key}\n`), 'aws-access-key-id')
    expect(found).toMatchObject({ kind: 'secret', type: 'api-key', active: true, samples: [{ line: 3, masked: 'AKIA…(20자)' }] })
  })

  it('걸린 것이 없으면 빈 배열입니다', () => {
    expect(screenText('대출 기간은 14일이며 연체료는 하루 100원입니다.\n')).toEqual([])
  })
})
