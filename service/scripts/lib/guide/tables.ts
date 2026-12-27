/**
 * guide/design/tables.md — 장부(workspace.db)와 낱말 색인(search.db)의 표와 칸.
 *
 * 지금의 꼴은 migrate() 를 끝까지 돌린 임시 장부에서 읽고, 어느 이주가 무엇을 만들었는지는
 * 다른 임시 장부에 이주를 하나씩 돌리며 앞뒤를 견줘 얻습니다. 뜻은 표 형식 파일의 주석에서 옮깁니다.
 */
import { join } from 'node:path'
import { MIGRATIONS, migrate, openDatabase, type Database, type SqliteHandle } from '@ragdb/store'
import { sql, type Kysely } from 'kysely'
import { openSearchDb } from '../../../packages/search/src/search-db.ts'
import { tableTypes } from './code.ts'
import { byText, GENERATED_NOTE, head, readText, row } from './repo.ts'
import { inTempHome } from './temp-home.ts'

export interface Column {
  name: string
  type: string
  notNull: boolean
  key: boolean
  /** 가리키는 곳('item.id') */
  references: string | null
}

export interface Table {
  name: string
  columns: Column[]
  /** 유일 색인의 칸들 */
  uniques: string[][]
}

export interface Ledger {
  tables: Table[]
  search: Table[]
  /** 표 → 만든 이주와, 뒤에 칸을 더한 이주 */
  born: Map<string, { by: string; added: Array<{ by: string; columns: string[] }> }>
}

async function readTables(handle: { db: Kysely<never> }): Promise<Table[]> {
  const rows = async <T>(text: string): Promise<T[]> => (await sql.raw<T>(text).execute(handle.db)).rows
  const names = (await rows<{ name: string }>("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'")).map((one) => one.name)
  // 가상 표(FTS5)가 만드는 속 표(search_fts_data 등)는 뺍니다.
  const virtual = (await rows<{ name: string }>("select name from sqlite_master where type = 'table' and sql like 'create virtual table%'")).map((one) => one.name)
  const out: Table[] = []
  for (const name of names.filter((one) => !virtual.some((parent) => one.startsWith(`${parent}_`))).sort(byText)) {
    const refs = await rows<{ from: string; table: string; to: string }>(`pragma foreign_key_list('${name}')`)
    const columns = await rows<{ name: string; type: string; notnull: number; pk: number }>(`pragma table_info('${name}')`)
    const uniques: string[][] = []
    for (const index of await rows<{ name: string; unique: number; origin: string }>(`pragma index_list('${name}')`)) {
      if (index.unique !== 1 || index.origin === 'pk') continue
      uniques.push((await rows<{ name: string | null }>(`pragma index_info('${index.name}')`)).map((one) => one.name ?? '(식)'))
    }
    out.push({
      name,
      columns: columns.map((one) => {
        const ref = refs.find((each) => each.from === one.name)
        return { name: one.name, type: one.type.toLowerCase(), notNull: one.notnull === 1, key: one.pk > 0, references: ref === undefined ? null : `${ref.table}.${ref.to}` }
      }),
      uniques: uniques.sort((a, b) => byText(a.join(), b.join())),
    })
  }
  return out
}

const plain = (handle: SqliteHandle<Database>): { db: Kysely<never> } => handle as unknown as { db: Kysely<never> }

export async function collectTables(): Promise<Ledger> {
  return inTempHome(async (home) => {
    const born: Ledger['born'] = new Map()
    const steps = openDatabase<Database>(join(home, 'steps.db'))
    try {
      let before = new Map<string, string[]>()
      for (const migration of MIGRATIONS) {
        await steps.write((trx) => migration.up(trx as unknown as Kysely<unknown>))
        const after = new Map((await readTables(plain(steps))).map((table) => [table.name, table.columns.map((column) => column.name)]))
        for (const [name, columns] of after) {
          const known = before.get(name)
          if (known === undefined) born.set(name, { by: migration.name, added: [] })
          else if (columns.some((one) => !known.includes(one))) born.get(name)?.added.push({ by: migration.name, columns: columns.filter((one) => !known.includes(one)) })
        }
        before = after
      }
    } finally {
      await steps.close()
    }

    const ledger = openDatabase<Database>(join(home, 'workspace.db'))
    let tables: Table[]
    try {
      await migrate(ledger)
      tables = await readTables(plain(ledger))
    } finally {
      await ledger.close()
    }

    const index = await openSearchDb(join(home, 'search.db'), { create: true })
    if (index === null) throw new Error('임시 search.db 를 만들지 못했습니다.')
    try {
      return { tables, search: await readTables(index as unknown as { db: Kysely<never> }), born }
    } finally {
      await index.close()
    }
  })
}

// ───────────────────────────── 주석에서 읽는 뜻 ─────────────────────────────

export interface TypeNote {
  what: string
  columns: Map<string, string>
}

const joinComment = (text: string): string =>
  text
    .split('\n')
    .map((line) => line.replace(/^\s*\/\*\*\s?|\s*\*\/\s*$/g, '').replace(/^\s*\*\s?/, '').trim())
    .filter((line) => line !== '')
    .join(' ')

/** `export interface XTable { … }` 마다 표의 주석과 칸의 주석 */
export function typeNotes(source: string): Map<string, TypeNote> {
  const out = new Map<string, TypeNote>()
  for (const found of source.matchAll(/(\/\*\*(?:(?!\*\/)[\s\S])*\*\/\n)?export interface (\w+) \{\n([\s\S]*?)\n\}/g)) {
    const columns = new Map<string, string>()
    for (const column of (found[3] as string).matchAll(/(?:^|\n)[ \t]*(\/\*\*(?:(?!\*\/)[\s\S])*\*\/)\s*(\w+)\??:/g)) columns.set(column[2] as string, joinComment(column[1] as string))
    out.set(found[2] as string, { what: joinComment(found[1] ?? ''), columns })
  }
  return out
}

/** 이주나 색인 파일의 머리말에 `표이름   뜻` 으로 적힌 것. 이어지는 줄까지 읽습니다 */
export function headNote(source: string, table: string): string {
  const lines = (/^\/\*\*[\s\S]*?\*\//.exec(source)?.[0] ?? '').split('\n')
  const at = lines.findIndex((line) => new RegExp(`^ \\*\\s+${table}\\s{2,}\\S`).test(line))
  if (at < 0) return ''
  const first = new RegExp(`^( \\*\\s+${table}\\s+)(.*)$`).exec(lines[at] as string) as RegExpExecArray
  const words = [first[2] as string]
  for (let next = at + 1; next < lines.length && new RegExp(`^ \\*\\s{${(first[1] as string).length - 3},}\\S`).test(lines[next] as string); next += 1) words.push((lines[next] as string).replace(/^ \*\s+/, ''))
  return words.join(' ').trim()
}

// ───────────────────────────── 글 ─────────────────────────────

const SCHEMA = 'service/packages/store/src/schema.ts'
const SEARCH = 'service/packages/search/src/search-db.ts'
const migrationFile = (name: string): string => `service/packages/store/src/migrations/${name}.ts`

function tableText(table: Table, note: TypeNote | undefined, what: string, facts: readonly string[]): string {
  const rows = table.columns.map((column) =>
    row(`\`${column.name}\``, [column.type, column.key ? '기본 키' : column.notNull || column.type === '' ? '' : '비울 수 있음', column.references === null || column.references === 'workspace.id' ? '' : `→ \`${column.references}\``].filter((one) => one !== '').join(', '), note?.columns.get(column.name) ?? ''),
  )
  const uniques = table.uniques.length === 0 ? [] : [`- 유일: ${table.uniques.map((columns) => `(${columns.join(', ')})`).join(', ')}`]
  return [`### ${table.name}`, ...(what === '' ? [] : [what]), [...facts.map((one) => `- ${one}`), ...uniques].join('\n'), [head('칸', '형', '뜻'), ...rows].join('\n')].join('\n\n')
}

export function renderTables(ledger: Ledger, files: readonly string[]): string {
  const sources = files.filter((file) => /^service\/packages\/store\/src\/schema(?:-\w+)?\.ts$/.test(file))
  const notes = new Map(sources.flatMap((file) => [...typeNotes(readText(file))].map(([type, note]) => [type, { file, note }] as const)))
  const types = tableTypes(readText(SCHEMA))
  const parts = [
    '# 표와 칸',
    '> 읽을 때: 어느 표의 어느 칸에 무엇이 있는지, 그 표를 어느 이주가 만들었는지 찾을 때',
    GENERATED_NOTE,
    `이주를 모두 돌린 임시 장부에서 읽었습니다. 뜻은 표 형식 파일의 주석이고, 빈 칸은 주석이 없는 것입니다. 표 형식의 약속(ID, 시각, 참과 거짓)은 \`${SCHEMA}\`의 머리말에 있습니다.`,
    '- 형의 `→`는 참조 조건입니다. `workspace_id`가 `workspace.id`를 가리키는 것은 적지 않습니다.\n- 뜻으로 찾기의 벡터 파일(`vectors.db`)은 여기에 없습니다. 꼴은 `service/apps/server/src/embedding/vector-schema.ts`에 있습니다.',
    `## workspace.db (표 ${ledger.tables.length}개)`,
  ]
  for (const table of ledger.tables) {
    const type = types.get(table.name)
    const at = type === undefined ? undefined : notes.get(type)
    if (at === undefined) throw new Error(`표 형식을 찾지 못했습니다: ${table.name} (${SCHEMA} 의 Database)`)
    const born = ledger.born.get(table.name)
    const facts = [
      `형식: \`${type}\` (\`${at.file}\`)`,
      `이주: \`${born === undefined ? 'service/packages/store/src/migrate.ts' : migrationFile(born.by)}\``,
      ...(born?.added ?? []).map((one) => `칸을 더한 이주: \`${migrationFile(one.by)}\` (${one.columns.map((name) => `\`${name}\``).join(', ')})`),
    ]
    parts.push(tableText(table, at.note, at.note.what || (born === undefined ? '' : headNote(readText(migrationFile(born.by)), table.name)), facts))
  }
  const search = readText(SEARCH)
  const searchTypes = tableTypes(search)
  const searchNotes = typeNotes(search)
  parts.push(`## search.db (표 ${ledger.search.length}개)`, `이주가 없습니다. 판이 다르면 지우고 다시 만듭니다(\`${SEARCH}\`).`)
  for (const table of ledger.search) parts.push(tableText(table, searchNotes.get(searchTypes.get(table.name) ?? ''), headNote(search, table.name), [`파일: \`${SEARCH}\``]))
  return `${parts.join('\n\n')}\n`
}
