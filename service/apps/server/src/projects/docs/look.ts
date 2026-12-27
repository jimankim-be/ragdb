/**
 * 문서 읽기 — 읽어 낸 글에서 첫 제목 · 절 수 · 안의 꼴을, 메일에서 보낸이의 도메인을, 저장소에서 마지막 커밋의 때를 뽑아 doc_look 에 적습니다.
 *
 *   titleOf · sectionsOf   글에서 첫 제목과 절 수(순수 함수)
 *   unreadDocs             아직 읽지 않았거나 지금 판을 읽지 않은 문서와 명세 후보
 *   lookAt                 그 가운데 몇십 개를 읽어 한 번에 적음. 읽지 못해도 줄을 남깁니다(남기지 않으면 '읽는 중'이 끝나지 않습니다)
 *   undatedRepos · dateRepo  고친 날을 물을 저장소와, git 한 번으로 묻기
 *
 * 사용자가 만든 프로젝트에 하나라도 이어진 자료만 봅니다. 글을 내보이지 않는 자료(격리 · 비밀 의심)는 읽지 않습니다.
 * 적는 것은 사실뿐이고 갈래는 적지 않습니다. 원본을 고치지 않습니다.
 */
import type { ItemId, RepoId, RevisionId } from '@ragdb/contract'
import { withProject, type Clock, type Extractor, type Scope } from '@ragdb/core'
import type { RepoReader } from '@ragdb/ingest'
import { bodyVisibleItems, num, numOrNull, visibleItems, type DocLookTable, type Store } from '@ragdb/store'
import { sql } from 'kysely'
import { plainLine } from '../../plain-line.ts'
import { pathInRepo } from '../repo-facts.ts'
import { DOC_LOOK_VERSION, isSpecCandidate, mailDomainOf, shapeOf, SPEC_EXTENSIONS, SPEC_MAX_BYTES, specOf } from './clues.ts'
import { isProjectDoc, maybeDocKinds } from './read.ts'

type Db = Store['db']

export const LOOK_ROUND = 40
const TITLE_MAX = 120
const TITLE_RAW_MAX = 2_000
const TEXT_MAX_CHARS = 2 * 1024 * 1024
/** 압축과 메일이 겹친 깊이의 윗선 */
const PARENTS_MAX = 20
const WRITE_CHUNK = 200

// ───────────────────────────── 글에서 ─────────────────────────────

const MARKDOWN = new Set(['md', 'markdown', 'mdx'])
/** 읽을 때 제목을 '#' 으로 적어 주는 형식. 제목이 하나도 없으면 절을 셀 수 없는 문서로 봅니다 */
const CONVERTED = new Set(['docx', 'pptx'])

interface Heading {
  level: number
  text: string
}

/** 제목의 꾸밈을 걷습니다: 그림은 버리고, [글](주소) → 글, HTML 꼬리표와 강조 표시는 뗍니다 */
function plainTitle(raw: string): string {
  // 빈칸이 아주 길게 이어진 줄에서 느려지지 않게 먼저 자릅니다.
  const text = raw
    .slice(0, TITLE_RAW_MAX)
    .replace(/\s+#+\s*$/, '')
    .replace(/!\[[^\]]*\](\([^)]*\)|\[[^\]]*\])/g, ' ')
    .replace(/\[([^\]]*)\](\([^)]*\)|\[[^\]]*\])/g, '$1')
    .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`+/g, '')
  return plainLine(text, TITLE_MAX)
}

function markdownHeadings(lines: readonly string[]): Heading[] {
  const out: Heading[] = []
  let at = 0
  // 머리말(front matter)의 안은 제목이 아닙니다.
  if (/^---\s*$/.test(lines[0] ?? '') && /^["']?[\p{L}\p{N}_.-]+["']?\s*:/u.test(lines[1] ?? '')) {
    const end = lines.findIndex((line, index) => index > 0 && /^---\s*$/.test(line))
    if (end > 0) at = end + 1
  }
  const first = at
  let fence: string | null = null
  for (; at < lines.length; at += 1) {
    const line = lines[at] as string
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence !== null) {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length) fence = null
      continue
    }
    if (mark !== undefined) {
      fence = mark
      continue
    }
    const head = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line)
    const html = head === null ? /^\s*<h([1-6])\b[^>]*>(.*?)<\/h\1\s*>/i.exec(line) : null
    if (head !== null) out.push({ level: (head[1] as string).length, text: head[2] as string })
    else if (html !== null) out.push({ level: Number(html[1]), text: html[2] as string })
    else {
      const under = /^(={3,}|-{3,})\s*$/.exec(lines[at + 1] ?? '')?.[1]
      if (under !== undefined && /^\s{0,3}[^\s|>*+-]/.test(line) && (at === first || (lines[at - 1] as string).trim() === '')) out.push({ level: under.startsWith('=') ? 1 : 2, text: line })
    }
  }
  return out
}

/** reStructuredText: 제목 줄 아래(와 위)에 같은 기호를 제목만큼 이어 적은 것. 기호가 처음 나온 차례가 단계입니다 */
function rstHeadings(lines: readonly string[]): Heading[] {
  const out: Heading[] = []
  const marks: string[] = []
  for (let at = 0; at + 1 < lines.length; at += 1) {
    const line = lines[at] as string
    const under = /^([=\-~^"'`+*#:.])\1{2,}\s*$/.exec(lines[at + 1] as string)
    if (under === null || line.trim() === '' || /^([=\-~^"'`+*#:.])\1{2,}\s*$/.test(line) || (lines[at + 1] as string).trim().length < line.trim().length) continue
    const above = lines[at - 1] ?? ''
    const over = above.trim() === (lines[at + 1] as string).trim()
    if (above.trim() !== '' && !over) continue
    const mark = `${under[1]}${over ? 'o' : ''}`
    if (!marks.includes(mark)) marks.push(mark)
    out.push({ level: marks.indexOf(mark) + 1, text: line })
    at += 1
  }
  return out
}

function asciidocHeadings(lines: readonly string[]): Heading[] {
  const out: Heading[] = []
  let block: string | null = null
  for (const line of lines) {
    const mark = /^(-{4,}|\.{4,}|\/{4,})\s*$/.exec(line)?.[1]
    if (mark !== undefined) {
      block = block === null ? mark : block === mark ? null : block
      continue
    }
    const head = block === null ? /^(={1,6})\s+(\S.*)$/.exec(line) : null
    if (head !== null) out.push({ level: (head[1] as string).length, text: head[2] as string })
  }
  return out
}

/** 제목의 꼴이 정해진 형식이면 제목 모두, 아니면 null(txt 의 '#' 은 주석일 수 있어 보지 않습니다) */
function headingsOf(extension: string, text: string): Heading[] | null {
  const lines = text.slice(0, TEXT_MAX_CHARS).replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->/g, (hit) => hit.replace(/[^\n]+/g, '')).split(/\r?\n/)
  if (MARKDOWN.has(extension)) return markdownHeadings(lines)
  if (extension === 'rst') return rstHeadings(lines)
  if (extension === 'adoc') return asciidocHeadings(lines)
  if (!CONVERTED.has(extension)) return null
  const found = markdownHeadings(lines).filter((head) => !(extension === 'pptx' && head.level === 3 && head.text === '메모'))
  return found.length === 0 ? null : found
}

/** 첫 제목 한 줄. 그림뿐인 제목은 건너뜁니다. 제목이 없으면 null 이고 본문의 첫 줄을 대신 내지 않습니다 */
export function titleOf(extension: string, text: string): string | null {
  for (const head of headingsOf(extension, text) ?? []) {
    const title = plainTitle(head.text)
    if (title !== '') return title
  }
  return null
}

/** 절 수: 제목의 수. 맨 앞의 가장 큰 제목 하나는 문서의 이름이므로 빼고 셉니다. 셀 수 없는 형식이면 null */
export function sectionsOf(extension: string, text: string): number | null {
  const heads = headingsOf(extension, text)
  if (heads === null) return null
  const named = heads[0]?.level === 1 && heads.filter((head) => head.level === 1).length === 1
  return heads.length - (named ? 1 : 0)
}

// ───────────────────────────── 읽을 것 ─────────────────────────────

/** 사용자가 만든 프로젝트에 이어진 자료 */
const inNamedProject = (db: Db, scope: Scope) =>
  db
    .selectFrom('project_item as nx')
    .innerJoin('project as np', 'np.id', 'nx.project_id')
    .select('nx.item_id')
    .where('nx.workspace_id', '=', scope.workspaceId)
    .where('nx.status', '=', 'included')
    .where('np.is_default', '=', 0)

export interface UnreadDoc {
  id: ItemId
  revisionId: RevisionId
  sha256: string
  path: string
  extension: string
  sizeBytes: number
  /** 저장소에 적힌 HEAD 가 없으면 새 판이 올 때마다 고친 날을 다시 묻습니다(HEAD 로는 낡았는지 알 수 없음) */
  redate: boolean
}

/** 읽을 문서와 명세 후보 모두. read.ts 의 unread 와 같은 뜻이고, 그때 글이 없었는데 그 뒤에 글을 읽어 낸 것을 더합니다 */
export async function unreadDocs(db: Db, scope: Scope): Promise<UnreadDoc[]> {
  const all = withProject(scope, null)
  const rows = await maybeDocKinds(bodyVisibleItems(db, all))
    .innerJoin('item_revision as r', (join) => join.onRef('r.id', '=', 'i.current_revision_id').onRef('r.workspace_id', '=', 'i.workspace_id'))
    .leftJoin('doc_look as l', (join) => join.onRef('l.item_id', '=', 'i.id').onRef('l.workspace_id', '=', 'i.workspace_id'))
    .leftJoin('git_repo as g', (join) => join.onRef('g.id', '=', 'i.repo_id').onRef('g.workspace_id', '=', 'i.workspace_id'))
    .select(['i.id', 'i.kind', 'i.extension', 'i.display_path', 'i.repo_id', 'r.id as revision_id', 'r.sha256', 'r.size_bytes', 'l.spec', 'g.head_commit'])
    .where('i.id', 'in', inNamedProject(db, scope))
    .where((eb) =>
      eb.or([
        eb('l.item_id', 'is', null),
        eb('l.revision_id', '!=', eb.ref('r.id')),
        eb('l.version', '!=', DOC_LOOK_VERSION),
        eb.and([
          eb('l.has_text', '=', 0),
          eb.exists(
            eb
              .selectFrom('derivation as d')
              .select('d.id')
              .where('d.workspace_id', '=', scope.workspaceId)
              .where('d.kind', '=', 'text')
              // '+' 는 상태의 색인을 고르지 못하게 합니다(drift.ts 의 needing 과 같은 까닭).
              .where(sql`+d.status`, '=', 'done')
              .where(sql`+d.output_path`, 'is not', null)
              .whereRef('d.input_key', '=', 'r.sha256')
              .whereRef('d.updated_at', '>=', 'l.looked_at'),
          ),
        ]),
      ]),
    )
    .orderBy('i.id')
    .execute()
  return rows
    .filter((row) => isProjectDoc(row.kind, row.extension, row.display_path, row.spec) || isSpecCandidate(row.display_path, row.extension, num(row.size_bytes)))
    .map((row) => ({ id: row.id, revisionId: row.revision_id, sha256: row.sha256, path: row.display_path, extension: row.extension, sizeBytes: num(row.size_bytes), redate: row.repo_id !== null && row.head_commit === null }))
}

/** 메일의 첨부면 보낸이의 도메인(압축을 거슬러 올라가 가장 가까운 메일). 메일인데 보낸이를 모르면 빈 글, 첨부가 아니면 빠집니다 */
export async function mailDomains(db: Db, scope: Scope, itemIds: readonly ItemId[]): Promise<Map<ItemId, string>> {
  const out = new Map<ItemId, string>()
  /** 지금 보는 부모 → 처음의 자료 */
  let above = new Map<ItemId, ItemId[]>(itemIds.map((id) => [id, [id]]))
  for (let depth = 0; depth < PARENTS_MAX && above.size > 0; depth += 1) {
    const rows = await db
      .selectFrom('archive_member as m')
      .innerJoin('item as p', (join) => join.onRef('p.id', '=', 'm.parent_item_id').onRef('p.workspace_id', '=', 'm.workspace_id'))
      .leftJoin('mail_message as mail', (join) => join.onRef('mail.item_id', '=', 'p.id').onRef('mail.workspace_id', '=', 'p.workspace_id'))
      .select(['m.item_id', 'm.parent_item_id', 'p.extension', 'mail.from_text'])
      .where('m.workspace_id', '=', scope.workspaceId)
      .where('m.item_id', 'in', [...above.keys()])
      .execute()
    const next = new Map<ItemId, ItemId[]>()
    for (const row of rows) {
      const from = above.get(row.item_id) ?? []
      if (row.from_text !== null || row.extension === 'eml') for (const id of from) out.set(id, mailDomainOf(row.from_text ?? ''))
      else next.set(row.parent_item_id, [...(next.get(row.parent_item_id) ?? []), ...from])
    }
    above = next
  }
  return out
}

export interface LookDeps {
  store: Store
  extractor: Pick<Extractor, 'readText'>
  clock: Clock
}

const SPECS: ReadonlySet<string> = new Set(SPEC_EXTENSIONS)

/** 문서 몇십 개를 읽어 한 트랜잭션으로 적습니다. 글은 트랜잭션 밖에서 읽습니다 */
export async function lookAt(deps: LookDeps, scope: Scope, docs: readonly UnreadDoc[]): Promise<void> {
  const ws = scope.workspaceId
  // 읽기 앞의 때를 적습니다. 읽는 사이에 글이 생기면 다음에 다시 읽습니다.
  const at = deps.clock.now()
  const domains = await mailDomains(deps.store.db, scope, docs.map((doc) => doc.id))
  const rows: Array<Omit<DocLookTable, 'committed_at' | 'dated_head'> & { redate: boolean }> = []
  for (const doc of docs) {
    const read = await deps.extractor.readText(scope, doc.sha256)
    const text = read.status === 'ok' ? read.value.text : null
    const isSpec = SPECS.has(doc.extension)
    rows.push({
      workspace_id: ws,
      item_id: doc.id,
      revision_id: doc.revisionId,
      version: DOC_LOOK_VERSION,
      has_text: text === null ? 0 : 1,
      title: text === null ? null : titleOf(doc.extension, text),
      sections: text === null ? null : sectionsOf(doc.extension, text),
      spec: text === null || !isSpec || doc.sizeBytes > SPEC_MAX_BYTES ? null : specOf(doc.path, doc.extension, text),
      // 명세 파일의 꼴은 spec 이 말합니다. 설정 파일에서 주소를 세지 않습니다.
      shape: text === null || isSpec ? null : shapeOf(text.slice(0, TEXT_MAX_CHARS)),
      mail_domain: domains.get(doc.id) ?? null,
      looked_at: at,
      redate: doc.redate,
    })
  }
  await deps.store.write(async (trx) => {
    for (const { redate, ...row } of rows) {
      const { workspace_id: _ws, item_id: _item, ...facts } = row
      await trx
        .insertInto('doc_look')
        .values({ ...row, committed_at: null, dated_head: null })
        .onConflict((oc) => oc.columns(['workspace_id', 'item_id']).doUpdateSet({ ...facts, ...(redate ? { dated_head: null } : {}) }))
        .execute()
    }
  })
}

// ───────────────────────────── 고친 날 ─────────────────────────────

interface UndatedRepo {
  repoId: RepoId
  head: string | null
  docs: Array<{ id: ItemId; path: string; datedHead: string | null }>
}

/** 고친 날을 묻지 않은 문서가 있는 저장소. 읽은 문서만 봅니다 */
export async function undatedRepos(db: Db, scope: Scope): Promise<UndatedRepo[]> {
  const rows = await visibleItems(db, withProject(scope, null))
    .innerJoin('doc_look as l', (join) => join.onRef('l.item_id', '=', 'i.id').onRef('l.workspace_id', '=', 'i.workspace_id'))
    .innerJoin('git_repo as g', (join) => join.onRef('g.id', '=', 'i.repo_id').onRef('g.workspace_id', '=', 'i.workspace_id'))
    .select(['i.id', 'i.kind', 'i.extension', 'i.display_path', 'l.spec', 'l.dated_head', 'g.id as repo_id', 'g.rel_root', 'g.head_commit'])
    .where('i.id', 'in', inNamedProject(db, scope))
    .where((eb) => eb.or([eb('l.dated_head', 'is', null), eb('l.dated_head', '!=', eb.ref('g.head_commit'))]))
    .orderBy('g.id')
    .execute()
  const out = new Map<string, UndatedRepo>()
  for (const row of rows) {
    if (!isProjectDoc(row.kind, row.extension, row.display_path, row.spec)) continue
    const have = out.get(row.repo_id) ?? { repoId: row.repo_id, head: row.head_commit, docs: [] }
    have.docs.push({ id: row.id, path: pathInRepo(row.display_path, row.rel_root), datedHead: row.dated_head })
    out.set(row.repo_id, have)
  }
  return [...out.values()]
}

/** 저장소 하나의 고친 날을 git 한 번으로 묻습니다. 읽지 못해도 물었다고 적습니다(HEAD 가 바뀌면 다시 묻습니다) */
export async function dateRepo(deps: Pick<LookDeps, 'store'> & { repoReader: Pick<RepoReader, 'commitDates'> }, scope: Scope, repo: UndatedRepo): Promise<void> {
  const heads = new Set(repo.docs.map((doc) => doc.datedHead))
  const only = heads.size === 1 ? ([...heads][0] ?? null) : null
  const since = only !== null && /^[0-9a-f]{40,64}$/.test(only) ? only : null
  const read = await deps.repoReader.commitDates(scope, repo.repoId, repo.docs.map((doc) => doc.path), since)
  // HEAD 를 모르는 저장소를 읽지 못했으면 빈 글을 적어 되풀이해 묻지 않습니다.
  const head = repo.head ?? read?.head ?? ''
  for (let at = 0; at < repo.docs.length; at += WRITE_CHUNK) {
    await deps.store.write(async (trx) => {
      for (const doc of repo.docs.slice(at, at + WRITE_CHUNK)) {
        const committed = numOrNull(read?.dates.get(doc.path.normalize('NFC')))
        // 새 커밋에 나오지 않은 문서는 앞서 읽은 날이 그대로 맞습니다. 처음부터 다 읽었는데 나오지 않았으면 지금의 기록에 없는 문서입니다.
        await trx.updateTable('doc_look').set({ dated_head: head, ...(committed === null && read?.whole !== true ? {} : { committed_at: committed }) }).where('workspace_id', '=', scope.workspaceId).where('item_id', '=', doc.id).execute()
      }
    })
  }
}
