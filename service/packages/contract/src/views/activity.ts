/** GET /api/activity — 원본: web/src/api/activity.ts */
import type { Activity, ActivityTab } from '../web-model.ts'

export interface ActivityQuery {
  /** all(전체) · ingest(수집) · llm(LLM 전송) · outbound(밖으로 나간 것). 기본 all */
  tab?: ActivityTab
  /** 앞에서부터 몇 줄만 받을지. 주지 않으면 전부 */
  limit?: number
}

export interface ActivityList {
  tab: ActivityTab
  rows: Activity[]
  /** 이 탭의 전체 줄 수(limit 과 무관) */
  total: number
  /** 탭마다의 줄 수 */
  counts: Record<ActivityTab, number>
}
