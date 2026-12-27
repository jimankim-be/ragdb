import type { IsoDate, IsoDateTime } from './common'
import type {
  BatchId,
  CategoryId,
  DatasetId,
  DuplicateGroupId,
  ItemId,
  MemberId,
  OrgId,
  PartyId,
  PersonId,
  RepoId,
  RuleId,
  SourceId,
  VersionChainId,
  WorkProjectId,
} from './ids'
import type { CodeRole } from './world'

/**
 * 자료의 형식 — 원본 자료, 자료 카드, 정리본, 목록용 한 줄.
 *
 * 자료 하나를 네 겹으로 본다.
 *   RawItem     원본 보관소의 한 건. 받은 그대로이고 제품이 고치지 않는다
 *   ItemCard    정리 공간의 자료 카드. 필드마다 값·출처·확신도
 *   CuratedDoc  정리본. 읽어 낸 글을 .md 로 만든 것
 *   ItemRow     목록 화면용 가벼운 한 줄(원본 보관소, 자료 목록, 카테고리 상세가 함께 쓴다)
 *
 * ID 규칙: 문서·코드 파일은 원본과 카드가 같은 ID 를 쓴다.
 * 메일은 원본이 "한 통"이고 카드·정리본은 "스레드" 단위다. 스레드 카드는 자기 ID 를 갖고
 * rawIds 로 메일 여러 통을 가리킨다.
 */

// ───────────────────────────── 종류 ─────────────────────────────

export type RawKind = 'mail' | 'document' | 'code'

/** 문서 파일의 형식 */
export type DocumentFormat =
  | 'pdf'
  | 'pdf-scan' // 글자가 없는 스캔 PDF
  | 'hwp' // 한글 문서(.hwp, .hwpx)
  | 'docx'
  | 'xlsx' // 표
  | 'pptx' // 발표 자료
  | 'image' // 사진·그림(.png .jpg)
  | 'text' // .txt
  | 'markdown'
  | 'zip' // 압축 파일
  | 'design' // 디자인 원본(.psd .ai .fig) — 내용은 읽지 못하고 파일 정보만 카드로 남긴다
  | 'dwg' // 도면
  | 'shortcut' // Google 문서 바로가기(.gdoc) — 내용이 폴더에 없다
  | 'other'

/**
 * 자료 종류. 자료 카드의 kind 값(`document/pdf-scan` 모양).
 * 'mail/thread' 는 정리 공간의 자료(스레드), 'mail/message' 는 원본 한 통.
 */
export type ItemKind =
  | 'mail/thread'
  | 'mail/message'
  | `document/${DocumentFormat}`
  | `code/${CodeRole}`

export const DOCUMENT_FORMAT_LABEL: Record<DocumentFormat, string> = {
  pdf: 'PDF',
  'pdf-scan': '스캔 PDF',
  hwp: '한글 문서',
  docx: '워드 문서',
  xlsx: '표(엑셀)',
  pptx: '발표 자료',
  image: '그림',
  text: '텍스트',
  markdown: '마크다운',
  zip: '압축 파일',
  design: '디자인 원본',
  dwg: '도면',
  shortcut: 'Google 문서 바로가기',
  other: '그 밖',
}

export const CODE_ROLE_LABEL: Record<CodeRole, string> = {
  code: '코드',
  doc: '문서',
  config: '설정',
  test: '시험',
  asset: '그 밖(그림·글꼴 등)',
}

// ───────────────────────────── 상태 값 ─────────────────────────────

/** 원본을 어떻게 두었나. copied: 보관소로 복사 · referenced: 위치만 기억 */
export type StorageMode = 'copied' | 'referenced'

/** 보관 방식의 화면 표기. 수집 범위 미리보기, 연결 마법사, 설정이 같은 말을 쓴다 */
export const STORAGE_MODE_LABEL: Record<StorageMode, string> = {
  copied: '보관소로 복사',
  referenced: '위치만 기억',
}

/** 읽어 내기 상태. excluded 는 "받았지만 정리에서 뺌" */
export type ReadStatus = 'pending' | 'read' | 'failed' | 'excluded'

/** 읽지 못한 이유 */
export type ReadFailureReason = 'password' | 'corrupt' | 'unsupported' | 'too-large'

export const READ_FAILURE_LABEL: Record<ReadFailureReason, string> = {
  password: '암호 걸림',
  corrupt: '손상',
  unsupported: '지원하지 않는 형식',
  'too-large': '상한 초과',
}

/** 읽기 품질. 점 세 가지 색 */
export type ReadQuality = 'good' | 'fair' | 'poor'

export const READ_QUALITY_LABEL: Record<ReadQuality, string> = {
  good: '좋음',
  fair: '보통',
  poor: '나쁨',
}

/** 읽은 방법 */
export type ExtractMethod =
  | 'text' // 파일에 든 글을 그대로
  | 'ocr' // 문자 인식(내 컴퓨터)
  | 'hwp' // 한글 문서 처리기
  | 'mail' // 메일 머리와 본문, 인용 제거
  | 'table' // 표의 시트·머리 행
  | 'slides' // 발표 자료의 장
  | 'code' // 코드와 기호 목록
  | 'archive' // 압축을 풀어 안의 파일을 자식 자료로
  | 'metadata-only' // 내용은 읽지 못하고 파일 정보만

export interface ExtractInfo {
  method: ExtractMethod
  quality: ReadQuality
  /** 문자 인식 신뢰도 등 0~1. 해당 없으면 null */
  confidence: number | null
  pages: number | null
  chars: number
  /** 읽기 처리기 이름과 판. 예: '한글 문서 처리기 B v0.26' */
  processor: string
}

/** 분류 상태 세 가지 + 미분류. 목록의 진한 글씨 / 옅은 글씨 / 주황 띠 */
export type ClassificationState = 'confirmed' | 'assumed' | 'asked' | 'unclassified'

export const CLASSIFICATION_LABEL: Record<ClassificationState, string> = {
  confirmed: '확정',
  assumed: '가정',
  asked: '질문함에 올라감',
  unclassified: '미분류',
}

/** 누가 분류를 정했나 */
export type DecidedBy = 'rule' | 'structure' | 'neighbors' | 'llm' | 'user'

/** 분류 근거 */
export interface ClassificationBasis {
  by: DecidedBy
  /** 화면에 그대로 보이는 한 줄. 예: "비슷한 자료 5건 중 4건이 '세무'(가정)" */
  text: string
  ruleId?: RuleId
  /** 이웃 기준일 때: 가장 비슷한 자료 몇 건 중 몇 건이 같은 카테고리였나 */
  neighbors?: { total: number; agree: number }
  /** LLM 판단일 때: 언제, 무엇을 보고 */
  llm?: { date: IsoDate; scope: string }
}

/** 미분류인 이유 */
export type UnclassifiedReason = 'no-text' | 'no-neighbors' | 'between-two' | 'in-candidate'

export const UNCLASSIFIED_REASON_LABEL: Record<UnclassifiedReason, string> = {
  'no-text': '내용을 읽지 못함',
  'no-neighbors': '비슷한 자료가 없음',
  'between-two': '두 곳에 걸침',
  'in-candidate': '새 카테고리 후보에 묶임',
}

/** 민감 값의 종류. 앞의 여덟은 민감정보, 뒤의 셋은 비밀 값 */
export type SensitiveType =
  | 'rrn' // 주민등록번호 형태
  | 'account' // 계좌번호 형태
  | 'card' // 카드번호 형태
  | 'phone'
  | 'email'
  | 'business-no' // 사업자등록번호 형태
  | 'person-name'
  | 'address'
  | 'password'
  | 'api-key'
  | 'token'

export const SENSITIVE_TYPE_LABEL: Record<SensitiveType, string> = {
  rrn: '주민등록번호',
  account: '계좌번호',
  card: '카드번호',
  phone: '전화번호',
  email: '메일 주소',
  'business-no': '사업자등록번호',
  'person-name': '사람 이름',
  address: '주소',
  password: '비밀번호',
  'api-key': 'API 키',
  token: '접속 토큰',
}

/** 민감 자료에 내린 결정. pending 은 아직 정하지 않음(반드시 묻는 질문 대상) */
export type SensitivityDecision = 'pending' | 'mask' | 'keep' | 'exclude'

export const SENSITIVITY_DECISION_LABEL: Record<SensitivityDecision, string> = {
  pending: '결정 전',
  mask: '가리고 사용',
  keep: '그대로 사용',
  exclude: '정리 공간에서 뺌',
}

export interface Sensitivity {
  findings: Array<{ type: SensitiveType; count: number }>
  decision: SensitivityDecision
  decidedAt: IsoDate | null
}

/** 격리 구역에 머무는 이유. 격리 구역 화면의 칸과 같다 */
export type QuarantineReason =
  | 'sensitive' // 민감정보 의심
  | 'secret' // 비밀 값
  | 'read-failed' // 읽기 실패·형식(암호 걸림, 손상, 지원하지 않는 형식)
  | 'scan-no-text' // 글자가 없는 스캔
  | 'macro' // 실행 파일·매크로 포함
  | 'too-large' // 상한 초과
  | 'instruction-like' // LLM 에게 내리는 지시처럼 보이는 문장

export const QUARANTINE_REASON_LABEL: Record<QuarantineReason, string> = {
  sensitive: '민감정보 의심',
  secret: '비밀 값',
  'read-failed': '읽기 실패·형식',
  'scan-no-text': '글자가 없는 스캔',
  macro: '실행 파일·매크로 포함',
  'too-large': '상한 초과',
  'instruction-like': '지시문으로 보이는 문장',
}

/** 공개 범위. 혼자 쓸 때는 모두 private 이어도 화면에 드러나지 않는다 */
export type Visibility = 'private' | 'shared'

// ───────────────────────────── 원본 자료 ─────────────────────────────

/** 자료가 놓여 있던 자리. 같은 내용이 여러 길로 들어오면 자리가 여러 개다 */
export interface ItemLocation {
  sourceId: SourceId
  /**
   * 원래 위치. 수집 경로 안에서의 길.
   * 예: '총무/임대/scan_0312.pdf', '받은편지함/2024/…', 'shop-backend/app/services/order.py'
   */
  path: string
  batchId: BatchId
  receivedAt: IsoDateTime
}

/** 원본 자료의 공통 필드 */
interface RawItemBase {
  id: ItemId
  /** 파일 이름. 메일은 제목 */
  fileName: string
  /** 첫 번째가 처음 들어온 길, 나머지는 "같은 내용이 있는 다른 위치" */
  locations: [ItemLocation, ...ItemLocation[]]
  sizeBytes: number
  /** 내용 지문. 화면에는 줄여서 보인다. 예: 'blake3:9f2c…a71' */
  hash: string
  storage: StorageMode
  readStatus: ReadStatus
  /** readStatus 가 failed 일 때 */
  readFailure?: { reason: ReadFailureReason; detail: string }
  /** readStatus 가 excluded 일 때: 어느 규칙이 뺐나 */
  excludedBy?: RuleId
  /** 첨부·압축 속 파일이면 부모 자료 */
  parentId: ItemId | null
  /** 올린 사람 */
  ownerId: MemberId
  visibility: Visibility
  /** 원본이 수집 뒤에 바뀌었으면 그 날짜. 아니면 null */
  changedAt: IsoDate | null
}

/** 메일 한 통 */
export interface RawMail extends RawItemBase {
  kind: 'mail'
  subject: string
  from: PartyId
  to: PartyId[]
  cc: PartyId[]
  sentAt: IsoDateTime
  /** 같은 스레드의 메일이 함께 갖는 값. 스레드 카드의 ID 이기도 하다 */
  threadId: ItemId
  labels: string[]
  attachmentIds: ItemId[]
  /** 본문(인용 포함, 받은 그대로). 대표 자료에만 있다 */
  body?: string
}

/** 표 자료의 시트 */
export interface SheetInfo {
  name: string
  columns: string[]
  rowCount: number
  /** 앞쪽 몇 행. 대표 자료에만 있다 */
  sampleRows?: string[][]
  /** 피벗·메모처럼 표가 아닌 시트면 한 줄 설명 */
  note?: string
}

/** 문서 파일 */
export interface RawDocument extends RawItemBase {
  kind: 'document'
  format: DocumentFormat
  /** 확장자(점 없이, 소문자). 예: 'hwp', 'xlsx' */
  extension: string
  /** 파일이 스스로 갖고 있는 속성 */
  fileCreatedAt: IsoDate | null
  fileModifiedAt: IsoDate | null
  fileAuthor: string | null
  pages: number | null
  /** 표 자료일 때 */
  sheets?: SheetInfo[]
  /** 압축 파일일 때 안에 든 자료 */
  childIds?: ItemId[]
  /**
   * 원문 미리보기(글). 대표 자료에만 있다.
   * 스캔·그림은 "무엇이 보이는지"를 적는다(화면은 회색 틀 안에 이 글을 보여 준다).
   */
  body?: string
}

/** 코드 기호 */
export interface CodeSymbol {
  /** 예: 'OrderService.create_order' */
  name: string
  kind: 'class' | 'function' | 'method' | 'const'
  line: number
}

/** 저장소 안의 파일 */
export interface RawCode extends RawItemBase {
  kind: 'code'
  repoId: RepoId
  /** 저장소 안에서의 길. 예: 'app/services/order.py' */
  repoPath: string
  role: CodeRole
  /** 예: 'Python', 'TypeScript', 'YAML' */
  language: string
  lines: number
  symbols: CodeSymbol[]
  lastCommit: { date: IsoDate; message: string; authorId: PersonId }
  /** 파일 내용. 대표 자료에만 있다 */
  body?: string
}

export type RawItem = RawMail | RawDocument | RawCode

// ───────────────────────────── 자료 카드 ─────────────────────────────

/**
 * 필드 값의 출처. 화면의 작은 표시와 짝을 이룬다.
 * extracted 톱니(파일에서 추출) · inferred 점선(추정) · manual 연필(직접 고침)
 * assumed 가정(이웃·구조 기준) · llm LLM 이 만든 값 · rule 규칙 검사
 */
export type FieldOrigin = 'extracted' | 'inferred' | 'manual' | 'assumed' | 'llm' | 'rule'

export const FIELD_ORIGIN_LABEL: Record<FieldOrigin, string> = {
  extracted: '추출',
  inferred: '추정',
  manual: '직접 고침',
  assumed: '가정',
  llm: 'LLM',
  rule: '규칙 검사',
}

/** 자료 카드의 필드 하나 — 값, 출처, 확신도 */
export interface CardField<T> {
  value: T
  origin: FieldOrigin
  /** 0~1. 추정·가정·LLM 일 때만 */
  confidence?: number
  /** 출처에 덧붙이는 말. 예: '파일, 문서 속 날짜와 일치', '이웃 5건 중 4건' */
  note?: string
  /** 직접 고쳤을 때의 원래 값과 고친 날 */
  original?: { value: T; changedAt: IsoDate }
  /** LLM 이 만든 값일 때 만든 날 */
  llmDate?: IsoDate
}

/** 요약의 종류. extracted: 뽑아낸 요약(LLM 없이) · llm: LLM 요약 · none: 없음 */
export type SummaryKind = 'extracted' | 'llm' | 'none'

export const SUMMARY_KIND_LABEL: Record<SummaryKind, string> = {
  extracted: '뽑아낸 요약',
  llm: 'LLM 요약',
  none: '요약 없음',
}

/** 벡터 상태. "벡터화할 수 있음"과 "벡터화함"은 다르다 */
export type VectorState =
  | { status: 'ready-text-only' } // 문장은 준비됨, 벡터는 아직 안 만듦
  | { status: 'made'; model: string; dimensions: number; madeAt: IsoDate }

/** 면. 주제 외의 분류 축 */
export interface ItemFacets {
  project: WorkProjectId | null
  year: number | null
  /** 저장소 면. 코드가 아니면 null */
  repo: RepoId | null
}

/** 유효 기간. 문서에 적힌 기간이 지났으면 expired */
export interface Validity {
  from: IsoDate
  to: IsoDate
  expired: boolean
}

/**
 * 자료 카드.
 * LLM 이 꺼져 있을 때는 summary·title 등이 llm 출처인 값을 쓰지 않는다 —
 * 그럴 때 쓸 값은 withoutLlm 에 따로 둔다.
 */
export interface ItemCard {
  id: ItemId
  /** 이 카드가 가리키는 원본. 보통 자기 ID 하나. 메일 스레드는 메일 여러 통 */
  rawIds: [ItemId, ...ItemId[]]
  title: CardField<string>
  kind: CardField<ItemKind>
  /** 들어온 길을 한 줄로. 예: 'drive:/총무/임대/scan_0312.pdf' */
  source: CardField<string>
  /** 자료의 날짜(문서를 만든 날, 메일은 첫 메일을 보낸 날) */
  created: CardField<IsoDate | null>
  authors: CardField<PartyId[]>
  people: CardField<PartyId[]>
  category: CardField<CategoryId | null>
  classification: { state: ClassificationState; basis: ClassificationBasis | null }
  facets: ItemFacets
  language: CardField<'ko' | 'en' | 'mixed'>
  summary: CardField<string> & { kind: SummaryKind }
  keywords: CardField<string[]>
  sensitivity: Sensitivity | null
  parent: ItemId | null
  attachments: ItemId[]
  versions: { chain: VersionChainId; canonical: boolean } | null
  duplicateGroup: DuplicateGroupId | null
  hash: string
  extracted: ExtractInfo
  /** 카드 문장 — 벡터화할 수 있는 상태. 임베딩이 꺼져 있어도 항상 있다 */
  cardSentence: string
  vector: VectorState
  validity: Validity | null
  /** 이 자료가 LLM 으로 나간 횟수. LLM 이 꺼진 상태에서는 0 으로 본다 */
  llmSentCount: number
  /** 메일 스레드일 때 */
  thread?: { mailCount: number; participantIds: PartyId[]; attachmentCount: number }
  /** LLM 이 꺼져 있을 때 대신 쓰는 값. 없는 필드는 그대로 쓴다 */
  withoutLlm?: {
    title?: CardField<string>
    summary?: CardField<string> & { kind: SummaryKind }
    authors?: CardField<PartyId[]>
    people?: CardField<PartyId[]>
    classificationBasis?: ClassificationBasis
  }
}

// ───────────────────────────── 정리본 ─────────────────────────────

/** 읽어 낸 글에서 사람이 고친 곳 */
export interface Correction {
  /** 읽어 낸 그대로. 예: '인삼' */
  original: string
  /** 고친 값. 아직 안 고쳤으면 null(밑줄만 그어져 있다) */
  corrected: string | null
  correctedAt: IsoDate | null
}

/**
 * 정리본 — 자료 하나를 읽어 내 .md 로 만든 것.
 * markdown 에는 본문만 담는다. 머리의 자료 카드(YAML)는 화면이 ItemCard 에서 만들어 붙인다
 * (같은 값을 두 군데 적지 않기 위해서다).
 * 쪽 위치는 `<!-- p.1 -->`, 메일은 `## 보낸 사람 · 날짜` 제목으로 나눈다.
 * 코드는 정리본을 따로 만들지 않는다(원본 그대로 + 기호 목록) — 코드 자료의 CuratedDoc 은 없다.
 */
export interface CuratedDoc {
  itemId: ItemId
  /** 프로젝트 폴더 안에서의 자리. 예: 'curated/items/itm_8f3a21.md' */
  path: string
  markdown: string
  corrections: Correction[]
  /** 언제의 원본으로 만들었나. 원본이 그 뒤에 바뀌었으면 "다시 읽기" 대상 */
  builtAt: IsoDate
  /** 분량 추정(토큰). 색인 보기의 분량 표시에 쓴다 */
  tokenEstimate: number
}

// ───────────────────────────── 대표 자료 한 건 ─────────────────────────────

/** 본문까지 쓴 대표 자료 한 건의 묶음. 자료 상세 화면이 이것을 통째로 받는다 */
export interface FeaturedItem {
  card: ItemCard
  /** 원본. 메일 스레드는 메일 여러 통이 보낸 순서대로 */
  raws: [RawItem, ...RawItem[]]
  /** 정리본. 읽지 못했거나 코드이면 null */
  curated: CuratedDoc | null
  /** "이것과 비슷한 자료". 임베딩이 켜져 있을 때만 보인다 */
  similarIds: ItemId[]
  /** 이 자료를 왜 대표로 골랐나(한 줄) */
  why: string
}

// ───────────────────────────── 목록용 한 줄 ─────────────────────────────

/**
 * 목록 화면용 한 줄. 대표 자료와 목록용 자료가 같은 모양이다.
 * 원본 보관소(경로별 나무, 상태 필터), 자료 목록(면 필터, 분류 상태, 읽기 품질),
 * 카테고리 상세, 격리 구역, 중복·버전 묶음이 이 한 줄에서 필요한 것을 읽는다.
 */
/**
 * 자료의 처리 단계.
 *   waiting-read      받았지만 아직 읽어 내지 않음
 *   waiting-classify  읽었지만 아직 분류 차례가 오지 않음
 *   done              처리가 끝난 것(분류됨, 미분류, 읽기 실패, 제외)
 */
export type ItemProgress = 'waiting-read' | 'waiting-classify' | 'done'

export const ITEM_PROGRESS_LABEL: Record<ItemProgress, string> = {
  'waiting-read': '아직 읽지 않음',
  'waiting-classify': '아직 분류 전',
  done: '처리 끝남',
}

export interface ItemRow {
  id: ItemId
  /** 본문까지 쓴 대표 자료인지. true 면 자료 상세가 완전하게 열린다 */
  featured: boolean
  title: string
  /** 제목이 어디서 왔나. filename 이면 "제목이 파일명 그대로" */
  titleFrom: 'filename' | 'content' | 'subject' | 'manual' | 'llm'
  fileName: string
  kind: ItemKind
  sourceId: SourceId
  /** 수집 경로 안에서의 길 */
  path: string
  batchId: BatchId
  /** 자료의 날짜. 못 찾았으면 null("날짜를 못 찾은 자료") */
  date: IsoDate | null
  receivedAt: IsoDateTime
  sizeBytes: number
  storage: StorageMode
  readStatus: ReadStatus
  readFailure: ReadFailureReason | null
  /** 읽지 못했으면 null */
  readQuality: ReadQuality | null
  categoryId: CategoryId | null
  classification: ClassificationState
  decidedBy: DecidedBy | null
  unclassifiedReason: UnclassifiedReason | null
  /** 카테고리 후보에 묶여 있으면 그 후보 */
  candidateId: CategoryId | null
  projectId: WorkProjectId | null
  repoId: RepoId | null
  /** 보낸 사람·작성자 가운데 대표 하나("사람" 면) */
  mainPartyId: PersonId | OrgId | null
  summaryKind: SummaryKind
  sensitive: SensitivityDecision | null
  quarantine: QuarantineReason | null
  duplicateGroup: DuplicateGroupId | null
  versionChain: VersionChainId | null
  /** 버전 사슬 안에서 정본인지. 사슬이 없으면 null */
  canonical: boolean | null
  parentId: ItemId | null
  /** 메일 스레드면 메일 통수, 아니면 null */
  mailCount: number | null
  attachmentCount: number
  /** 원본이 바뀌어 다시 읽어야 하면 그 날짜 */
  changedAt: IsoDate | null
  datasetIds: DatasetId[]
  ownerId: MemberId
  visibility: Visibility
}

/**
 * 목록 응답의 한 줄 — ItemRow 에 두 가지를 더한 것.
 *
 * represents: 이 줄이 대신하는 건수. 서버는 늘 1 을 준다. 화면의 집계는 줄 수가 아니라 이 값을 더한 것이다.
 * progress: 지금의 처리 단계.
 */
export interface ItemListRow extends ItemRow {
  represents: number
  progress: ItemProgress
}
