import type { HomeOverview } from '@/api/home'
import type { ItemDetail, ItemListResponse } from '@/api/items'
import type { BatchList, SourceDetail, SourceList, SourceView } from '@/api/sources'
import type { ItemListRow } from '@/model/item'
import type { Batch } from '@/model/source'
import type {
  CreateSourceResponse,
  PreviewSourceResponse,
  ReceiveSourceResponse,
  SearchResponse,
  StatusBatch,
  StatusResponse,
} from '../api/v1'

/**
 * 시험의 본보기 응답. 가상 자료(service/fixtures/library-docs)로 받은 값을 옮긴 것이다.
 * 화면 형식(Source, Batch, ItemRow …)의 칸 가운데 화면이 읽지 않는 칸은 형식만 맞춘 값이다.
 */

export const SOURCE_ID = 'src_01mamgve5prbnerae6g6jvf0dy'
export const BATCH_ID = 'bat_01mamgvkcm6v60ah49fdcdxxev'
export const ITEM_ID = 'itm_01mamgw0example0000000001'
export const LOCATION = 'C:/sandbox/library-docs'

/** 형식의 이름 붙은 ID 를 시험 값으로 만들 때만 쓴다 */
function as<T>(value: unknown): T {
  return value as T
}

export const registered: CreateSourceResponse = {
  sourceId: SOURCE_ID,
  created: true,
  name: 'library-docs',
  location: LOCATION,
  kind: 'folder',
  method: 'drop',
  storage: 'copied',
  scanMode: 'walk',
  scope: null,
}

export const preview: PreviewSourceResponse = {
  sourceId: SOURCE_ID,
  scanMode: 'walk',
  repos: 0,
  total: { count: 21, bytes: 24710 },
  receive: { count: 18, bytes: 24710 },
  skipped: [
    { key: 'empty-file', label: '0바이트 파일', count: 1, bytes: 0 },
    { key: 'os-temp-file', label: '운영체제·편집기 임시 파일', count: 2, bytes: null },
  ],
  extraBytes: 24710,
}

export const received: ReceiveSourceResponse = {
  sourceId: SOURCE_ID,
  batchId: BATCH_ID,
  batchNo: 1,
  stage: 'receiving',
}

export function statusBatch(over: Partial<StatusBatch> = {}): StatusBatch {
  return {
    batchId: BATCH_ID,
    batchNo: 1,
    sourceId: SOURCE_ID,
    stage: 'receiving',
    entries: { pending: 18, received: 0, already_had: 0, excluded: 3, not_received: 0 },
    jobs: { total: 1, done: 0, failed: 0, blocked: 0, active: 1 },
    progress: { done: 3, total: 21 },
    ...over,
  }
}

export function status(batches: StatusBatch[] = []): StatusResponse {
  return { batches, extractors: [], embedding: { state: 'none', model: null }, llm: { state: 'off' }, blockedParts: [] }
}

export const receipt: Batch['receipt'] = {
  scanned: 21,
  notReceived: 3,
  notReceivedLines: [
    { key: 'empty-file', label: '0바이트 파일', count: 1 },
    { key: 'os-temp-file', label: '운영체제·편집기 임시 파일', count: 2 },
  ],
  received: 18,
  alreadyHad: 0,
  excluded: 0,
  excludedLines: [],
  readFailed: 4,
  readFailedLines: [
    { key: 'corrupt', label: '손상', count: 1 },
    { key: 'password', label: '암호 걸림', count: 1 },
    { key: 'unsupported', label: '지원하지 않는 형식', count: 2 },
  ],
}

export function batch(over: Partial<Batch> = {}): Batch {
  return {
    id: as(BATCH_ID),
    no: 1,
    sourceId: as(SOURCE_ID),
    method: 'drop',
    label: 'library-docs/',
    startedAt: '2026-12-25T10:02:00+09:00',
    finishedAt: '2026-12-25T10:02:30+09:00',
    by: { type: 'auto' },
    status: 'done',
    receipt,
    verdict: null,
    ...over,
  }
}

export function sourceView(over: Partial<SourceView> = {}): SourceView {
  return {
    id: as(SOURCE_ID),
    name: 'library-docs',
    kind: 'folder',
    layer: 'manual',
    method: 'drop',
    provider: null,
    location: LOCATION,
    status: 'ok',
    statusText: '',
    storage: 'copied',
    funnel: { raw: 18, readFailed: 4, excluded: 0, read: 14, unclassified: 0, classified: 0 },
    period: null,
    addedAt: '2026-12-25T10:01:00+09:00',
    lastReceivedAt: '2026-12-25T10:02:30+09:00',
    autoSync: null,
    permissions: [],
    preview: null,
    facts: [],
    warnings: [],
    repoIds: [],
    mcp: null,
    ownerId: as('mem_owner'),
    progress: null,
    pending: { read: 0, classify: 0 },
    listRows: 0,
    batchCount: 1,
    ...over,
  }
}

export function sourceList(sources: SourceView[] = [sourceView()]): SourceList {
  return { sources, total: { sources: sources.length, raw: 18 } }
}

export function sourceDetail(over: Partial<SourceView> = {}): SourceDetail {
  return { source: sourceView(over), batches: [batch()] }
}

export function batchList(batches: Batch[] = [batch()]): BatchList {
  return { batches, latestBatchId: null }
}

export function itemRow(over: Partial<ItemListRow> = {}): ItemListRow {
  return {
    id: as(ITEM_ID),
    featured: false,
    title: '연체료 규정.docx',
    titleFrom: 'filename',
    fileName: '연체료 규정.docx',
    kind: 'document/docx',
    sourceId: as(SOURCE_ID),
    path: '규정/연체료 규정.docx',
    batchId: as(BATCH_ID),
    date: null,
    receivedAt: '2026-12-25T10:02:10+09:00',
    sizeBytes: 1500,
    storage: 'copied',
    readStatus: 'read',
    readFailure: null,
    // 글을 읽어 낸 줄에는 품질이 늘 있다(비어 있으면 '파일 정보만'인 줄이다).
    readQuality: 'good',
    categoryId: null,
    classification: 'unclassified',
    decidedBy: null,
    unclassifiedReason: null,
    candidateId: null,
    projectId: null,
    repoId: null,
    mainPartyId: null,
    summaryKind: 'none',
    sensitive: null,
    quarantine: null,
    duplicateGroup: null,
    versionChain: null,
    canonical: null,
    parentId: null,
    mailCount: null,
    attachmentCount: 0,
    changedAt: null,
    datasetIds: [],
    ownerId: as('mem_owner'),
    visibility: 'private',
    represents: 1,
    progress: 'waiting-classify',
    ...over,
  }
}

export function itemList(rows: ItemListRow[] = [itemRow()], total = rows.length): ItemListResponse {
  return {
    rows,
    total,
    available: total,
    page: 1,
    pageSize: 50,
    facets: {
      kind: [
        { key: 'document', label: '문서', count: total },
        { key: 'code', label: '코드', count: 0 },
      ],
      state: [
        { key: 'waiting', label: '아직 처리 전', count: total },
        { key: 'failed', label: '읽기 실패', count: 0 },
      ],
      classification: [],
      source: [{ key: SOURCE_ID, label: 'library-docs', count: total }],
    },
  }
}

export const BODY = '# 연체료 규정\n\n반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.\n'

export function itemDetail(over: Partial<ItemDetail> = {}, row: Partial<ItemListRow> = {}): ItemDetail {
  return {
    row: itemRow(row),
    hasBody: true,
    raws: [],
    card: null,
    curated: {
      itemId: as(ITEM_ID),
      path: 'curated/items/itm.md',
      markdown: BODY,
      corrections: [],
      builtAt: '2026-12-25',
      tokenEstimate: 30,
    },
    why: null,
    similar: [],
    parent: null,
    children: [],
    duplicateGroup: null,
    versionChain: null,
    versions: [],
    ...over,
  }
}

export function searchResult(over: Partial<SearchResponse> = {}): SearchResponse {
  return {
    q: '연체료',
    total: 6,
    limit: 20,
    offset: 0,
    rows: [
      {
        itemId: ITEM_ID,
        revisionId: 'rev_01example',
        sourceId: SOURCE_ID,
        title: '연체료 규정.docx',
        path: '규정/연체료 규정.docx',
        kind: 'document/docx',
        score: 0.000002,
        snippets: [
          { text: '# 연체료 규정', matches: [[2, 5]], start: 0, line: 1 },
          { text: '반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.', matches: [[22, 25]], start: 10, line: 3 },
        ],
      },
    ],
    ...over,
  }
}

/** 홈 응답. 화면이 읽지 않아야 하는 칸에는 눈에 띄는 표지 글을 넣어, 화면에 새지 않는지 시험이 본다 */
export const HIDDEN = {
  moment: '표지-장면-설명',
  effort: '표지-약 3분',
  then: '표지-다른 수집 경로 연결하기',
}

export function home(over: Partial<HomeOverview> = {}): HomeOverview {
  return {
    scene: as('first-drop'),
    moment: HIDDEN.moment,
    now: '2026-12-25T10:05:00+09:00',
    funnel: {
      raw: 18,
      read: 14,
      readFailed: 4,
      excluded: 0,
      pendingRead: 0,
      cardDone: 0,
      classified: 0,
      unclassified: 0,
      pendingClassify: 14,
      inDatasets: 0,
    },
    raw: {
      total: 18,
      sourceCount: 1,
      sources: [{ sourceId: as(SOURCE_ID), name: 'library-docs', status: 'ok', raw: 18 }],
    },
    waiting: { total: 14, pendingRead: 0, pendingClassify: 14, unclassified: 0 },
    questions: { total: 0, mandatory: 0, itemCount: 0, items: [] },
    datasets: [],
    inDatasets: 0,
    job: null,
    activity: [
      {
        id: as('act_1'),
        at: '2026-12-25T10:02:30+09:00',
        actor: { type: 'auto' },
        kind: 'ingest',
        text: '묶음 #1 을 받았습니다(18건)',
        itemCount: 18,
        undoable: false,
        undone: false,
      } as HomeOverview['activity'][number],
    ],
    activityTotal: 1,
    attention: [
      { key: 'read-failed', text: '읽기 실패 4건', goto: '/organize/quarantine', onlyWhenLlmOn: false },
      { key: 'secret-suspect', text: '비밀 값 의심 1건', goto: '/organize/quarantine', onlyWhenLlmOn: false },
    ],
    nextAction: {
      text: '읽기 실패 4건 살펴보기',
      effectText: '읽지 못한 까닭을 알 수 있습니다',
      effortText: HIDDEN.effort,
      goto: '/organize/quarantine',
    },
    thenAction: HIDDEN.then,
    ...over,
  }
}
