/**
 * 격리 검사 규칙 — 비밀 값(secret-rules.ts 의 규칙 그대로)과 민감정보(주민등록번호 꼴, 카드 번호 꼴, 휴대전화, 전자우편, 계좌번호 꼴).
 *
 * 읽어 낸 글 전체에 대어 "무엇이 몇 번째 줄에서 걸렸는지"를 냅니다. 찾은 값 자체는 내보내지 않고 가린 꼴만 냅니다.
 * 모델을 쓰지 않는 규칙 검사입니다. 규칙마다 '확신 정도'를 적어 두어, 나중에 LLM 이 후보를 다시 보는 걸음을 얹을 수 있습니다.
 *
 * 격리하는 기준(threshold)
 *   - 비밀 값, 주민등록번호 꼴, 카드 번호 꼴: 하나만 있어도 격리합니다.
 *   - 휴대전화·전자우편: 서로 다른 값이 5개 이상일 때만 격리합니다. 문서 끝의 문의처 한 줄 때문에 자료가 검색에서 빠지면
 *     쓸 수 없는 도구가 되기 때문입니다. 여러 사람의 연락처가 모인 자료(명부)를 잡는 것이 목적입니다.
 *   - 계좌번호 꼴: 같은 줄에 '계좌' 같은 낱말이 있고, 서로 다른 값이 3개 이상일 때.
 *   기준에 못 미친 것도 '후보'(active: false)로 돌려줍니다 — 장부에 남기되 격리하지 않습니다.
 */
import type { SensitiveType } from '@ragdb/contract'
import { SECRET_RULES, SECRET_RULES_VERSION } from './secret-rules.ts'

export type ScreeningKind = 'secret' | 'sensitive'
export type ScreeningConfidence = 'high' | 'medium' | 'low'

export interface ScreeningRule {
  /** 규칙 이름(영문 소문자·줄표) */
  id: string
  /** 사람이 읽는 이름 */
  label: string
  type: SensitiveType
  kind: ScreeningKind
  /** 서로 다른 값이 이만큼 있어야 격리합니다 */
  minDistinct: number
  pattern: RegExp
  /** 모양이 맞은 것 가운데 진짜로 볼 것만 남깁니다. 돌려주는 값이 확신 정도, null 이면 버립니다 */
  judge(match: RegExpExecArray, line: string): ScreeningConfidence | null
  /** 값을 가린 꼴 */
  mask(value: string): string
  /** 같은 값인지 볼 때 쓰는 꼴(구분 글자를 뺀 것). 어디에도 적지 않습니다 */
  normalize(value: string): string
}

export interface ScreeningSample {
  /** 읽어 낸 글의 줄 번호(1부터) */
  line: number
  /** 가린 값 */
  masked: string
}

export interface ScreeningFinding {
  ruleId: string
  type: SensitiveType
  kind: ScreeningKind
  /** 걸린 자리 수 */
  count: number
  /** 서로 다른 값의 수 */
  distinct: number
  /** 격리 기준을 넘었는가. false 면 후보로만 남깁니다 */
  active: boolean
  confidence: ScreeningConfidence
  /** 걸린 자리의 본보기(서로 다른 값마다 처음 나온 자리, SCREENING_SAMPLE_LIMIT 개까지) */
  samples: ScreeningSample[]
}

export const SCREENING_SAMPLE_LIMIT = 10

const digitsOf = (value: string): string => value.replace(/\D/g, '')

/** 숫자만 남기고 뒤 keep 자리 말고는 * 로 바꿉니다(구분 글자는 그대로) */
function maskDigits(value: string, keepHead: number, keepTail: number): string {
  const total = digitsOf(value).length
  let seen = 0
  return value.replace(/\d/g, (digit) => {
    seen += 1
    return seen <= keepHead || seen > total - keepTail ? digit : '*'
  })
}

/** 주민등록번호 검증 숫자(2020년 10월부터 발급된 번호는 뒷자리가 임의라 맞지 않을 수 있습니다) */
export function rrnChecksumOk(digits: string): boolean {
  if (!/^\d{13}$/.test(digits)) return false
  const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5]
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += Number(digits[i]) * (weights[i] as number)
  return (11 - (sum % 11)) % 10 === Number(digits[12])
}

/** 카드 번호 검증(Luhn) */
export function luhnOk(digits: string): boolean {
  if (!/^\d{12,19}$/.test(digits)) return false
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i])
    if (double) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    double = !double
  }
  return sum % 10 === 0
}

const secretRules: ScreeningRule[] = SECRET_RULES.map((rule) => ({
  id: rule.id,
  label: rule.label,
  type: rule.type,
  kind: 'secret' as const,
  minDistinct: 1,
  pattern: rule.pattern,
  judge: () => 'high' as const,
  // 비밀 값은 널리 알려진 접두어 네 글자와 길이만 보입니다.
  mask: (value: string) => (value.startsWith('-----') ? '-----BEGIN … PRIVATE KEY-----' : `${value.slice(0, 4)}…(${value.length}자)`),
  normalize: (value: string) => value,
}))

const sensitiveRules: ScreeningRule[] = [
  {
    id: 'kr-rrn',
    label: '주민등록번호 꼴',
    type: 'rrn',
    kind: 'sensitive',
    minDistinct: 1,
    // 생년월일 6자리 + (줄표) + 성별 자리(1~8: 외국인등록번호 포함) + 6자리
    pattern: /(?<![\d-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(-?)[1-8]\d{6}(?![\d-])/g,
    judge: (match) => {
      const ok = rrnChecksumOk(digitsOf(match[0]))
      // 줄표 없이 이어 쓴 13자리 숫자는 검증 숫자가 맞을 때만 봅니다(일련번호 같은 것과 구별이 안 됩니다).
      if (match[1] === '') return ok ? 'medium' : null
      return ok ? 'high' : 'medium'
    },
    mask: (value) => maskDigits(value, 2, 0),
    normalize: digitsOf,
  },
  {
    id: 'card-number',
    label: '카드 번호 꼴',
    type: 'card',
    kind: 'sensitive',
    minDistinct: 1,
    // 4-4-4-4 또는 4-6-5(구분은 줄표나 빈칸 하나, 또는 없음)
    pattern: /(?<![\d-])(?:\d{4}([- ]?)\d{4}\1\d{4}\1\d{4}|\d{4}([- ]?)\d{6}\2\d{5})(?![\d-])/g,
    judge: (match, line) => {
      const digits = digitsOf(match[0])
      if (!/^[3-69]/.test(digits) || !luhnOk(digits)) return null
      const separated = (match[1] ?? match[2] ?? '') !== ''
      if (separated) return 'high'
      // 이어 쓴 숫자는 열에 하나꼴로 우연히 검증을 통과합니다. 같은 줄에 '카드'라는 말이 있을 때만 봅니다.
      return /카드|card/i.test(line) ? 'medium' : null
    },
    mask: (value) => maskDigits(value, 4, 4),
    normalize: digitsOf,
  },
  {
    id: 'kr-mobile-phone',
    label: '휴대전화 번호',
    type: 'phone',
    kind: 'sensitive',
    minDistinct: 5,
    pattern: /(?<![\d-])(?:\+82[-. ]?1[016789]|01[016789])[-. ]?\d{3,4}[-. ]?\d{4}(?![\d-])/g,
    judge: () => 'medium',
    mask: (value) => maskDigits(value, value.startsWith('+') ? 4 : 3, 4),
    normalize: (value) => digitsOf(value).replace(/^82/, '0'),
  },
  {
    id: 'email-address',
    label: '전자우편 주소',
    type: 'email',
    kind: 'sensitive',
    minDistinct: 5,
    pattern: /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})+/g,
    judge: () => 'medium',
    mask: (value) => {
      const at = value.indexOf('@')
      return `${value.slice(0, 1)}***${value.slice(at)}`
    },
    normalize: (value) => value.toLowerCase(),
  },
  {
    id: 'kr-bank-account',
    label: '계좌번호 꼴',
    type: 'account',
    kind: 'sensitive',
    minDistinct: 3,
    pattern: /(?<![\d-])\d{2,6}-\d{2,6}-\d{2,8}(?:-\d{1,3})?(?![\d-])/g,
    judge: (match, line) => {
      const digits = digitsOf(match[0]).length
      if (digits < 10 || digits > 14) return null
      return /계좌|입금|예금주|account/i.test(line) ? 'medium' : null
    },
    mask: (value) => maskDigits(value, 0, 3),
    normalize: digitsOf,
  },
]

export const SCREENING_RULES: readonly ScreeningRule[] = [...secretRules, ...sensitiveRules]

/** 규칙이 바뀌면 올립니다. 이미 검사한 내용을 다시 검사할지 정하는 데 씁니다 */
export const SCREENING_RULES_VERSION = `s${SECRET_RULES_VERSION}.p1`

export function screeningRuleOf(ruleId: string): ScreeningRule | undefined {
  return SCREENING_RULES.find((rule) => rule.id === ruleId)
}

/** 화면에 보일 규칙 정보(모르는 규칙 이름이면 이름을 그대로 씁니다 — 나중에 지운 규칙의 옛 기록) */
export function screeningRuleInfo(ruleId: string): { ruleId: string; label: string; type: SensitiveType | null; kind: ScreeningKind } {
  const rule = screeningRuleOf(ruleId)
  return rule === undefined ? { ruleId, label: ruleId, type: null, kind: 'sensitive' } : { ruleId, label: rule.label, type: rule.type, kind: rule.kind }
}

const CONFIDENCE_RANK: Record<ScreeningConfidence, number> = { low: 0, medium: 1, high: 2 }

/** 글 전체에 규칙을 댑니다. 걸린 규칙마다 한 줄 */
export function screenText(text: string, rules: readonly ScreeningRule[] = SCREENING_RULES): ScreeningFinding[] {
  // 줄 시작 위치(걸린 자리의 줄 번호와 그 줄의 글을 얻는 데 씁니다)
  const lineStarts: number[] = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1)
  const lineIndexOf = (offset: number): number => {
    let low = 0
    let high = lineStarts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if ((lineStarts[mid] as number) <= offset) low = mid
      else high = mid - 1
    }
    return low
  }
  const lineTextOf = (index: number): string => {
    const start = lineStarts[index] as number
    const end = index + 1 < lineStarts.length ? (lineStarts[index + 1] as number) - 1 : text.length
    // 아주 긴 줄(줄바꿈 없는 자료)은 걸린 자리 둘레만 볼 수 없으므로 앞 2,000자만 봅니다.
    return text.slice(start, Math.min(end, start + 2000))
  }

  const findings: ScreeningFinding[] = []
  for (const rule of rules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`)
    const seen = new Set<string>()
    const samples: ScreeningSample[] = []
    let count = 0
    let best: ScreeningConfidence = 'low'
    for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
      if (match[0] === '') {
        pattern.lastIndex += 1
        continue
      }
      const lineIndex = lineIndexOf(match.index)
      const confidence = rule.judge(match, lineTextOf(lineIndex))
      if (confidence === null) continue
      count += 1
      if (CONFIDENCE_RANK[confidence] > CONFIDENCE_RANK[best]) best = confidence
      const key = rule.normalize(match[0])
      if (seen.has(key)) continue
      seen.add(key)
      if (samples.length < SCREENING_SAMPLE_LIMIT) samples.push({ line: lineIndex + 1, masked: rule.mask(match[0]) })
    }
    if (count > 0) {
      findings.push({ ruleId: rule.id, type: rule.type, kind: rule.kind, count, distinct: seen.size, active: seen.size >= rule.minDistinct, confidence: best, samples })
    }
  }
  return findings
}
