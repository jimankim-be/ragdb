/**
 * 찾기와 품질 재기 명령의 속. 인자 읽기와 조립은 cli.ts 가 합니다.
 *
 *   ragdb search        뜻으로 찾기가 켜져 있으면 낱말과 뜻을 섞어 찾고(mixed), 꺼져 있으면 낱말로 찾습니다(words).
 *                       words 는 모든 낱말이 든 자료만 냅니다. 뜻으로 찾지 못하면 낱말로 찾고 까닭을 표준 오류에 한 줄로 적습니다.
 *   ragdb eval-search   답을 아는 질문으로 찾기의 품질을 잽니다(@ragdb/server 의 evaluateSearch).
 */
import { readFileSync } from 'node:fs'
import type { ItemId } from '@ragdb/contract'
import { failed, ok, withProject, type PortResult, type Scope } from '@ragdb/core'
import { acceptOf, embeddingOf, evalLines, evaluateSearch, fallbackText, findBlended, parseQuestions, type ItemFilter, type Services } from '@ragdb/server'
import { MAX_SEARCH_LIMIT } from '@ragdb/search'
import { bodyVisibleItems } from '@ragdb/store'

interface Io {
  out(line: string): void
  err(line: string): void
}

/** 이름이나 ID 로 고른 프로젝트의 범위. 고르지 않았으면 받은 범위 그대로 */
export async function projectScopeOf(services: Services, scope: Scope, wanted: string | undefined): Promise<PortResult<Scope>> {
  if (wanted === undefined) return ok(scope)
  const name = wanted.normalize('NFC').trim()
  const rows = await services.store.db.selectFrom('project').select(['id', 'name']).where('workspace_id', '=', scope.workspaceId).orderBy('id').execute()
  const found = rows.filter((row) => row.id === name)
  if (found.length === 0) found.push(...rows.filter((row) => row.name.normalize('NFC').trim() === name))
  if (found.length > 1) return failed('invalid_input', `이름이 같은 프로젝트가 ${found.length}개입니다. ID 로 고릅니다: ${found.map((row) => row.id).join(', ')}`)
  const [one] = found
  return one === undefined ? failed('not_found', `프로젝트를 찾지 못했습니다: ${wanted}`) : ok(withProject(scope, one.id))
}

interface Line {
  itemId: string
  path: string
  snippets: ReadonlyArray<{ line: number; text: string }>
}

function printLine(io: Io, line: Line, mark = ''): void {
  io.out(`${line.itemId}  ${line.path}${mark}`)
  for (const snippet of line.snippets) io.out(`    ${snippet.line}번째 줄: ${snippet.text.replace(/\s+/g, ' ').trim()}`)
}

/** 거르개에 맞는 것을 limit 개까지 모읍니다. 끝까지 봤으면 total 이 맞은 수이고, 아니면 null 입니다 */
async function filteredWords(services: Services, scope: Scope, q: string, limit: number, filter: ItemFilter): Promise<PortResult<{ total: number | null; hits: Line[] }>> {
  const accept = acceptOf(filter)
  const hits: Line[] = []
  for (let offset = 0; ; offset += MAX_SEARCH_LIMIT) {
    const found = await services.search.search(scope, { q, limit: MAX_SEARCH_LIMIT, offset })
    if (found.status !== 'ok') return found
    const ids = found.value.hits.map((hit) => hit.itemId as ItemId)
    const rows = ids.length === 0 ? [] : await bodyVisibleItems(services.store.db, scope).select(['i.id', 'i.kind', 'i.extension', 'i.display_path']).where('i.id', 'in', ids).execute()
    const kept = new Set<string>(rows.filter((row) => accept({ itemId: row.id, kind: row.kind, extension: row.extension, path: row.display_path })).map((row) => row.id))
    hits.push(...found.value.hits.filter((hit) => kept.has(hit.itemId)))
    if (hits.length > limit) return ok({ total: null, hits: hits.slice(0, limit) })
    if (offset + MAX_SEARCH_LIMIT >= found.value.total) return ok({ total: hits.length, hits })
  }
}

export interface SearchCommand {
  q: string
  limit: number
  /** 주지 않으면 켜져 있을 때 mixed, 꺼져 있을 때 words */
  mode: 'words' | 'mixed' | undefined
  filter: ItemFilter | undefined
}

export async function runSearch(io: Io, services: Services, scope: Scope, command: SearchCommand): Promise<PortResult<null>> {
  const { q, limit, filter } = command
  const embedding = embeddingOf(services.embedder)
  const mode = command.mode ?? (embedding !== null && (await embedding.isOn(scope)) ? 'mixed' : 'words')

  if (mode === 'words' || embedding === null) {
    const found = filter === undefined ? await services.search.search(scope, { q, limit }) : await filteredWords(services, scope, q, limit, filter)
    if (found.status !== 'ok') return found
    const { total, hits } = found.value
    io.out(`'${q}' — ${total === null ? `${limit}건 넘게 있어 앞의 ${limit}건만` : `${total}건`}`)
    for (const hit of hits) printLine(io, hit)
    return ok(null)
  }

  const found = await findBlended({ store: services.store, index: services.search, embedding }, scope, { q, from: 'cli', mode: 'hybrid', limit, offset: 0, ...(filter === undefined ? {} : { filter }) })
  if (found.fallback !== null) io.err(fallbackText(found.fallback, await embedding.place(scope)))
  const byMeaning = found.used.includes('meaning')
  io.out(`'${q}' — ${found.total}건${byMeaning && found.coverage !== null ? ` (뜻으로 견준 글 ${found.coverage.ready}/${found.coverage.total})` : ''}`)
  for (const row of found.rows) {
    const matched = byMeaning ? `  [${row.matched.map((one) => (one === 'words' ? '낱말' : '뜻')).join('+')}]` : ''
    printLine(io, row, `${matched}${row.copies > 0 ? `  같은 글 ${row.copies}개 더` : ''}`)
  }
  return ok(null)
}

/** 돌려주는 값은 '쟀는가'입니다. 보내도 되는지 물어야 하면 묻고 false 를 냅니다 */
export async function runEval(io: Io, services: Services, scope: Scope, command: { file: string; yes: boolean }): Promise<boolean> {
  const questions = parseQuestions(readFileSync(command.file, 'utf8'))
  const embedding = embeddingOf(services.embedder)
  if (embedding === null) throw new Error('뜻으로 찾기를 쓸 수 없습니다.')
  if (!command.yes) {
    // 명령줄에서 찾는 말까지 승인하지 않았으면 아무것도 나가지 않으므로 묻지 않습니다.
    const { needed, queryApproval, destination } = await embedding.approval(scope)
    if (needed && queryApproval === 'everywhere') {
      io.err(`질문 ${questions.length}개가 ${destination} 로 나갑니다. 보내려면 --yes 를 붙입니다.`)
      return false
    }
  }
  const report = await evaluateSearch({ store: services.store, index: services.search, embedding }, scope, questions, 'cli')
  for (const line of evalLines(report, await embedding.place(scope))) io.out(line)
  return true
}
