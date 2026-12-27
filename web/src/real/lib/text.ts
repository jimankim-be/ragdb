import { formatBytes } from '@/lib/format'
import { CODE_ROLE_LABEL, DOCUMENT_FORMAT_LABEL } from '@/model/item'

/**
 * 서버가 준 시각을 이 PC의 시각으로 짧게 적는다. 예: "12월 25일 10:02". 올해가 아니면 해를 붙인다: "2025년 3월 4일 10:02".
 * (@/lib/format 의 formatDateTime 은 글자를 그대로 잘라 써서, 서버가 다른 시간대로 적어 보내면 틀린 시각이 된다.)
 * 읽지 못하는 값은 그대로 돌려준다.
 */
export function formatWhen(value: string | null | undefined, now: Date = new Date()): string {
  if (value === null || value === undefined || value === '') return ''
  const time = new Date(value)
  if (Number.isNaN(time.getTime())) return value
  const two = (n: number) => String(n).padStart(2, '0')
  const year = time.getFullYear() === now.getFullYear() ? '' : `${time.getFullYear()}년 `
  return `${year}${time.getMonth() + 1}월 ${time.getDate()}일 ${two(time.getHours())}:${two(time.getMinutes())}`
}

/** 이 PC 의 경로를 한 꼴로 보인다: 드라이브 글자로 시작하면 'D:\\work\\loan-api'. 견주거나 보내는 값에는 쓰지 않는다 */
export function placeText(place: string): string {
  return /^[A-Za-z]:\//.test(place) ? place.replace(/\//g, '\\') : place
}

/** 'document/docx' 같은 종류 값을 화면 말로 바꾼다. 모르는 값은 그대로 보인다 */
export function kindLabel(kind: string): string {
  const [group, detail] = kind.split('/')
  if (group === 'document' && detail !== undefined) {
    return (DOCUMENT_FORMAT_LABEL as Record<string, string>)[detail] ?? kind
  }
  if (group === 'code' && detail !== undefined) {
    const role = (CODE_ROLE_LABEL as Record<string, string>)[detail]
    return role === undefined ? kind : `코드 · ${role}`
  }
  if (kind === 'mail/thread' || kind === 'mail/message') return '메일'
  return kind
}

/** 수집 경로의 종류(화면 형식의 SourceKind 값) */
export function sourceKindLabel(kind: string): string {
  if (kind === 'folder') return '폴더'
  if (kind === 'code') return 'git 저장소'
  if (kind === 'drive') return '동기화 폴더'
  return kind
}

/** 보관 방식 */
export function storageLabel(storage: string): string {
  if (storage === 'copied') return '복사해서 보관'
  if (storage === 'referenced') return '위치만 기억'
  return storage
}

/** 용량. 0 은 '0B' 로 적는다(@/lib/format 의 formatBytes 는 0 을 단위 없이 '0' 으로 적는다) */
export function sizeText(bytes: number): string {
  return formatBytes(bytes) === '0' ? '0B' : formatBytes(bytes)
}
