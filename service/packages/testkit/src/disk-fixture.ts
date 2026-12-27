/**
 * 디스크 정리 시험 자료 — 임시 폴더에 가상의 '이 PC'를 만듭니다(시험용 울타리 RAGDB_SURVEY_SANDBOX 로 주는 폴더).
 * 값은 모두 지어낸 것입니다(도서관 대출 업무, `.example`, 키처럼 보이는 값에는 EXAMPLE). 이 PC의 실제 폴더는 읽지 않습니다.
 *
 *   <울타리>/Downloads    설치 파일 · 받다 만 것 · 임시 · 복사본 · 압축과 푼 폴더 · 올라오면 안 되는 것(개인 서류 · .env · desktop.ini)
 *   <울타리>/Documents    정돈된 폴더: 다운로드의 것과 내용이 같은 벌, 남길 벌을 못 정하는 두 벌, 시험이 '받은 item' 으로 만들 것
 *   <울타리>/work         저장소 열(부품 · 빌드 폴더의 갈래마다 하나)과 접합점 둘
 *   <울타리>/OneDrive     울타리가 있으면 여기가 동기화 폴더입니다
 *   <울타리 옆>           접합점이 가리키는 바깥 폴더(DiskSandbox.outside) — 울타리 밖입니다
 *
 * 드라이브를 통째로 훑는 것을 보려고 둔 것 — 울타리 뿌리가 드라이브 하나(drv_box)이자 사용자 홈입니다:
 *   <울타리>/Windows · Program Files · $Recycle.Bin · FileHistory    들어가지 않는 곳
 *   <울타리>/AppData · .gradle · python312 · loan-tools/reader · Users/loan-guest    크기만 재는 곳(다섯 갈래)
 *   <울타리>/pagefile.sys · vm/loan-test.vhdx · misc/… · loan-sync/…(.stfolder) · .git(홈에 둔 저장소)
 *   <울타리>/work/loan-big(파일 600개 저장소) · work/loan-mono(안쪽 저장소)
 *   <울타리>/drive-e      둘째 드라이브(drv_e) · drive-box 는 예약 이름이라 보통 폴더 · netdrive-z 는 네트워크 드라이브(drv_z)
 *
 * 고친 날은 utimes 로 정합니다(보통 3일 전, 저장소는 100일 전, loan-api 만 어제). 저장소는 `.git` 폴더만 흉내 냅니다(git 을 부르지 않습니다).
 */
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { makeJunction } from './temp.ts'

const DAY = 24 * 60 * 60 * 1000

export interface DiskSandbox {
  /** 울타리(RAGDB_SURVEY_SANDBOX 로 줄 폴더) */
  root: string
  downloads: string
  documents: string
  work: string
  oneDrive: string
  /** 접합점이 가리키는 바깥 폴더(울타리 밖) */
  outside: string
  /** 접합점을 만들었는지(만들지 못한 운영체제 · 권한이면 false) */
  junctions: boolean
  /** 둘째 드라이브(drv_e)의 뿌리 */
  driveE: string
  /** 네트워크 드라이브(drv_z)의 뿌리 — 목록에만 나오고 훑이지 않습니다 */
  netDriveZ: string
}

/** 자료의 크기(바이트). 시험이 합계를 맞춰 볼 때 씁니다 */
export const DISK_SIZES = {
  installer: 150_000,
  partial: 4_000,
  tempDoc: 162,
  tempCache: 3_000,
  video: 300_000,
  sheet: 80_000,
  rules: 2_000,
  backupZip: 50_000,
  manual: 70_000,
  archive: 100_000,
  meeting: 200_000,
  /** node_modules 하나: 파일 5 */
  nodeModules: { files: 5, bytes: 5 * 6_000 },
  /** dist · build 하나: 파일 2 */
  buildDir: { files: 2, bytes: 2 * 9_000 },
  /** .venv 하나: 파일 3 */
  venv: { files: 3, bytes: 3 * 7_000 },
  cloudPartial: 5_000,
  /** 프로그램이 자료를 두는 자리의 큰 파일(AppData/Local/loan-cache/blob.bin) */
  appBlob: 600_000,
  /** 가상 디스크 꼴 파일(vm/loan-test.vhdx) */
  vhdx: 700_000,
  /** 프로그램 폴더와 Documents 에 한 벌씩 있는 같은 내용의 파일 */
  toolData: 2_000_000,
  /** 두 드라이브에 한 벌씩 있는 같은 내용의 영상 */
  record: 250_000,
  /** 둘째 드라이브의 설치 파일 */
  setupE: 120_000,
  /** work/loan-big 의 파일 수(.git 과 남은 파일 둘은 빼고) */
  bigRepoFiles: 600,
} as const

function put(path: string, data: string | Uint8Array, mtimeMs: number): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs))
}

/** 크기를 채운 가짜 이진 파일(설치 파일 · 영상 꼴 이름의 것. 실행되거나 읽히는 내용이 아닙니다) */
function filler(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let at = 0; at < size; at += 1) bytes[at] = (at * 31 + seed * 7 + ((at >> 8) * seed)) & 0xff
  if (size > 0) bytes[0] = seed & 0xff
  return bytes
}

export function createDiskSandbox(root: string, options: { nowMs: number; outside: string }): DiskSandbox {
  const now = options.nowMs
  const ago = (days: number): number => now - days * DAY
  const settled = ago(3)
  const idle = ago(100)
  const downloads = join(root, 'Downloads')
  const documents = join(root, 'Documents')
  const work = join(root, 'work')
  const oneDrive = join(root, 'OneDrive')
  const d = (...parts: string[]): string => join(downloads, ...parts)
  const m = (...parts: string[]): string => join(documents, ...parts)
  const w = (...parts: string[]): string => join(work, ...parts)

  const video = filler(DISK_SIZES.video, 11)
  const sheet = filler(DISK_SIZES.sheet, 23)
  // 한글 글에 빈칸을 덧대 바이트 수를 맞춥니다.
  const rulesText = '대출 기간은 14일, 연체료는 하루 100원으로 한다.\n'.repeat(20)
  const rules = `${rulesText}${' '.repeat(DISK_SIZES.rules - Buffer.byteLength(rulesText, 'utf8'))}`
  const manual = filler(DISK_SIZES.manual, 37)
  const archive = filler(DISK_SIZES.archive, 41)

  // ── Downloads: 올라올 것
  put(d('scanner-setup-2.1.exe'), filler(DISK_SIZES.installer, 3), ago(40))
  put(d('loan-export.csv.crdownload'), filler(DISK_SIZES.partial, 5), settled)
  put(d('~$loan-notice.docx'), filler(DISK_SIZES.tempDoc, 7), settled)
  put(d('loan-cache.tmp'), filler(DISK_SIZES.tempCache, 9), settled)
  put(d('장서점검_교육영상.mp4'), video, ago(20))
  put(d('장서점검_교육영상 (1).mp4'), video, ago(19))
  put(d('연체자_통계.xlsx'), sheet, ago(15))
  put(d('대출규정.txt'), rules, ago(30))
  put(d('대출규정 (1).txt'), rules, ago(29))
  put(d('backup-2025.zip'), filler(DISK_SIZES.backupZip, 13), ago(60))
  put(d('backup-2025', '대출대장_2025.csv'), '번호,서명,대출일\n1,도서관 길잡이,2025-03-02\n', ago(60))
  put(d('marker.txt'), '', settled)
  put(d('loan-archive.zip'), archive, ago(12))
  // ── Downloads: 올라오면 안 되는 것
  put(d('급여명세서_3월.pdf'), filler(30_000, 15), ago(50))
  put(d('여권사본.pdf.crdownload'), filler(20_000, 17), settled)
  put(d('~$급여명세서.docx'), filler(162, 19), settled)
  put(d('비밀번호.txt'), '', settled)
  put(d('.env'), 'LOAN_API_KEY=EXAMPLE\n', settled)
  put(d('desktop.ini'), '[.ShellClassInfo]\n', settled)
  mkdirSync(d('빈폴더'), { recursive: true })

  // ── Documents: 정돈된 폴더
  put(m('장서점검', '장서점검_교육영상.mp4'), video, ago(25))
  put(m('통계', '연체자_통계.xlsx'), sheet, ago(14))
  // 남길 벌을 못 정함: 두 벌 모두 정돈된 폴더, 고친 날도 같음
  put(m('장비', '바코드스캐너_설명서.pdf'), manual, ago(45))
  put(m('열람실', '장비', '바코드스캐너_설명서.pdf'), manual, ago(45))
  put(m('받은것', 'loan-archive.zip'), archive, ago(12))
  put(m('받은것', '수서회의_녹화.mp4'), filler(DISK_SIZES.meeting, 43), ago(8))

  // ── work: 저장소
  const repo = (name: string, files: Record<string, string | Uint8Array>, mtimeMs = idle, git = true): void => {
    if (git) put(w(name, '.git', 'HEAD'), 'ref: refs/heads/main\n', mtimeMs)
    for (const [rel, data] of Object.entries(files)) put(w(name, ...rel.split('/')), data, mtimeMs)
  }
  const mods = (prefix = ''): Record<string, Uint8Array> =>
    Object.fromEntries(Array.from({ length: DISK_SIZES.nodeModules.files }, (_, at) => [`${prefix}node_modules/shelf-kit/lib/part-${at}.js`, filler(6_000, 50 + at)]))
  const built = (dir: string): Record<string, Uint8Array> => ({ [`${dir}/index.html`]: filler(9_000, 61), [`${dir}/assets/app.js`]: filler(9_000, 62) })
  const venv = (): Record<string, Uint8Array> => Object.fromEntries(Array.from({ length: DISK_SIZES.venv.files }, (_, at) => [`.venv/Lib/site-packages/shelfkit/mod_${at}.py`, filler(7_000, 70 + at)]))
  const pkg = (name: string): string => `${JSON.stringify({ name, version: '1.0.0', private: true }, null, 2)}\n`

  repo('reader-app', { 'package.json': pkg('reader-app'), 'package-lock.json': '{ "lockfileVersion": 3 }\n', '.gitignore': 'dist\nnode_modules\n', 'src/main.js': 'export const title = "열람 안내"\n', ...mods(), ...built('dist') })
  repo('catalog-sync', { 'pyproject.toml': '[project]\nname = "catalog-sync"\n', 'uv.lock': 'version = 1\n', 'sync.py': 'print("목록 맞추기")\n', ...venv() })
  repo('barcode-tools', { 'package.json': pkg('barcode-tools'), 'index.js': 'export const scan = () => "EXAMPLE"\n', ...mods() })
  repo('loan-report', { 'package.json': pkg('loan-report'), '.gitignore': 'node_modules\n*.log\n', 'report.js': 'export const rows = []\n', ...built('build') })
  repo('loan-api', { 'package.json': pkg('loan-api'), 'package-lock.json': '{ "lockfileVersion": 3 }\n', 'server.js': 'export const host = "loan-api.example"\n', ...mods() }, ago(1))
  repo('shelf-mono', { 'package.json': pkg('shelf-mono'), 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'packages/x/package.json': pkg('shelf-x'), 'packages/x/index.js': 'export const x = 1\n', ...mods('packages/x/') })
  repo('shelf-site', { 'package.json': pkg('shelf-site'), '.gitignore': 'dist\n', 'site.js': 'export const pages = []\n', ...built('dist') })
  repo('fines-pip', { 'requirements.txt': 'shelfkit\n', 'fines.py': 'print("연체료")\n', ...venv() })
  repo('notes-tool', { 'package.json': pkg('notes-tool'), 'package-lock.json': '{ "lockfileVersion": 3 }\n', 'notes.js': 'export const notes = []\n', ...mods() }, idle, false)
  repo('link-mods', { 'package.json': pkg('link-mods'), 'package-lock.json': '{ "lockfileVersion": 3 }\n', 'index.js': 'export const linked = true\n' })

  // ── 울타리 밖: 접합점이 가리키는 곳
  put(join(options.outside, 'mods', 'outer-kit', 'big.js'), filler(40_000, 81), idle)
  put(join(options.outside, 'far', '바깥_자료.txt'), '울타리 밖의 글\n', idle)
  put(join(options.outside, 'far', 'outer-setup.exe'), filler(10_000, 83), idle)
  let junctions = true
  try {
    makeJunction(join(options.outside, 'mods'), w('link-mods', 'node_modules'))
    makeJunction(join(options.outside, 'far'), w('link-out'))
  } catch {
    junctions = false
  }

  // ── OneDrive: 동기화 폴더
  put(join(oneDrive, 'old-setup.exe.crdownload'), filler(DISK_SIZES.cloudPartial, 91), settled)
  put(join(oneDrive, '장서점검_교육영상.mp4'), video, ago(22))

  // ───────────────────────────── 드라이브를 통째로 훑을 때의 자료 ─────────────────────────────
  const r = (...parts: string[]): string => join(root, ...parts)
  const old = ago(400)

  // ── 들어가지 않는 곳
  put(r('Windows', 'Temp', 'loan-update.tmp'), filler(2_000, 101), old)
  put(r('Windows', 'System32', 'loan-big.bin'), filler(DISK_SIZES.appBlob, 102), old)
  put(r('Windows', 'empty.log'), '', old)
  put(r('Program Files', 'Loan Suite', 'loan-suite.tmp'), filler(2_000, 103), old)
  put(r('$Recycle.Bin', 'S-1-5-EXAMPLE', '$R1.tmp'), filler(2_000, 104), old)
  put(r('FileHistory', 'loan', 'history.tmp'), filler(2_000, 105), old)
  // ── 크기만 재는 곳
  put(r('AppData', 'Local', 'loan-cache', 'blob.bin'), filler(DISK_SIZES.appBlob, 106), old)
  put(r('AppData', 'Local', 'loan-cache', 'session.tmp'), filler(2_000, 107), old)
  put(r('AppData', 'Local', 'loan-cache', 'index', 'a.idx'), filler(3_000, 108), old)
  put(r('.gradle', 'caches', 'loan.tmp'), filler(2_000, 109), old)
  put(r('.gradle', 'caches', 'modules', 'loan-kit.jar'), filler(4_000, 110), old)
  put(r('python312', 'Lib', 'loan', '__init__.py'), '', old)
  put(r('python312', 'Lib', 'loan', 'core.py'), 'LOAN_DAYS = 14\n', old)
  put(r('Users', 'loan-guest', 'Downloads', 'old.tmp'), filler(2_000, 111), old)
  // ── 프로그램 신호(.exe 와 .dll 이 함께): 그 안의 .tmp 도, Documents 의 것과 같은 내용의 파일도 올라오지 않습니다
  const toolData = filler(DISK_SIZES.toolData, 112)
  put(r('loan-tools', 'reader', 'loan-reader.exe'), filler(30_000, 113), old)
  put(r('loan-tools', 'reader', 'loan-core.dll'), filler(20_000, 114), old)
  put(r('loan-tools', 'reader', 'cache.tmp'), filler(2_000, 115), old)
  put(r('loan-tools', 'reader', 'data', 'loan-data.bin'), toolData, old)
  put(m('자료', 'loan-data.bin'), toolData, ago(200))
  // ── 뿌리의 시스템 파일 · 프로그램이 쓰는 자료 파일
  put(r('pagefile.sys'), filler(5_000, 116), settled)
  put(r('vm', 'loan-test.vhdx'), filler(DISK_SIZES.vhdx, 117), ago(3 * 365))
  // ── 알려진 곳 밖의 남은 파일 · 깊은 자리의 downloads
  put(r('misc', 'notes.tmp'), filler(1_500, 118), old)
  put(r('misc', 'empty.txt'), '', old)
  put(r('misc', 'release', 'downloads', 'loan-setup.exe'), filler(90_000, 119), old)
  // ── 표식으로 아는 동기화 폴더
  mkdirSync(r('loan-sync', '.stfolder'), { recursive: true })
  put(r('loan-sync', '대출통계_묶음.zip'), filler(40_000, 120), ago(70))
  put(r('loan-sync', '대출통계_묶음', '통계.csv'), '월,대출\n3,120\n', ago(70))
  // ── 홈에 둔 저장소(.git): 홈은 저장소로 보지 않습니다
  put(r('.git', 'HEAD'), 'ref: refs/heads/main\n', idle)
  // ── 저장소 안의 파일은 파일 규칙에 걸리지 않습니다
  put(w('loan-api', 'src', '__init__.py'), '', old)
  put(w('loan-big', '.git', 'HEAD'), 'ref: refs/heads/main\n', idle)
  for (let at = 0; at < DISK_SIZES.bigRepoFiles; at += 1) put(w('loan-big', 'src', `part-${String(at).padStart(3, '0')}.txt`), `대출 기록 ${at}\n`, idle)
  put(w('loan-big', 'scratch.tmp'), filler(1_000, 121), old)
  put(w('loan-big', 'empty.dat'), '', old)
  // ── 안쪽 저장소: 따로 재집니다
  repo('loan-mono', { 'package.json': pkg('loan-mono'), 'tools.js': 'export const tools = []\n' })
  put(w('loan-mono', 'packages', 'inner', '.git', 'HEAD'), 'ref: refs/heads/main\n', idle)
  put(w('loan-mono', 'packages', 'inner', 'package.json'), pkg('loan-inner'), idle)
  put(w('loan-mono', 'packages', 'inner', 'package-lock.json'), '{ "lockfileVersion": 3 }\n', idle)
  for (const [rel, data] of Object.entries(mods())) put(w('loan-mono', 'packages', 'inner', ...rel.split('/')), data, idle)

  // ── 둘째 드라이브(drv_e): 드라이브 바로 아래의 다운로드, 드라이브를 넘는 똑같은 파일, 홈 밖의 저장소
  const driveE = r('drive-e')
  const record = filler(DISK_SIZES.record, 122)
  put(join(driveE, 'Downloads', 'loan-setup.exe'), filler(DISK_SIZES.setupE, 123), ago(50))
  put(join(driveE, 'keep', '회의록-녹화.mp4'), record, ago(35))
  put(m('회의', '회의록-녹화.mp4'), record, ago(36))
  put(join(driveE, 'tools', 'loan-cli', '.git', 'HEAD'), 'ref: refs/heads/main\n', idle)
  put(join(driveE, 'tools', 'loan-cli', 'package.json'), pkg('loan-cli'), idle)
  put(join(driveE, 'tools', 'loan-cli', 'package-lock.json'), '{ "lockfileVersion": 3 }\n', idle)
  put(join(driveE, 'tools', 'loan-cli', '.gitignore'), 'node_modules\n', idle)
  for (const [rel, data] of Object.entries(mods())) put(join(driveE, 'tools', 'loan-cli', ...rel.split('/')), data, idle)
  // ── 예약 이름: 드라이브가 아니라 보통 폴더로 훑입니다
  put(r('drive-box', 'readme.txt'), '예약 이름의 폴더\n', settled)
  // ── 네트워크 드라이브(drv_z): 목록에만 나오고 훑이지 않습니다
  const netDriveZ = r('netdrive-z')
  put(join(netDriveZ, 'loan-export.csv.crdownload'), filler(3_000, 124), settled)

  return { root, downloads, documents, work, oneDrive, outside: options.outside, junctions, driveE, netDriveZ }
}
