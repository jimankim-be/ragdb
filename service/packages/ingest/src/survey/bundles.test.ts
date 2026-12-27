/**
 * 무더기 나누기 규칙 — 표로 시험합니다(순수 함수. 디스크를 보지 않습니다). 이름은 모두 지어낸 것입니다.
 */
import { describe, expect, it } from 'vitest'
import { bundleNote, classifyFile, copyBaseOf, isDocCandidate, judgeVerdict, personalWordIn, whyText, YEAR_MS, type FileFacts, type TypeGroup } from './bundles.ts'

const NOW = Date.UTC(2026, 11, 25)
const DAY = 24 * 60 * 60 * 1000

function file(name: string, typeGroup: TypeGroup, more: Partial<FileFacts> = {}): FileFacts {
  const at = name.lastIndexOf('.')
  return { name, extension: at <= 0 ? '' : name.slice(at + 1).toLowerCase(), sizeBytes: 1000, mtimeMs: NOW - 10 * DAY, typeGroup, ...more }
}

describe('classifyFile — 먼저 맞는 데서 멈춥니다', () => {
  const table: Array<[what: string, input: FileFacts, bundle: string, why: string]> = [
    ['최근 문서', file('대출 규정 개정안.docx', 'document'), 'docs-recent', 'recent'],
    ['최근 표', file('연체 통계 11월.xlsx', 'sheet'), 'docs-recent', 'recent'],
    ['최근 발표 자료', file('운영 보고.pptx', 'slides'), 'docs-recent', 'recent'],
    ['딱 1년 된 문서는 최근', file('경계.pdf', 'document', { mtimeMs: NOW - YEAR_MS }), 'docs-recent', 'recent'],
    ['1년 넘은 문서', file('2023 장서 점검.xlsx', 'sheet', { mtimeMs: NOW - YEAR_MS - 1 }), 'docs-old', 'old'],
    ['고친 날을 모르는 문서', file('날짜 없음.pdf', 'document', { mtimeMs: null }), 'docs-old', 'old'],
    ['메일 내보내기', file('도서 구입 문의.eml', 'mail'), 'mail-export', 'ext'],
    ['오래된 메일도 메일 무더기', file('옛 문의.eml', 'mail', { mtimeMs: NOW - 3 * YEAR_MS }), 'mail-export', 'ext'],
    ['설치 파일', file('viewer-setup.exe', 'installer'), 'installers', 'ext'],
    ['디스크 이미지', file('옛 백업.iso', 'installer'), 'installers', 'ext'],
    ['그림', file('열람실 사진.jpg', 'image'), 'media', 'ext'],
    ['영상', file('안내 영상.mp4', 'video'), 'media', 'ext'],
    ['소리', file('안내 방송.mp3', 'audio'), 'media', 'ext'],
    ['압축 파일', file('2025 자료.zip', 'archive'), 'archives', 'ext'],
    ['글꼴', file('본문.ttf', 'font'), 'unreadable', 'ext'],
    ['디자인 파일', file('포스터.psd', 'design'), 'unreadable', 'ext'],
    ['바로가기', file('위키.url', 'shortcut'), 'unreadable', 'ext'],
    ['확장자 없음', file('export', 'other'), 'unknown', 'no-ext'],
    ['모르는 확장자', file('data.bin', 'other'), 'unknown', 'ext'],
    ['저장소 밖의 코드', file('loan.py', 'code'), 'unknown', 'ext'],
    ['저장소 밖의 설정', file('settings.json', 'config'), 'unknown', 'ext'],
    ['개인 서류: 급여명세서', file('급여명세서_11월_EXAMPLE.pdf', 'document'), 'personal', 'name-word'],
    ['개인 서류: 등본', file('주민등록등본_EXAMPLE.pdf', 'document'), 'personal', 'name-word'],
    ['개인 서류: 통장사본(그림이어도 개인 서류가 먼저)', file('통장사본_EXAMPLE.jpg', 'image'), 'personal', 'name-word'],
    ['개인 서류: 여권', file('여권 사본 EXAMPLE.png', 'image'), 'personal', 'name-word'],
    ['받다 만 파일', file('보고서.pdf.crdownload', 'other'), 'system', 'partial-download'],
    ['받다 만 파일(.part)', file('자료.zip.part', 'other'), 'system', 'partial-download'],
    ['비밀 값 파일(이름 규칙)', file('.env', 'other', { nameRule: 'secret-file' }), 'system', 'rule:secret-file'],
    ['잠금 파일(이름 규칙)', file('package-lock.json', 'config', { nameRule: 'lock-file' }), 'system', 'rule:lock-file'],
    ['편집 중 임시 파일', file('~$대출 규정.docx', 'document'), 'system', 'rule:os-temp-file'],
    ['0바이트', file('빈 문서.docx', 'document', { sizeBytes: 0 }), 'system', 'rule:empty-file'],
    ['링크', file('바로 가는 파일.docx', 'document', { isLink: true, sizeBytes: null }), 'system', 'link'],
    ['보통 파일이 아님', file('장치', 'other', { notRegular: true }), 'system', 'unreadable'],
    ['임시 파일이 개인 서류 낱말보다 먼저', file('급여명세서.pdf.crdownload', 'other'), 'system', 'partial-download'],
  ]
  it.each(table)('%s', (_what, input, bundle, why) => {
    expect(classifyFile(input, { nowMs: NOW })).toMatchObject({ bundle, why })
  })

  it('겹침으로 확인된 문서는 복사본 무더기로, 개인 서류는 겹침이어도 개인 서류로 갑니다', () => {
    const dup = { why: 'copy-name', detail: '이용 안내.pdf' } as const
    expect(classifyFile(file('이용 안내 (1).pdf', 'document'), { nowMs: NOW, dup })).toEqual({ bundle: 'duplicates', why: 'copy-name', whyDetail: '이용 안내.pdf' })
    expect(classifyFile(file('급여명세서 (1).pdf', 'document'), { nowMs: NOW, dup }).bundle).toBe('personal')
    expect(classifyFile(file('사진 (1).jpg', 'image'), { nowMs: NOW, dup }).bundle).toBe('media')
    expect(classifyFile(file('옛 문의.eml', 'mail'), { nowMs: NOW, dup }).bundle).toBe('duplicates')
  })

  it('겹침 확인의 후보는 문서·표·발표 자료·메일뿐이고 개인 서류는 후보가 아닙니다(내용을 읽지 않습니다)', () => {
    expect(isDocCandidate(file('이용 안내.pdf', 'document'))).toBe(true)
    expect(isDocCandidate(file('문의.eml', 'mail'))).toBe(true)
    expect(isDocCandidate(file('급여명세서_EXAMPLE.pdf', 'document'))).toBe(false)
    expect(isDocCandidate(file('viewer-setup.exe', 'installer'))).toBe(false)
    expect(isDocCandidate(file('data.bin', 'other'))).toBe(false)
    expect(isDocCandidate(file('빈.docx', 'document', { sizeBytes: 0 }))).toBe(false)
  })
})

describe('personalWordIn — 이름만 보고 판단', () => {
  const table: Array<[name: string, word: string | null]> = [
    ['급여명세서_11월_EXAMPLE.pdf', '급여명세서'],
    ['2026 급여 명세.xlsx', '급여 명세'],
    ['원천징수영수증 EXAMPLE.pdf', '원천징수'],
    ['주민등록등본.pdf', '주민등록'],
    ['초본_EXAMPLE.pdf', '초본'],
    ['통장 사본.jpg', '통장 사본'],
    ['이력서_가상인물.docx', '이력서'],
    ['전세 계약서 EXAMPLE.pdf', '계약서'],
    ['월세계약서.hwp', '계약서'],
    ['도서 구입 계약서.pdf', null],
    ['Passport-scan-EXAMPLE.PNG', 'passport'],
    ['my_resume_final.docx', 'resume'],
    ['CV.pdf', 'cv'],
    ['library-cv-2026.docx', 'cv'],
    ['cvs-receipt.pdf', null],
    ['discovery.docx', null],
    ['대출 규정 개정안.docx', null],
    ['회의록 12월.md', null],
  ]
  it.each(table)('%s → %s', (name, word) => {
    expect(personalWordIn(name)).toBe(word)
  })
})

describe('copyBaseOf — 복사본 꼴의 이름', () => {
  const table: Array<[name: string, base: string | null]> = [
    ['이용 안내 (1).pdf', '이용 안내.pdf'],
    ['이용 안내 (12).pdf', '이용 안내.pdf'],
    ['대출 규정 개정안 - 복사본.docx', '대출 규정 개정안.docx'],
    ['대출 규정 개정안 - 복사본 (2).docx', '대출 규정 개정안.docx'],
    ['report - Copy.xlsx', 'report.xlsx'],
    ['report - copy (3).xlsx', 'report.xlsx'],
    ['예산의 복사본.xlsx', '예산.xlsx'],
    ['메모 (1)', '메모'],
    ['이용 안내.pdf', null],
    ['2026(1).pdf', null],
    ['회의 (최종).docx', null],
    [' (1).pdf', null],
  ]
  it.each(table)('%s → %s', (name, base) => {
    expect(copyBaseOf(name)).toBe(base)
  })
})

describe('judgeVerdict — 섞인 폴더인지', () => {
  const base = { rootIsRepo: false, repos: 0, knownPlace: false, topFiles: 0 }
  it('뿌리가 저장소면 repo', () => {
    expect(judgeVerdict({ ...base, rootIsRepo: true, filesByGroup: {} }).verdict).toBe('repo')
  })
  it('종류가 5가지 이상이면 섞인 폴더이고 까닭에 숫자가 실립니다', () => {
    const judged = judgeVerdict({ ...base, filesByGroup: { document: 6, sheet: 3, mail: 1, archive: 1, other: 2 } })
    expect(judged).toEqual({ verdict: 'mixed', reason: '종류가 5가지입니다.' })
  })
  it('설치 파일과 그림·영상·소리가 30% 이상이면 섞인 폴더', () => {
    expect(judgeVerdict({ ...base, filesByGroup: { document: 7, installer: 2, image: 1 } })).toEqual({ verdict: 'mixed', reason: '설치 파일과 그림·영상이 30%입니다.' })
    expect(judgeVerdict({ ...base, filesByGroup: { document: 8, installer: 1, image: 1 } }).verdict).toBe('tidy')
  })
  it('기준이 둘 걸리면 까닭을 이어 한 줄로 적습니다', () => {
    const judged = judgeVerdict({ ...base, filesByGroup: { document: 9, sheet: 5, mail: 1, installer: 4, image: 3, video: 1, audio: 1, archive: 1, other: 2 } })
    expect(judged).toEqual({ verdict: 'mixed', reason: '종류가 9가지이고 설치 파일과 그림·영상이 33%입니다.' })
  })
  it('안에 든 저장소가 2개 이상이면서 낱개 파일이 20개 이상이면 섞인 폴더', () => {
    expect(judgeVerdict({ ...base, repos: 2, filesByGroup: { document: 20 } }).verdict).toBe('mixed')
    expect(judgeVerdict({ ...base, repos: 2, filesByGroup: { document: 19 } }).verdict).toBe('tidy')
    expect(judgeVerdict({ ...base, repos: 1, filesByGroup: { document: 40 } }).verdict).toBe('tidy')
  })
  it('알려진 곳이면서 맨 위 층 파일이 50개 이상이면 섞인 폴더', () => {
    expect(judgeVerdict({ ...base, knownPlace: true, topFiles: 50, filesByGroup: { document: 50 } }).verdict).toBe('mixed')
    expect(judgeVerdict({ ...base, knownPlace: false, topFiles: 50, filesByGroup: { document: 50 } }).verdict).toBe('tidy')
    expect(judgeVerdict({ ...base, knownPlace: true, topFiles: 49, filesByGroup: { document: 49 } }).verdict).toBe('tidy')
  })
  it('문서만 든 폴더와 빈 폴더는 정돈된 폴더', () => {
    expect(judgeVerdict({ ...base, filesByGroup: { document: 4 } })).toEqual({ verdict: 'tidy', reason: '종류가 1가지이고 설치 파일과 그림·영상이 0%입니다.' })
    expect(judgeVerdict({ ...base, filesByGroup: {} }).verdict).toBe('tidy')
  })
})

describe('화면에 보일 말', () => {
  it('문서 무더기의 설명은 확장자별 수(많은 것부터 넷), 오래된 문서는 기간', () => {
    const stats = { extCounts: [{ extension: 'md', count: 1 }, { extension: 'docx', count: 2 }, { extension: 'pdf', count: 1 }, { extension: 'xlsx', count: 2 }], oldestMs: null, newestMs: null }
    expect(bundleNote('docs-recent', stats)).toBe('docx 2 · xlsx 2 · md 1 · pdf 1')
    expect(bundleNote('docs-old', { extCounts: [], oldestMs: Date.UTC(2023, 2, 2), newestMs: Date.UTC(2025, 5, 20) })).toBe('2023년 3월 ~ 2025년 6월')
    expect(bundleNote('personal', stats)).toContain('이름만 보고 판단했습니다')
    expect(bundleNote('archives', stats)).toBe('안을 보지 않았습니다')
  })
  it('줄의 까닭', () => {
    expect(whyText('name-word', '급여명세서', 'pdf')).toBe("이름에 '급여명세서'")
    expect(whyText('ext', null, 'exe')).toBe('확장자 .exe')
    expect(whyText('copy-name', '이용 안내.pdf', 'pdf')).toBe("'이용 안내.pdf'의 복사본(내용이 같음)")
    expect(whyText('rule:secret-file', null, '')).toBe('비밀 값 파일(.env, 키 파일 등)')
    expect(whyText('rule:dependency-dir', null, '')).toContain('의존성')
    expect(whyText('partial-download', null, 'crdownload')).toBe('받다 만 파일')
  })
})

describe('비밀번호·계정·증명 서류로 보이는 이름은 기본으로 받는 문서 무더기에 넣지 않습니다', () => {
  const personal: Array<[name: string, group: TypeGroup]> = [
    ['브라우저 비밀번호 EXAMPLE.csv', 'sheet'],
    ['passwords EXAMPLE.txt', 'document'],
    ['복구 코드 EXAMPLE.txt', 'document'],
    ['공동인증서 비밀번호 EXAMPLE.txt', 'document'],
    ['사업자등록증 EXAMPLE.pdf', 'document'],
    ['재직증명서 EXAMPLE.pdf', 'document'],
    ['근로계약서 EXAMPLE.pdf', 'document'],
    ['카드 명세서 EXAMPLE.xlsx', 'sheet'],
    ['도서관 관리자 계정 EXAMPLE.xlsx', 'sheet'],
    ['api token EXAMPLE.txt', 'document'],
    ['wallet-seed EXAMPLE.txt', 'document'],
    ['OTP 백업 EXAMPLE.md', 'document'],
  ]
  it.each(personal)('%s → 개인 서류로 보이는 것', (name, group) => {
    expect(classifyFile(file(name, group), { nowMs: NOW })).toMatchObject({ bundle: 'personal', why: 'name-word' })
    // 겹침 확인의 후보도 아닙니다(내용을 읽지 않습니다).
    expect(isDocCandidate(file(name, group))).toBe(false)
  })

  it('짧은 영어 낱말은 다른 낱말의 일부일 때 걸리지 않습니다', () => {
    for (const name of ['tokenizer 메모.md', 'seedling 목록.xlsx', 'spinner 디자인.pdf', '대출 규정 개정안.docx', '도서 구입 계약서.docx']) {
      expect([name, personalWordIn(name)]).toEqual([name, null])
    }
  })
})

describe('judgeVerdict — 개인 서류로 보이는 것이 있으면 정돈된 폴더로 보지 않습니다', () => {
  it('문서만 있는 폴더라도 개인 서류가 하나 있으면 섞인 폴더', () => {
    const tidy = judgeVerdict({ rootIsRepo: false, filesByGroup: { document: 30, sheet: 8 }, repos: 0, knownPlace: true, topFiles: 38 })
    expect(tidy.verdict).toBe('tidy')
    const mixed = judgeVerdict({ rootIsRepo: false, filesByGroup: { document: 30, sheet: 8 }, repos: 0, knownPlace: true, topFiles: 38, personal: 2 })
    expect(mixed).toEqual({ verdict: 'mixed', reason: '개인 서류로 보이는 것이 2개입니다.' })
  })
})
