/**
 * 시험 자료의 정의 — 가상의 '도서관 대출 관리 시스템'. 전부 지어낸 내용입니다.
 *
 *   library-loans   소스코드 저장소 모양의 폴더(.git 은 없습니다. git 저장소로 쓰려면 createGitRepoFixture 가
 *                   임시 폴더에 복사해 고정된 날짜·작성자로 커밋합니다)
 *   library-docs    문서 폴더(.git 없음 → 폴더 걷기 · 복사 보관)
 *
 * 파일마다 '무엇으로 훑으면 어떤 칸에 들어가는지'(expect)와 '읽으면 어떻게 되는지'(read)를 손으로 적어 둡니다.
 * scripts/gen-fixtures.ts 가 이 정의로 파일을 쓰고 fixtures/expected.json 을 만듭니다.
 * 같은 입력이면 같은 바이트가 나옵니다(Math.random 과 인자 없는 new Date 를 쓰지 않습니다).
 */
import type { ExcludeReason, NotReceivedReason } from '@ragdb/contract'
import { buildDocx, corruptDocx } from '../docs/docx.ts'
import { buildHwpx } from '../docs/hwpx.ts'
import { buildFakeHwp, buildPng, encodeCp949, encodeUtf16Le, utf8 } from '../docs/misc.ts'
import { buildPdf } from '../docs/pdf.ts'
import { buildPptx } from '../docs/pptx.ts'
import { buildXlsx } from '../docs/xlsx.ts'
import { zipDeterministic } from '../zip.ts'

export const FIXTURE_SEED = 20260105
/** 시험 자료 파일의 고친 시각(고정) */
export const FIXTURE_MTIME_MS = Date.UTC(2026, 0, 5, 0, 0, 0)
/** 암호가 걸린 PDF 의 암호(본보기 값) */
export const FIXTURE_PDF_PASSWORD = 'EXAMPLE-password'

export type FixtureName = 'library-loans' | 'library-docs'
export type ScanModeName = 'git' | 'walk'

/** 훑은 한 줄이 들어갈 칸. 'absent' 는 그 방식에서는 목록에 나오지 않는다는 뜻 */
export type EntryExpectation =
  | { outcome: 'received' }
  | { outcome: 'excluded'; reason: ExcludeReason }
  | { outcome: 'not_received'; reason: NotReceivedReason }
  | { outcome: 'absent' }

/** 받은 파일을 읽은 결과의 기대값 */
export type ReadExpectation =
  /** 글을 읽어 냄 */
  | { status: 'done'; format: 'text' | 'markdown' | 'code' | 'docx' | 'pdf' | 'hwpx' | 'xlsx' | 'pptx' | 'hwp' | 'html' | 'shortcut' | 'archive'; encoding?: 'utf-8' | 'euc-kr' | 'utf-16le'; pages?: number }
  /** 글로 읽을 수 없는 형식: 실패가 아니라 '파일 정보만' */
  | { status: 'done'; format: 'metadata-only' }
  | { status: 'failed'; reason: 'password' | 'corrupt' | 'unsupported' | 'too-large' }

export interface FixtureFile {
  /** 상대 경로(구분자 `/`, 디스크에 적는 모양 그대로 — NFD 이름은 NFD 로) */
  path: string
  data: Uint8Array
  /** git 저장소로 만들 때의 상태(library-loans 만) */
  git?: 'tracked' | 'untracked' | 'ignored'
  expect: { walk: EntryExpectation; git?: EntryExpectation }
  /** 받았을 때 읽은 결과. 받지 않는 파일이면 null */
  read: ReadExpectation | null
  /** 읽어 낸 글에 들어 있어야 하는 낱말(읽기 시험용) */
  contains: string[]
  /** 본문의 평문(검색 기대값을 계산하는 데 씁니다). 글이 없는 파일이면 '' */
  body: string
  /** 내용에 비밀 값 모양이 있어 '비밀 의심'으로 적혀야 하는 파일 */
  secretSuspect: boolean
  /** 이 파일이 맡은 경우(사람이 읽는 설명) */
  note: string
}

/** 폴더 걷기에서 한 줄(폴더 줄)로 적히고 안으로 들어가지 않는 폴더 */
export interface FixtureDirEntry {
  path: string
  expect: { walk: EntryExpectation }
  note: string
}

export interface FixtureSpec {
  name: FixtureName
  description: string
  files: FixtureFile[]
  walkDirEntries: FixtureDirEntry[]
}

const RECEIVED: EntryExpectation = { outcome: 'received' }
const ABSENT: EntryExpectation = { outcome: 'absent' }
const excluded = (reason: ExcludeReason): EntryExpectation => ({ outcome: 'excluded', reason })

/** 지어낸 개인 키 머리글. 값은 EXAMPLE 입니다(진짜 키가 아닙니다) */
const FAKE_PEM = ['-----BEGIN RSA PRIVATE KEY-----', 'EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE', 'EXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLE', '-----END RSA PRIVATE KEY-----'].join('\n')

interface TextFileInput {
  path: string
  text: string
  format: 'text' | 'markdown' | 'code'
  note: string
  git?: FixtureFile['git']
  expect?: FixtureFile['expect']
  contains?: string[]
  secretSuspect?: boolean
  encoding?: 'utf-8' | 'euc-kr' | 'utf-16le'
}

function textFile(input: TextFileInput): FixtureFile {
  const encoding = input.encoding ?? 'utf-8'
  const data = encoding === 'euc-kr' ? encodeCp949(input.text) : encoding === 'utf-16le' ? encodeUtf16Le(input.text) : utf8(input.text)
  const expect = input.expect ?? { walk: RECEIVED, ...(input.git === undefined ? {} : { git: RECEIVED }) }
  const received = expect.walk.outcome === 'received' || expect.git?.outcome === 'received'
  return {
    path: input.path,
    data,
    git: input.git,
    expect,
    read: received ? { status: 'done', format: input.format, encoding } : null,
    contains: input.contains ?? [],
    body: input.text,
    secretSuspect: input.secretSuspect ?? false,
    note: input.note,
  }
}

// ───────────────────────────── library-loans ─────────────────────────────

const LOAN_CANCEL_SERVICE = `// 대출 취소 처리 — 도서관 대출 관리 시스템(시험 자료)
import { lateFeeFor } from './late_fee_rule.ts'

export interface Loan {
  loanId: string
  memberId: string
  bookId: string
  dueDate: string
  returnedAt: string | null
}

/** 대출을 취소합니다. 이미 반납된 대출은 취소할 수 없습니다. */
export class LoanCancelService {
  cancel(loan: Loan, today: string): { cancelled: boolean; lateFee: number } {
    if (loan.returnedAt !== null) return { cancelled: false, lateFee: 0 }
    return { cancelled: true, lateFee: lateFeeFor(loan.dueDate, today) }
  }
}
`

function loansSpec(): FixtureSpec {
  const tracked = (input: Omit<TextFileInput, 'git'>): FixtureFile => textFile({ ...input, git: 'tracked' })
  const files: FixtureFile[] = [
    tracked({
      path: '.gitignore',
      format: 'text',
      text: 'node_modules/\ndist/\ncoverage/\n.env\n*.log\n',
      note: '.gitignore 자체는 받습니다',
    }),
    tracked({
      path: '.env.example',
      format: 'text',
      text: '# 본보기 설정. 진짜 값이 아닙니다.\nLIBRARY_DB_URL=postgres://library.example/loans\nLIBRARY_API_KEY=EXAMPLE\n',
      contains: ['LIBRARY_API_KEY'],
      note: '.env.example 은 비밀 값 파일 규칙의 예외라서 받습니다',
    }),
    tracked({
      path: 'README.md',
      format: 'markdown',
      text: '# 도서관 대출 관리 시스템\n\n회원의 대출, 반납, 예약과 연체료 계산을 맡는 가상의 시스템입니다.\n\n- 대출 취소: `LoanCancelService`\n- 연체료 규칙: `late_fee_rule`\n- 회원 등급: `member_grade`\n\n문의: desk@library.example\n',
      contains: ['대출', 'LoanCancelService', 'late_fee_rule'],
      note: '마크다운',
    }),
    tracked({
      path: 'package.json',
      format: 'code',
      text: '{\n  "name": "library-loans",\n  "private": true,\n  "version": "0.1.0",\n  "description": "도서관 대출 관리 시스템(시험 자료)",\n  "type": "module"\n}\n',
      contains: ['library-loans'],
      note: '설정 파일',
    }),
    tracked({
      path: 'package-lock.json',
      format: 'code',
      text: '{\n  "name": "library-loans",\n  "version": "0.1.0",\n  "lockfileVersion": 3,\n  "packages": {}\n}\n',
      expect: { walk: excluded('lock-file'), git: excluded('lock-file') },
      note: '잠금 파일은 추적 중이어도 제외',
    }),
    tracked({ path: 'src/loan/LoanCancelService.ts', format: 'code', text: LOAN_CANCEL_SERVICE, contains: ['LoanCancelService', '대출'], note: '소스코드(식별자 검색)' }),
    tracked({
      path: 'src/loan/LoanCancelService.copy.ts',
      format: 'code',
      text: LOAN_CANCEL_SERVICE,
      contains: ['LoanCancelService'],
      note: '위 파일과 내용이 완전히 같은 파일 — 자료 2건, blob 1개, 중복 묶음 1개',
    }),
    tracked({
      path: 'src/loan/late_fee_rule.ts',
      format: 'code',
      text: "// 연체료 규칙: 반납 예정일을 넘긴 날마다 100원, 상한 10000원\nexport const LATE_FEE_PER_DAY = 100\nexport const LATE_FEE_CAP = 10000\n\nexport function lateFeeFor(dueDate: string, today: string): number {\n  const late_fee_rule = Math.floor((Date.parse(today) - Date.parse(dueDate)) / 86400000)\n  if (late_fee_rule <= 0) return 0\n  return Math.min(late_fee_rule * LATE_FEE_PER_DAY, LATE_FEE_CAP)\n}\n",
      contains: ['late_fee_rule', '연체료'],
      note: '소스코드(snake_case 식별자)',
    }),
    tracked({ path: 'src/member/__init__.py', format: 'code', text: '', expect: { walk: excluded('empty-file'), git: excluded('empty-file') }, note: '0바이트 파일은 제외' }),
    tracked({
      path: 'src/member/member_grade.py',
      format: 'code',
      text: '"""회원 등급에 따른 대출 한도."""\n\nMEMBER_GRADE_LIMITS = {"basic": 5, "plus": 10, "staff": 30}\n\n\ndef member_grade(loans_last_year: int) -> str:\n    """지난해 대출 권수로 회원 등급을 정합니다."""\n    if loans_last_year >= 50:\n        return "plus"\n    return "basic"\n',
      contains: ['member_grade', '회원'],
      note: '소스코드(파이썬)',
    }),
    tracked({
      path: 'src/reservation/ReservationQueue.java',
      format: 'code',
      text: 'package example.library.reservation;\n\n/** 예약 대기열: 반납된 책을 예약한 회원에게 차례로 알립니다. */\npublic class ReservationQueue {\n    private final java.util.ArrayDeque<String> waiting = new java.util.ArrayDeque<>();\n\n    public void reserve(String memberId) {\n        waiting.addLast(memberId);\n    }\n\n    public String nextMember() {\n        return waiting.pollFirst();\n    }\n}\n',
      contains: ['ReservationQueue', '예약'],
      note: '소스코드(camelCase 식별자)',
    }),
    tracked({
      path: 'db/schema.sql',
      format: 'code',
      text: 'create table member (id text primary key, name text not null, member_grade text not null);\ncreate table loan (id text primary key, member_id text not null, book_id text not null, due_date text not null, returned_at text);\ncreate table reservation (id text primary key, member_id text not null, book_id text not null, reserved_at text not null);\n',
      contains: ['member_grade', 'reservation'],
      note: 'SQL',
    }),
    tracked({
      path: 'docs/연체료 정책.md',
      format: 'markdown',
      text: '# 연체료 정책\n\n반납 예정일을 넘기면 하루에 100원의 연체료가 붙습니다. 상한은 10000원입니다.\n\n계산은 `late_fee_rule` 을 따릅니다.\n',
      contains: ['연체료', 'late_fee_rule'],
      note: '한글과 공백이 든 파일 이름',
    }),
    tracked({
      path: 'docs/회원 등급 안내.md',
      format: 'markdown',
      text: '# 회원 등급 안내\n\n| 회원 등급 | 대출 권수 |\n| --- | --- |\n| 일반 | 5 |\n| 우수 | 10 |\n\n등급은 `member_grade` 로 정합니다.\n',
      contains: ['회원', 'member_grade'],
      note: '한글과 공백이 든 파일 이름, 표',
    }),
    tracked({
      path: 'docs/옛 대출 규정.md',
      format: 'markdown',
      text: '# 옛 대출 규정\n\n2025년까지 쓰던 규정입니다. 대출 기간은 10일이었습니다.\n',
      contains: ['대출'],
      note: "git 변형 'deletedTracked' 에서 커밋 뒤에 디스크에서 지우는 파일(목록에 있지만 디스크에 없음)",
    }),
    tracked({
      path: 'build/release-notes.md',
      format: 'markdown',
      text: '# 배포 기록\n\n- 0.1.0: 대출 취소와 연체료 계산을 넣었습니다.\n',
      expect: { walk: ABSENT, git: RECEIVED },
      contains: ['배포'],
      note: 'git 이 추적 중인 build 폴더의 파일: git 목록에서는 받고, 폴더 걷기에서는 build 폴더 줄로 제외',
    }),
    tracked({
      path: 'config/app.yaml',
      format: 'code',
      text: 'library:\n  name: 가상 시립 도서관\n  loan_days: 14\n  reservation_hold_days: 3\n  contact: desk@library.example\n',
      contains: ['loan_days'],
      note: '설정 파일',
    }),
    tracked({
      path: 'config/signing.conf',
      format: 'text',
      text: `# 서명 설정(시험 자료). 아래 키는 지어낸 값입니다.\nsigner = library-loans\n${FAKE_PEM}\n`,
      secretSuspect: true,
      note: 'PEM 개인 키 머리글이 든 설정 파일: 받되 비밀 의심 — 낱말 색인에 넣지 않고 본문 발췌를 내지 않음',
    }),
    tracked({
      path: 'legacy/공지 cp949.txt',
      format: 'text',
      encoding: 'euc-kr',
      text: '도서관 휴관 안내\r\n매월 첫째 월요일은 휴관입니다. 휴관일에는 연체료를 계산하지 않습니다.\r\n',
      contains: ['휴관', '연체료'],
      note: 'CP949(EUC-KR) 글',
    }),
    textFile({ path: 'notes/할 일.txt', git: 'untracked', format: 'text', text: '할 일\n- 예약 취소 알림 문구 고치기\n- 반납함 점검\n', contains: ['예약'], note: '추적하지 않지만 무시되지도 않은 파일: 받음(판의 git 추적 여부는 거짓)' }),
    textFile({
      path: 'config/local.key',
      git: 'untracked',
      format: 'text',
      text: 'EXAMPLE-local-key-not-a-real-secret\n',
      expect: { walk: excluded('secret-file'), git: excluded('secret-file') },
      note: '키 파일 이름(*.key): 제외',
    }),
    textFile({
      path: 'out/report-draft.txt',
      git: 'untracked',
      format: 'text',
      text: '월간 대출 보고서 초안\n',
      expect: { walk: ABSENT, git: excluded('build-dir') },
      note: '추적하지 않는 out 폴더의 파일: git 목록에서는 파일 줄로 제외(build-dir), 폴더 걷기에서는 out 폴더 줄',
    }),
    textFile({ path: 'Thumbs.db', git: 'untracked', format: 'text', text: 'not a real thumbnail cache\n', expect: { walk: excluded('os-temp-file'), git: excluded('os-temp-file') }, note: '운영체제 임시 파일: 제외' }),
    textFile({
      path: '.env',
      git: 'ignored',
      format: 'text',
      text: 'LIBRARY_DB_URL=postgres://library.example/loans\nLIBRARY_API_KEY=EXAMPLE\n',
      expect: { walk: excluded('secret-file'), git: ABSENT },
      note: '.env: 폴더 걷기에서는 비밀 값 파일로 제외(.gitignore 보다 이름 규칙이 먼저), git 목록에는 나오지 않음',
    }),
    textFile({ path: 'debug.log', git: 'ignored', format: 'text', text: '2026-01-05 00:00:00 대출 처리 시작\n', expect: { walk: excluded('gitignore'), git: ABSENT }, note: '.gitignore 의 *.log: 폴더 걷기에서 제외(gitignore)' }),
    textFile({ path: 'node_modules/left-pad/index.js', git: 'ignored', format: 'code', text: "module.exports = (text, width) => String(text).padStart(width, ' ')\n", expect: { walk: ABSENT, git: ABSENT }, note: 'node_modules 안' }),
    textFile({ path: 'node_modules/left-pad/package.json', git: 'ignored', format: 'code', text: '{ "name": "left-pad", "version": "0.0.0-example" }\n', expect: { walk: ABSENT, git: ABSENT }, note: 'node_modules 안' }),
    textFile({ path: 'dist/bundle.js', git: 'ignored', format: 'code', text: '"use strict";console.log("library-loans bundle")\n', expect: { walk: ABSENT, git: ABSENT }, note: '빌드 폴더 안' }),
    textFile({ path: 'coverage/lcov.info', git: 'ignored', format: 'text', text: 'TN:\nSF:src/loan/late_fee_rule.ts\nend_of_record\n', expect: { walk: ABSENT, git: ABSENT }, note: '.gitignore 의 coverage/ 안' }),
  ]
  return {
    name: 'library-loans',
    description: '소스코드 저장소 모양의 폴더(가상의 도서관 대출 관리 시스템)',
    files,
    walkDirEntries: [
      { path: 'build', expect: { walk: excluded('build-dir') }, note: '폴더 걷기에서는 추적 여부를 모르므로 build 폴더를 통째로 제외' },
      { path: 'out', expect: { walk: excluded('build-dir') }, note: '빌드 폴더' },
      { path: 'dist', expect: { walk: excluded('build-dir') }, note: '빌드 폴더(이름 규칙이 .gitignore 보다 먼저)' },
      { path: 'node_modules', expect: { walk: excluded('dependency-dir') }, note: '의존성 폴더' },
      { path: 'coverage', expect: { walk: excluded('gitignore') }, note: '.gitignore 의 coverage/ 에 걸린 폴더: 폴더 줄 하나로 적고 들어가지 않음' },
    ],
  }
}

// ───────────────────────────── library-docs ─────────────────────────────

/** 상대 경로가 260자를 넘도록 만든 긴 경로(폴더 마디마다 40자 안팎) */
function longPath(): string {
  const parts = ['긴 경로']
  for (let depth = 1; depth <= 9; depth += 1) parts.push(`${String(depth).padStart(2, '0')}-도서관-대출-관리-시스템-운영-자료-보관-폴더-깊이-${depth}`)
  parts.push('연체료 계산 예시.txt')
  return parts.join('/')
}

function docsSpec(): FixtureSpec {
  const doc = (input: { path: string; data: Uint8Array; read: ReadExpectation; body: string; contains?: string[]; note: string; secretSuspect?: boolean }): FixtureFile => ({
    path: input.path,
    data: input.data,
    expect: { walk: RECEIVED },
    read: input.read,
    contains: input.contains ?? [],
    body: input.body,
    secretSuspect: input.secretSuspect ?? false,
    note: input.note,
  })

  const feeDocx = buildDocx(
    [
      { type: 'heading', level: 1, text: '연체료 규정' },
      { type: 'paragraph', text: '반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.' },
      { type: 'heading', level: 2, text: '회원 등급별 대출 권수' },
      { type: 'table', rows: [['회원 등급', '대출 권수'], ['일반', '5'], ['우수', '10']] },
    ],
    { title: '연체료 규정' },
  )
  const feeDocxBody = '연체료 규정\n반납 예정일을 넘기면 하루에 100원의 연체료를 냅니다.\n회원 등급별 대출 권수\n회원 등급 대출 권수 일반 5 우수 10'

  const memberText = '회원 안내\n회원증을 잃어버리면 안내 데스크에서 다시 발급합니다.\n문의: desk@library.example\n'
  const nfdName = '예약 정책 회의록.md'.normalize('NFD')

  const files: FixtureFile[] = [
    doc({ path: '규정/연체료 규정.docx', data: feeDocx, read: { status: 'done', format: 'docx' }, body: feeDocxBody, contains: ['연체료 규정', '하루에 100원', '회원 등급', '우수'], note: 'DOCX(제목, 문단, 표)' }),
    doc({ path: '규정/연체료 규정 (손상).docx', data: corruptDocx(feeDocx), read: { status: 'failed', reason: 'corrupt' }, body: '', note: '손상된 DOCX(뒤가 잘림): 받되 읽기 실패(corrupt)' }),
    doc({
      path: '규정/대출 규정.pdf',
      data: buildPdf({
        title: '대출 규정',
        pages: [
          ['Library loan rules', '대출 기간은 14일입니다.', '회원 등급에 따라 대출 권수가 다릅니다.'],
          ['Page two: returns and reservations', '반납이 늦으면 연체료가 붙습니다.', '예약한 책은 3일 동안 보관합니다.'],
        ],
      }),
      read: { status: 'done', format: 'pdf', pages: 2 },
      body: 'Library loan rules\n대출 기간은 14일입니다.\n회원 등급에 따라 대출 권수가 다릅니다.\nPage two: returns and reservations\n반납이 늦으면 연체료가 붙습니다.\n예약한 책은 3일 동안 보관합니다.',
      contains: ['Library loan rules', '대출 기간은 14일입니다.', '연체료', '<!-- p.2 -->'],
      note: '글이 든 PDF(영문 + 한글, 2쪽). 읽어 낸 글에 쪽 표지가 들어갑니다',
    }),
    doc({
      path: '규정/대출 내역 (암호).pdf',
      data: buildPdf({ title: 'locked', password: FIXTURE_PDF_PASSWORD, pages: [['Locked loan report', 'late_fee_rule draft']] }),
      read: { status: 'failed', reason: 'password' },
      body: '',
      note: '암호가 걸린 PDF(RC4 40비트): 받되 읽기 실패(password)',
    }),
    doc({
      path: '규정/예약 안내.hwpx',
      data: buildHwpx(
        [
          { type: 'paragraph', text: '도서 예약 안내' },
          { type: 'paragraph', text: '예약한 책이 반납되면 문자로 알립니다.' },
          { type: 'table', rows: [['구분', '기간'], ['예약 보관', '3일']] },
        ],
        { title: '예약 안내' },
      ),
      read: { status: 'done', format: 'hwpx' },
      body: '도서 예약 안내\n예약한 책이 반납되면 문자로 알립니다.\n구분 기간 예약 보관 3일',
      contains: ['도서 예약 안내', '문자로 알립니다', '예약 보관'],
      note: 'HWPX(zip + XML): 문단과 표',
    }),
    doc({ path: '규정/옛 대출 규정.hwp', data: buildFakeHwp(7), read: { status: 'failed', reason: 'corrupt' }, body: '', note: '옛 한글(HWP) 모양의 파일(머리글만 있고 내용은 채움 바이트): 받되 읽기 실패(손상). 진짜 HWP 5 문서의 읽기는 extract 의 시험이 buildHwp 로 봅니다' }),
    doc({
      path: '통계/2026 대출 통계.xlsx',
      data: buildXlsx([
        { name: '대출 현황', rows: [['회원 등급', '대출 권수', '반납 권수'], ['일반', 120, 113], ['우수', 86, 85]] },
        { name: '연체', rows: [['월', '연체료 합계'], ['1월', 12300], ['2월', 9800]] },
      ]),
      read: { status: 'done', format: 'xlsx' },
      body: '대출 현황\n회원 등급 대출 권수 반납 권수\n일반 120 113\n우수 86 85\n연체\n월 연체료 합계\n1월 12300\n2월 9800',
      contains: ['대출 현황', '회원 등급', '120', '연체료 합계', '12300'],
      note: 'XLSX(시트 2장, 글과 숫자)',
    }),
    doc({
      path: '발표/도서관 이용 안내.pptx',
      data: buildPptx([
        { title: '도서관 이용 안내', lines: ['대출 기간은 14일입니다.', '예약은 한 사람에 3권까지입니다.'], notes: '발표자 메모: 연체료 질문이 자주 나옵니다.' },
        { title: '반납 방법', lines: ['무인 반납함은 24시간 엽니다.'] },
      ]),
      read: { status: 'done', format: 'pptx', pages: 2 },
      body: '도서관 이용 안내\n대출 기간은 14일입니다.\n예약은 한 사람에 3권까지입니다.\n발표자 메모: 연체료 질문이 자주 나옵니다.\n반납 방법\n무인 반납함은 24시간 엽니다.',
      contains: ['도서관 이용 안내', '예약은 한 사람에 3권까지입니다.', '발표자 메모', '무인 반납함', '<!-- p.2 -->'],
      note: 'PPTX(슬라이드 2장, 첫 장에 발표자 메모). 읽어 낸 글에 슬라이드 표지가 들어갑니다',
    }),
    textFile({ path: '메모/반납 안내.md', format: 'markdown', text: '# 반납 안내\n\n- 반납은 대출한 도서관에서 합니다.\n- 늦으면 연체료가 붙습니다.\n', contains: ['반납 안내', '연체료'], note: '마크다운(UTF-8)' }),
    textFile({ path: '메모/회의 메모 utf16.txt', format: 'text', encoding: 'utf-16le', text: '회의 메모\r\n예약 알림 문구를 고치기로 했습니다.\r\n', contains: ['회의 메모', '예약 알림'], note: 'UTF-16LE(BOM) 글' }),
    textFile({ path: '메모/공지 cp949.txt', format: 'text', encoding: 'euc-kr', text: '휴관 공지\r\n설 연휴에는 휴관합니다. 반납은 무인 반납함을 써 주세요.\r\n', contains: ['휴관 공지', '무인 반납함'], note: 'CP949(EUC-KR) 글' }),
    textFile({ path: '메모/회원 안내.txt', format: 'text', text: memberText, contains: ['회원증'], note: 'UTF-8 글' }),
    textFile({ path: '메모/회원 안내 사본.txt', format: 'text', text: memberText, contains: ['회원증'], note: '위 파일과 내용이 완전히 같은 파일 — 자료 2건, blob 1개, 중복 묶음 1개' }),
    textFile({ path: `회의록/${nfdName}`, format: 'markdown', text: '# 예약 정책 회의록\n\n예약 보관 기간을 3일로 정했습니다.\n', contains: ['예약 보관 기간'], note: '파일 이름이 NFD(자모 분리)로 적힌 파일. 경로 열쇠는 NFC 로 접습니다' }),
    textFile({ path: longPath(), format: 'text', text: '연체료 계산 예시\n3일 늦으면 300원입니다.\n', contains: ['300원'], note: '상대 경로가 260자를 넘는 파일' }),
    doc({
      path: '보관/2025 자료.zip',
      data: zipDeterministic([{ name: '2025/대출 통계.txt', data: '2025년 대출 통계(본보기)\n' }, { name: '2025/회원 수.txt', data: '회원 1200명\n' }]),
      read: { status: 'done', format: 'archive' },
      contains: ['대출 통계.txt', '회원 수.txt'],
      body: '압축 파일 — 안의 파일 2개\n\n- 2025/대출 통계.txt (33바이트)\n- 2025/회원 수.txt (15바이트)',
      note: '압축 파일(zip): 읽어 낸 글은 안의 목록. 안의 파일 2개는 서버의 풀기 걸음이 자료로 꺼냅니다(수집의 기대값에는 없음)',
    }),
    doc({ path: '그림/열람실 안내.png', data: buildPng(16, 16, [38, 92, 150]), read: { status: 'done', format: 'metadata-only' }, body: '', note: '그림: 읽기 실패가 아니라 파일 정보만' }),
    textFile({
      path: '설정/backup.conf',
      format: 'text',
      text: `# 백업 설정(시험 자료). 아래 키는 지어낸 값입니다.\nbackup_target = backup.library.example\n${FAKE_PEM}\n`,
      secretSuspect: true,
      note: 'PEM 개인 키 머리글이 든 설정 파일: 받되 비밀 의심',
    }),
    textFile({ path: '빈 파일.txt', format: 'text', text: '', expect: { walk: excluded('empty-file') }, note: '0바이트 파일: 제외' }),
    textFile({ path: '규정/~$연체료 규정.docx', format: 'text', text: 'office lock file placeholder\n', expect: { walk: excluded('os-temp-file') }, note: '편집기 임시 파일(~$*): 제외' }),
    textFile({ path: '.DS_Store', format: 'text', text: 'not a real .DS_Store\n', expect: { walk: excluded('os-temp-file') }, note: '운영체제 임시 파일: 제외' }),
  ]
  return { name: 'library-docs', description: '문서 폴더(가상의 도서관 문서)', files, walkDirEntries: [] }
}

let cached: FixtureSpec[] | null = null

/** 두 시험 자료의 정의(파일 내용 포함). 한 번 만든 뒤에는 같은 것을 돌려줍니다 */
export function fixtureSpecs(): FixtureSpec[] {
  cached ??= [loansSpec(), docsSpec()]
  return cached
}

export function fixtureSpec(name: FixtureName): FixtureSpec {
  const found = fixtureSpecs().find((spec) => spec.name === name)
  if (found === undefined) throw new Error(`없는 시험 자료입니다: ${name}`)
  return found
}

/** git 변형: 커밋한 뒤 디스크에서 지우는 추적 파일 */
export const GIT_DELETED_TRACKED_PATH = 'docs/옛 대출 규정.md'

/** 본문 검색 기대값을 만들 낱말 */
export const SEARCH_TERMS = ['연체료', '예약', '회원', '반납', 'late_fee_rule', 'LoanCancelService', 'member_grade'] as const
