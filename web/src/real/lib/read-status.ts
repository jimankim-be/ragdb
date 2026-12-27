import { READ_FAILURE_LABEL, type ItemListRow } from '@/model/item'

/**
 * 읽기는 끝났는데 글이 없는 자료인가(그림처럼 파일 정보만 남긴 것).
 * 서버는 그런 줄의 읽기 품질(readQuality)을 비워 보낸다 — 글을 읽어 낸 줄에는 품질이 늘 있다.
 */
export function isFileInfoOnly(row: ItemListRow): boolean {
  return row.readStatus === 'read' && row.readQuality === null
}

function readStatusBase(row: ItemListRow): string {
  if (row.readStatus === 'read') return isFileInfoOnly(row) ? '파일 정보만' : '읽음'
  if (row.readStatus === 'pending') return '아직 읽지 않음'
  if (row.readStatus === 'excluded') return '뺌'
  const reason = row.readFailure === null ? null : (READ_FAILURE_LABEL[row.readFailure] ?? row.readFailure)
  return reason === null ? '읽기 실패' : `읽기 실패 · ${reason}`
}

/** 목록·상세의 읽기 상태 글. 비밀 값 의심 자료에는 꼬리표를 붙인다(본문을 감추고 검색에서 뺀 자료) */
export function readStatusText(row: ItemListRow): string {
  const base = readStatusBase(row)
  return row.quarantine === 'secret' ? `${base} · 비밀 값 의심` : base
}
