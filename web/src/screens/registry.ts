/**
 * 화면 등록부 — 화면의 번호, 이름, 주소, 묶음이 여기 한 곳에 적혀 있다.
 *
 * 주소 표(src/real/routes.tsx)와 '아직 없는 기능' 메뉴가 이 파일에서 나온다.
 * 화면의 주소·이름·묶음을 바꿀 때 이 파일을 고친다. 실제 화면 부품은 src/real/screens.ts 가 번호로 잇는다.
 * 이 파일은 데이터만 담는다(부품을 불러오지 않는다).
 */

export type ScreenGroupId =
  | 'start'
  | 'ingest'
  | 'organize'
  | 'category'
  | 'dataset'
  | 'portal'
  | 'etc'

export interface ScreenGroup {
  id: ScreenGroupId
  /** 메뉴와 화면 목록에 보이는 이름 */
  label: string
  /** 다섯 걸음 중 몇 번째인지. 다섯 걸음이 아니면 null */
  step: 1 | 2 | 3 | 4 | 5 | null
}

/** 묶음. 배열 순서가 메뉴 순서다(아래에서 위로: 넣기 → 정리 → 카테고리 → 데이터세트 → 포털). */
export const SCREEN_GROUPS: readonly ScreenGroup[] = [
  { id: 'start', label: '처음 시작·홈', step: null },
  { id: 'ingest', label: '① 넣기', step: 1 },
  { id: 'organize', label: '② 정리', step: 2 },
  { id: 'category', label: '③ 카테고리', step: 3 },
  { id: 'dataset', label: '④ 데이터세트', step: 4 },
  { id: 'portal', label: '⑤ 포털', step: 5 },
  { id: 'etc', label: '그 밖', step: null },
]

export interface ScreenEntry {
  /** 화면 ID. S + 두 자리 번호 */
  id: string
  /** 화면 이름 */
  name: string
  /** 묶음 */
  group: ScreenGroupId
  /**
   * 주소 틀(해시 주소에서 # 뒤에 오는 부분). `:이름` 은 주소 값, `:이름?` 은 없어도 되는 주소 값.
   * 예: '/organize/items/:itemId'
   */
  path: string
  /** 실제로 열어 볼 수 있는 주소. 첫 번째가 메뉴에서 여는 주소다. 자동 점검이 여기 적힌 주소를 모두 그려 본다 */
  examplePaths: readonly [string, ...string[]]
  /**
   * 메뉴에서의 자리.
   * - main: 메뉴에 이름이 보인다
   * - sub: 다른 화면을 거쳐 들어가는 하위 화면
   */
  menu: 'main' | 'sub'
  /** 메뉴에 쓰는 짧은 이름. 없으면 name 을 쓴다 */
  menuLabel?: string
  /** 이 화면이 무엇을 하려는 곳인지 한 문장. 개발자가 읽는 설명이고 화면에는 보이지 않는다 */
  purpose: string
  /** 화면 번호를 붙인 영문 이름. 화면에는 보이지 않는다 */
  folder: string
}

export const SCREENS: readonly ScreenEntry[] = [
  // ── 처음 시작·홈 ─────────────────────────────────────────────
  {
    id: 'S01',
    name: '처음 시작',
    group: 'start',
    path: '/start',
    examplePaths: ['/start'],
    menu: 'sub',
    purpose: '자료가 어디에 쌓여 있는지 고르면 그 자리에 맞는 가장 쉬운 넣는 길을 안내한다.',
    folder: 'S01-start',
  },
  {
    id: 'S02',
    name: '홈',
    group: 'start',
    path: '/',
    examplePaths: ['/'],
    menu: 'main',
    purpose: '다섯 걸음 가운데 지금 어디까지 왔는지와 다음에 할 일 하나를 보여 준다.',
    folder: 'S02-home',
  },

  // ── ① 넣기 ──────────────────────────────────────────────────
  {
    id: 'S03',
    name: '던져 넣기',
    group: 'ingest',
    path: '/ingest/drop',
    examplePaths: ['/ingest/drop'],
    menu: 'main',
    purpose: '파일이나 폴더를 가리지 않고 한 번에 던져 넣고, 받는 과정을 지켜본다.',
    folder: 'S03-drop-in',
  },
  {
    id: 'S04',
    name: '수집 경로',
    group: 'ingest',
    path: '/ingest/sources',
    examplePaths: ['/ingest/sources'],
    menu: 'main',
    purpose: '자료가 들어오는 길을 한눈에 보고 새 길을 더한다.',
    folder: 'S04-sources',
  },
  {
    id: 'S05',
    name: '수집 경로 연결 마법사',
    group: 'ingest',
    path: '/ingest/sources/connect/:kind',
    examplePaths: [
      '/ingest/sources/connect/mail',
      '/ingest/sources/connect/drive',
      '/ingest/sources/connect/code',
      '/ingest/sources/connect/mcp',
    ],
    menu: 'sub',
    purpose: '메일·드라이브·소스코드·MCP 가운데 하나를 골라 단계를 따라 수집 경로로 연결한다.',
    folder: 'S05-source-wizard',
  },
  {
    id: 'S06',
    name: '수집 범위 미리보기',
    group: 'ingest',
    path: '/ingest/sources/:sourceId/preview',
    examplePaths: ['/ingest/sources/src_downloads/preview', '/ingest/sources/src_gdrive_sync/preview'],
    menu: 'sub',
    purpose: '받기 전에 무엇을 얼마나 받고 무엇을 뺄지 미리 본다.',
    folder: 'S06-scope-preview',
  },
  {
    id: 'S07',
    name: '원본 보관소',
    group: 'ingest',
    path: '/ingest/raw',
    examplePaths: ['/ingest/raw'],
    menu: 'main',
    purpose: '받은 그대로의 자료를 경로별로 둘러본다. 제품은 이곳의 자료를 고치지 않는다.',
    folder: 'S07-raw-store',
  },

  // ── ② 정리 ──────────────────────────────────────────────────
  {
    id: 'S08',
    name: '코디네이터',
    group: 'organize',
    path: '/organize/coordinator/:tab?',
    examplePaths: [
      '/organize/coordinator',
      '/organize/coordinator/questions',
      '/organize/coordinator/suggestions',
    ],
    menu: 'main',
    purpose:
      '코디네이터가 건네는 모든 것을 한곳에서 본다 — 판정 보고와 지시(대화), 꼭 답해야 하는 것(질문), 봐도 그만인 것(제안).',
    folder: 'S08-coordinator',
  },
  {
    id: 'S09',
    name: '규칙집',
    group: 'organize',
    path: '/organize/rules',
    examplePaths: ['/organize/rules'],
    menu: 'sub',
    purpose: '코디네이터가 따르는 규칙과, 묻지 않고 둔 가정을 보고 고친다.',
    folder: 'S09-rulebook',
  },
  {
    id: 'S10',
    name: '자료 목록(정리 공간)',
    group: 'organize',
    path: '/organize/items',
    examplePaths: ['/organize/items'],
    menu: 'main',
    menuLabel: '자료',
    purpose: '정리 공간의 자료를 면으로 걸러 보고, 분류 상태와 읽기 품질을 확인한다.',
    folder: 'S10-items',
  },
  {
    id: 'S11',
    name: '자료 상세',
    group: 'organize',
    path: '/organize/items/:itemId',
    examplePaths: ['/organize/items/itm_8f3a21'],
    menu: 'sub',
    purpose: '자료 하나의 원본과 정리본, 자료 카드, 분류 근거를 한 화면에서 본다.',
    folder: 'S11-item-detail',
  },
  {
    id: 'S12',
    name: '중복·버전 묶음',
    group: 'organize',
    path: '/organize/duplicates',
    examplePaths: ['/organize/duplicates'],
    menu: 'main',
    menuLabel: '중복·버전',
    purpose: '같거나 거의 같은 자료를 묶어 접고, 버전 가운데 정본을 고른다.',
    folder: 'S12-duplicates',
  },
  {
    id: 'S13',
    name: '격리 구역',
    group: 'organize',
    path: '/organize/quarantine',
    examplePaths: ['/organize/quarantine'],
    menu: 'main',
    purpose: '민감하거나 읽지 못했거나 의심스러운 자료를 사유별로 보고 처리한다.',
    folder: 'S13-quarantine',
  },

  // ── ③ 카테고리 ──────────────────────────────────────────────
  {
    id: 'S14',
    name: '카테고리 지도',
    group: 'category',
    path: '/categories',
    examplePaths: ['/categories'],
    menu: 'main',
    purpose: '자료가 어떤 카테고리로 모였는지 한눈에 보고, 떠오른 후보를 수락·병합·무시한다.',
    folder: 'S14-category-map',
  },
  {
    id: 'S15',
    name: '카테고리 상세',
    group: 'category',
    path: '/categories/c/:categoryId',
    examplePaths: ['/categories/c/cat_tax'],
    menu: 'sub',
    purpose: '카테고리 하나의 설명서와 확정까지 남은 조건, 진단 결과를 본다.',
    folder: 'S15-category-detail',
  },
  {
    id: 'S16',
    name: '재분류 미리보기',
    group: 'category',
    path: '/categories/reclassify',
    examplePaths: ['/categories/reclassify'],
    menu: 'sub',
    purpose: '카테고리를 바꾸기 전에 무엇이 얼마나 달라지는지 미리 본다.',
    folder: 'S16-reclassify-preview',
  },
  {
    id: 'S17',
    name: '자료 지도',
    group: 'category',
    path: '/categories/item-map',
    examplePaths: ['/categories/item-map'],
    menu: 'main',
    purpose: '자료를 뜻이 가까운 것끼리 모인 점으로 펼쳐 보고, 올가미로 골라낸다.',
    folder: 'S17-item-map',
  },
  {
    id: 'S18',
    name: '색인 보기',
    group: 'category',
    path: '/categories/index-view',
    examplePaths: ['/categories/index-view'],
    menu: 'main',
    purpose: '프로젝트에 만들어진 .md 색인을 LLM이 읽는 그대로 들여다본다.',
    folder: 'S18-index-view',
  },
  {
    id: 'S19',
    name: '메타데이터 품질',
    group: 'category',
    path: '/categories/metadata-quality',
    examplePaths: ['/categories/metadata-quality'],
    menu: 'sub',
    purpose: '자료 카드가 얼마나 채워졌고 어디가 비었는지 보고, 한꺼번에 고칠 것을 고른다.',
    folder: 'S19-metadata-quality',
  },

  // ── ④ 데이터세트 ────────────────────────────────────────────
  {
    id: 'S20',
    name: '데이터세트 목록',
    group: 'dataset',
    path: '/datasets',
    examplePaths: ['/datasets'],
    menu: 'main',
    purpose: '만들어 둔 데이터세트와 코디네이터가 제안한 데이터세트를 본다.',
    folder: 'S20-datasets',
  },
  {
    id: 'S21',
    name: '데이터세트 조합기',
    group: 'dataset',
    path: '/datasets/compose',
    examplePaths: ['/datasets/compose'],
    menu: 'sub',
    purpose: '카테고리와 면으로 조합법을 짜고, 무엇이 얼마나 담기는지 바로 확인한다.',
    folder: 'S21-dataset-composer',
  },
  {
    id: 'S22',
    name: '데이터세트 상세',
    group: 'dataset',
    path: '/datasets/d/:datasetId',
    examplePaths: ['/datasets/d/ds_company_ops'],
    menu: 'sub',
    purpose: '데이터세트 하나의 설명서와 판, 주의할 점, 연결과 공유 상태를 본다.',
    folder: 'S22-dataset-detail',
  },
  {
    id: 'S23',
    name: '준비도 점검',
    group: 'dataset',
    path: '/datasets/d/:datasetId/readiness',
    examplePaths: ['/datasets/d/ds_company_ops/readiness'],
    menu: 'sub',
    purpose: '데이터세트가 "RAG로 완성할 수 있는 상태"인지 12항목으로 판정하고 남은 일을 보여 준다.',
    folder: 'S23-readiness',
  },
  {
    id: 'S24',
    name: '조각·검색 미리보기',
    group: 'dataset',
    path: '/datasets/d/:datasetId/preview',
    examplePaths: ['/datasets/d/ds_company_ops/preview'],
    menu: 'sub',
    purpose: '글이 어떻게 조각으로 잘리는지, 시험 질문으로 찾으면 무엇이 나오는지 미리 본다.',
    folder: 'S24-chunk-search-preview',
  },
  {
    id: 'S25',
    name: '내보내기',
    group: 'dataset',
    path: '/datasets/d/:datasetId/export',
    examplePaths: ['/datasets/d/ds_company_ops/export'],
    menu: 'sub',
    purpose: '데이터세트를 꾸러미로 내보내고, 내보낸 뒤 어디에 어떻게 쓰는지 안내한다.',
    folder: 'S25-export',
  },

  // ── ⑤ 포털 ──────────────────────────────────────────────────
  {
    id: 'S26',
    name: '포털 홈',
    group: 'portal',
    path: '/portal',
    examplePaths: ['/portal'],
    menu: 'main',
    purpose: '쓸 수 있는 데이터세트를 진열대처럼 늘어놓고 쓸 곳과 준비 상태를 보여 준다.',
    folder: 'S26-portal-home',
  },
  {
    id: 'S27',
    name: '데이터세트 포털 페이지',
    group: 'portal',
    path: '/portal/d/:datasetId',
    examplePaths: ['/portal/d/ds_company_ops'],
    menu: 'sub',
    purpose:
      '데이터세트 하나의 사용 용도와, 최소한의 중요 질문만으로 할 수 있는 것을 보여 준다.',
    folder: 'S27-portal-dataset',
  },

  // ── 그 밖 ───────────────────────────────────────────────────
  {
    id: 'S28',
    name: 'LLM 연결 설정',
    group: 'etc',
    path: '/settings/llm',
    examplePaths: ['/settings/llm'],
    menu: 'sub',
    purpose: '사용자가 가진 LLM을 어떤 방식으로 연결할지 고르고, 자료가 어떻게 다뤄지는지 알린다.',
    folder: 'S28-llm-settings',
  },
  {
    id: 'S29',
    name: '전송함',
    group: 'etc',
    path: '/outbox',
    examplePaths: ['/outbox'],
    menu: 'sub',
    purpose: 'LLM으로 나가려는 요청을 내용까지 확인하고 승인하거나 막는다.',
    folder: 'S29-outbox',
  },
  {
    id: 'S30',
    name: '활동 기록',
    group: 'etc',
    path: '/activity',
    examplePaths: ['/activity'],
    menu: 'main',
    purpose: '제품이 한 일과 밖으로 나간 것을 모두 되짚어 보고, 필요하면 되돌린다.',
    folder: 'S30-activity',
  },
  {
    id: 'S31',
    name: '구성원·권한',
    group: 'etc',
    path: '/members',
    examplePaths: ['/members'],
    menu: 'sub',
    purpose: '여러 사람이 함께 쓸 때의 구성원과 역할을 보여 준다.',
    folder: 'S31-members',
  },
  {
    id: 'S32',
    name: '설정',
    group: 'etc',
    path: '/settings',
    examplePaths: ['/settings'],
    menu: 'main',
    purpose: '임베딩, 질문 강도, 읽기 처리기, 저장 공간, 보안·백업을 정한다.',
    folder: 'S32-settings',
  },
]

export function getScreen(id: string): ScreenEntry {
  const found = SCREENS.find((screen) => screen.id === id)
  if (!found) throw new Error(`화면 등록부에 없는 화면 ID 입니다: ${id}`)
  return found
}
