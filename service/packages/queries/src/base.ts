/**
 * 조회의 바탕 — 모든 자료 조회가 여기서 시작합니다.
 *
 *   itemBase(db, scope)   store 의 visibleItems(scope) + 지금 판(item_revision r) + 그 판의 읽기 결과(derivation d)
 *
 * 자료 표를 직접 읽는 조회를 따로 쓰지 않습니다. 지금 판이 없는 자료(받기가 끝나기 전)는 빠집니다.
 *
 * 읽기 결과는 (작업 공간, 종류 text, 원본 해시)에 줄이 여럿일 수 있어(처리기·판·설정이 다르면 다른 줄) 한 줄을 고릅니다:
 * done → unrecoverable → failed → 그 밖의 순서, 같으면 최근에 고친 줄.
 *
 * 여기의 SQL 조각은 표준 SQL(CASE, LIKE, 정수 나눗셈)만 씁니다. 방언에 묶인 것은 없습니다.
 */
import type { IsoDate, ItemKind, QuarantineReason, RawKind, ReadStatus } from '@ragdb/contract'
import type { Clock, Scope } from '@ragdb/core'
import { toIsoDateKst, toIsoDateTimeKst } from '@ragdb/core'
import { bodyVisibleItems, visibleItems, type Database, type VisibleItemsQuery } from '@ragdb/store'
import { sql, type Kysely } from 'kysely'

export type Db = Kysely<Database>

export interface QueryContext {
  db: Db
  clock: Clock
}

/** visibleItems + 지금 판 + 읽기 결과 한 줄 */
export function itemBase(db: Db, scope: Scope) {
  return withReading(visibleItems(db, scope))
}

/** itemBase 와 같되 본문을 내보여도 되는 자료만(bodyVisibleItems) */
export function bodyItemBase(db: Db, scope: Scope) {
  return withReading(bodyVisibleItems(db, scope))
}

function withReading(items: VisibleItemsQuery) {
  return items
    .innerJoin('item_revision as r', 'r.id', 'i.current_revision_id')
    .leftJoin('derivation as d', (join) =>
      join.on('d.id', '=', (eb) =>
        eb
          .selectFrom('derivation as d2')
          .select('d2.id')
          .whereRef('d2.workspace_id', '=', 'i.workspace_id')
          .where('d2.kind', '=', 'text')
          .whereRef('d2.input_key', '=', 'r.sha256')
          .orderBy((ob) =>
            ob
              .case()
              .when('d2.status', '=', 'done')
              .then(0)
              .when('d2.status', '=', 'unrecoverable')
              .then(1)
              .when('d2.status', '=', 'failed')
              .then(2)
              .else(3)
              .end(),
          )
          .orderBy('d2.updated_at', 'desc')
          .orderBy('d2.id', 'desc')
          .limit(1),
      ),
    )
}

export type ItemBaseQuery = ReturnType<typeof itemBase>

/**
 * 읽어 내기 상태(화면의 ReadStatus).
 *   excluded  민감 자료 결정이 '정리 공간에서 뺌'
 *   read      읽어 낸 글이 있음('파일 정보만' 포함). 다시 만들 수 없게 된 줄도 글이 남아 있으면 read
 *   failed    읽기 실패
 *   pending   아직 읽지 않음
 */
export const readStatusSql = sql<ReadStatus>`case
  when ${sql.ref('i.sensitivity_decision')} = 'exclude' then 'excluded'
  when ${sql.ref('d.status')} = 'done' then 'read'
  when ${sql.ref('d.status')} = 'unrecoverable' and ${sql.ref('d.output_path')} is not null then 'read'
  when ${sql.ref('d.status')} = 'failed' then 'failed'
  else 'pending'
end`

/** 자료의 큰 갈래(화면의 RawKind) */
export const rawKindSql = sql<RawKind>`case
  when ${sql.ref('i.kind')} like 'mail/%' then 'mail'
  when ${sql.ref('i.kind')} like 'code/%' then 'code'
  else 'document'
end`

/** 격리 칸. 격리 사유가 비어 있어도 '비밀 의심' 표시가 있으면 secret 으로 보입니다 */
export const quarantineSql = sql<QuarantineReason | null>`coalesce(${sql.ref('i.quarantine_reason')}, case when ${sql.ref('i.secret_suspect')} = 1 then 'secret' end)`

const KST_OFFSET_MS = 9 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

/** 파일의 고친 시각을 한국 날짜의 날 번호로 바꾼 것(정렬용). 고친 시각이 없으면 null */
export const mtimeDaySql = sql<number | null>`cast((${sql.ref('r.mtime_ms')} + ${sql.lit(KST_OFFSET_MS)}) / ${sql.lit(DAY_MS)} as integer)`

export function rawKindOf(kind: ItemKind): RawKind {
  return kind.startsWith('mail/') ? 'mail' : kind.startsWith('code/') ? 'code' : 'document'
}

/** UTC 밀리초 → 한국 날짜. null 이면 null */
export function dateOf(ms: number | null): IsoDate | null {
  return ms === null ? null : toIsoDateKst(ms)
}

export function dateTimeOf(ms: number): string {
  return toIsoDateTimeKst(ms)
}

/** 장부에서 읽은 수를 number 로 맞춥니다. 규칙과 구현은 store 의 num.ts 한 곳에 있습니다 */
export { num } from '@ragdb/store'

/** LIKE 무늬에 넣을 글자의 특수 글자(%, _, !)를 '!' 로 막습니다 */
export function escapeLike(value: string): string {
  return value.replace(/[!%_]/g, (ch) => `!${ch}`)
}

/**
 * 찾는 말을 경로 열쇠와 같은 규칙으로 고릅니다(NFC, 구분자 `/`, 소문자).
 * 경로 열쇠(item.item_key)에 그대로 대어 보기 위해서입니다.
 */
export function needleOf(q: string): string {
  return q.trim().replace(/\\/g, '/').normalize('NFC').toLowerCase()
}

/** JSON 글자를 풉니다. 풀 수 없으면 fallback */
export function parseJson<T>(text: string | null, fallback: T): T {
  if (text === null || text === '') return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}
