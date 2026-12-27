/**
 * 카테고리 읽기(있을 때만).
 *
 * 이 파일은 카테고리 표가 있는지 살펴보고, 아는 모양이면 읽습니다:
 *   category(id, workspace_id, name, deleted_at)  +  item_category(workspace_id, item_id, category_id, status)   — 이주 0006-classify
 * 사람이 뗀 줄(status 'removed')과 지운 카테고리는 세지 않습니다. 확정한 줄(confidence 'confirmed')을 가정한 줄보다 먼저 씁니다.
 * 표가 없거나 모양이 다르면 null 을 돌려주고, 써 내기와 데이터세트는 카테고리 없이 돕니다.
 * 표의 모양이 바뀌면 이 파일 한 곳만 맞추면 됩니다.
 */
import type { Database } from '@ragdb/store'
import { sql, type Kysely } from 'kysely'

export interface CategoryInfo {
  id: string
  name: string
}

const CATEGORY_TABLE = 'category'
const LINK_TABLE = 'item_category'

export async function loadItemCategories(db: Kysely<Database>, workspaceId: string): Promise<Map<string, CategoryInfo[]> | null> {
  try {
    const tables = await db.introspection.getTables()
    const category = tables.find((table) => table.name === CATEGORY_TABLE)
    const link = tables.find((table) => table.name === LINK_TABLE)
    if (category === undefined || link === undefined) return null
    const has = (table: typeof category, column: string): boolean => table.columns.some((one) => one.name === column)
    if (!has(category, 'id') || !has(category, 'name') || !has(link, 'item_id') || !has(link, 'category_id') || !has(link, 'workspace_id')) return null
    const rows = await sql<{ item_id: string; category_id: string; name: string }>`
      select l.item_id as item_id, l.category_id as category_id, c.name as name
      from ${sql.table(LINK_TABLE)} as l
      inner join ${sql.table(CATEGORY_TABLE)} as c on c.id = l.category_id
      where l.workspace_id = ${workspaceId}
        ${has(link, 'status') ? sql`and l.status <> 'removed'` : sql``}
        ${has(category, 'deleted_at') ? sql`and c.deleted_at is null` : sql``}
      order by l.item_id, ${has(link, 'confidence') ? sql`case when l.confidence = 'confirmed' then 0 else 1 end,` : sql``} l.category_id
    `.execute(db)
    const map = new Map<string, CategoryInfo[]>()
    for (const row of rows.rows) {
      const list = map.get(row.item_id) ?? []
      list.push({ id: row.category_id, name: row.name })
      map.set(row.item_id, list)
    }
    return map
  } catch {
    return null
  }
}
