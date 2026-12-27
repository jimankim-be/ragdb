/**
 * 영수증 — batch_entry 를 센 값에서 화면의 BatchReceipt(숫자 여섯 개)를 만드는 한 곳.
 *
 * 장부의 칸: 훑음 = 받음 + 이미 있음 + 제외 + 받지 않음
 * 화면의 칸(web/src/model/source.ts 의 BatchReceipt):
 *   scanned      훑은 줄 수
 *   notReceived  처음부터 받지 않은 것  = 장부의 제외 + 받지 않음 (보관소에 들어오지 않은 것 전부)
 *   received     보관소에 들어옴        = scanned − notReceived = 장부의 받음 + 이미 있음
 *   alreadyHad   받은 것 가운데 이미 있던 것 = 장부의 이미 있음
 *   excluded     받았지만 정리에서 뺀 것 = 늘 0 (정리 규칙이 아직 없음)
 *   readFailed   읽기 실패              = derivation(종류 text, 상태 failed)을 센 값
 */
import { entryReasonLabel } from '../ingest-terms.ts'
import type { BatchReceipt, CountLine, ReadFailureReason } from '../web-model.ts'
import { READ_FAILURE_LABEL } from '../../web-snapshot/model/item.ts'

/** 묶음 하나의 batch_entry 를 센 값 */
export interface EntryCounts {
  /** 훑은 줄 수(대기 포함) */
  scanned: number
  received: number
  alreadyHad: number
  excluded: number
  notReceived: number
  /** 아직 판정하지 않은 줄. 묶음이 끝나면 0 */
  pending: number
  /** 제외 사유별 건수(열쇠는 ExcludeReason) */
  excludedByReason: Record<string, number>
  /** 받지 않음 사유별 건수(열쇠는 NotReceivedReason) */
  notReceivedByReason: Record<string, number>
}

/** 읽기 실패를 이유별로 센 값. 아직 읽기 전이면 빈 객체 */
export type ReadFailureCounts = Partial<Record<ReadFailureReason, number>>

function linesOf(counts: Record<string, number>): CountLine[] {
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, count]) => ({ key, label: entryReasonLabel(key), count }))
}

/** 영수증 등식이 맞는지 봅니다 */
export function entryCountsBalanced(counts: EntryCounts): boolean {
  return counts.scanned === counts.received + counts.alreadyHad + counts.excluded + counts.notReceived + counts.pending
}

/** 장부에서 센 값 → 화면의 영수증 */
export function toBatchReceipt(counts: EntryCounts, readFailures: ReadFailureCounts = {}): BatchReceipt {
  const readFailedLines = (Object.entries(readFailures) as Array<[ReadFailureReason, number]>)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, count]) => ({ key, label: READ_FAILURE_LABEL[key], count }))
  return {
    scanned: counts.scanned,
    notReceived: counts.excluded + counts.notReceived,
    notReceivedLines: [...linesOf(counts.excludedByReason), ...linesOf(counts.notReceivedByReason)],
    received: counts.received + counts.alreadyHad,
    alreadyHad: counts.alreadyHad,
    excluded: 0,
    excludedLines: [],
    readFailed: readFailedLines.reduce((sum, line) => sum + line.count, 0),
    readFailedLines,
  }
}
