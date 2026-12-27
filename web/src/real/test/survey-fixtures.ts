import type {
  BundleLine,
  DirsResponse,
  EntriesResponse,
  EstimateResponse,
  PlacesResponse,
  ReceiveSurveyResponse,
  SurveyEntry,
  SurveyListResponse,
  SurveyResult,
  SurveyState,
} from '../api/survey'

/**
 * 살펴보기 화면 시험의 가짜 응답
 * (가상 업무 '도서관 대출 관리'. 이 PC의 실제 폴더나 파일 이름이 아니다).
 */

export const SURVEY_ID = 'svy_02example'
export const DOWNLOADS = 'C:\\sandbox\\Downloads'

export const places: PlacesResponse = {
  places: [
    {
      key: 'downloads',
      kind: 'downloads',
      label: '다운로드',
      path: DOWNLOADS,
      cloud: null,
      top: { folders: 3, files: 21 },
      sourceId: null,
      lastReceivedAt: null,
      lastSurvey: null,
    },
    {
      key: 'desktop-onedrive',
      kind: 'desktop',
      label: '바탕 화면',
      path: 'C:\\sandbox\\OneDrive\\Desktop',
      cloud: 'onedrive',
      top: { folders: 1, files: 4 },
      sourceId: null,
      lastReceivedAt: null,
      lastSurvey: null,
    },
    {
      key: 'src_01example',
      kind: 'source',
      label: '도서관 운영문서',
      path: 'C:\\sandbox\\자료\\도서관 운영문서',
      cloud: null,
      top: { folders: 2, files: 9 },
      sourceId: 'src_01example',
      lastReceivedAt: '2026-12-24T03:00:00.000Z',
      lastSurvey: { surveyId: 'svy_01example', finishedAt: '2026-12-24T02:59:00.000Z', left: 4 },
    },
  ],
  note: '폴더의 이름과 개수만 봤고 아무것도 받지 않았습니다.',
}

/** 뿌리(드라이브) 목록 */
export const dirsRoot: DirsResponse = {
  path: null,
  parent: null,
  crumbs: [{ label: '이 PC', path: null }],
  dirs: [{ name: 'C:', path: 'C:\\', marks: [], enterable: true }],
  truncated: false,
  quick: [{ label: '다운로드', path: DOWNLOADS }],
  canSurvey: false,
}

export const DOCS_DIR = 'C:\\sandbox\\자료'

export const dirsDocs: DirsResponse = {
  path: DOCS_DIR,
  crumbs: [
    { label: '이 PC', path: null },
    { label: 'C:', path: 'C:\\' },
    { label: 'sandbox', path: 'C:\\sandbox' },
    { label: '자료', path: DOCS_DIR },
  ],
  parent: 'C:\\sandbox',
  truncated: false,
  canSurvey: true,
  dirs: [
    { name: 'library-kiosk', path: `${DOCS_DIR}\\library-kiosk`, marks: ['repo'], enterable: true },
    { name: '도서관 운영문서', path: `${DOCS_DIR}\\도서관 운영문서`, marks: ['added'], enterable: true },
    { name: '옛 자료 바로가기', path: `${DOCS_DIR}\\옛 자료 바로가기`, marks: ['link'], enterable: false },
  ],
  quick: [{ label: '다운로드', path: DOWNLOADS }],
}

const place: SurveyState['place'] = { label: '다운로드', path: DOWNLOADS, kind: 'downloads', cloud: null }

export const surveyRunning: SurveyState = {
  surveyId: SURVEY_ID,
  status: 'running',
  place,
  progress: { files: 12, folders: 3, current: '대출 통계', step: 'walking' },
  error: null,
  startedAt: '2026-12-25T01:00:00.000Z',
  finishedAt: null,
  result: null,
}

/** 31 = 9 + 22 */
export const bundles: BundleLine[] = [
  {
    key: 'docs-recent',
    label: '문서·표·발표 자료 (최근 1년)',
    side: 'receive',
    picked: true,
    count: 6,
    bytes: 412000,
    pickedCount: 6,
    note: 'docx 2 · xlsx 2 · pdf 1 · md 1',
    examples: ['대출 규정 개정안.docx', '연체 통계 11월.xlsx', '이용 안내.pdf'],
  },
  {
    key: 'repos',
    label: '안에 든 저장소',
    side: 'receive',
    picked: true,
    count: 2,
    bytes: null,
    pickedCount: 2,
    note: '파일 낱개가 아니라 저장소로 받습니다',
    examples: ['library-loans-old', 'kiosk-poc'],
  },
  {
    key: 'mail-export',
    label: '메일 내보내기 파일',
    side: 'receive',
    picked: true,
    count: 1,
    bytes: 30000,
    pickedCount: 1,
    note: 'eml 1',
    examples: ['도서 구입 문의.eml'],
  },
  {
    key: 'installers',
    label: '설치 파일·디스크 이미지',
    side: 'leave',
    picked: false,
    count: 4,
    bytes: 40000000,
    pickedCount: 0,
    note: '읽을 글이 없습니다',
    examples: ['viewer-setup.exe', 'printer-driver.msi'],
  },
  {
    key: 'media',
    label: '그림·영상·소리',
    side: 'leave',
    picked: false,
    count: 5,
    bytes: 7000000,
    pickedCount: 0,
    note: '지금은 읽지 못하는 종류입니다',
    examples: ['열람실 사진.jpg'],
  },
  {
    key: 'duplicates',
    label: '이미 가진 것과 같은 것, 복사본',
    side: 'leave',
    picked: false,
    count: 2,
    bytes: 140000,
    pickedCount: 0,
    note: '내용이 같은 것을 확인했습니다',
    examples: ['이용 안내 (1).pdf', '대출 규정 개정안 - 복사본.docx'],
  },
  {
    key: 'personal',
    label: '개인 서류로 보이는 것',
    side: 'leave',
    picked: false,
    count: 2,
    bytes: 90000,
    pickedCount: 0,
    note: '이름만 보고 판단했습니다 — 급여명세서, 등본 따위',
    nameOnly: true,
    examples: ['급여명세서_11월_EXAMPLE.pdf', '주민등록등본_EXAMPLE.pdf'],
  },
  {
    key: 'docs-old',
    label: '1년 넘게 그대로인 문서',
    side: 'leave',
    picked: false,
    count: 3,
    bytes: 210000,
    pickedCount: 0,
    note: '2023년 3월 ~ 2025년 6월',
    examples: ['2023 장서 점검.xlsx'],
  },
  {
    key: 'archives',
    label: '압축 파일',
    side: 'leave',
    picked: false,
    count: 1,
    bytes: 300000,
    pickedCount: 0,
    note: '안을 보지 않았습니다',
    examples: ['2025 자료.zip'],
  },
  {
    key: 'unknown',
    label: '무엇인지 모르는 것',
    side: 'leave',
    picked: false,
    count: 2,
    bytes: 29000,
    pickedCount: 0,
    note: '이름과 종류로는 알 수 없습니다',
    examples: ['export', 'data.bin'],
  },
  {
    key: 'system',
    label: '임시·잠금·비밀 값 파일',
    side: 'leave',
    selectable: false,
    picked: false,
    count: 2,
    bytes: null,
    pickedCount: 0,
    note: '받지 않습니다',
    examples: ['보고서.pdf.crdownload', '.env'],
  },
  {
    key: 'chunks',
    label: '내려가지 않은 폴더',
    side: 'leave',
    selectable: false,
    picked: false,
    count: 1,
    bytes: null,
    pickedCount: 0,
    note: '의존성·빌드 폴더는 안을 보지 않고 하나로 셉니다',
    examples: ['node_modules'],
  },
]

export function surveyResult(over: Partial<SurveyResult> = {}): SurveyResult {
  return {
    total: { count: 31, bytes: 48211000, oldest: '2023-03-02T00:00:00.000Z' },
    truncated: false,
    verdict: 'mixed',
    verdictReason: '종류가 7가지이고 설치 파일과 그림·영상이 32%입니다.',
    bundles,
    picked: { count: 9, bytes: 442000, repos: 2 },
    left: { count: 31, bytes: 48211000 },
    batches: [],
    ...over,
  }
}

export function surveyDone(result: Partial<SurveyResult> = {}, over: Partial<SurveyState> = {}): SurveyState {
  return {
    surveyId: SURVEY_ID,
    status: 'done',
    place,
    progress: { files: 28, folders: 5, current: null, step: 'saving' },
    error: null,
    startedAt: '2026-12-25T01:00:00.000Z',
    finishedAt: '2026-12-25T01:00:02.000Z',
    result: surveyResult(result),
    ...over,
  }
}

/** 무더기 하나의 값을 바꾼 목록 */
export function bundlesWith(key: BundleLine['key'], over: Partial<BundleLine>): BundleLine[] {
  return bundles.map((bundle) => (bundle.key === key ? { ...bundle, ...over } : bundle))
}

export function entry(over: Partial<SurveyEntry> = {}): SurveyEntry {
  return {
    seq: 17,
    name: '급여명세서_11월_EXAMPLE.pdf',
    relPath: '급여명세서_11월_EXAMPLE.pdf',
    kind: 'file',
    sizeBytes: 52000,
    modifiedAt: '2026-11-30T00:00:00.000Z',
    typeLabel: '문서',
    why: "이름에 '급여명세서'",
    picked: false,
    overridden: false,
    handed: false,
    batchId: null,
    ...over,
  }
}

export const personalEntries: EntriesResponse = {
  key: 'personal',
  total: 2,
  page: 1,
  pageSize: 50,
  rows: [
    entry(),
    entry({ seq: 18, name: '주민등록등본_EXAMPLE.pdf', relPath: '주민등록등본_EXAMPLE.pdf', sizeBytes: 38000, why: "이름에 '등본'" }),
  ],
}

export const estimate: EstimateResponse = {
  storage: 'default',
  count: 9,
  bytes: 442000,
  repos: 2,
  copyBytes: 442000,
  reposUnknown: false,
  dataDir: 'C:\\sandbox\\ragdb-home',
  freeBytes: 120000000000,
  enough: true,
}

export const receivedThree: ReceiveSurveyResponse = {
  surveyId: SURVEY_ID,
  skipped: [],
  batches: [
    { batchId: 'bat_01example', batchNo: 1, sourceId: 'src_02example', kind: 'files', label: 'Downloads/ 에서 고른 7개', count: 7 },
    { batchId: 'bat_02example', batchNo: 2, sourceId: 'src_03example', kind: 'repo', label: 'library-loans-old 저장소', count: null },
    { batchId: 'bat_03example', batchNo: 3, sourceId: 'src_04example', kind: 'repo', label: 'kiosk-poc 저장소', count: null },
  ],
}

export const surveyList: SurveyListResponse = {
  surveys: [
    {
      surveyId: SURVEY_ID,
      label: '다운로드',
      path: DOWNLOADS,
      finishedAt: '2026-12-25T01:00:02.000Z',
      total: 31,
      handed: 9,
      left: { count: 22, bytes: 47769000 },
      verdict: 'mixed',
    },
  ],
}
