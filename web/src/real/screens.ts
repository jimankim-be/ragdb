import type { ComponentType } from 'react'
import { matchPath } from 'react-router'
import { SCREEN_GROUPS, SCREENS, type ScreenEntry } from '@/screens/registry'

/**
 * 화면 표.
 *
 * 등록부(@/screens/registry)의 화면 가운데 **실제 화면이 있는 것만** REAL_SCREENS 에 적는다.
 * 여기에 없는 등록부 화면은 주소 표(routes.tsx)가 모두 '아직 없음' 화면(NotYet)에 잇는다.
 * 화면을 새로 만들면 이 표에 한 줄 더하면 된다. 등록부 파일은 고치지 않는다.
 */
type ScreenLoader = () => Promise<ComponentType>

export const REAL_SCREENS: Partial<Record<string, ScreenLoader>> = {
  S02: () => import('./pages/Home').then((m) => m.Home),
  // 넣기 — 이 PC에서 찾은 곳(+ 폴더 탐색기, 접힌 경로 칸)
  S03: () => import('./pages/survey/Places').then((m) => m.Places),
  S04: () => import('./pages/Sources').then((m) => m.Sources),
  S06: () => import('./pages/Preview').then((m) => m.Preview),
  S10: () => import('./pages/Items').then((m) => m.Items),
  S11: () => import('./pages/ItemDetail').then((m) => m.ItemDetail),
  S13: () => import('./pages/Quarantine').then((m) => m.Quarantine),
  S12: () => import('./pages/Duplicates').then((m) => m.Duplicates),
  S30: () => import('./pages/Activity').then((m) => m.Activity),
  // 색인 써 내기 · 데이터세트(준비도 점검 · 조각 미리보기 · 내보내기의 주소도 데이터세트 화면 하나로 온다)
  S18: () => import('./pages/IndexExport').then((m) => m.IndexExport),
  S20: () => import('./pages/Datasets').then((m) => m.Datasets),
  S21: () => import('./pages/DatasetCompose').then((m) => m.DatasetCompose),
  S22: () => import('./pages/DatasetDetail').then((m) => m.DatasetDetail),
  S23: () => import('./pages/DatasetDetail').then((m) => m.DatasetDetail),
  S24: () => import('./pages/DatasetDetail').then((m) => m.DatasetDetail),
  S25: () => import('./pages/DatasetDetail').then((m) => m.DatasetDetail),
  S29: () => import('./pages/Egress').then((m) => m.Egress),
  // LLM 연결 설정
  S28: () => import('./pages/LlmConnect').then((m) => m.LlmConnect),
  // 분류: 질문함 · 분류 규칙 · 카테고리 · 카테고리 하나의 자료
  S08: () => import('./pages/classify/Inbox').then((m) => m.Inbox),
  S09: () => import('./pages/classify/Rules').then((m) => m.Rules),
  S14: () => import('./pages/classify/Categories').then((m) => m.Categories),
  S15: () => import('./pages/classify/CategoryDetail').then((m) => m.CategoryDetail),
}

/** 다른 주소로 넘기는 화면(따로 화면이 없고 넘기기만 한다) */
export const REAL_REDIRECTS: Partial<Record<string, string>> = {
  S01: '/ingest/drop',
}

/** 등록부에 없는 주소 */
export const REAL_PATHS = {
  drop: '/ingest/drop',
  sources: '/ingest/sources',
  items: '/organize/items',
  quarantine: '/organize/quarantine',
  search: '/search',
  embedding: '/settings/embedding',
  batch: '/ingest/batches/:batchId',
  duplicates: '/organize/duplicates',
  features: '/features',
  activity: '/activity',
  repos: '/ingest/repos',
  drift: '/organize/drift',
  mail: '/organize/mail',
  datasets: '/datasets',
  datasetCompose: '/datasets/compose',
  indexExport: '/categories/index-view',
  egress: '/outbox',
  connectClaude: '/connect/claude',
  llm: '/settings/llm',
  categories: '/categories',
  inbox: '/organize/coordinator',
  rules: '/organize/rules',
  survey: '/ingest/surveys/:surveyId',
  /** 여러 곳을 한 화면에서 살펴보고 받기. 주소에는 경로도 살펴보기 번호도 싣지 않는다 */
  surveyGroup: '/ingest/surveys',
  left: '/ingest/left',
  /** 시작하기 — 틀의 선반과, 틀 '프로젝트 만들기'. 걸음은 주소에 싣지 않는다(/start 는 넣기로 넘기는 주소라 쓰지 않는다) */
  starters: '/starters',
  starterProject: '/starters/project',
  /** 「프로젝트」 — 목록과 프로젝트 하나(묶인 것 · 빼기 · 흩어진 것 다시 찾기 · 빈 프로젝트 지우기) */
  projects: '/organize/projects',
  /** 탭(docs · repos · items · connect)도 한 주소로 받는다 — 따로 등록하면 탭을 옮길 때 화면이 새로 그려진다 */
  project: '/organize/projects/:projectId/:tab?',
  /** 「디스크 정리」 — 비워도 되는 것을 찾아 보여 주고, 고른 것을 비운다. 주소에 경로 · 파일 이름을 싣지 않는다 */
  disk: '/pc/disk',
  diskRules: '/pc/disk/rules',
  diskCode: '/pc/disk/code',
  diskDups: '/pc/disk/same',
  diskSizes: '/pc/disk/sizes',
  /** 정리 기록 — 이 프로그램이 원래 파일에 손댄 것 */
  diskLog: '/pc/disk/log',
} as const

export const REAL_EXTRA_SCREENS: ReadonlyArray<{ path: string; load: ScreenLoader }> = [
  { path: REAL_PATHS.repos, load: () => import('./pages/Repos').then((m) => m.Repos) },
  { path: REAL_PATHS.drift, load: () => import('./pages/Drift').then((m) => m.Drift) },
  { path: REAL_PATHS.mail, load: () => import('./pages/Mail').then((m) => m.Mail) },
  { path: REAL_PATHS.batch, load: () => import('./pages/BatchPage').then((m) => m.BatchPage) },
  { path: REAL_PATHS.search, load: () => import('./pages/Search').then((m) => m.Search) },
  { path: REAL_PATHS.embedding, load: () => import('./pages/embedding/EmbeddingSettings').then((m) => m.EmbeddingSettings) },
  { path: REAL_PATHS.features, load: () => import('./pages/Features').then((m) => m.Features) },
  { path: REAL_PATHS.connectClaude, load: () => import('./pages/ConnectClaude').then((m) => m.ConnectClaude) },
  // 살펴보기(진행 → 무더기 한 장 → 받기) · 둔 것 목록
  { path: REAL_PATHS.survey, load: () => import('./pages/survey/SurveyPage').then((m) => m.SurveyPage) },
  { path: REAL_PATHS.surveyGroup, load: () => import('./pages/survey/SurveyGroup').then((m) => m.SurveyGroup) },
  { path: REAL_PATHS.left, load: () => import('./pages/survey/LeftList').then((m) => m.LeftList) },
  // 시작하기 — 선반과 틀 '프로젝트 만들기'
  { path: REAL_PATHS.starters, load: () => import('./pages/starter/Shelf').then((m) => m.Shelf) },
  { path: REAL_PATHS.starterProject, load: () => import('./pages/starter/ProjectStarter').then((m) => m.ProjectStarter) },
  // 프로젝트 — 목록과 프로젝트 하나
  { path: REAL_PATHS.projects, load: () => import('./pages/project/Projects').then((m) => m.Projects) },
  { path: REAL_PATHS.project, load: () => import('./pages/project/ProjectPage').then((m) => m.ProjectPage) },
  // 디스크 정리 — 첫 화면 · 기준 · 코드를 두는 폴더 · 똑같은 파일 · 크기와 나이로 보기 · 정리 기록
  { path: REAL_PATHS.disk, load: () => import('./pages/disk/DiskHome').then((m) => m.DiskHome) },
  { path: REAL_PATHS.diskRules, load: () => import('./pages/disk/DiskRules').then((m) => m.DiskRules) },
  { path: REAL_PATHS.diskCode, load: () => import('./pages/disk/DiskCode').then((m) => m.DiskCode) },
  { path: REAL_PATHS.diskDups, load: () => import('./pages/disk/DiskDups').then((m) => m.DiskDups) },
  { path: REAL_PATHS.diskSizes, load: () => import('./pages/disk/DiskSizes').then((m) => m.DiskSizes) },
  { path: REAL_PATHS.diskLog, load: () => import('./pages/disk/DiskLog').then((m) => m.DiskLog) },
]

/** 「크기와 나이로 보기」. 드라이브는 서버가 지은 번호(drv_…)로, 갈래는 이름으로만 싣는다. 드라이브를 빼면 모든 드라이브 */
export function diskSizesPath(options: { drive?: string; tab?: 'big' | 'old' | 'shots' | 'folders' } = {}): string {
  const search = new URLSearchParams()
  if (options.drive) search.set('d', options.drive)
  if (options.tab) search.set('tab', options.tab)
  const tail = search.toString()
  return `${REAL_PATHS.diskSizes}${tail === '' ? '' : `?${tail}`}`
}

export function previewPath(sourceId: string, options: { scope?: string | null; again?: boolean } = {}): string {
  const search = new URLSearchParams()
  if (options.scope) search.set('scope', options.scope)
  if (options.again) search.set('again', '1')
  const tail = search.toString()
  return `/ingest/sources/${encodeURIComponent(sourceId)}/preview${tail === '' ? '' : `?${tail}`}`
}

/** 살펴보기 하나. left 면 둔 것만 보인다 */
export function surveyPath(surveyId: string, options: { left?: boolean } = {}): string {
  return `/ingest/surveys/${encodeURIComponent(surveyId)}${options.left ? '?view=left' : ''}`
}

export function batchPath(batchId: string): string {
  return `/ingest/batches/${encodeURIComponent(batchId)}`
}

export function itemPath(itemId: string, line?: number): string {
  return `/organize/items/${encodeURIComponent(itemId)}${line === undefined ? '' : `?line=${line}`}`
}

/** 카테고리 하나의 자료. 'unplaced' 는 아직 자리 없는 자료 */
export function categoryPath(categoryId: string): string {
  return `/categories/c/${encodeURIComponent(categoryId)}`
}

export function itemsPath(filter: Record<string, string | undefined> = {}): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(filter)) if (value) search.set(key, value)
  const tail = search.toString()
  return `${REAL_PATHS.items}${tail === '' ? '' : `?${tail}`}`
}

export function searchPath(q?: string): string {
  return q ? `${REAL_PATHS.search}?${new URLSearchParams({ q }).toString()}` : REAL_PATHS.search
}

export function datasetPath(datasetId: string): string {
  return `/datasets/d/${encodeURIComponent(datasetId)}`
}

export function datasetComposePath(editId?: string): string {
  return editId === undefined ? REAL_PATHS.datasetCompose : `${REAL_PATHS.datasetCompose}?edit=${encodeURIComponent(editId)}`
}

/** 틀 '프로젝트 만들기'의 끝 화면. id 는 서버가 지은 프로젝트 id 이고 경로나 이름이 아니다 */
export function starterDonePath(projectId: string): string {
  return `${REAL_PATHS.starterProject}?done=${encodeURIComponent(projectId)}`
}

/** 「프로젝트」 화면의 프로젝트 하나. id 는 서버가 지은 프로젝트 id 다 */
export function projectPath(projectId: string, tab?: ProjectTab): string {
  return `${REAL_PATHS.projects}/${encodeURIComponent(projectId)}${tab === undefined ? '' : `/${tab}`}`
}

/** 프로젝트 하나의 탭 가운데 주소에 적히는 것. 적지 않으면 「한눈에」 */
export const PROJECT_TABS = ['docs', 'repos', 'items', 'connect'] as const
export type ProjectTab = (typeof PROJECT_TABS)[number]

/** 등록부의 화면에 실제 화면(또는 넘김)이 있는가 */
export function hasRealScreen(screen: ScreenEntry): boolean {
  return REAL_SCREENS[screen.id] !== undefined || REAL_REDIRECTS[screen.id] !== undefined
}

// ── '아직 없음' 화면의 덧말 ──

export interface NotYetNote {
  /** server: 서버에 없는 기능 · screen: 서버에 값은 있지만 화면을 아직 만들지 않음 */
  kind: 'server' | 'screen'
  /** 한 줄 덧말 */
  text?: string
  /** 대신 갈 곳 */
  to?: { path: string; label: string }
}

export const NOT_YET_NOTE: Partial<Record<string, NotYetNote>> = {
  S05: {
    kind: 'server',
    text: '메일·드라이브·MCP 연결은 아직 없습니다. git 저장소는 이 PC에 있는 위치를 적어서 넣을 수 있습니다.',
    to: { path: REAL_PATHS.drop, label: '넣기' },
  },
  S07: { kind: 'screen' },
}

// ── 메뉴 ──

export interface RealMenuItem {
  label: string
  path: string
  /** false 면 아래 주소(/starters/project 따위)에서도 켜진다. 없으면 true(딱 그 주소에서만) */
  end?: boolean
}

/**
 * 메뉴는 일하는 차례대로 둔다: 넣기 → 찾기·보기 → 정리 → RAG 준비 → 연결·설정 → 기록.
 * 날마다 여는 것을 묶음의 위에, 한 번 맞추고 마는 설정은 아래 묶음에 둔다.
 */
export const REAL_MENU: ReadonlyArray<{
  label: string | null
  /** 홈의 길 지도에서 이 묶음에 해당하는 곳의 번호(guide/text.ts 의 PLACES 와 같은 차례). 이름 앞에 번호만 붙인다 */
  step?: 1 | 2 | 3 | 4 | 5
  items: RealMenuItem[]
}> = [
  // 시작하기는 번호 없는 자리다(길 지도의 다섯 곳 ①~⑤ 에 들지 않는다).
  { label: null, items: [{ label: '홈', path: '/' }, { label: '시작하기', path: REAL_PATHS.starters, end: false }] },
  {
    label: '넣기',
    step: 1,
    items: [
      { label: '넣기', path: REAL_PATHS.drop },
      { label: '둔 것', path: REAL_PATHS.left },
      { label: '수집 경로', path: REAL_PATHS.sources },
      { label: '저장소', path: REAL_PATHS.repos },
    ],
  },
  {
    label: '찾기·보기',
    step: 2,
    items: [
      { label: '찾기', path: REAL_PATHS.search },
      { label: '자료 목록', path: REAL_PATHS.items },
      { label: '메일', path: REAL_PATHS.mail },
    ],
  },
  {
    label: '정리',
    step: 3,
    items: [
      { label: '질문함', path: REAL_PATHS.inbox },
      // 프로젝트로 나누는 일은 '정리'다. 「시작하기」의 틀로 만들고, 여기서 이어 간다(아래 주소 /organize/projects/… 에서도 켜진다).
      { label: '프로젝트', path: REAL_PATHS.projects, end: false },
      { label: '카테고리', path: REAL_PATHS.categories },
      { label: '분류 규칙', path: REAL_PATHS.rules },
      { label: '중복·버전', path: REAL_PATHS.duplicates },
      { label: '문서 어긋남', path: REAL_PATHS.drift },
      { label: '격리 구역', path: REAL_PATHS.quarantine },
    ],
  },
  {
    label: 'RAG 준비',
    step: 4,
    items: [
      { label: '데이터세트', path: REAL_PATHS.datasets },
      { label: '색인 써 내기', path: REAL_PATHS.indexExport },
    ],
  },
  {
    label: '연결·설정',
    step: 5,
    items: [
      { label: '내 Claude에 붙이기', path: REAL_PATHS.connectClaude },
      { label: 'LLM 연결', path: REAL_PATHS.llm },
      { label: '뜻으로 찾기', path: REAL_PATHS.embedding },
    ],
  },
  // 번호 없는 묶음(길 지도의 다섯 곳에 들지 않는다). 아래 주소(/pc/disk/…)에서도 켜진다.
  { label: '내 PC', items: [{ label: '디스크 정리', path: REAL_PATHS.disk, end: false }] },
  {
    label: '기록',
    items: [
      { label: '활동 기록', path: REAL_PATHS.activity },
      { label: '전송 기록', path: REAL_PATHS.egress },
      { label: '기능 등급', path: REAL_PATHS.features },
    ],
  },
]

/** 등록부에는 메뉴로 적혀 있지만 실제 화면이 없는 것(등록부의 묶음 순서대로). 수를 코드에 적어 두지 않는다 */
export function notYetMenuItems(): RealMenuItem[] {
  return SCREEN_GROUPS.flatMap((group) =>
    SCREENS.filter((screen) => screen.group === group.id && screen.menu === 'main' && !hasRealScreen(screen)).map(
      (screen) => ({ label: screen.menuLabel ?? screen.name, path: screen.examplePaths[0] }),
    ),
  )
}

// ── 서버가 홈 응답에 적어 보낸 화면 주소를 이 앱의 주소로 바꾸기 ──

/** 홈의 주의 줄 가운데 볼 곳이 없는 것(사라진 자료, 되살릴 수 없는 판, 막힌 작업) */
const NO_PLACE_KEYS: ReadonlySet<string> = new Set(['vanished', 'unrecoverable', 'blocked-jobs'])

/** realGoto 의 두 번째 값: 홈의 '다음 할 일'에서 온 주소 */
export const FROM_NEXT_ACTION = 'next-action'

function isRealPath(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path
  const patterns = [
    ...SCREENS.filter((screen) => REAL_SCREENS[screen.id] !== undefined).map((screen) => screen.path),
    ...REAL_EXTRA_SCREENS.map((extra) => extra.path),
  ]
  return patterns.some((pattern) => matchPath({ path: pattern, end: true }, pathname) !== null)
}

/**
 * 서버가 준 화면 주소(goto)를 이 앱에서 갈 수 있는 주소로 바꾼다. 갈 곳이 없으면 null(링크 없이 글만 보인다).
 * key 는 주의 줄의 key, 또는 다음 할 일이면 FROM_NEXT_ACTION.
 */
export function realGoto(goto: string, key?: string): string | null {
  // 서버는 이 줄들을 수집 경로 목록으로 잇지만, 그 화면에는 해당 내용이 없다 — 링크 없이 글만 보인다.
  if (key !== undefined && NO_PLACE_KEYS.has(key)) return null
  if (goto === '/start') return REAL_PATHS.drop
  if (goto === '/organize/quarantine') {
    // 비밀 값·민감정보 의심은 격리 구역 화면으로, 읽기 실패는 자료 목록으로 잇는다(격리 구역은 읽기 실패를 다루지 않는다).
    // 서버가 다음 할 일에 이 주소를 적는 것은 '읽기 실패 살펴보기' 하나뿐이다.
    return key === 'read-failed' || key === FROM_NEXT_ACTION ? `${REAL_PATHS.items}?state=failed` : REAL_PATHS.quarantine
  }
  return isRealPath(goto) ? goto : null
}
