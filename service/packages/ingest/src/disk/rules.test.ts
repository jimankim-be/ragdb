/**
 * 디스크 정리의 규칙 — 표 시험. 디스크도 장부도 쓰지 않습니다. 이름은 모두 지어낸 도서관 대출 업무의 것입니다.
 */
import { describe, expect, it } from 'vitest'
import { v1 } from '@ragdb/contract'
import {
  APP_DATA_EXTS,
  areaOf,
  fullKeyOf,
  extractedDirName,
  ignoreVerdict,
  isCloudPathKey,
  isScreenshot,
  hasProgramSignal,
  isSecretName,
  isShortCloudKey,
  placeKindOfPath,
  PROGRAM_PART_EXTS,
  ROOT_SYSTEM_FILES,
  isTidyCopy,
  judgeDevDir,
  judgeFile,
  lockFor,
  neverReason,
  pickKeeper,
  remakeHint,
  strongerRule,
  whySentence,
  type CopyFacts,
  type DevDirFacts,
  type LineFacts,
} from './rules.ts'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 26)
const daysAgo = (days: number): number => NOW - days * DAY

function extOf(name: string): string {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}

function line(name: string, over: Partial<LineFacts> = {}): LineFacts {
  return { name, extension: extOf(name), sizeBytes: 1000, mtimeMs: daysAgo(3), typeGroup: 'other', bundle: 'unknown', why: 'ext', received: false, isLink: false, ...over }
}

type FileContext = Parameters<typeof judgeFile>[1]
const inDownloads: FileContext = { nowMs: NOW, placeKind: 'downloads', hasSameNameDir: false }
const inDocuments: FileContext = { nowMs: NOW, placeKind: 'documents', hasSameNameDir: false }
const ruleOf = (facts: LineFacts, ctx: FileContext = inDownloads): string | null => judgeFile(facts, ctx)?.rule ?? null

function dev(name: string, over: Partial<DevDirFacts> = {}): DevDirFacts {
  const kind = name === 'node_modules' || name === '.venv' || name === 'venv' ? 'parts' : 'build'
  return { name, kind, siblings: ['package.json'], lockAt: 'beside', lockName: 'package-lock.json', ignore: 'ignored', inRepo: true, repoTouchedMs: daysAgo(100), repoPartial: false, received: false, ...over }
}

describe('규칙마다 확실함은 하나로 정해집니다', () => {
  it('확실한 규칙은 셋뿐입니다(처음에 체크되는 것). 임시 파일은 확실에 두지 않습니다', () => {
    expect(v1.DISK_RULES.filter((rule) => v1.DISK_RULE_INFO[rule].confidence === 'sure')).toEqual(['parts-dir', 'dup-copy', 'partial-download'])
    // 열어 둔 문서의 ~$… 잠금 파일 · 프로그램이 쓰는 .tmp 가 섞여 처음부터 체크되면 안 됩니다.
    expect(v1.DISK_RULE_INFO['temp-file'].confidence).toBe('likely')
    expect(v1.DISK_RULE_INFO['build-dir'].confidence).toBe('likely')
    expect(v1.DISK_RULES).toHaveLength(11)
  })

  it('두 규칙에 맞으면 더 확실한 쪽, 같으면 표의 위쪽입니다', () => {
    expect(strongerRule('installer', 'dup-copy')).toBe('dup-copy')
    expect(strongerRule('dup-elsewhere', 'installer')).toBe('installer')
    expect(strongerRule('temp-file', 'dup-copy')).toBe('dup-copy')
    expect(strongerRule('archive-extracted', 'dup-elsewhere')).toBe('dup-elsewhere')
    expect(strongerRule('empty-file', 'temp-file')).toBe('temp-file')
  })
})

describe('judgeFile — 파일 규칙', () => {
  it('설치 파일: 다운로드에서만 올립니다', () => {
    const setup = line('scanner-setup-2.1.exe', { typeGroup: 'installer', bundle: 'installers' })
    expect(judgeFile(setup, inDownloads)).toEqual({ rule: 'installer', detail: null })
    expect(ruleOf(setup, inDocuments)).toBeNull()
    expect(ruleOf(line('loan-disc.iso', { typeGroup: 'installer' }))).toBe('installer')
  })

  it('받다 만 파일: 확장자 + 하루 넘게 그대로', () => {
    expect(ruleOf(line('loan-export.csv.crdownload'))).toBe('partial-download')
    expect(ruleOf(line('loan-export.zip.part'))).toBe('partial-download')
    expect(ruleOf(line('loan-export.csv.partial'))).toBe('partial-download')
    expect(ruleOf(line('loan-export.csv.download'))).toBe('partial-download')
    // 12시간 된 것은 아직 받는 중일 수 있습니다.
    expect(ruleOf(line('loan-export.csv.crdownload', { mtimeMs: NOW - 12 * 60 * 60 * 1000 }))).toBeNull()
    // 고친 날을 모르면 나이를 따지는 규칙에 올리지 않습니다.
    expect(ruleOf(line('loan-export.csv.crdownload', { mtimeMs: null }))).toBeNull()
  })

  it('임시 파일: 이름 꼴(~$) 또는 확장자 .tmp — 살펴본 줄의 까닭이 아니라 이름을 봅니다', () => {
    // 살펴보기는 .tmp 를 받다 만 파일(partial-download)로 적지만 여기서는 임시 파일입니다.
    expect(ruleOf(line('loan-cache.tmp', { bundle: 'system', why: 'partial-download' }))).toBe('temp-file')
    expect(ruleOf(line('loan-export.csv.crdownload', { bundle: 'system', why: 'rule:os-temp-file' }))).toBe('partial-download')
    expect(ruleOf(line('~$loan-notice.docx', { bundle: 'system', why: 'rule:os-temp-file' }))).toBe('temp-file')
    expect(ruleOf(line('~$loan-notice.docx', { mtimeMs: NOW - 60 * 60 * 1000 }))).toBeNull()
  })

  it('폴더의 꾸밈 · 미리 보기 캐시는 임시 파일로 올리지 않습니다', () => {
    for (const name of ['desktop.ini', 'Thumbs.db', '.DS_Store']) {
      expect([name, ruleOf(line(name, { bundle: 'system', why: 'rule:os-temp-file' }))]).toEqual([name, null])
      expect([name, ruleOf(line(name, { bundle: 'system', why: 'rule:os-temp-file', sizeBytes: 0 }))]).toEqual([name, null])
    }
  })

  it('내용이 없는 파일: 크기 0 + 하루 넘게 그대로(아마)', () => {
    expect(ruleOf(line('marker.txt', { sizeBytes: 0 }))).toBe('empty-file')
    expect(ruleOf(line('marker.txt', { sizeBytes: 0, mtimeMs: NOW - 60 * 1000 }))).toBeNull()
    expect(ruleOf(line('marker.txt', { sizeBytes: 1 }))).toBeNull()
    expect(ruleOf(line('marker.txt', { sizeBytes: null }))).toBeNull()
    // 0바이트인 .tmp 는 더 확실한 임시 파일 쪽에만 올립니다.
    expect(ruleOf(line('loan-cache.tmp', { sizeBytes: 0 }))).toBe('temp-file')
    // 0바이트인 설치 파일은 같은 확실함이라 표의 위쪽(설치 파일)입니다.
    expect(ruleOf(line('empty-setup.exe', { sizeBytes: 0, typeGroup: 'installer' }))).toBe('installer')
  })

  it('압축 파일: 같은 자리에 이름이 같은 폴더가 있을 때만(물어봐야 함)', () => {
    const zip = line('backup-2025.zip', { typeGroup: 'archive', bundle: 'archives' })
    expect(ruleOf(zip, { ...inDownloads, hasSameNameDir: true })).toBe('archive-extracted')
    expect(ruleOf(zip, inDownloads)).toBeNull()
    expect(ruleOf(line('backup-2025.txt', { typeGroup: 'document' }), { ...inDownloads, hasSameNameDir: true })).toBeNull()
    expect(extractedDirName('backup-2025.zip')).toBe('backup-2025')
    expect(extractedDirName('loan.tar.gz')).toBe('loan.tar')
    expect(extractedDirName('.zip')).toBeNull()
    expect(extractedDirName('noext')).toBeNull()
  })

  it('까닭을 대지 못한 것은 올리지 않습니다', () => {
    expect(ruleOf(line('대출규정.txt', { typeGroup: 'document', bundle: 'docs-recent', why: 'recent' }))).toBeNull()
    expect(ruleOf(line('장서점검_교육영상.mp4', { typeGroup: 'video', bundle: 'media', sizeBytes: 300_000 }))).toBeNull()
  })
})

describe('neverReason — 절대 올리지 않는 것은 어떤 규칙보다 먼저입니다', () => {
  const cases: Array<[string, LineFacts, string]> = [
    ['개인 낱말이 든 받다 만 파일', line('여권사본.pdf.crdownload', { bundle: 'system', why: 'partial-download' }), 'personal'],
    ['개인 낱말이 든 임시 파일', line('~$급여명세서.docx', { bundle: 'system', why: 'rule:os-temp-file' }), 'personal'],
    ['0바이트인 비밀번호 파일', line('비밀번호.txt', { sizeBytes: 0, bundle: 'system', why: 'rule:empty-file' }), 'personal'],
    ['이름이 "… (1)" 인 개인 서류', line('급여명세서_3월 (1).pdf', { typeGroup: 'document' }), 'personal'],
    ['살펴본 줄의 무더기가 개인 서류', line('loan-memo.pdf', { bundle: 'personal', why: 'name-word' }), 'personal'],
    ['무더기가 unknown 인 .env', line('.env', { bundle: 'unknown', why: 'no-ext', sizeBytes: 0 }), 'secret'],
    ['자격 증명 파일', line('.git-credentials', { bundle: 'unknown' }), 'secret'],
    ['키 파일', line('loan-api.pem', { bundle: 'unknown' }), 'secret'],
    ['살펴본 줄의 까닭이 비밀 값 파일', line('loan-settings.conf', { why: 'rule:secret-file' }), 'secret'],
    // 이름 변형: 뒤에 받다 만 것 · 임시 확장자가 붙거나, 머리에 ~$ 가 붙거나, 복사본 표시가 붙어도 비밀 값 파일입니다.
    ['받다 만 키 파일', line('loan-api.pem.crdownload', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['암호 보관함의 임시 파일', line('loan-vault.kdbx.tmp', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['키 파일의 임시 파일', line('loan-api.key.tmp', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['.npmrc 의 임시 파일', line('.npmrc.tmp', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['받다 만 인증서 묶음', line('loan.p12.download', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['받다 만 접근 열쇠 목록', line('loan-accessKeys.csv.crdownload', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['0바이트인 .env 의 복사본', line('.env (1)', { sizeBytes: 0, bundle: 'system', why: 'rule:empty-file' }), 'secret'],
    ['키 파일의 복사본(받다 만 것)', line('loan-api (1).pem.part', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['머리에 ~$ 가 붙은 키 파일', line('~$loan-api.key', { bundle: 'system', why: 'rule:os-temp-file' }), 'secret'],
    ['이름 끝에 복사본 표시가 붙은 키 파일', line('loan-api.pem - 복사본', { bundle: 'unknown', why: 'no-ext', sizeBytes: 0 }), 'secret'],
    ['두 겹으로 덧붙은 이름', line('~$loan-api.key.tmp.crdownload', { bundle: 'system', why: 'partial-download' }), 'secret'],
    ['받은 자료의 원본', line('loan-archive.zip.crdownload', { received: true }), 'received'],
    ['받은 설치 파일', line('scanner-setup-2.1.exe', { typeGroup: 'installer', received: true }), 'received'],
    ['링크', line('link-out.tmp', { isLink: true }), 'link'],
    ['살펴본 줄의 까닭이 링크', line('old.tmp', { why: 'link' }), 'link'],
  ]
  for (const [label, facts, reason] of cases) {
    it(`${label} → ${reason}, 어느 규칙에도 올라가지 않습니다`, () => {
      expect(neverReason(facts)).toBe(reason)
      expect(judgeFile(facts, { nowMs: NOW, placeKind: 'downloads', hasSameNameDir: true })).toBeNull()
    })
  }

  it('걸리지 않는 것', () => {
    expect(neverReason(line('scanner-setup-2.1.exe', { typeGroup: 'installer' }))).toBeNull()
    expect(neverReason(line('.env.example'))).toBeNull()
    expect(isSecretName('.env')).toBe(true)
    expect(isSecretName('.env.local')).toBe(true)
    expect(isSecretName('.env.example')).toBe(false)
    expect(isSecretName('loan-api.key')).toBe(true)
    expect(isSecretName('대출규정.txt')).toBe(false)
    // 벗겨도 비밀 값 파일의 모양이 아닌 것은 그대로 올라갑니다(예외 이름 .env.example 도 그대로).
    expect(isSecretName('loan-export.csv.crdownload')).toBe(false)
    expect(isSecretName('loan-cache.tmp')).toBe(false)
    expect(isSecretName('~$loan-notice.docx')).toBe(false)
    expect(isSecretName('대출규정 (1).txt')).toBe(false)
    expect(isSecretName('')).toBe(false)
    expect(ruleOf(line('loan-export.csv.crdownload'))).toBe('partial-download')
  })
})

describe('judgeDevDir — 부품 · 빌드 폴더', () => {
  it('부품 폴더: 설정 파일 + 잠금 파일 + 30일 넘게 손대지 않은 저장소 → 확실', () => {
    expect(judgeDevDir(dev('node_modules'), { nowMs: NOW })).toEqual({ rule: 'parts-dir', detail: 'package-lock.json', state: 'listed' })
    expect(judgeDevDir(dev('.venv', { siblings: ['pyproject.toml', 'uv.lock'], lockName: 'uv.lock' }), { nowMs: NOW })).toEqual({ rule: 'parts-dir', detail: 'uv.lock', state: 'listed' })
  })

  it('실행 파일(.exe 와 .dll)이 함께 든 저장소는 확실에 두지 않습니다(내려받아 그대로 쓰는 도구)', () => {
    // 홈 아래에 .git 째로 둔 도구: 30일 넘게 고치지 않았어도 날마다 쓰는 것일 수 있습니다.
    expect(judgeDevDir(dev('node_modules', { repoProgram: true }), { nowMs: NOW })).toEqual({ rule: 'parts-dir-unsure', detail: 'program', state: 'listed' })
    expect(judgeDevDir(dev('dist', { repoProgram: true, ignore: 'ignored' }), { nowMs: NOW })).toEqual({ rule: 'build-dir-unsure', detail: 'program', state: 'listed' })
    // 신호가 없으면 그대로입니다.
    expect(judgeDevDir(dev('node_modules', { repoProgram: false }), { nowMs: NOW })?.rule).toBe('parts-dir')
    expect(judgeDevDir(dev('dist', { ignore: 'ignored' }), { nowMs: NOW })?.rule).toBe('build-dir')
    expect(whySentence('parts-dir-unsure', 'program')).toBe('실행 파일(.exe · .dll)이 함께 든 저장소입니다 — 고치지 않을 뿐 쓰고 있는 도구일 수 있습니다')
    expect(whySentence('build-dir-unsure', 'program')).toBe(whySentence('parts-dir-unsure', 'program'))
    // 신호는 한 폴더에 둘이 함께 있을 때만입니다.
    expect(hasProgramSignal(['loan-cli.exe', 'loan-core.DLL', 'package.json'])).toBe(true)
    expect(hasProgramSignal(['loan-cli.exe', 'package.json'])).toBe(false)
    expect(hasProgramSignal(['loan-core.dll'])).toBe(false)
    expect(hasProgramSignal([])).toBe(false)
  })

  it('잠금 파일이 윗폴더에 있어도 확실입니다(모노레포)', () => {
    expect(judgeDevDir(dev('node_modules', { lockAt: 'ancestor', lockName: 'pnpm-lock.yaml' }), { nowMs: NOW })).toEqual({ rule: 'parts-dir', detail: 'pnpm-lock.yaml', state: 'listed' })
  })

  it('설정 파일이 같은 자리에 없으면 올리지 않습니다(이름만 node_modules 인 폴더)', () => {
    expect(judgeDevDir(dev('node_modules', { siblings: ['README.md'] }), { nowMs: NOW })).toBeNull()
    expect(judgeDevDir(dev('dist', { siblings: [] }), { nowMs: NOW })).toBeNull()
    expect(judgeDevDir(dev('target', { siblings: ['package.json'] }), { nowMs: NOW })).toBeNull()
  })

  it('안쪽에 다른 저장소가 있는 저장소의 폴더는 확실 · 아마에 두지 않습니다(그쪽에서 쓰는지 알지 못함)', () => {
    expect(judgeDevDir(dev('node_modules', { repoNested: true }), { nowMs: NOW })).toEqual({ rule: 'parts-dir-unsure', detail: 'nested', state: 'listed' })
    expect(judgeDevDir(dev('dist', { repoNested: true }), { nowMs: NOW })).toEqual({ rule: 'build-dir-unsure', detail: 'nested', state: 'listed' })
    // 최근에 손댄 것으로 보이면 그대로 따로 둡니다. 더 먼저 걸리는 까닭(잠금 파일 없음 · 다 살피지 못함)은 그 까닭대로입니다.
    expect(judgeDevDir(dev('node_modules', { repoNested: true, repoTouchedMs: daysAgo(2) }), { nowMs: NOW })).toMatchObject({ rule: 'parts-dir-unsure', state: 'held-recent' })
    expect(judgeDevDir(dev('node_modules', { repoNested: true, lockAt: null, lockName: null }), { nowMs: NOW })?.detail).toBe('no-lock')
    expect(judgeDevDir(dev('node_modules', { repoNested: true, repoPartial: true }), { nowMs: NOW })?.detail).toBe('partial')
    expect(judgeDevDir(dev('node_modules', { repoNested: false }), { nowMs: NOW })?.rule).toBe('parts-dir')
    expect(whySentence('parts-dir-unsure', 'nested')).toBe('안쪽에 다른 저장소가 있음 — 그쪽에서 요즘 쓰는지 확인하지 못함')
    expect(whySentence('build-dir-unsure', 'nested')).toBe('안쪽에 다른 저장소가 있음 — 그쪽에서 요즘 쓰는지 확인하지 못함')
  })

  it('최근 30일 안에 손댄 저장소의 폴더는 올리지 않고 따로 둡니다(held-recent)', () => {
    expect(judgeDevDir(dev('node_modules', { repoTouchedMs: daysAgo(29) }), { nowMs: NOW })).toEqual({ rule: 'parts-dir', detail: 'package-lock.json', state: 'held-recent' })
    expect(judgeDevDir(dev('node_modules', { repoTouchedMs: daysAgo(1) }), { nowMs: NOW })?.state).toBe('held-recent')
    expect(judgeDevDir(dev('dist', { repoTouchedMs: daysAgo(30) }), { nowMs: NOW })?.state).toBe('held-recent')
    expect(judgeDevDir(dev('node_modules', { repoTouchedMs: daysAgo(31) }), { nowMs: NOW })?.state).toBe('listed')
  })

  it('확실에 두지 않는 경우는 모두 "물어봐야 함"입니다', () => {
    const cases: Array<[string, Partial<DevDirFacts>, string, string]> = [
      ['잠금 파일 없음', { lockAt: null, lockName: null }, 'parts-dir-unsure', 'no-lock'],
      ['저장소 밖', { inRepo: false, repoTouchedMs: null }, 'parts-dir-unsure', 'no-repo'],
      ['다 살피지 못한 저장소', { repoPartial: true }, 'parts-dir-unsure', 'partial'],
      ['고친 날을 못 본 저장소', { repoTouchedMs: null }, 'parts-dir-unsure', 'partial'],
    ]
    for (const [label, over, rule, detail] of cases) {
      expect([label, judgeDevDir(dev('node_modules', over), { nowMs: NOW })]).toEqual([label, { rule, detail, state: 'listed' }])
      expect(v1.DISK_RULE_INFO[rule as v1.DiskRule].confidence).toBe('ask')
    }
    // requirements.txt 는 잠금 파일이 아닙니다.
    expect(lockFor('.venv', ['requirements.txt'])).toBeNull()
    expect(judgeDevDir(dev('.venv', { siblings: ['requirements.txt'], lockAt: null, lockName: null }), { nowMs: NOW })).toEqual({ rule: 'parts-dir-unsure', detail: 'no-lock', state: 'listed' })
  })

  it('빌드 폴더: .gitignore 가 빼 둔 것도 "아마"까지입니다', () => {
    expect(judgeDevDir(dev('dist'), { nowMs: NOW })).toEqual({ rule: 'build-dir', detail: null, state: 'listed' })
    expect(v1.DISK_RULE_INFO['build-dir'].confidence).toBe('likely')
    expect(judgeDevDir(dev('build', { ignore: 'not-ignored' }), { nowMs: NOW })).toEqual({ rule: 'build-dir-unsure', detail: 'not-ignored', state: 'listed' })
    expect(judgeDevDir(dev('out', { ignore: 'unsure' }), { nowMs: NOW })).toEqual({ rule: 'build-dir-unsure', detail: 'unsure', state: 'listed' })
    expect(judgeDevDir(dev('dist', { inRepo: false, repoTouchedMs: null }), { nowMs: NOW })).toEqual({ rule: 'build-dir-unsure', detail: 'no-repo', state: 'listed' })
    expect(judgeDevDir(dev('dist', { repoPartial: true }), { nowMs: NOW })).toEqual({ rule: 'build-dir-unsure', detail: 'partial', state: 'listed' })
    expect(judgeDevDir(dev('target', { siblings: ['Cargo.toml'] }), { nowMs: NOW })?.rule).toBe('build-dir')
    // 잠금 파일은 빌드 폴더의 판정에 쓰지 않습니다.
    expect(judgeDevDir(dev('dist', { lockAt: null, lockName: null }), { nowMs: NOW })?.rule).toBe('build-dir')
  })

  it('받은 파일이 든 폴더는 올리지 않습니다(추적 중인 dist 는 받은 소스)', () => {
    expect(judgeDevDir(dev('dist', { received: true }), { nowMs: NOW })).toBeNull()
    expect(judgeDevDir(dev('node_modules', { received: true }), { nowMs: NOW })).toBeNull()
  })

  it('이번에 올리지 않는 이름', () => {
    for (const name of ['vendor', '__pycache__', '.gradle', '.idea', '.vs', 'src']) {
      expect([name, judgeDevDir({ ...dev('node_modules'), name }, { nowMs: NOW })]).toEqual([name, null])
    }
  })
})

describe('remakeHint — 적어 주기만 하는 명령', () => {
  const hint = (name: string, siblings: string[], lockName: string | null): string | null => remakeHint({ name, siblings, lockName })

  it('부품 폴더는 잠금 파일에 따라', () => {
    expect(hint('node_modules', ['package.json'], 'package-lock.json')).toBe('npm ci')
    expect(hint('node_modules', ['package.json'], 'npm-shrinkwrap.json')).toBe('npm ci')
    expect(hint('node_modules', ['package.json'], 'yarn.lock')).toBe('yarn install')
    expect(hint('node_modules', ['package.json'], 'pnpm-lock.yaml')).toBe('pnpm install')
    expect(hint('node_modules', ['package.json'], 'bun.lockb')).toBe('bun install')
    expect(hint('node_modules', ['package.json'], null)).toBeNull()
    expect(hint('.venv', ['pyproject.toml'], 'uv.lock')).toBe('uv sync')
    expect(hint('venv', ['pyproject.toml'], 'poetry.lock')).toBe('poetry install')
    expect(hint('.venv', ['Pipfile'], 'Pipfile.lock')).toBe('pipenv sync')
    expect(hint('.venv', ['requirements.txt'], null)).toBe('pip install -r requirements.txt')
    expect(hint('.venv', ['setup.py'], null)).toBeNull()
  })

  it('빌드 폴더', () => {
    expect(hint('dist', ['package.json'], 'package-lock.json')).toBe('npm run build')
    expect(hint('build', ['package.json'], 'pnpm-lock.yaml')).toBe('pnpm build')
    expect(hint('.next', ['package.json'], 'yarn.lock')).toBe('yarn build')
    expect(hint('dist', ['package.json'], null)).toBeNull()
    expect(hint('dist', ['pyproject.toml'], 'package-lock.json')).toBeNull()
    expect(hint('target', ['Cargo.toml'], null)).toBe('cargo build')
    expect(hint('target', ['pom.xml'], null)).toBe('mvn package')
    expect(hint('target', ['build.gradle.kts'], null)).toBe('gradle build')
    expect(hint('target', ['README.md'], null)).toBeNull()
  })

  it('잠금 파일 찾기는 그 폴더의 갈래만 봅니다', () => {
    expect(lockFor('node_modules', ['uv.lock', 'yarn.lock'])).toBe('yarn.lock')
    expect(lockFor('.venv', ['yarn.lock', 'Pipfile.lock'])).toBe('Pipfile.lock')
    expect(lockFor('dist', ['pnpm-lock.yaml'])).toBe('pnpm-lock.yaml')
    expect(lockFor('target', ['Cargo.lock'])).toBeNull()
  })
})

describe('ignoreVerdict — .gitignore 의 글만 읽습니다', () => {
  it('확실한 꼴만 ignored', () => {
    for (const text of ['dist', 'dist/', '/dist', '/dist/', '**/dist', '**/dist/', 'node_modules\n# 빌드\ndist\n', 'dist  \r\n']) {
      expect([text, ignoreVerdict(text, 'dist')]).toEqual([text, 'ignored'])
    }
  })

  it('그 이름이 든 줄이 없으면 not-ignored', () => {
    expect(ignoreVerdict('', 'dist')).toBe('not-ignored')
    expect(ignoreVerdict('node_modules\n*.log\n# dist\n', 'dist')).toBe('not-ignored')
    expect(ignoreVerdict('build/*\nlogs/*.txt\n', 'dist')).toBe('not-ignored')
  })

  it('맞을 수도 있는 줄 · 되살리는 줄이 있으면 unsure', () => {
    for (const text of ['d*st', 'dist\n!dist', '!dist', 'dis?', '[d]ist', '*', 'Dist', 'dist\n!dist/keep.txt']) {
      expect([text, ignoreVerdict(text, 'dist')]).toEqual([text, 'unsure'])
    }
    expect(ignoreVerdict('build/*', 'build')).toBe('unsure')
  })

  it('뿌리 파일의 `/이름` 은 뿌리 바로 아래일 때만 맞습니다. 그 자리의 .gitignore 도 봅니다', () => {
    expect(ignoreVerdict('/dist', 'packages/web/dist')).toBe('not-ignored')
    expect(ignoreVerdict('dist', 'packages/web/dist')).toBe('ignored')
    expect(ignoreVerdict('**/dist', 'packages/web/dist')).toBe('ignored')
    expect(ignoreVerdict('', 'packages/web/dist', '/dist\n')).toBe('ignored')
    expect(ignoreVerdict('dist', 'packages/web/dist', '!dist\n')).toBe('unsure')
    expect(ignoreVerdict('packages/*/dist', 'packages/web/dist')).toBe('unsure')
    expect(ignoreVerdict('', '')).toBe('unsure')
  })
})

describe('pickKeeper — 남길 벌', () => {
  const copy = (over: Partial<CopyFacts>): CopyFacts => ({ received: false, placeKind: 'documents', dirParts: ['Documents', '통계'], mtimeMs: daysAgo(10), ...over })

  it('받은 자료의 원본 › 정돈된 폴더 › 가장 먼저 고친 것', () => {
    expect(pickKeeper([copy({ placeKind: 'downloads', dirParts: ['Downloads'] }), copy({}), copy({ received: true, placeKind: 'downloads', dirParts: ['Downloads'] })])).toEqual({ keep: [2], why: 'received', undecidedWhy: null })
    expect(pickKeeper([copy({ placeKind: 'downloads', dirParts: ['Downloads'], mtimeMs: daysAgo(900) }), copy({})])).toEqual({ keep: [1], why: 'tidy', undecidedWhy: null })
    expect(pickKeeper([copy({ mtimeMs: daysAgo(5) }), copy({ mtimeMs: daysAgo(50) })])).toEqual({ keep: [1], why: 'earliest', undecidedWhy: null })
    expect(pickKeeper([copy({ placeKind: 'downloads', mtimeMs: daysAgo(50) }), copy({ placeKind: 'desktop', mtimeMs: daysAgo(5) })])).toEqual({ keep: [0], why: 'earliest', undecidedWhy: null })
  })

  it('받은 원본이 둘이면 둘 다 남깁니다', () => {
    expect(pickKeeper([copy({ received: true }), copy({}), copy({ received: true, placeKind: 'downloads' })])).toEqual({ keep: [0, 2], why: 'received', undecidedWhy: null })
  })

  it('고친 날까지 같으면 정하지 못합니다', () => {
    expect(pickKeeper([copy({ dirParts: ['Documents', '장비'] }), copy({ dirParts: ['Documents', '열람실', '장비'] })])).toEqual({ keep: [], why: null, undecidedWhy: '두 자리 모두 정돈된 폴더' })
    expect(pickKeeper([copy({ placeKind: 'downloads' }), copy({ placeKind: 'desktop' })])).toEqual({ keep: [], why: null, undecidedWhy: '두 자리 모두 다운로드 · 바탕 화면' })
    expect(pickKeeper([copy({ dirParts: ['Documents', 'tmp'] }), copy({ placeKind: 'downloads' })])).toEqual({ keep: [], why: null, undecidedWhy: '고친 날이 같음' })
    expect(pickKeeper([copy({ mtimeMs: null }), copy({ mtimeMs: null })]).keep).toEqual([])
  })

  it('정돈된 폴더: 다운로드 · 바탕 화면이 아니고 임시 · temp · tmp · 새 폴더가 아님', () => {
    expect(isTidyCopy(copy({}))).toBe(true)
    expect(isTidyCopy(copy({ placeKind: 'picked', dirParts: ['loan-work', 'docs'] }))).toBe(true)
    expect(isTidyCopy(copy({ placeKind: 'downloads' }))).toBe(false)
    expect(isTidyCopy(copy({ placeKind: 'desktop' }))).toBe(false)
    for (const part of ['임시', 'Temp', 'tmp', '새 폴더']) expect([part, isTidyCopy(copy({ dirParts: ['Documents', part] }))]).toEqual([part, false])
    expect(isTidyCopy(copy({ dirParts: ['Documents', 'template'] }))).toBe(true)
  })

  it('한 벌뿐이면 그것을 남깁니다', () => {
    expect(pickKeeper([copy({ placeKind: 'downloads' })])).toEqual({ keep: [0], why: 'earliest', undecidedWhy: null })
    expect(pickKeeper([])).toEqual({ keep: [], why: null, undecidedWhy: null })
  })
})

describe('areaOf · placeKindOfPath · fullKeyOf · isScreenshot', () => {
  const home = 'c:/users/reader'
  const ctx = (fullKey: string, envKeys: { system: string[]; appData: string[] } = { system: [], appData: [] }) => ({ fullKey, homeKeys: [home], envKeys })
  /** 드라이브 c: 의 온 경로 열쇠 → 구역 */
  const area = (fullKey: string, envKeys?: { system: string[]; appData: string[] }) => areaOf(fullKey.split('/').slice(1), ctx(fullKey, envKeys))

  it('들어가지 않는 곳(system): 드라이브 바로 아래 첫 조각, 어느 깊이든 휴지통 · 복원 지점, 환경 변수의 값', () => {
    for (const key of [
      'c:/windows', 'c:/windows/system32', 'c:/program files/loan', 'c:/program files (x86)/loan', 'c:/programdata', 'c:/recovery', 'c:/perflogs', 'c:/msocache', 'c:/config.msi',
      'c:/windows.old/users', 'c:/boot', 'c:/efi', 'c:/filehistory/reader', 'c:/windowsimagebackup', 'c:/recycler', 'c:/recycled', 'c:/.trashes', 'c:/found.000', 'c:/.trash-1000',
      'c:/$recycle.bin/s-1-5', 'c:/$winreagent', 'c:/$windows.~bt', 'c:/work/$recycle.bin', 'c:/data/system volume information',
    ]) {
      expect([key, area(key)]).toEqual([key, 'system'])
    }
    // 이름이 비슷할 뿐인 폴더, 깊은 자리의 같은 이름은 걸리지 않습니다.
    for (const key of ['c:/work/windows', 'c:/windows-old', 'c:/work/program files', 'c:/found.00', 'c:/found.0000', 'c:/work/recycle.bin', 'c:/users/reader/documents/boot']) {
      expect([key, area(key)]).toEqual([key, null])
    }
    const env = { system: ['e:/apps', 'f:/os'], appData: ['d:/scratch', 'e:/profile/roaming'] }
    expect(areaOf(['apps', 'tool'], { fullKey: 'e:/apps/tool', homeKeys: [home], envKeys: env })).toBe('system')
    expect(areaOf(['apps'], { fullKey: 'e:/apps', homeKeys: [home], envKeys: env })).toBe('system')
    expect(areaOf(['appsold'], { fullKey: 'e:/appsold', homeKeys: [home], envKeys: env })).toBeNull()
    expect(areaOf(['os', 'fonts'], { fullKey: 'f:/os/fonts', homeKeys: [home], envKeys: env })).toBe('system')
    expect(areaOf(['scratch', 'loan'], { fullKey: 'd:/scratch/loan', homeKeys: [home], envKeys: env })).toBe('app-data')
    expect(areaOf(['scratchpad'], { fullKey: 'd:/scratchpad', homeKeys: [home], envKeys: env })).toBeNull()
    expect(areaOf(['profile', 'roaming', 'loan-tool'], { fullKey: 'e:/profile/roaming/loan-tool', homeKeys: [home], envKeys: env })).toBe('app-data')
    // 드라이브 뿌리 자신은 구역이 없습니다.
    expect(areaOf([], ctx('c:'))).toBeNull()
  })

  it('크기만 재는 곳: app-data · tool-home · cache · program · other-user', () => {
    const cases: Array<[string, string | null]> = [
      ['c:/users/reader/appdata', 'app-data'],
      ['c:/users/reader/appdata/local/docker/wsl', 'app-data'],
      ['d:/backup/users/reader/appdata/local', 'app-data'],
      ['c:/users/reader/appdata-backup', null],
      ['c:/users/reader/.vscode', 'tool-home'],
      ['c:/users/reader/.cargo/registry', 'tool-home'],
      ['c:/users/reader/go/pkg', 'tool-home'],
      ['c:/users/reader/go/pkg/mod', 'tool-home'],
      ['c:/users/reader/go', null],
      ['c:/users/reader/go/src', null],
      // 점으로 시작해도 홈 바로 아래가 아니면 도구 폴더가 아닙니다.
      ['c:/users/reader/documents/.notes', null],
      ['c:/work/.cache', 'cache'],
      ['c:/work/loan/.gradle/caches', 'cache'],
      ['c:/work/loan/__pycache__', 'cache'],
      ['c:/work/.idea', 'cache'],
      ['c:/work/.turbo', 'cache'],
      ['c:/games/steamapps/common', 'program'],
      ['c:/steamlibrary', 'program'],
      ['c:/epic games/loan', 'program'],
      ['c:/msys64/usr', 'program'],
      ['c:/users/reader/scoop/apps', 'program'],
      ['c:/users/reader/miniconda3', 'program'],
      ['c:/python312', 'program'],
      ['c:/python39/lib', 'program'],
      ['c:/python', null],
      ['c:/python3', null],
      ['c:/work/android/sdk', 'program'],
      ['c:/work/sdk', null],
      ['c:/users/loan-guest', 'other-user'],
      ['c:/users/loan-guest/downloads', 'other-user'],
      ['c:/users/public', 'other-user'],
      ['c:/users/default', 'other-user'],
      ['c:/users', null],
      ['c:/users/reader', null],
      ['c:/users/reader/downloads', null],
      ['c:/users/reader/documents/loan', null],
    ]
    for (const [key, want] of cases) expect([key, area(key)]).toEqual([key, want])
    // 다른 드라이브의 users 아래도 다른 사용자의 폴더입니다. 홈을 품은 윗폴더는 아닙니다.
    expect(areaOf(['users', 'reader'], { fullKey: 'd:/users/reader', homeKeys: [home], envKeys: { system: [], appData: [] } })).toBe('other-user')
    expect(areaOf(['users', 'box'], { fullKey: 'c:/users/box', homeKeys: ['c:/users/box/home'], envKeys: { system: [], appData: [] } })).toBeNull()
  })

  it('placeKindOfPath: 알려진 곳의 가장 안쪽 › 자리가 정해진 이름 › picked', () => {
    const places = { known: [{ rootKey: 'c:/users/reader/onedrive/문서', kind: 'documents' as const }, { rootKey: 'c:/users/reader/onedrive/문서/받은것', kind: 'downloads' as const }], homeKeys: [home], driveKeys: ['c:', 'd:'] }
    const cases: Array<[string, string]> = [
      ['c:/users/reader/onedrive/문서/loan.xlsx', 'documents'],
      ['c:/users/reader/onedrive/문서/받은것/setup.exe', 'downloads'],
      ['c:/users/reader/downloads', 'downloads'],
      ['c:/users/reader/downloads/a/b/setup.exe', 'downloads'],
      ['c:/users/reader/다운로드/setup.exe', 'downloads'],
      ['c:/users/reader/desktop/loan.lnk', 'desktop'],
      ['c:/users/reader/바탕 화면/loan.txt', 'desktop'],
      ['c:/users/reader/documents/loan.docx', 'documents'],
      ['c:/users/reader/문서/loan.docx', 'documents'],
      ['d:/downloads/setup.exe', 'downloads'],
      ['d:/다운로드/setup.exe', 'downloads'],
      // 드라이브 바로 아래의 documents · desktop 은 정해진 자리가 아닙니다.
      ['d:/documents/loan.docx', 'picked'],
      // 깊은 자리의 downloads(웹 서버가 내주는 폴더, release/downloads)는 picked 입니다.
      ['d:/www/site/downloads/setup.exe', 'picked'],
      ['c:/users/reader/work/release/downloads/loan-setup.exe', 'picked'],
      ['c:/users/reader', 'picked'],
      ['c:/users/reader/loan.txt', 'picked'],
      ['e:/downloads/setup.exe', 'picked'],
    ]
    for (const [key, want] of cases) expect([key, placeKindOfPath(key, places)]).toEqual([key, want])
  })

  it('fullKeyOf: 뿌리 열쇠가 / 로 끝나면 구분자를 더하지 않습니다', () => {
    expect(fullKeyOf('c:', 'users/a')).toBe('c:/users/a')
    expect(fullKeyOf('/', 'home/a')).toBe('/home/a')
    expect(fullKeyOf('c:', '')).toBe('c:')
    expect(fullKeyOf('c:/work', 'a')).toBe('c:/work/a')
  })

  it('뿌리의 시스템 파일 · 프로그램이 쓰는 자료 파일 · 프로그램 부품 확장자', () => {
    for (const name of ['pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'dumpstack.log', 'dumpstack.log.tmp', 'bootmgr', 'bootnxt']) expect([name, ROOT_SYSTEM_FILES.has(name)]).toEqual([name, true])
    expect([...APP_DATA_EXTS].sort()).toEqual(['db', 'ibd', 'ldf', 'mdf', 'ndf', 'ost', 'pst', 'qcow2', 'sqlite', 'sqlite3', 'vdi', 'vhd', 'vhdx', 'vmdk'])
    expect([...PROGRAM_PART_EXTS].sort()).toEqual(['a', 'dll', 'drv', 'lib', 'node', 'ocx', 'pyd', 'so', 'sys'])
    // 설치 파일은 프로그램 부품이 아닙니다(다운로드의 설치 파일 복사본은 그대로 견줍니다).
    expect(PROGRAM_PART_EXTS.has('exe')).toBe(false)
    expect(PROGRAM_PART_EXTS.has('msi')).toBe(false)
  })

  it('동기화 폴더는 이름으로도 알아봅니다(틀려도 올리지 않는 쪽으로 빠질 뿐입니다)', () => {
    for (const key of [
      'c:/users/reader/onedrive/문서/loan.xlsx',
      'c:/users/reader/onedrive - 가람도서관/대출',
      'c:/users/reader/dropbox/loan-api',
      'c:/users/reader/dropbox (개인)/loan',
      'c:/users/reader/google drive/장서',
      'd:/googledrive/장서',
      'g:/my drive/장서',
      'g:/내 드라이브/장서',
      'c:/users/reader/iclouddrive/대출',
      'c:/users/reader/icloud drive',
    ]) {
      expect([key, isCloudPathKey(key)]).toEqual([key, true])
    }
    for (const key of ['c:/users/reader/synologydrive/loan', 'd:/megasync/a', 'd:/nextcloud/a', 'd:/owncloud/a', 'c:/users/reader/pcloud/a', 'd:/mybox/a']) {
      expect([key, isCloudPathKey(key)]).toEqual([key, true])
    }
    for (const key of ['c:/users/reader/documents/loan.xlsx', 'd:/work/dropbox-sync-tool/src', 'd:/work/onedrive-notes.txt', 'd:/work/loan-drive', 'd:/work/box/a', 'd:/work/mega/a']) {
      expect([key, isCloudPathKey(key)]).toEqual([key, false])
    }
    // 짧은 이름(box · mega)은 홈 바로 아래나 드라이브 바로 아래일 때만 동기화 폴더로 봅니다.
    const bases = ['c:/users/reader', 'c:', 'd:']
    for (const key of ['c:/users/reader/box/loan.xlsx', 'c:/users/reader/box', 'd:/mega/a/b', 'c:/box/a']) expect([key, isShortCloudKey(key, bases)]).toEqual([key, true])
    for (const key of ['d:/work/box/a', 'c:/users/reader/documents/box/a', 'c:/users/reader/boxes/a', 'c:/users/reader', 'e:/box/a']) expect([key, isShortCloudKey(key, bases)]).toEqual([key, false])
  })

  it('화면 갈무리: 그림 종류 + 이름의 머리', () => {
    for (const name of ['스크린샷 2026-12-01 101010.png', 'Screenshot 2026-12-01.png', 'screenshot_12.jpg', '화면 캡처 2026-12-01.png', '캡처.PNG']) {
      expect([name, isScreenshot(name, 'image')]).toEqual([name, true])
    }
    expect(isScreenshot('스크린샷 정리.docx', 'document')).toBe(false)
    expect(isScreenshot('열람실 사진.jpg', 'image')).toBe(false)
    expect(isScreenshot('my screenshot.png', 'image')).toBe(false)
  })
})

describe('whySentence — 까닭 한 문장(글자 그대로)', () => {
  it('규칙과 갈래 낱말마다', () => {
    const cases: Array<[v1.DiskRule, string | null, string]> = [
      ['parts-dir', 'package-lock.json', '잠금 파일(package-lock.json)이 있고, 30일 넘게 손대지 않은 저장소'],
      ['parts-dir-unsure', 'no-lock', '잠금 파일이 없음 — 다른 판이 깔릴 수 있음'],
      ['parts-dir-unsure', 'no-repo', '저장소 밖의 폴더 — 요즘 쓰는지 확인하지 못함'],
      ['parts-dir-unsure', 'partial', '저장소를 다 살피지 못함 — 요즘 손댔는지 확인하지 못함'],
      ['build-dir', null, '.gitignore 가 빼 둔 폴더 — 버전 관리에 든 파일이 있는지는 확인하지 못함'],
      ['build-dir-unsure', 'not-ignored', '이름은 맞지만 .gitignore 에 없음 — 소스일 수 있음'],
      ['build-dir-unsure', 'unsure', '이름은 맞지만 버전 관리에서 뺐는지 확인하지 못함'],
      ['build-dir-unsure', 'no-repo', '저장소 밖의 폴더 — 요즘 쓰는지 확인하지 못함'],
      ['build-dir-unsure', 'partial', '저장소를 다 살피지 못함 — 요즘 손댔는지 확인하지 못함'],
      ['parts-dir-unsure', 'away', '사용자 폴더 밖의 저장소입니다 — 고치지 않을 뿐 쓰고 있을 수 있습니다'],
      ['build-dir-unsure', 'away', '사용자 폴더 밖의 저장소입니다 — 고치지 않을 뿐 쓰고 있을 수 있습니다'],
      ['installer', null, '프로그램을 까는 데 한 번 쓰는 파일'],
      ['dup-copy', '대출규정.txt', '본디 파일 「대출규정.txt」이 바로 옆에 있음'],
      ['dup-copy', null, '본디 파일이 바로 옆에 있음'],
      ['dup-elsewhere', null, '내용이 같은 파일이 다른 폴더에 있음'],
      ['dup-elsewhere', '고친 날이 같음', '내용이 같은 파일이 다른 폴더에 있음'],
      ['archive-extracted', null, '이름이 같은 폴더가 옆에 있음 — 안의 목록은 견주지 않았습니다'],
      ['partial-download', null, '받다 만 파일 · 하루 넘게 그대로'],
      ['temp-file', null, '임시 파일 · 하루 넘게 그대로'],
      ['empty-file', null, '내용이 없는 파일'],
    ]
    for (const [rule, detail, sentence] of cases) expect([rule, detail, whySentence(rule, detail)]).toEqual([rule, detail, sentence])
    // 모든 규칙에 문장이 있습니다.
    for (const rule of v1.DISK_RULES) expect(whySentence(rule, null).length).toBeGreaterThan(0)
  })
})

describe('찾기와 지우기 직전의 다시 확인이 함께 쓰는 판정', () => {
  it('바로 지우는 폴더의 이름은 약속의 값 한 곳에서 옵니다', async () => {
    const { PARTS_DIR_NAMES } = await import('./rules.ts')
    expect([...PARTS_DIR_NAMES].sort()).toEqual([...v1.DISK_PURGE_DIR_NAMES].sort())
    // 규칙의 보통 길: 바로 지움은 parts-dir 하나뿐입니다.
    expect(Object.entries(v1.DISK_RULE_WAY).filter(([, way]) => way === 'purge').map(([rule]) => rule)).toEqual(['parts-dir'])
    expect(Object.keys(v1.DISK_RULE_WAY).sort()).toEqual([...v1.DISK_RULES].sort())
  })

  it('judgeWalkFile: 뿌리의 시스템 파일 → 절대 올리지 않는 것 → 프로그램 자료 → 규칙 → 남은 파일은 알려진 곳에서만', async () => {
    const { judgeWalkFile } = await import('./rules.ts')
    const file = (name: string, over: Record<string, unknown> = {}) => ({ name, lower: name.toLowerCase(), extension: extOf(name), sizeBytes: 5_000, mtimeMs: daysAgo(3), typeGroup: 'other' as const, atDriveRoot: false, ...over })
    const at = (placeKind: import('./rules.ts').DiskPlaceKind, sameDir = false) => ({ nowMs: NOW, placeKind: () => placeKind, hasSameNameDir: () => sameDir })
    expect(judgeWalkFile(file('pagefile.sys', { atDriveRoot: true }), at('picked'))).toMatchObject({ skip: 'root-system', rule: null })
    expect(judgeWalkFile(file('pagefile.sys'), at('picked')).skip).not.toBe('root-system')
    expect(judgeWalkFile(file('.env'), at('downloads'))).toMatchObject({ skip: 'never', rule: null })
    expect(judgeWalkFile(file('loan-test.vhdx'), at('picked'))).toMatchObject({ skip: 'app-data', rule: null })
    expect(judgeWalkFile(file('loan-export.csv.crdownload'), at('downloads'))).toMatchObject({ skip: null, rule: 'partial-download', leftoverElsewhere: false })
    // 알려진 곳 밖의 남은 파일은 올리지 않고 세기만 합니다.
    expect(judgeWalkFile(file('loan-export.csv.crdownload'), at('picked'))).toMatchObject({ skip: null, rule: null, leftoverElsewhere: true })
    expect(judgeWalkFile(file('loan-notes.txt'), at('downloads'))).toEqual({ skip: null, never: null, rule: null, detail: null, leftoverElsewhere: false })
  })

  it('judgeRepoDirs: 홈 밖의 저장소는 확실 · 아마를 낮추고, 최근에 손댄 저장소는 미룹니다', async () => {
    const { judgeRepoDirs } = await import('./rules.ts')
    const dir = { rel: 'node_modules', name: 'node_modules', kind: 'parts' as const, siblings: ['package.json', 'package-lock.json'], lockAt: 'beside' as const, lockName: 'package-lock.json', ignore: 'unsure' as const }
    const built = { rel: 'dist', name: 'dist', kind: 'build' as const, siblings: ['package.json', '.gitignore'], lockAt: null, lockName: null, ignore: 'ignored' as const }
    const scan = { lastTouchedMs: daysAgo(100), truncated: false, unreadable: 0, nestedRepos: 0, rootProgram: false, dirs: [dir, built] }
    const base = { isRepo: true, away: false, received: () => false, nowMs: NOW }
    expect(judgeRepoDirs(scan, base)).toEqual({
      repoPartial: false,
      recent: false,
      dirs: [
        { dir, rule: 'parts-dir', detail: 'package-lock.json', state: 'listed', remake: 'npm ci' },
        { dir: built, rule: 'build-dir', detail: null, state: 'listed', remake: null },
      ],
    })
    expect(judgeRepoDirs(scan, { ...base, away: true }).dirs.map((one) => [one.rule, one.detail])).toEqual([['parts-dir-unsure', 'away'], ['build-dir-unsure', 'away']])
    const recent = judgeRepoDirs({ ...scan, lastTouchedMs: daysAgo(1) }, base)
    expect([recent.recent, recent.dirs.map((one) => one.state)]).toEqual([true, ['held-recent', 'held-recent']])
    // 다 재지 못한 저장소 · 안쪽 저장소가 있는 저장소 · 프로그램이 든 저장소는 확실에 두지 않습니다.
    expect(judgeRepoDirs({ ...scan, truncated: true }, base)).toMatchObject({ repoPartial: true, dirs: [{ rule: 'parts-dir-unsure', detail: 'partial' }, { rule: 'build-dir-unsure', detail: 'partial' }] })
    expect(judgeRepoDirs({ ...scan, nestedRepos: 1 }, base).dirs.map((one) => one.detail)).toEqual(['nested', 'nested'])
    expect(judgeRepoDirs({ ...scan, rootProgram: true }, base).dirs.map((one) => one.detail)).toEqual(['program', 'program'])
    // 받은 자료가 든 폴더는 빠집니다. 저장소 밖의 폴더는 늘 '아마'입니다.
    expect(judgeRepoDirs(scan, { ...base, received: (one) => one.rel === 'dist' }).dirs.map((one) => one.rule)).toEqual(['parts-dir'])
    expect(judgeRepoDirs(scan, { ...base, isRepo: false })).toMatchObject({ recent: false, dirs: [{ rule: 'parts-dir-unsure', detail: 'no-repo' }, { rule: 'build-dir-unsure', detail: 'no-repo' }] })
  })
})
