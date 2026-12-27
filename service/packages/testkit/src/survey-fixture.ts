/**
 * 살펴보기 시험 자료 — 임시 폴더에 가상의 '이 PC'를 만듭니다(시험용 울타리 RAGDB_SURVEY_SANDBOX 로 주는 폴더).
 * 값은 모두 지어낸 것입니다(도서관 대출 관리, `.example`, 키처럼 보이는 값에는 EXAMPLE). 이 PC의 실제 폴더는 읽지 않습니다.
 *
 *   <sandbox>/Downloads            섞인 다운로드 폴더: 줄 31 = 받을 만한 것 9 + 두는 것 22 (SURVEY_EXPECTED)
 *   <sandbox>/Desktop              파일 몇 개
 *   <sandbox>/OneDrive/Desktop     OneDrive 로 옮겨진 바탕 화면(폴더 1, 파일 4)
 *   <sandbox>/자료/도서관 운영문서   정돈된 문서 폴더
 *   <sandbox>/자료/library-kiosk    뿌리가 저장소인 폴더
 *   <sandbox>/자료/옛 자료 바로가기  정션(만들 수 있을 때)
 *
 * 고친 날은 utimes 로 정합니다: 최근 문서는 nowMs 의 10~40일 전, 오래된 문서는 2023-03 ~ 2025-06.
 * 저장소는 git 이 있으면 실제로 `git init` · 커밋하고(이 PC의 git 설정은 읽지 않음), 없으면 `.git` 폴더만 흉내 냅니다.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { buildDocx } from './docs/docx.ts'
import { buildPng } from './docs/misc.ts'
import { buildPdf } from './docs/pdf.ts'
import { buildXlsx } from './docs/xlsx.ts'
import { hasGit } from './git-repo.ts'
import { makeJunction } from './temp.ts'
import { zipDeterministic } from './zip.ts'

const DAY = 24 * 60 * 60 * 1000

/** Downloads 를 살펴봤을 때의 기대값(무더기별 줄 수) */
export const SURVEY_EXPECTED = {
  total: 31,
  picked: 9,
  left: 22,
  repos: 2,
  /** 받을 만한 것 가운데 파일(저장소를 뺀 것) */
  pickedFiles: 7,
  bundles: {
    'docs-recent': 6,
    repos: 2,
    'mail-export': 1,
    installers: 4,
    media: 5,
    duplicates: 2,
    personal: 2,
    'docs-old': 3,
    archives: 1,
    unknown: 2,
    system: 2,
    chunks: 1,
  },
} as const

export interface SurveySandbox {
  root: string
  downloads: string
  desktop: string
  oneDriveDesktop: string
  /** 정돈된 문서 폴더 */
  tidyDocs: string
  /** 뿌리가 저장소인 폴더 */
  repoRoot: string
  /** 정션. 만들지 못했으면 null */
  junction: string | null
  /** 저장소를 실제 git 으로 만들었는지 */
  realGit: boolean
}

function put(path: string, data: string | Uint8Array, mtimeMs: number): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs))
}

/** 크기를 채운 가짜 이진 파일(설치 파일·영상 꼴 이름의 것. 실행되거나 읽히는 내용이 아닙니다) */
function filler(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let at = 0; at < size; at += 1) bytes[at] = (at * 31 + seed) & 0xff
  bytes[0] = 0
  return bytes
}

function makeRepo(dir: string, files: Record<string, string>, mtimeMs: number, realGit: boolean): void {
  for (const [rel, text] of Object.entries(files)) put(join(dir, ...rel.split('/')), text, mtimeMs)
  if (!realGit) {
    put(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n', mtimeMs)
    return
  }
  // 전역 설정은 없는 파일을 가리키게 해 이 PC의 git 설정을 읽지 않습니다(저장소 밖에 아무것도 만들지 않습니다).
  const emptyConfig = join(dir, '.git', 'no-global.gitconfig')
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: '도서관 시험',
    GIT_AUTHOR_EMAIL: 'dev@library.example',
    GIT_AUTHOR_DATE: '2026-01-05T00:00:00+00:00',
    GIT_COMMITTER_NAME: '도서관 시험',
    GIT_COMMITTER_EMAIL: 'dev@library.example',
    GIT_COMMITTER_DATE: '2026-01-05T00:00:00+00:00',
  }
  const git = (args: string[]): void => {
    const result = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.quotepath=false', ...args], { cwd: dir, env, encoding: 'utf8', shell: false, windowsHide: true })
    if (result.error !== undefined || result.status !== 0) throw new Error(`git ${args.join(' ')} 실패: ${result.error?.message ?? result.stderr}`)
  }
  git(['init', '--quiet', '--initial-branch=main'])
  git(['add', '--', ...Object.keys(files)])
  git(['commit', '--quiet', '--no-gpg-sign', '-m', '첫 커밋'])
}

export function createSurveySandbox(root: string, options: { nowMs: number; git?: boolean } = { nowMs: Date.now() }): SurveySandbox {
  const now = options.nowMs
  const recent = (daysAgo: number): number => now - daysAgo * DAY
  const realGit = options.git ?? hasGit()
  const downloads = join(root, 'Downloads')
  const d = (...parts: string[]): string => join(downloads, ...parts)

  // ── 받을 만한 것: 문서·표·발표 자료(최근 1년) 6
  const rules = buildDocx([
    { type: 'heading', level: 1, text: '대출 규정 개정안' },
    { type: 'paragraph', text: '연체료는 하루 100원으로 하고, 대출 기간은 14일로 한다.' },
  ])
  const guide = buildPdf({ pages: [['도서관 이용 안내', '대출과 반납은 1층 안내 데스크에서 합니다.']], title: '이용 안내' })
  put(d('대출 규정 개정안.docx'), rules, recent(10))
  put(d('연체 통계 11월.xlsx'), buildXlsx([{ name: '연체', rows: [['이름', '연체 일수'], ['회원 EXAMPLE-1', 3], ['회원 EXAMPLE-2', 12]] }]), recent(12))
  put(d('이용 안내.pdf'), guide, recent(20))
  put(d('대출 통계', '회의록 12월.md'), '# 12월 회의록\n\n- 연체 알림 문자를 하루 앞당기기로 함\n- 예약 도서 보관 기간은 3일\n', recent(5))
  put(d('대출 통계', '주간 보고.docx'), buildDocx([{ type: 'paragraph', text: '이번 주 대출 1,204건, 반납 1,150건, 예약 88건.' }]), recent(7))
  put(d('대출 통계', '예약 현황.xlsx'), buildXlsx([{ name: '예약', rows: [['도서', '예약 수'], ['도서관 운영 입문', 4], ['장서 관리 실무', 2]] }]), recent(8))

  // ── 받을 만한 것: 안에 든 저장소 2
  makeRepo(d('library-loans-old'), { 'README.md': '# library-loans-old\n\n옛 대출 관리 프로그램.\n', 'src/loan.py': 'def overdue_fee(days):\n    return days * 100\n' }, recent(100), realGit)
  makeRepo(d('kiosk-poc'), { 'README.md': '# kiosk-poc\n\n무인 대출기 시험판.\n', 'kiosk/main.js': "console.log('kiosk')\n" }, recent(60), realGit)

  // ── 받을 만한 것: 메일 내보내기 파일 1
  put(
    d('도서 구입 문의.eml'),
    ['From: buyer@library.example', 'To: books@bookstore.example', 'Subject: =?UTF-8?B?64+E7IScIOq1rOyehSDrrLjsnZg=?=', 'Date: Mon, 07 Dec 2026 09:00:00 +0900', 'Content-Type: text/plain; charset=UTF-8', '', '신간 도서 30권의 견적을 부탁드립니다.', ''].join('\r\n'),
    recent(18),
  )

  // ── 두는 것: 설치 파일·디스크 이미지 4
  put(d('viewer-setup.exe'), filler(4096, 1), recent(30))
  put(d('printer-driver.msi'), filler(3072, 2), recent(200))
  put(d('scanner-tool.msix'), filler(2048, 3), recent(400))
  put(d('옛 백업.iso'), filler(8192, 4), recent(700))

  // ── 두는 것: 그림·영상·소리 5
  put(d('열람실 사진.jpg'), filler(1500, 5), recent(15))
  put(d('포스터.png'), buildPng(4, 4, [20, 90, 160]), recent(16))
  put(d('안내 영상.mp4'), filler(6000, 6), recent(90))
  put(d('안내 방송.mp3'), filler(2500, 7), recent(91))
  put(d('로고.gif'), filler(300, 8), recent(500))

  // ── 두는 것: 복사본 2 (내용이 같은 것)
  put(d('이용 안내 (1).pdf'), guide, recent(19))
  put(d('대출 규정 개정안 - 복사본.docx'), rules, recent(9))

  // ── 두는 것: 개인 서류로 보이는 것 2 (이름만 그런 꼴인 가상 파일)
  put(d('급여명세서_11월_EXAMPLE.pdf'), buildPdf({ pages: [['가상의 명세서 EXAMPLE']] }), recent(25))
  put(d('주민등록등본_EXAMPLE.pdf'), buildPdf({ pages: [['가상의 서류 EXAMPLE']] }), recent(300))

  // ── 두는 것: 1년 넘게 그대로인 문서 3
  put(d('2023 장서 점검.xlsx'), buildXlsx([{ name: '점검', rows: [['서가', '권수'], ['A', 1200]] }]), Date.UTC(2023, 2, 2))
  put(d('옛 규정.docx'), buildDocx([{ type: 'paragraph', text: '2024년까지 쓰던 대출 규정.' }]), Date.UTC(2024, 4, 10))
  put(d('2025 상반기 보고.pdf'), buildPdf({ pages: [['2025년 상반기 운영 보고']] }), Date.UTC(2025, 5, 20))

  // ── 두는 것: 압축 파일 1 · 무엇인지 모르는 것 2
  put(d('2025 자료.zip'), zipDeterministic([{ name: '안내.txt', data: '압축 안의 글' }]), recent(150))
  put(d('export'), filler(700, 9), recent(40))
  put(d('data.bin'), filler(900, 10), recent(41))

  // ── 고를 수 없음: 임시·잠금·비밀 값 파일 2 · 내려가지 않은 폴더 1
  put(d('보고서.pdf.crdownload'), filler(1200, 11), recent(1))
  put(d('.env'), 'API_KEY=EXAMPLE-not-a-real-key\n', recent(2))
  put(d('node_modules', 'left-pad', 'index.js'), 'module.exports = function () {}\n', recent(3))
  put(d('node_modules', 'left-pad', 'package.json'), '{ "name": "left-pad" }\n', recent(3))

  // ── 바탕 화면, OneDrive 로 옮겨진 바탕 화면
  const desktop = join(root, 'Desktop')
  put(join(desktop, '할 일.txt'), '반납함 점검\n', recent(1))
  put(join(desktop, '열람실 배치도.png'), buildPng(2, 2, [200, 200, 200]), recent(2))
  const oneDriveDesktop = join(root, 'OneDrive', 'Desktop')
  put(join(oneDriveDesktop, '메모.txt'), '행사 준비 메모\n', recent(1))
  put(join(oneDriveDesktop, '행사 계획.docx'), buildDocx([{ type: 'paragraph', text: '가을 독서 행사 계획.' }]), recent(2))
  put(join(oneDriveDesktop, '예산.xlsx'), buildXlsx([{ name: '예산', rows: [['항목', '금액'], ['현수막', 50000]] }]), recent(3))
  put(join(oneDriveDesktop, '사진.jpg'), filler(800, 12), recent(4))
  put(join(oneDriveDesktop, '행사 자료', '순서.md'), '# 순서\n\n1. 개회\n2. 낭독\n', recent(5))

  // ── 정돈된 문서 폴더, 뿌리가 저장소인 폴더, 정션
  const tidyDocs = join(root, '자료', '도서관 운영문서')
  put(join(tidyDocs, '연체료 정책.md'), '# 연체료 정책\n\n연체료는 하루 100원입니다.\n', recent(11))
  put(join(tidyDocs, '반납 절차.md'), '# 반납 절차\n\n반납함에 넣거나 안내 데스크에 냅니다.\n', recent(12))
  put(join(tidyDocs, '규정', '대출 규정.docx'), buildDocx([{ type: 'paragraph', text: '대출 기간은 14일이다.' }]), recent(13))
  put(join(tidyDocs, '규정', '회원 규정.docx'), buildDocx([{ type: 'paragraph', text: '회원증은 1인 1매로 한다.' }]), recent(14))
  const repoRoot = join(root, '자료', 'library-kiosk')
  makeRepo(repoRoot, { 'README.md': '# library-kiosk\n', 'app/index.js': "console.log('library kiosk')\n" }, recent(50), realGit)
  let junction: string | null = join(root, '자료', '옛 자료 바로가기')
  try {
    makeJunction(downloads, junction)
  } catch {
    junction = null
  }

  return { root, downloads, desktop, oneDriveDesktop, tidyDocs, repoRoot, junction, realGit }
}
