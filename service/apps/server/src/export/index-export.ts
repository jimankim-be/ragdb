/**
 * .md 색인 써 내기 — LLM(코딩 도구, 에이전트)이 폴더만 읽고도 자료를 찾을 수 있게 합니다.
 *
 *   <폴더>/AGENTS.md            이 폴더가 무엇이고 어떻게 찾는지
 *   <폴더>/index.md             수집 경로 · 카테고리 · 자료 목록과 한 줄 설명 · 빠진 자료
 *   <폴더>/items/<자료 ID>.md    자료 하나: 머리(원본 위치 · 해시 · 판 · 읽은 처리기 …) + 읽어 낸 글
 *   <폴더>/sources/<수집 경로 ID>.md   자료가 많을 때(INLINE_LIMIT 초과)만 — 수집 경로별 자료 목록
 *   <폴더>/.ragdb-export.json   표지(무엇을 써 두었는지 — 다음에 바뀐 것만 쓰는 데 씁니다)
 *
 * 비밀 값 의심 · 격리 · '정리에서 뺌' 자료는 싣지 않고, 무엇을 뺐는지 index.md 에 적습니다.
 * 글이 없는 자료(파일 정보만 · 읽기 실패 · 아직 읽지 않음)는 목록에 이름과 까닭만 싣습니다.
 * 다시 쓰면 바뀐 자료의 파일만 다시 쓰고, 빠진 자료의 파일은 지웁니다(표지에 적힌 우리 파일만).
 *
 * 한 줄 설명은 LLM 요약이 아니라 글의 첫 제목과 첫 줄입니다(summary_origin: first-line).
 * 나중에 LLM 요약이 생기면 같은 칸에 summary_origin 을 바꿔 얹습니다.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { v1 } from '@ragdb/contract'
import { toIsoDateKst, toIsoDateTimeKst, type Clock, type DataHome, type Extractor, type Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { exportsRoot, MARKER_FILE, prepareOutDir, type ExportMarker } from './out-dir.ts'
import { LEFT_OUT, loadExportRows, skipLinesOf, type ExportRow } from './rows.ts'
import { lastRunOf, recordRun } from './runs.ts'

export interface IndexExportDeps {
  store: Store
  home: DataHome
  extractor: Extractor
  clock: Clock
}

const FORMAT = 1
/** 이 수를 넘으면 자료 목록을 index.md 에 다 싣지 않고 수집 경로별 파일로 나눕니다 */
export const INLINE_LIMIT = 1500
const SUMMARY_MAX = 140

/** 읽기 실패의 까닭(화면 형식의 READ_FAILURE_LABEL 과 같은 말). 모르는 값은 그대로 적습니다 */
const FAILURE_LABEL: Record<string, string> = {
  password: '암호 걸림',
  corrupt: '손상',
  unsupported: '지원하지 않는 형식',
  'too-large': '상한 초과',
}

interface IndexMarker extends ExportMarker {
  items: Record<string, { fp: string; summary: string }>
  /** 자료 글 말고 우리가 쓴 파일(상대 경로) */
  extra: string[]
}

export function defaultIndexDir(home: DataHome): string {
  return join(exportsRoot(home), 'index')
}

/** 글의 첫 제목과 첫 줄로 한 줄 설명을 만듭니다(모델 없이) */
export function firstLineSummary(text: string): string {
  let heading = ''
  let body = ''
  let fenced = false
  for (const raw of text.split('\n', 400)) {
    const line = raw.trim()
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced || line === '' || /^<!--.*-->$/.test(line) || /^[-=*_|:\s]+$/.test(line)) continue
    const title = /^#{1,6}\s+(.*?)\s*#*$/.exec(line)
    if (title !== null) {
      if (heading === '') heading = (title[1] as string).trim()
      continue
    }
    body = line.replace(/^([>*+-]|\d+[.)])\s+/, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()
    if (body !== '') break
  }
  const joined = heading !== '' && body !== '' ? `${heading} — ${body}` : heading !== '' ? heading : body
  return joined.length > SUMMARY_MAX ? `${joined.slice(0, SUMMARY_MAX - 1)}…` : joined
}

const q = (value: string): string => JSON.stringify(value)

function fingerprintOf(row: ExportRow): string {
  const parts = [FORMAT, row.sha256, row.derivationId, row.derivationUpdatedAt, row.sourceName, row.path, row.origin, row.revisionSeq, row.kind, row.categories.map((one) => one.name)]
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
}

function itemFileOf(row: ExportRow): string {
  return `items/${row.id}.md`
}

function itemDocument(row: ExportRow, text: string, summary: string): string {
  const head: string[] = [
    '---',
    `id: ${row.id}`,
    `title: ${q(row.fileName)}`,
    `source: ${q(row.sourceName)}`,
    `path: ${q(row.path)}`,
    `origin: ${row.origin === null ? 'null' : q(row.origin)}`,
    `kind: ${row.kind}`,
    `sha256: ${row.sha256}`,
    `revision: ${row.revisionSeq}`,
    `size_bytes: ${row.sizeBytes}`,
    `modified: ${row.mtimeMs === null ? 'null' : toIsoDateKst(row.mtimeMs)}`,
    `received: ${toIsoDateKst(row.receivedAt)}`,
    `processor: ${q(`${row.processor ?? ''}@${row.processorVersion ?? ''}`)}`,
    `read_method: ${row.method ?? 'null'}`,
    `read_quality: ${row.quality ?? 'null'}`,
    `chars: ${row.chars}`,
    ...(row.pages === null ? [] : [`pages: ${row.pages}`]),
    ...(row.categories.length === 0 ? [] : [`categories: [${row.categories.map((one) => q(one.name)).join(', ')}]`]),
    `summary: ${q(summary)}`,
    'summary_origin: first-line',
    '---',
    '',
  ]
  return `${head.join('\n')}${text.replace(/\r\n?/g, '\n').replace(/\s+$/u, '')}\n`
}

function agentsDocument(split: boolean, hasCategories: boolean): string {
  return [
    '# 이 폴더는 무엇인가',
    '',
    'ragdb 가 써 낸 **자료 색인**입니다. 이 PC 에 받아 둔 자료(문서·표·코드 등)에서 읽어 낸 글을, 사람이나 LLM 이 폴더만 읽고도 찾을 수 있게 .md 로 옮겨 둔 것입니다.',
    '',
    '- 여기 있는 것은 원본이 아니라 **읽어 낸 글의 사본**입니다. 원본의 자리는 자료마다 머리의 `origin` 에 있습니다.',
    '- 다시 써 내면 덮어씁니다. 이 폴더의 파일을 고치지 마세요(고친 것은 다음에 사라집니다).',
    '- 표·그림·서식은 글로 옮기면서 빠졌을 수 있습니다. 정확한 값이 필요하면 원본을 확인하세요.',
    '',
    '## 찾는 법',
    '',
    '1. 먼저 `index.md` 를 읽습니다. 수집 경로(자료를 받아 온 폴더·저장소)' + (hasCategories ? ', 카테고리,' : '와') + ' 자료 목록이 한 줄 설명과 함께 있습니다.',
    split
      ? '2. 자료가 많아 목록은 수집 경로별로 나뉘어 있습니다: `sources/<수집 경로 ID>.md`. `index.md` 의 표에서 고릅니다.'
      : '2. 목록에서 볼 자료를 고릅니다. 줄마다 파일 이름, 수집 경로 안의 길, 한 줄 설명이 있습니다.',
    '3. 자료의 글은 `items/<자료 ID>.md` 입니다. 목록의 링크가 그 파일을 가리킵니다.',
    '4. 낱말로 찾을 때는 `items/` 를 통째로 검색합니다(grep). 파일 머리의 `title`·`path` 로 어느 자료인지 압니다.',
    '',
    '## 자료 파일의 머리',
    '',
    '`---` 사이의 줄입니다.',
    '',
    '- `id` 자료 ID(바뀌지 않습니다) · `title` 파일 이름 · `source` 수집 경로 이름 · `path` 수집 경로 안의 길',
    '- `origin` 원본의 자리(이 PC 의 경로). 압축 파일에서 꺼낸 자료는 `압축파일!/안의 길` 꼴입니다',
    '- `sha256` 원본 내용의 해시 · `revision` 몇 번째 판인지(내용이 바뀌면 늘어납니다)',
    '- `modified` 원본을 고친 날 · `received` 받은 날',
    '- `processor` 글을 읽어 낸 처리기와 판 · `read_quality` 읽기 품질 · `chars` 글자 수',
    '- `summary` 한 줄 설명. `summary_origin: first-line` 이면 요약이 아니라 **글의 첫 제목과 첫 줄**입니다',
    '',
    '## 여기에 없는 것',
    '',
    '- 비밀 값(키·비밀번호)으로 의심되는 자료, 격리 구역의 자료, 정리에서 뺀 자료는 싣지 않습니다.',
    '- 글을 읽어 낼 수 없는 자료(그림·영상·설치 파일 등)와 읽기에 실패한 자료는 목록에 이름만 있습니다.',
    '- 무엇이 몇 건 빠졌는지는 `index.md` 의 끝 \'빠진 자료\'에 있습니다.',
    '',
  ].join('\n')
}

interface Listed {
  row: ExportRow
  /** 글 파일이 있으면 그 상대 경로 */
  file: string | null
  summary: string
}

function itemLine(entry: Listed, linkPrefix: string): string {
  const { row } = entry
  const tags = row.categories.length === 0 ? '' : ` · [${row.categories.map((one) => one.name).join(', ')}]`
  if (entry.file !== null) {
    const summary = entry.summary === '' ? '' : ` — ${entry.summary}`
    return `- [${row.fileName}](${linkPrefix}${entry.file}) · \`${row.path}\`${tags}${summary}`
  }
  const why = row.state === 'failed' && row.failureReason !== null ? `${v1.EXPORT_STATE_LABEL[row.state]}: ${FAILURE_LABEL[row.failureReason] ?? row.failureReason}` : v1.EXPORT_STATE_LABEL[row.state]
  return `- ${row.fileName} · \`${row.path}\`${tags} — (글 없음: ${why})`
}

function bySource(listed: readonly Listed[]): Array<{ sourceId: string; name: string; rootPath: string | null; kind: string; entries: Listed[] }> {
  const groups = new Map<string, { sourceId: string; name: string; rootPath: string | null; kind: string; entries: Listed[] }>()
  for (const entry of listed) {
    const group = groups.get(entry.row.sourceId) ?? { sourceId: entry.row.sourceId, name: entry.row.sourceName, rootPath: entry.row.rootPath, kind: entry.row.sourceKind, entries: [] }
    group.entries.push(entry)
    groups.set(entry.row.sourceId, group)
  }
  return [...groups.values()]
}

function indexDocument(listed: readonly Listed[], skipped: readonly v1.ExportSkipLine[], split: boolean, asOf: number | null): string {
  const groups = bySource(listed)
  const withText = listed.filter((entry) => entry.file !== null).length
  const leftOut = skipped.filter((line) => line.effect === 'left-out').reduce((sum, line) => sum + line.count, 0)
  const out: string[] = [
    '# 자료 색인',
    '',
    `자료 ${listed.length}건(글 있음 ${withText} · 목록에만 ${listed.length - withText}) · 수집 경로 ${groups.length}개 · 싣지 않은 자료 ${leftOut}건` +
      (asOf === null ? '' : ` · 자료 기준일 ${toIsoDateKst(asOf)}`),
    '',
    '읽는 법은 `AGENTS.md` 에 있습니다. 한 줄 설명은 요약이 아니라 글의 첫 제목과 첫 줄입니다.',
    '',
    '## 수집 경로',
    '',
    '| 이름 | 원래 자리 | 자료 | 글 있음 |' + (split ? ' 목록 |' : ''),
    '|---|---|---:|---:|' + (split ? '---|' : ''),
    ...groups.map(
      (group) =>
        `| ${group.name} | ${group.rootPath === null ? '' : `\`${group.rootPath}\``} | ${group.entries.length} | ${group.entries.filter((entry) => entry.file !== null).length} |` +
        (split ? ` [sources/${group.sourceId}.md](sources/${group.sourceId}.md) |` : ''),
    ),
    '',
  ]

  const categoryCount = new Map<string, number>()
  for (const entry of listed) for (const category of entry.row.categories) categoryCount.set(category.name, (categoryCount.get(category.name) ?? 0) + 1)
  if (categoryCount.size > 0) {
    const none = listed.filter((entry) => entry.row.categories.length === 0).length
    out.push('## 카테고리', '', '| 카테고리 | 자료 |', '|---|---:|')
    for (const [name, count] of [...categoryCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) out.push(`| ${name} | ${count} |`)
    if (none > 0) out.push(`| (아직 카테고리 없음) | ${none} |`)
    out.push('', '자료 줄의 `[…]` 가 그 자료의 카테고리입니다.', '')
  }

  if (!split) {
    out.push('## 자료 목록', '')
    for (const group of groups) {
      out.push(`### ${group.name}`, '')
      for (const entry of group.entries) out.push(itemLine(entry, ''))
      out.push('')
    }
  }

  out.push('## 빠진 자료', '')
  if (skipped.length === 0) out.push('없습니다. 볼 수 있는 자료를 모두 글과 함께 실었습니다.', '')
  for (const line of skipped) {
    out.push(`### ${line.label} — ${line.count}건 (${line.effect === 'left-out' ? '싣지 않음' : '목록에 이름만'})`, '')
    for (const example of line.examples) out.push(`- \`${example}\``)
    if (line.count > line.examples.length) out.push(`- … 그 밖에 ${line.count - line.examples.length}건`)
    out.push('')
  }
  return out.join('\n')
}

function sourceDocument(group: ReturnType<typeof bySource>[number]): string {
  return [`# ${group.name}`, '', group.rootPath === null ? '' : `원래 자리: \`${group.rootPath}\``, '', `자료 ${group.entries.length}건`, '', ...group.entries.map((entry) => itemLine(entry, '../')), ''].join('\n')
}

/** 내용이 다를 때만 씁니다. 썼으면 true */
function writeIfChanged(path: string, content: string): boolean {
  try {
    if (readFileSync(path, 'utf8') === content) return false
  } catch {
    // 없으면 씁니다.
  }
  writeFileSync(path, content, 'utf8')
  return true
}

export async function planIndexExport(deps: IndexExportDeps, scope: Scope): Promise<v1.IndexExportPlan> {
  const { rows, hasCategories } = await loadExportRows(deps.store.db, scope)
  const skipped = skipLinesOf(rows)
  const withText = rows.filter((row) => row.state === 'text').length
  const leftOut = rows.filter((row) => LEFT_OUT.has(row.state)).length
  return {
    defaultDir: defaultIndexDir(deps.home),
    total: rows.length,
    withText,
    listedOnly: rows.length - withText - leftOut,
    leftOut,
    sources: new Set(rows.filter((row) => !LEFT_OUT.has(row.state)).map((row) => row.sourceId)).size,
    categories: hasCategories,
    skipped,
    lastRun: await lastRunOf(deps.store.db, scope.workspaceId, 'index', null),
  }
}

export async function runIndexExport(deps: IndexExportDeps, scope: Scope, options: { dir?: string | undefined } = {}): Promise<v1.IndexExportResult> {
  const { store, home, extractor, clock } = deps
  const { dir, marker } = await prepareOutDir({
    home,
    db: store.db,
    workspaceId: scope.workspaceId,
    input: options.dir,
    fallback: defaultIndexDir(home),
    kind: 'index',
    owner: scope.workspaceId,
  })
  const before = (marker as IndexMarker | null)?.items ?? {}
  const beforeExtra = (marker as IndexMarker | null)?.extra ?? []

  const { rows, hasCategories } = await loadExportRows(store.db, scope)
  mkdirSync(join(dir, 'items'), { recursive: true })

  const listed: Listed[] = []
  const after: IndexMarker['items'] = {}
  let written = 0
  let unchanged = 0
  let asOf: number | null = null
  for (const row of rows) {
    if (LEFT_OUT.has(row.state)) continue
    asOf = Math.max(asOf ?? 0, row.receivedAt, row.derivationUpdatedAt ?? 0)
    if (row.state !== 'text') {
      listed.push({ row, file: null, summary: '' })
      continue
    }
    const file = itemFileOf(row)
    const fp = fingerprintOf(row)
    const known = before[row.id]
    if (known !== undefined && known.fp === fp && existsSync(join(dir, file))) {
      after[row.id] = known
      listed.push({ row, file, summary: known.summary })
      unchanged += 1
      continue
    }
    const read = await extractor.readText(scope, row.sha256)
    if (read.status !== 'ok') {
      // 장부에는 글이 있다고 적혀 있지만 파일을 읽지 못했습니다 — 목록에만 싣습니다.
      row.state = 'failed'
      row.failureReason = '읽어 낸 글 파일을 찾지 못함'
      listed.push({ row, file: null, summary: '' })
      continue
    }
    const summary = firstLineSummary(read.value.text)
    writeFileSync(join(dir, file), itemDocument(row, read.value.text, summary), 'utf8')
    after[row.id] = { fp, summary }
    listed.push({ row, file, summary })
    written += 1
  }

  // 이제 싣지 않는 자료의 파일을 지웁니다(표지에 적힌 우리 파일만, items/<자료 ID>.md 꼴만).
  let removed = 0
  for (const id of Object.keys(before)) {
    if (after[id] !== undefined || !/^itm_[0-9a-z_]+$/.test(id)) continue
    rmSync(join(dir, 'items', `${id}.md`), { force: true })
    removed += 1
  }

  const split = listed.length > INLINE_LIMIT
  const extra: string[] = []
  if (split) {
    mkdirSync(join(dir, 'sources'), { recursive: true })
    for (const group of bySource(listed)) {
      const file = `sources/${group.sourceId}.md`
      writeIfChanged(join(dir, file), sourceDocument(group))
      extra.push(file)
    }
  }
  for (const file of beforeExtra) {
    if (!extra.includes(file) && /^sources\/src_[0-9a-z_]+\.md$/.test(file)) rmSync(join(dir, file), { force: true })
  }

  // 목록에만 싣게 된 것(글 파일을 읽지 못한 것)까지 반영해 빠진 자료를 셉니다.
  const skipped = skipLinesOf(rows)
  writeIfChanged(join(dir, 'AGENTS.md'), agentsDocument(split, hasCategories))
  writeIfChanged(join(dir, 'index.md'), indexDocument(listed, skipped, split, asOf))

  const now = clock.now()
  const at = toIsoDateTimeKst(now)
  const nextMarker: IndexMarker = { tool: 'ragdb', kind: 'index', owner: scope.workspaceId, format: FORMAT, writtenAt: at, items: after, extra }
  writeFileSync(join(dir, MARKER_FILE), `${JSON.stringify(nextMarker)}\n`, 'utf8')

  const withText = listed.filter((entry) => entry.file !== null).length
  const leftOut = rows.filter((row) => LEFT_OUT.has(row.state)).length
  await recordRun(store, { workspaceId: scope.workspaceId, kind: 'index', datasetId: null, dir, at: now, numbers: { written, unchanged, removed, withText, listedOnly: listed.length - withText, leftOut } })
  return { dir, at, entryFiles: ['AGENTS.md', 'index.md'], written, unchanged, removed, withText, listedOnly: listed.length - withText, leftOut, skipped }
}
