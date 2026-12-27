/**
 * '비밀 의심' 판정 규칙 — 받을 때 내용의 확실한 모양만 봅니다.
 *
 * 규칙을 이 파일 한 곳에 모아 둡니다. 나중에 전용 도구로 바꿔 끼울 때 이 파일만 바꿉니다.
 * 판정 결과는 자료 판(item_revision.secret_findings_json)에, 표시는 자료(item.secret_suspect)에 적습니다.
 * '비밀 의심' 자료는 원본은 보관하되 낱말 색인에 넣지 않고 검색 결과에 본문 발췌를 내지 않습니다.
 *
 * 값 이름(type)은 화면의 SensitiveType 가운데 비밀 값 셋(password · api-key · token)을 씁니다.
 * 찾은 값 자체는 어디에도 적지 않습니다(규칙 이름과 건수만).
 */
import type { SensitiveType } from '@ragdb/contract'

export interface SecretRule {
  /** 규칙 이름(영문 소문자·줄표) */
  id: string
  /** 사람이 읽는 이름 */
  label: string
  type: Extract<SensitiveType, 'password' | 'api-key' | 'token'>
  pattern: RegExp
}

export const SECRET_RULES_VERSION = '1'

export const SECRET_RULES: readonly SecretRule[] = [
  {
    id: 'pem-private-key',
    label: 'PEM 개인 키 머리글',
    type: 'api-key',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g,
  },
  { id: 'aws-access-key-id', label: 'AWS 접근 키 ID', type: 'api-key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'github-token', label: 'GitHub 토큰', type: 'token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g },
  { id: 'github-fine-grained-token', label: 'GitHub 세분화 토큰', type: 'token', pattern: /\bgithub_pat_[A-Za-z0-9_]{60,}\b/g },
  { id: 'gitlab-token', label: 'GitLab 토큰', type: 'token', pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'slack-token', label: 'Slack 토큰', type: 'token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { id: 'anthropic-api-key', label: 'Anthropic API 키', type: 'api-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'openai-api-key', label: 'OpenAI API 키', type: 'api-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/g },
  { id: 'google-api-key', label: 'Google API 키', type: 'api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
]

export interface SecretFinding {
  ruleId: string
  type: SecretRule['type']
  count: number
}

/** 이 크기까지만 봅니다(바이트). 넘는 부분은 보지 않습니다 */
export const SECRET_SCAN_LIMIT_BYTES = 4 * 1024 * 1024

/**
 * 글에서 비밀 값의 확실한 모양을 찾습니다. 찾은 규칙과 건수만 돌려줍니다.
 * 이진 파일은 latin1 로 풀어 넘겨도 됩니다(규칙이 모두 ASCII 모양입니다).
 */
export function findSecrets(text: string, rules: readonly SecretRule[] = SECRET_RULES): SecretFinding[] {
  const findings: SecretFinding[] = []
  for (const rule of rules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`)
    let count = 0
    while (pattern.exec(text) !== null) count += 1
    if (count > 0) findings.push({ ruleId: rule.id, type: rule.type, count })
  }
  return findings
}

/** 바이트에서 찾습니다(앞의 SECRET_SCAN_LIMIT_BYTES 만) */
export function findSecretsInBytes(bytes: Uint8Array, rules: readonly SecretRule[] = SECRET_RULES): SecretFinding[] {
  const head = bytes.length > SECRET_SCAN_LIMIT_BYTES ? bytes.subarray(0, SECRET_SCAN_LIMIT_BYTES) : bytes
  return findSecrets(Buffer.from(head.buffer, head.byteOffset, head.byteLength).toString('latin1'), rules)
}
