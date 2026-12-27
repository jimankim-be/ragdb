/**
 * 데이터세트 — 자료를 고르는 조건에 이름을 붙인 묶음, 'RAG 로 만들 수 있는 상태' 점검표, 조각 나누기, jsonl 내보내기.
 *
 * 묶음은 자료 목록이 아니라 조건을 저장합니다. 자료를 더 받으면 조건에 맞는 것이 따라 들어옵니다.
 * 점검은 모델 없이 장부의 값만으로 합니다(읽기 상태 · 내용 해시 · 글자 수). 벡터 계산은 하지 않습니다.
 *
 * 내보내는 것(폴더 하나):
 *   chunks.jsonl    한 줄에 조각 하나 { id, text, metadata }
 *   dataset.json    무엇을 어떤 조건·설정으로 내보냈는지, 빠진 것
 *   README.md       사람이 읽는 설명
 * 내보내기에 들어가는 자료 = 조건에 잡힌 것 가운데 글이 있는 것, 같은 내용은 한 벌.
 * 비밀 값 의심 · 격리 · 뺀 자료는 들어가지 않습니다.
 */
import { createWriteStream, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { finished } from 'node:stream/promises'
import { v1 } from '@ragdb/contract'
import { RagdbError, toIsoDateKst, toIsoDateTimeKst, type Clock, type DataHome, type Extractor, type Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import { chunkText, estimateChunks } from './chunking.ts'
import { exportsRoot, MARKER_FILE, prepareOutDir, type ExportMarker } from './out-dir.ts'
import { LEFT_OUT, loadExportRows, skipLinesOf, type ExportRow, type ExportRows } from './rows.ts'
import { lastRunOf, newLocalId, recordRun, runsOf } from './runs.ts'

export interface DatasetDeps {
  store: Store
  home: DataHome
  extractor: Extractor
  clock: Clock
}

const SAMPLE_LINES = 50
const PREVIEW_CHUNKS = 200
const PICK_ITEMS = 100
const DEFAULT_CHUNK: v1.ChunkOptions = { maxChars: v1.CHUNK_MAX_DEFAULT, overlapChars: 0 }

// ───────────────────────────── 고르기 ─────────────────────────────

export function matchesRecipe(row: ExportRow, recipe: v1.DatasetRecipe): boolean {
  if (recipe.sourceIds.length > 0 && !recipe.sourceIds.includes(row.sourceId)) return false
  if (recipe.groups.length > 0 && !recipe.groups.includes(row.group)) return false
  if (recipe.exts.length > 0 && !recipe.exts.includes(row.extension === '' ? 'none' : row.extension)) return false
  if (recipe.categoryIds.length > 0 && !row.categories.some((category) => recipe.categoryIds.includes(category.id))) return false
  if (recipe.q !== '') {
    const hay = `${row.fileName} ${row.path}`.normalize('NFC').toLowerCase()
    for (const word of recipe.q.normalize('NFC').toLowerCase().split(/\s+/)) if (word !== '' && !hay.includes(word)) return false
  }
  return true
}

interface Selection {
  /** 조건에 잡힌 자료 전부 */
  all: ExportRow[]
  /** 내보내기에 들어가는 자료(글이 있고, 같은 내용은 먼저 받은 한 벌) */
  usable: ExportRow[]
  /** 같은 내용이 이미 들어가 빠지는 자료 */
  duplicates: ExportRow[]
}

export function selectRows(rows: readonly ExportRow[], recipe: v1.DatasetRecipe): Selection {
  const all = rows.filter((row) => matchesRecipe(row, recipe))
  const seen = new Set<string>()
  const usable: ExportRow[] = []
  const duplicates: ExportRow[] = []
  for (const row of [...all].sort((a, b) => a.receivedAt - b.receivedAt || a.id.localeCompare(b.id))) {
    if (row.state !== 'text') continue
    if (seen.has(row.sha256)) duplicates.push(row)
    else {
      seen.add(row.sha256)
      usable.push(row)
    }
  }
  return { all, usable, duplicates }
}

function recipeTextOf(recipe: v1.DatasetRecipe, rows: readonly ExportRow[]): string[] {
  const sourceNames = new Map(rows.map((row) => [row.sourceId, row.sourceName]))
  const categoryNames = new Map(rows.flatMap((row) => row.categories.map((category) => [category.id, category.name] as const)))
  const lines: string[] = []
  if (recipe.sourceIds.length > 0) lines.push(`수집 경로: ${recipe.sourceIds.map((id) => sourceNames.get(id) ?? id).join(', ')}`)
  if (recipe.categoryIds.length > 0) lines.push(`카테고리: ${recipe.categoryIds.map((id) => categoryNames.get(id) ?? id).join(', ')}`)
  if (recipe.groups.length > 0) lines.push(`종류: ${recipe.groups.map((group) => v1.TYPE_GROUP_LABEL[group]).join(', ')}`)
  if (recipe.exts.length > 0) lines.push(`확장자: ${recipe.exts.map((ext) => (ext === 'none' ? '(없음)' : `.${ext}`)).join(', ')}`)
  if (recipe.q !== '') lines.push(`이름·경로에 '${recipe.q}'`)
  return lines.length === 0 ? ['조건 없음 — 볼 수 있는 자료 전부'] : lines
}

// ───────────────────────────── 준비 상태 ─────────────────────────────

const LENGTH_BUCKETS: Array<{ key: v1.LengthBucket['key']; label: string; below: number }> = [
  { key: 'tiny', label: '200자 미만', below: 200 },
  { key: 'short', label: '200 ~ 2천 자', below: 2_000 },
  { key: 'medium', label: '2천 ~ 2만 자', below: 20_000 },
  { key: 'long', label: '2만 ~ 20만 자', below: 200_000 },
  { key: 'huge', label: '20만 자 이상', below: Number.POSITIVE_INFINITY },
]

/** 고른 조건을 자료 목록 화면의 조건으로 옮깁니다(살펴보러 가는 링크). 수집 경로 하나일 때만 좁힙니다 */
function itemsLink(recipe: v1.DatasetRecipe, extra: string): string {
  const source = recipe.sourceIds.length === 1 ? `&sourceId=${recipe.sourceIds[0] as string}` : ''
  return `/organize/items?${extra}${source}`
}

export function readinessOf(selection: Selection, recipe: v1.DatasetRecipe, chunk: v1.ChunkOptions): v1.DatasetReadiness {
  const { all, usable, duplicates } = selection
  const countOf = (...states: v1.ExportState[]): number => all.filter((row) => states.includes(row.state)).length
  const failed = countOf('failed')
  const pending = countOf('pending')
  const noText = countOf('info-only', 'empty')
  const hidden = all.filter((row) => LEFT_OUT.has(row.state)).length

  const lengths = usable.map((row) => row.chars).sort((a, b) => a - b)
  const totalChars = lengths.reduce((sum, chars) => sum + chars, 0)
  const buckets = LENGTH_BUCKETS.map((bucket, index) => ({
    key: bucket.key,
    label: bucket.label,
    count: lengths.filter((chars) => chars < bucket.below && chars >= (index === 0 ? 0 : (LENGTH_BUCKETS[index - 1] as { below: number }).below)).length,
  }))
  const tiny = buckets[0]?.count ?? 0
  const chunkEstimate = usable.reduce((sum, row) => sum + estimateChunks(row.chars, chunk), 0)
  const median = lengths.length === 0 ? 0 : (lengths[Math.floor((lengths.length - 1) / 2)] as number)

  const checks: v1.ReadinessCheck[] = [
    {
      key: 'has-items',
      label: '내보낼 글이 있는가',
      status: usable.length > 0 ? 'pass' : 'fail',
      count: usable.length,
      detail:
        all.length === 0
          ? '조건에 잡힌 자료가 없습니다. 조건을 넓혀 주세요.'
          : usable.length === 0
            ? `조건에 잡힌 ${all.length}건 가운데 글이 있는 자료가 없습니다.`
            : `조건에 잡힌 ${all.length}건 가운데 ${usable.length}건의 글을 내보냅니다.`,
      goto: null,
    },
    {
      key: 'read-failed',
      label: '읽기 실패',
      status: failed === 0 ? 'pass' : 'warn',
      count: failed,
      detail: failed === 0 ? '읽기에 실패한 자료가 없습니다.' : `${failed}건은 글을 읽어 내지 못해 빠집니다(암호 · 손상 · 지원하지 않는 형식 등).`,
      goto: failed === 0 ? null : itemsLink(recipe, 'read=failed'),
    },
    {
      key: 'not-read',
      label: '아직 읽지 않음',
      status: pending === 0 ? 'pass' : 'warn',
      count: pending,
      detail: pending === 0 ? '모두 읽기를 마쳤습니다.' : `${pending}건은 아직 읽는 중이거나 읽기를 기다립니다. 끝난 뒤에 내보내면 들어갑니다.`,
      goto: pending === 0 ? null : itemsLink(recipe, 'read=pending'),
    },
    {
      key: 'no-text',
      label: '글이 없는 자료',
      status: 'pass',
      count: noText,
      detail: noText === 0 ? '글이 없는 자료가 없습니다.' : `${noText}건은 글을 읽어 낼 수 없는 형식(그림 · 영상 · 설치 파일 등)이거나 빈 글이라 빠집니다. 문제는 아닙니다.`,
      goto: noText === 0 ? null : itemsLink(recipe, 'read=info-only'),
    },
    {
      key: 'duplicates',
      label: '같은 내용의 중복',
      status: duplicates.length === 0 ? 'pass' : 'warn',
      count: duplicates.length,
      detail: duplicates.length === 0 ? '내용이 완전히 같은 자료가 없습니다.' : `${duplicates.length}건은 내용이 다른 자료와 글자 하나까지 같습니다. 내보낼 때 먼저 받은 한 벌만 싣습니다.`,
      goto: duplicates.length === 0 ? null : '/organize/duplicates',
    },
    {
      key: 'secret',
      label: '비밀 값 의심 · 격리',
      status: hidden === 0 ? 'pass' : 'warn',
      count: hidden,
      detail: hidden === 0 ? '비밀 값으로 의심되거나 격리된 자료가 없습니다.' : `${hidden}건은 비밀 값 의심 · 격리 · 뺀 자료라 내보내지 않습니다. 넣으려면 격리 구역에서 먼저 판정해 주세요.`,
      goto: hidden === 0 ? null : '/organize/quarantine',
    },
    {
      key: 'lengths',
      label: '글 길이',
      status: usable.length > 0 && tiny * 2 > usable.length ? 'warn' : 'pass',
      count: tiny,
      detail:
        usable.length === 0
          ? '잴 글이 없습니다.'
          : `모두 ${totalChars.toLocaleString('ko-KR')}자, 가운데 값 ${median.toLocaleString('ko-KR')}자, 가장 긴 글 ${(lengths[lengths.length - 1] ?? 0).toLocaleString('ko-KR')}자. 200자 미만의 짧은 글이 ${tiny}건입니다` +
            (tiny * 2 > usable.length ? ' — 절반이 넘습니다. 찾기에 쓸 내용이 적을 수 있습니다.' : '.'),
      goto: null,
    },
    {
      key: 'chunks',
      label: '조각 수(어림)',
      status: 'pass',
      count: chunkEstimate,
      detail: `조각 하나 ${chunk.maxChars.toLocaleString('ko-KR')}자 한도${chunk.overlapChars > 0 ? `, ${chunk.overlapChars}자 겹침` : ''}로 나누면 ${chunkEstimate.toLocaleString('ko-KR')}개쯤 됩니다. 정확한 수는 내보낼 때 나옵니다.`,
      goto: null,
    },
  ]

  const verdict: v1.DatasetReadiness['verdict'] = all.length === 0 ? 'empty' : usable.length === 0 ? 'not-ready' : 'ready'
  const warns = checks.filter((check) => check.status === 'warn').length
  const verdictText =
    verdict === 'empty'
      ? '조건에 잡힌 자료가 없습니다'
      : verdict === 'not-ready'
        ? '내보낼 글이 없습니다 — 글이 있는 자료가 잡히게 조건을 바꿔 주세요'
        : warns === 0
          ? `내보낼 수 있습니다 — 자료 ${usable.length}건, 조각 ${chunkEstimate.toLocaleString('ko-KR')}개쯤`
          : `내보낼 수 있습니다 — 자료 ${usable.length}건, 조각 ${chunkEstimate.toLocaleString('ko-KR')}개쯤 · 알아 둘 것 ${warns}가지`
  return {
    verdict,
    verdictText,
    items: all.length,
    usable: usable.length,
    checks,
    lengths: { buckets, totalChars, median, max: lengths[lengths.length - 1] ?? 0 },
    chunkEstimate,
    chunk,
    decidedBy: 'rule',
  }
}

function sampleOf(selection: Selection): v1.DatasetItemLine[] {
  const usable = new Set(selection.usable.map((row) => row.id))
  const duplicate = new Set(selection.duplicates.map((row) => row.id))
  const rank = (row: ExportRow): number => (usable.has(row.id) ? 0 : duplicate.has(row.id) ? 1 : 2)
  return [...selection.all]
    .sort((a, b) => rank(a) - rank(b) || a.sourceName.localeCompare(b.sourceName) || a.path.localeCompare(b.path))
    .slice(0, SAMPLE_LINES)
    .map((row) => {
      const state: v1.DatasetItemLine['state'] = duplicate.has(row.id) ? 'duplicate' : row.state
      return {
        id: row.id,
        name: row.fileName,
        path: row.path,
        sourceName: row.sourceName,
        state,
        stateLabel: state === 'duplicate' ? '같은 내용이 또 있음' : v1.EXPORT_STATE_LABEL[state],
        chars: row.chars,
      }
    })
}

// ───────────────────────────── 고를 수 있는 조건 ─────────────────────────────

export async function datasetOptions(deps: DatasetDeps, scope: Scope): Promise<v1.DatasetOptions> {
  const { rows } = await loadExportRows(deps.store.db, scope)
  const tally = (keyOf: (row: ExportRow) => Array<[string, string]>): v1.DatasetOptionLine[] => {
    const map = new Map<string, v1.DatasetOptionLine>()
    for (const row of rows) {
      for (const [key, label] of keyOf(row)) {
        const line = map.get(key) ?? { key, label, count: 0 }
        line.count += 1
        map.set(key, line)
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  }
  return {
    total: rows.length,
    sources: tally((row) => [[row.sourceId, row.sourceName]]),
    groups: tally((row) => [[row.group, v1.TYPE_GROUP_LABEL[row.group]]]),
    exts: tally((row) => [[row.extension === '' ? 'none' : row.extension, row.extension === '' ? '(확장자 없음)' : `.${row.extension}`]]).slice(0, 60),
    categories: tally((row) => row.categories.map((category): [string, string] => [category.id, category.name])),
  }
}

// ───────────────────────────── 장부 ─────────────────────────────

interface DatasetRecord {
  id: string
  name: string
  note: string
  recipe: v1.DatasetRecipe
  chunk: v1.ChunkOptions
  createdAt: number
  updatedAt: number
}

function recordOf(row: { id: string; name: string; note: string; recipe_json: string; chunk_json: string; created_at: number; updated_at: number }): DatasetRecord {
  // 저장해 둔 값도 스키마로 다시 읽습니다(칸이 늘어도 기본값이 채워지게).
  const recipe = v1.DatasetRecipe.safeParse(JSON.parse(row.recipe_json))
  const chunk = v1.ChunkOptions.safeParse(JSON.parse(row.chunk_json))
  return {
    id: row.id,
    name: row.name,
    note: row.note,
    recipe: recipe.success ? recipe.data : v1.DatasetRecipe.parse({}),
    chunk: chunk.success ? chunk.data : DEFAULT_CHUNK,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

async function loadRecord(db: Store['db'], scope: Scope, id: string): Promise<DatasetRecord> {
  const row = await db
    .selectFrom('dataset')
    .selectAll()
    .where('workspace_id', '=', scope.workspaceId)
    .where('id', '=', id)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  if (row === undefined) throw new RagdbError('not_found', `데이터세트를 찾지 못했습니다: ${id}`)
  return recordOf(row)
}

/** 이 데이터세트의 조건. 없거나 지웠으면 not_found */
export async function datasetRecipe(db: Store['db'], scope: Scope, id: string): Promise<v1.DatasetRecipe> {
  return (await loadRecord(db, scope, id)).recipe
}

async function summaryOf(deps: DatasetDeps, scope: Scope, record: DatasetRecord, loaded: ExportRows): Promise<{ summary: v1.DatasetSummary; selection: Selection; readiness: v1.DatasetReadiness }> {
  const selection = selectRows(loaded.rows, record.recipe)
  const readiness = readinessOf(selection, record.recipe, record.chunk)
  return {
    selection,
    readiness,
    summary: {
      id: record.id,
      name: record.name,
      note: record.note,
      recipe: record.recipe,
      recipeText: recipeTextOf(record.recipe, loaded.rows),
      chunk: record.chunk,
      createdAt: toIsoDateTimeKst(record.createdAt),
      updatedAt: toIsoDateTimeKst(record.updatedAt),
      items: selection.all.length,
      usable: selection.usable.length,
      verdict: readiness.verdict,
      lastExport: await lastRunOf(deps.store.db, scope.workspaceId, 'dataset', record.id),
    },
  }
}

export function defaultDatasetDir(home: DataHome, id: string): string {
  return join(exportsRoot(home), 'datasets', id)
}

export async function listDatasets(deps: DatasetDeps, scope: Scope): Promise<v1.DatasetListResponse> {
  const loaded = await loadExportRows(deps.store.db, scope)
  const rows = await deps.store.db
    .selectFrom('dataset')
    .selectAll()
    .where('workspace_id', '=', scope.workspaceId)
    .where('deleted_at', 'is', null)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute()
  const datasets: v1.DatasetSummary[] = []
  for (const row of rows) datasets.push((await summaryOf(deps, scope, recordOf(row), loaded)).summary)
  return { datasets, totalItems: loaded.rows.length }
}

export async function previewDataset(deps: DatasetDeps, scope: Scope, body: v1.DatasetPreviewBody): Promise<v1.DatasetPreviewResponse> {
  const loaded = await loadExportRows(deps.store.db, scope)
  const selection = selectRows(loaded.rows, body.recipe)
  return {
    recipeText: recipeTextOf(body.recipe, loaded.rows),
    readiness: readinessOf(selection, body.recipe, body.chunk ?? DEFAULT_CHUNK),
    sample: sampleOf(selection),
  }
}

export async function getDataset(deps: DatasetDeps, scope: Scope, id: string): Promise<v1.DatasetDetail> {
  const record = await loadRecord(deps.store.db, scope, id)
  const loaded = await loadExportRows(deps.store.db, scope)
  const { summary, selection, readiness } = await summaryOf(deps, scope, record, loaded)
  return {
    ...summary,
    readiness,
    sample: sampleOf(selection),
    defaultExportDir: defaultDatasetDir(deps.home, record.id),
    exports: await runsOf(deps.store.db, scope.workspaceId, 'dataset', record.id, 10),
  }
}

async function assertNameFree(deps: DatasetDeps, scope: Scope, name: string, exceptId: string | null): Promise<void> {
  const rows = await deps.store.db.selectFrom('dataset').select(['id', 'name']).where('workspace_id', '=', scope.workspaceId).where('deleted_at', 'is', null).execute()
  if (rows.some((row) => row.id !== exceptId && row.name.trim().toLowerCase() === name.trim().toLowerCase())) {
    throw new RagdbError('conflict', `같은 이름의 데이터세트가 이미 있습니다: ${name}`)
  }
}

export async function createDataset(deps: DatasetDeps, scope: Scope, body: v1.CreateDatasetBody): Promise<v1.DatasetDetail> {
  await assertNameFree(deps, scope, body.name, null)
  const now = deps.clock.now()
  const id = newLocalId('dst_', now)
  await deps.store.write(async (trx) => {
    await trx
      .insertInto('dataset')
      .values({
        id,
        workspace_id: scope.workspaceId,
        name: body.name,
        note: body.note,
        recipe_json: JSON.stringify(body.recipe),
        chunk_json: JSON.stringify(body.chunk ?? DEFAULT_CHUNK),
        created_at: now,
        updated_at: now,
        deleted_at: null,
      })
      .execute()
  })
  return getDataset(deps, scope, id)
}

export async function updateDataset(deps: DatasetDeps, scope: Scope, id: string, body: v1.UpdateDatasetBody): Promise<v1.DatasetDetail> {
  const record = await loadRecord(deps.store.db, scope, id)
  if (body.name !== undefined) await assertNameFree(deps, scope, body.name, id)
  await deps.store.write(async (trx) => {
    await trx
      .updateTable('dataset')
      .set({
        name: body.name ?? record.name,
        note: body.note ?? record.note,
        recipe_json: JSON.stringify(body.recipe ?? record.recipe),
        chunk_json: JSON.stringify(body.chunk ?? record.chunk),
        updated_at: deps.clock.now(),
      })
      .where('workspace_id', '=', scope.workspaceId)
      .where('id', '=', id)
      .execute()
  })
  return getDataset(deps, scope, id)
}

/** 묶음의 정의만 지웁니다. 자료와 써 낸 파일은 건드리지 않습니다 */
export async function deleteDataset(deps: DatasetDeps, scope: Scope, id: string): Promise<v1.DatasetDeleteResponse> {
  await loadRecord(deps.store.db, scope, id)
  await deps.store.write(async (trx) => {
    await trx.updateTable('dataset').set({ deleted_at: deps.clock.now() }).where('workspace_id', '=', scope.workspaceId).where('id', '=', id).execute()
  })
  return { id, deleted: true }
}

// ───────────────────────────── 조각 미리 보기 ─────────────────────────────

export async function datasetChunks(deps: DatasetDeps, scope: Scope, id: string, query: v1.DatasetChunksQuery): Promise<v1.DatasetChunksResponse> {
  const record = await loadRecord(deps.store.db, scope, id)
  const chunk = v1.ChunkOptions.safeParse({ maxChars: query.maxChars ?? record.chunk.maxChars, overlapChars: query.overlapChars ?? record.chunk.overlapChars })
  if (!chunk.success) throw new RagdbError('invalid_input', '조각 설정의 값이 올바르지 않습니다: 겹치는 글자 수는 한도의 절반 이하여야 합니다')
  const loaded = await loadExportRows(deps.store.db, scope)
  const { usable } = selectRows(loaded.rows, record.recipe)
  const items = usable.slice(0, PICK_ITEMS).map((row) => ({ id: row.id, name: row.fileName, chars: row.chars }))
  const picked = query.itemId === undefined ? usable[0] : usable.find((row) => row.id === query.itemId)
  if (query.itemId !== undefined && picked === undefined) throw new RagdbError('not_found', `이 데이터세트에 글이 실리는 자료가 아닙니다: ${query.itemId}`)
  if (picked === undefined) return { itemId: null, name: null, chunk: chunk.data, chars: 0, total: 0, chunks: [], items }
  const read = await deps.extractor.readText(scope, picked.sha256)
  if (read.status !== 'ok') throw new RagdbError('not_found', `읽어 낸 글을 찾지 못했습니다: ${picked.fileName}`)
  const chunks = chunkText(read.value.text, chunk.data)
  return {
    itemId: picked.id,
    name: picked.fileName,
    chunk: chunk.data,
    chars: read.value.text.length,
    total: chunks.length,
    chunks: chunks.slice(0, PREVIEW_CHUNKS),
    items,
  }
}

// ───────────────────────────── jsonl 내보내기 ─────────────────────────────

function readmeOf(record: DatasetRecord, recipeText: string[], result: { items: number; chunks: number; chars: number; at: string }, skipped: readonly v1.ExportSkipLine[]): string {
  return [
    `# ${record.name}`,
    '',
    ...(record.note === '' ? [] : [record.note, '']),
    `ragdb 가 내보낸 데이터세트입니다. 내보낸 때 ${result.at}.`,
    '',
    `- 자료 ${result.items}건 · 조각 ${result.chunks}개 · 글자 ${result.chars}자`,
    `- 조각 설정: 한도 ${record.chunk.maxChars}자, 겹침 ${record.chunk.overlapChars}자(제목과 문단 경계에서 나눔)`,
    '- 벡터(임베딩)는 들어 있지 않습니다. `chunks.jsonl` 의 `text` 를 쓰는 쪽에서 계산합니다.',
    '',
    '## 고른 조건',
    '',
    ...recipeText.map((line) => `- ${line}`),
    '',
    '## 파일',
    '',
    '- `chunks.jsonl` 한 줄에 조각 하나: `{ "id", "text", "metadata" }`',
    '  - `metadata`: `item_id` · `title` · `source` · `path` · `origin`(원본 자리) · `sha256` · `revision` · `kind` · `chunk_index` · `chunk_total` · `headings`(제목의 길) · `page` · `chars` · `categories` · `modified`',
    '- `dataset.json` 조건 · 설정 · 숫자 · 빠진 것',
    '',
    '## 빠진 것',
    '',
    ...(skipped.length === 0 ? ['없습니다.'] : skipped.map((line) => `- ${line.label}: ${line.count}건`)),
    '',
  ].join('\n')
}

export async function exportDataset(deps: DatasetDeps, scope: Scope, id: string, body: v1.DatasetExportBody): Promise<v1.DatasetExportResult> {
  const { store, home, extractor, clock } = deps
  const record = await loadRecord(deps.store.db, scope, id)
  const loaded = await loadExportRows(store.db, scope)
  const selection = selectRows(loaded.rows, record.recipe)
  if (selection.usable.length === 0) throw new RagdbError('conflict', '내보낼 글이 없습니다. 준비 상태 점검표를 확인해 주세요.')

  const { dir } = await prepareOutDir({ home, db: store.db, workspaceId: scope.workspaceId, input: body.dir, fallback: defaultDatasetDir(home, id), kind: 'dataset', owner: id })

  const tmpPath = join(dir, 'chunks.jsonl.tmp')
  const stream = createWriteStream(tmpPath, { encoding: 'utf8' })
  let items = 0
  let chunkCount = 0
  let chars = 0
  for (const row of selection.usable) {
    const read = await extractor.readText(scope, row.sha256)
    if (read.status !== 'ok') {
      row.state = 'failed'
      row.failureReason = '읽어 낸 글 파일을 찾지 못함'
      continue
    }
    const chunks = chunkText(read.value.text, record.chunk)
    if (chunks.length === 0) {
      row.state = 'empty'
      continue
    }
    items += 1
    for (const chunk of chunks) {
      const line = {
        id: `${row.id}#${row.revisionSeq}#${chunk.index}`,
        text: chunk.text,
        metadata: {
          dataset_id: record.id,
          dataset: record.name,
          item_id: row.id,
          title: row.fileName,
          source: row.sourceName,
          path: row.path,
          origin: row.origin,
          sha256: row.sha256,
          revision: row.revisionSeq,
          kind: row.kind,
          extension: row.extension,
          chunk_index: chunk.index,
          chunk_total: chunks.length,
          headings: chunk.headings,
          page: chunk.page,
          chars: chunk.chars,
          categories: row.categories.map((category) => category.name),
          modified: row.mtimeMs === null ? null : toIsoDateKst(row.mtimeMs),
          processor: `${row.processor ?? ''}@${row.processorVersion ?? ''}`,
        },
      }
      if (!stream.write(`${JSON.stringify(line)}\n`)) await new Promise<void>((resolve) => stream.once('drain', resolve))
      chunkCount += 1
      chars += chunk.chars
    }
  }
  stream.end()
  await finished(stream)
  renameSync(tmpPath, join(dir, 'chunks.jsonl'))

  const now = clock.now()
  const at = toIsoDateTimeKst(now)
  const skipped = skipLinesOf(selection.all, selection.duplicates)
  const recipeText = recipeTextOf(record.recipe, loaded.rows)
  const manifest = {
    tool: 'ragdb',
    format: 1,
    dataset: { id: record.id, name: record.name, note: record.note },
    exportedAt: at,
    recipe: record.recipe,
    recipeText,
    chunk: { ...record.chunk, split: 'heading-paragraph' },
    numbers: { items, chunks: chunkCount, chars, matched: selection.all.length },
    skipped: skipped.map((line) => ({ state: line.state, label: line.label, count: line.count })),
    // 벡터는 계산하지 않았습니다. 임베딩을 맡은 쪽이 여기에 모델과 차원을 적습니다.
    vectors: { state: 'none', model: null },
    files: ['chunks.jsonl', 'dataset.json', 'README.md'],
  }
  writeFileSync(join(dir, 'dataset.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  writeFileSync(join(dir, 'README.md'), readmeOf(record, recipeText, { items, chunks: chunkCount, chars, at }, skipped), 'utf8')
  const marker: ExportMarker = { tool: 'ragdb', kind: 'dataset', owner: record.id, format: 1, writtenAt: at }
  writeFileSync(join(dir, MARKER_FILE), `${JSON.stringify(marker)}\n`, 'utf8')

  await recordRun(store, { workspaceId: scope.workspaceId, kind: 'dataset', datasetId: record.id, dir, at: now, numbers: { items, chunks: chunkCount, chars } })
  return { dir, at, files: manifest.files, items, chunks: chunkCount, chars, skipped }
}
