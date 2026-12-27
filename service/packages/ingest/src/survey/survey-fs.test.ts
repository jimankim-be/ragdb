/**
 * 살펴보기의 디스크 쪽 — 알려진 곳 찾기, 폴더 탐색, 걷기, 겹침 확인. 임시 폴더에 만든 가상의 '이 PC'(testkit 의 createSurveySandbox)로 시험합니다.
 * 이 PC의 실제 다운로드·바탕 화면·문서는 읽지 않습니다(모든 호출에 임시 폴더를 줍니다).
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileExclusionRules, DEFAULT_EXCLUSION_RULES, toPathKey, toRootKey } from '@ragdb/core'
import { createSurveySandbox, createTempDir, makeJunction, SURVEY_EXPECTED, type SurveySandbox, type TempDir } from '@ragdb/testkit'
import { checkFolderPath, crumbsOf, listDirs, listRoots, parentOf } from './browse.ts'
import { classifyFile, isDocCandidate, type TypeGroup } from './bundles.ts'
import { findDuplicates, type DupCandidate } from './dup.ts'
import { cloudRootKeys, countTop, findKnownPlaces } from './places.ts'
import { walkSurvey, type WalkLine } from './walk.ts'

const NOW = Date.UTC(2026, 11, 25)
const RULES = compileExclusionRules(DEFAULT_EXCLUSION_RULES)

/** 시험용 종류 표(실제 서버는 조회 꾸러미의 표를 줍니다) */
const GROUPS: Record<string, TypeGroup> = {
  docx: 'document', pdf: 'document', md: 'document', txt: 'document', xlsx: 'sheet', pptx: 'slides', eml: 'mail',
  exe: 'installer', msi: 'installer', msix: 'installer', iso: 'installer', jpg: 'image', png: 'image', gif: 'image', mp4: 'video', mp3: 'audio', zip: 'archive',
}
const typeGroupOf = (_key: string, extension: string): TypeGroup => GROUPS[extension] ?? 'other'

let temp: TempDir
let home: TempDir
let box: SurveySandbox

beforeAll(() => {
  temp = createTempDir('ragdb-survey-fs-')
  home = createTempDir('ragdb-survey-home-')
  box = createSurveySandbox(temp.path, { nowMs: NOW })
})

afterAll(() => {
  temp.cleanup()
  home.cleanup()
})

/** 폴더 아래 모든 파일의 크기와 고친 시각(원본이 그대로인지 보는 데 씁니다) */
function snapshot(dir: string, rel = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dirent of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, dirent.name)
    const key = rel === '' ? dirent.name : `${rel}/${dirent.name}`
    if (dirent.isSymbolicLink()) out[key] = 'link'
    else if (dirent.isDirectory()) Object.assign(out, snapshot(path, key))
    else {
      const info = statSync(path)
      out[key] = `${info.size}:${Math.trunc(info.mtimeMs)}`
    }
  }
  return out
}

async function survey(rootAbs: string, cloud = false): Promise<{ lines: WalkLine[]; bundles: Record<string, string[]>; why: Record<string, string>; topFiles: number; rootIsRepo: boolean }> {
  const walked = await walkSurvey({ rootAbs, rules: RULES, dataRoot: home.path, typeGroupOf })
  const candidates: DupCandidate[] = walked.lines.filter((line) => line.kind === 'file' && line.fixed === null && line.sizeBytes !== null && isDocCandidate(line)).map((line) => ({ relPath: line.relPath, pathKey: line.pathKey, name: line.name, extension: line.extension, sizeBytes: line.sizeBytes as number, mtimeMs: line.mtimeMs }))
  const dups = await findDuplicates({ rootAbs, candidates, cloud })
  const bundles: Record<string, string[]> = {}
  const why: Record<string, string> = {}
  for (const line of walked.lines) {
    const placed = line.fixed ?? classifyFile(line, { nowMs: NOW, dup: dups.get(line.relPath) ?? null })
    ;(bundles[placed.bundle] ??= []).push(line.relPath)
    why[line.relPath] = placed.why
  }
  return { lines: walked.lines, bundles, why, topFiles: walked.topFiles, rootIsRepo: walked.rootIsRepo }
}

describe('알려진 곳 찾기', () => {
  it('울타리 안에서 다운로드 · 바탕 화면 · OneDrive 로 옮겨진 바탕 화면을 찾고, 없는 곳(문서)은 내지 않습니다', async () => {
    const places = await findKnownPlaces({ env: { USERPROFILE: 'Q:/does-not-exist' }, homeDir: null, sandbox: box.root })
    expect(places.map((place) => [place.key, place.kind, place.label, place.cloud])).toEqual([
      ['downloads', 'downloads', '다운로드', null],
      ['desktop', 'desktop', '바탕 화면', null],
      ['desktop-onedrive', 'desktop', '바탕 화면', 'onedrive'],
    ])
    expect(places.every((place) => toRootKey(place.path).startsWith(toRootKey(box.root)))).toBe(true)
    expect(cloudRootKeys({ env: {}, homeDir: null, sandbox: box.root })).toEqual([toRootKey(join(box.root, 'OneDrive'))])
  })

  it('울타리가 없으면 USERPROFILE 과 OneDrive 환경 변수의 자리만 봅니다(한국어 폴더 이름 포함)', async () => {
    const profile = join(temp.path, 'fake-profile')
    mkdirSync(join(profile, 'Downloads'), { recursive: true })
    mkdirSync(join(profile, '문서'), { recursive: true })
    mkdirSync(join(profile, 'OneDrive - 도서관', '바탕 화면'), { recursive: true })
    const places = await findKnownPlaces({ env: { USERPROFILE: profile, OneDriveCommercial: join(profile, 'OneDrive - 도서관') }, homeDir: null })
    expect(places.map((place) => [place.key, place.cloud, place.path])).toEqual([
      ['downloads', null, join(profile, 'Downloads')],
      ['documents', null, join(profile, '문서')],
      ['desktop-onedrive', 'onedrive', join(profile, 'OneDrive - 도서관', '바탕 화면')],
    ])
  })

  it('맨 위 층의 개수만 셉니다', async () => {
    expect(await countTop(box.oneDriveDesktop)).toEqual({ folders: 1, files: 4 })
    expect(await countTop(join(box.root, '없는 폴더'))).toBeNull()
  })
})

describe('폴더 탐색', () => {
  const guard = () => ({ dataRoot: home.path, sandbox: box.root })

  it('폴더 이름만 내줍니다 — 파일 이름·개수·내용은 없습니다', async () => {
    const listed = await listDirs(box.downloads, { ...guard(), addedKeys: new Set(), cloudKeys: [] })
    expect(listed.dirs.map((dir) => [dir.name, dir.marks, dir.enterable])).toEqual([
      ['kiosk-poc', ['repo'], true],
      ['library-loans-old', ['repo'], true],
      ['node_modules', [], true],
      ['대출 통계', [], true],
    ])
    expect(listed.truncated).toBe(false)
    const text = JSON.stringify(listed)
    for (const fileName of ['이용 안내.pdf', '급여명세서', '.env', 'viewer-setup.exe', 'EXAMPLE']) expect(text).not.toContain(fileName)
    expect(Object.keys(listed.dirs[0] ?? {}).sort()).toEqual(['enterable', 'marks', 'name', 'path'])
  })

  it('이미 넣은 곳 · OneDrive 아래 · 링크를 표시하고, 링크는 들어갈 수 없습니다', async () => {
    const listed = await listDirs(join(box.root, '자료'), { ...guard(), addedKeys: new Set([toRootKey(box.tidyDocs)]), cloudKeys: [] })
    const byName = Object.fromEntries(listed.dirs.map((dir) => [dir.name, dir]))
    expect(byName['library-kiosk']).toMatchObject({ marks: ['repo'], enterable: true })
    expect(byName['도서관 운영문서']).toMatchObject({ marks: ['added'], enterable: true })
    if (box.junction !== null) expect(byName['옛 자료 바로가기']).toMatchObject({ marks: ['link'], enterable: false })
    const cloud = await listDirs(box.oneDriveDesktop, { ...guard(), addedKeys: new Set(), cloudKeys: cloudRootKeys({ env: {}, homeDir: null, sandbox: box.root }) })
    expect(cloud.dirs).toEqual([{ name: '행사 자료', path: join(box.oneDriveDesktop, '행사 자료'), marks: ['cloud'], enterable: true }])
  })

  it('많으면 한도에서 자르고 알립니다', async () => {
    const many = join(temp.path, 'many')
    for (let at = 0; at < 6; at += 1) mkdirSync(join(many, `폴더-${at}`), { recursive: true })
    const listed = await listDirs(many, { ...guard(), addedKeys: new Set(), cloudKeys: [], limit: 4 })
    expect([listed.dirs.length, listed.truncated]).toEqual([4, true])
  })

  it('경로 검사: 상대 경로 · `..` 조각 · 링크 · 데이터 폴더 · 울타리 밖 · 파일 · 없는 폴더를 거절합니다', async () => {
    expect(await checkFolderPath(box.downloads, guard())).toEqual({ ok: true, abs: box.downloads })
    expect(await checkFolderPath('Downloads', guard())).toMatchObject({ ok: false, status: 'invalid_input' })
    expect(await checkFolderPath(`${box.downloads}/../Desktop`, guard())).toMatchObject({ ok: false, status: 'invalid_input', message: expect.stringContaining("'..'") })
    expect(await checkFolderPath(join(box.downloads, '.', '대출 통계') + '/./', guard())).toMatchObject({ ok: false })
    expect(await checkFolderPath(join(box.downloads, '이용 안내.pdf'), guard())).toMatchObject({ ok: false, message: '폴더만 살펴봅니다' })
    expect(await checkFolderPath(join(box.downloads, '없는 폴더'), guard())).toMatchObject({ ok: false, status: 'not_found' })
    // 데이터 폴더 자신과 그 안
    expect(await checkFolderPath(home.path, { dataRoot: home.path, sandbox: null })).toMatchObject({ ok: false, message: expect.stringContaining('데이터 폴더') })
    expect(await checkFolderPath(join(home.path, 'blobs'), { dataRoot: home.path, sandbox: null })).toMatchObject({ ok: false, message: expect.stringContaining('데이터 폴더') })
    // 울타리 밖
    expect(await checkFolderPath(home.path, { dataRoot: join(home.path, 'x'), sandbox: box.root })).toMatchObject({ ok: false, message: expect.stringContaining('울타리') })
    // 링크·정션: 요청한 경로의 어느 조각이든 링크면 거절
    if (box.junction !== null) {
      expect(await checkFolderPath(box.junction, guard())).toMatchObject({ ok: false, message: expect.stringContaining('링크') })
      expect(await checkFolderPath(join(box.junction, '대출 통계'), guard())).toMatchObject({ ok: false, message: expect.stringContaining('링크') })
    }
  })

  it('데이터 폴더는 목록에서도 빠집니다', async () => {
    const parent = createTempDir('ragdb-survey-parent-')
    try {
      mkdirSync(join(parent.path, 'ragdb-home', 'blobs'), { recursive: true })
      mkdirSync(join(parent.path, '자료'), { recursive: true })
      const listed = await listDirs(parent.path, { dataRoot: join(parent.path, 'ragdb-home'), sandbox: null, addedKeys: new Set(), cloudKeys: [] })
      expect(listed.dirs.map((dir) => dir.name)).toEqual(['자료'])
    } finally {
      parent.cleanup()
    }
  })

  it('위치 마디와 위 폴더, 뿌리 목록', async () => {
    const crumbs = crumbsOf(box.downloads)
    expect(crumbs[0]).toEqual({ label: '이 PC', path: null })
    expect(crumbs.at(-1)).toEqual({ label: 'Downloads', path: box.downloads })
    expect(parentOf(box.downloads, box.root)).toBe(box.root)
    expect(parentOf(box.root, box.root)).toBeNull()
    // 울타리가 있으면 뿌리는 그 폴더 하나뿐입니다(이 PC의 드라이브를 살피지 않습니다).
    expect((await listRoots({ sandbox: box.root })).map((root) => root.path)).toEqual([box.root])
    // 울타리가 없을 때: 네트워크로 풀리는 드라이브와 없는 드라이브는 빠집니다(실제 드라이브 대신 대역으로 봅니다).
    const roots = await listRoots({
      sandbox: null,
      platform: 'win32',
      probe: {
        timeoutMs: 50,
        realpath: async (path) => {
          if (path === 'C:\\') return 'C:\\'
          if (path === 'D:\\') return 'D:\\'
          if (path === 'Z:\\') return '\\\\files.example\\share\\'
          if (path === 'Y:\\') return new Promise<string>(() => undefined)
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        },
      },
    })
    expect(roots.map((root) => root.name)).toEqual(['C:', 'D:'])
  })
})

describe('걷기와 무더기', () => {
  it('섞인 다운로드 폴더: 31줄 = 받을 만한 것 9 + 두는 것 22, 원본은 그대로입니다', async () => {
    const before = snapshot(box.downloads)
    const result = await survey(box.downloads)
    expect(Object.fromEntries(Object.entries(result.bundles).map(([key, paths]) => [key, paths.length]))).toEqual(SURVEY_EXPECTED.bundles)
    expect(result.lines).toHaveLength(SURVEY_EXPECTED.total)
    expect(result.bundles['docs-recent']?.length ?? 0).toBe(6)
    expect(result.bundles.repos).toEqual(['kiosk-poc', 'library-loans-old'])
    expect(result.bundles.chunks).toEqual(['node_modules'])
    expect(result.bundles.system?.sort()).toEqual(['.env', '보고서.pdf.crdownload'])
    expect(result.bundles.duplicates?.sort()).toEqual(['대출 규정 개정안 - 복사본.docx', '이용 안내 (1).pdf'])
    expect(result.why['이용 안내 (1).pdf']).toBe('copy-name')
    expect(result.bundles.personal?.sort()).toEqual(['급여명세서_11월_EXAMPLE.pdf', '주민등록등본_EXAMPLE.pdf'])
    expect(result.bundles['docs-old']?.sort()).toEqual(['2023 장서 점검.xlsx', '2025 상반기 보고.pdf', '옛 규정.docx'])
    expect(result.topFiles).toBe(25)
    // 저장소와 덩어리 안으로는 내려가지 않았습니다.
    expect(result.lines.some((line) => line.relPath.startsWith('node_modules/') || line.relPath.startsWith('kiosk-poc/') || line.relPath.includes('.git'))).toBe(false)
    // 살펴본 뒤에도 원본의 크기와 고친 시각이 그대로입니다.
    expect(snapshot(box.downloads)).toEqual(before)
  })

  it('뿌리가 저장소면 걷지 않고 저장소 한 줄', async () => {
    const result = await survey(box.repoRoot)
    expect(result.rootIsRepo).toBe(true)
    expect(result.lines.map((line) => [line.relPath, line.kind, line.fixed?.bundle])).toEqual([['', 'repo', 'repos']])
  })

  it('정션은 따라가지 않고 한 줄(system, 까닭 link)로 적습니다', async () => {
    if (box.junction === null) return
    const result = await survey(join(box.root, '자료'))
    expect(result.why['옛 자료 바로가기']).toBe('link')
    expect(result.bundles.system).toEqual(['옛 자료 바로가기'])
    // 정션 너머(Downloads)의 파일은 한 줄도 나오지 않습니다.
    expect(result.lines.some((line) => line.relPath.startsWith('옛 자료 바로가기/'))).toBe(false)
    expect(result.bundles.repos).toEqual(['library-kiosk'])
    expect(result.bundles['docs-recent']?.length).toBe(4)
  })

  it('데이터 폴더와 살펴보기 전용 이름의 폴더는 덩어리로 세고, 줄 한도에서 멈추고, 멈추라고 하면 멈춥니다', async () => {
    const dir = createTempDir('ragdb-survey-walk-')
    try {
      const dataRoot = join(dir.path, 'ragdb-home')
      for (const sub of ['ragdb-home/blobs', '.cache/x', 'AppData/Local', 'dist', '문서']) mkdirSync(join(dir.path, ...sub.split('/')), { recursive: true })
      writeFileSync(join(dataRoot, 'workspace.db'), 'x')
      writeFileSync(join(dir.path, 'dist', 'bundle.js'), 'x')
      for (let at = 0; at < 30; at += 1) writeFileSync(join(dir.path, '문서', `메모-${String(at).padStart(2, '0')}.txt`), `메모 ${at}`)
      const walked = await walkSurvey({ rootAbs: dir.path, rules: RULES, dataRoot, typeGroupOf })
      const chunks = walked.lines.filter((line) => line.kind === 'chunk').map((line) => [line.relPath, line.fixed?.why])
      expect(chunks).toEqual([
        ['.cache', 'pruned-dir'],
        ['appdata', 'pruned-dir'],
        ['dist', 'rule:build-dir'],
        ['ragdb-home', 'pruned-dir'],
      ].map(([rel, why]) => [walked.lines.find((line) => line.pathKey === toPathKey(rel as string))?.relPath, why]))
      expect(walked.lines.filter((line) => line.kind === 'file')).toHaveLength(30)

      const limited = await walkSurvey({ rootAbs: dir.path, rules: RULES, dataRoot, typeGroupOf, lineLimit: 10 })
      expect([limited.lines.length, limited.truncated]).toEqual([10, true])

      let seen = 0
      const stopped = await walkSurvey({ rootAbs: join(dir.path, '문서'), rules: RULES, dataRoot, typeGroupOf, isCanceled: () => true, onProgress: () => (seen += 1) })
      expect(stopped.canceled).toBe(false) // 100줄이 안 되면 멈춤을 살필 틈이 없습니다
      for (let at = 0; at < 200; at += 1) writeFileSync(join(dir.path, '문서', `추가-${at}.txt`), 'x')
      const canceled = await walkSurvey({ rootAbs: join(dir.path, '문서'), rules: RULES, dataRoot, typeGroupOf, isCanceled: () => true, onProgress: () => (seen += 1) })
      expect(canceled.canceled).toBe(true)
      expect(seen).toBeGreaterThan(0)
    } finally {
      dir.cleanup()
    }
  })

  it('큰 폴더(파일 2만 개와 덩어리)를 견딥니다', async () => {
    const dir = createTempDir('ragdb-survey-big-')
    try {
      for (let folder = 0; folder < 40; folder += 1) {
        const sub = join(dir.path, `분기-${folder}`)
        mkdirSync(sub, { recursive: true })
        for (let at = 0; at < 500; at += 1) writeFileSync(join(sub, `대출 기록 ${at}.txt`), '')
      }
      mkdirSync(join(dir.path, 'node_modules', 'a', 'b'), { recursive: true })
      const started = performance.now()
      const walked = await walkSurvey({ rootAbs: dir.path, rules: RULES, dataRoot: null, typeGroupOf })
      const seconds = (performance.now() - started) / 1000
      expect(walked.lines).toHaveLength(20_001)
      expect(walked.lines.filter((line) => line.kind === 'chunk').map((line) => line.relPath)).toEqual(['node_modules'])
      expect(walked.folders).toBe(41)
      expect(seconds).toBeLessThan(60)
    } finally {
      dir.cleanup()
    }
  }, 120_000)
})

describe('겹침 확인', () => {
  it('크기가 같은 후보만 읽고, 동기화 폴더에서는 읽지 않아 겹침으로 치지 않습니다', async () => {
    const result = await survey(box.downloads, true)
    expect(result.bundles.duplicates).toBeUndefined()
    expect(result.bundles['docs-recent']?.length).toBe(8)
  })

  it('이름이 달라도 크기·확장자·내용이 같으면 경로순 둘째부터 겹침, 크기만 같고 내용이 다르면 아닙니다', async () => {
    const dir = createTempDir('ragdb-survey-dup-')
    try {
      writeFileSync(join(dir.path, '가 안내.txt'), '같은 내용입니다')
      writeFileSync(join(dir.path, '나 안내.txt'), '같은 내용입니다')
      writeFileSync(join(dir.path, '다 안내.txt'), '다른 내용입니다')
      writeFileSync(join(dir.path, '라 안내 (1).txt'), '같은 내용입니다')
      const result = await survey(dir.path)
      expect(result.bundles.duplicates?.sort()).toEqual(['나 안내.txt', '라 안내 (1).txt'])
      expect([result.why['나 안내.txt'], result.why['라 안내 (1).txt']]).toEqual(['same-content', 'same-content'])

      // 장부의 것과 견주기: 이 곳에서 이미 받았고 그대로인 것은 읽지 않고, 이름·크기가 같은 자료는 해시가 같을 때만 겹침
      const { createHash } = await import('node:crypto')
      const sameHash = createHash('sha256').update('다른 내용입니다').digest('hex')
      const walked = await walkSurvey({ rootAbs: dir.path, rules: RULES, dataRoot: null, typeGroupOf })
      const candidates = walked.lines.map((line) => ({ relPath: line.relPath, pathKey: line.pathKey, name: line.name, extension: line.extension, sizeBytes: line.sizeBytes as number, mtimeMs: line.mtimeMs }))
      const dups = await findDuplicates({
        rootAbs: dir.path,
        candidates,
        cloud: false,
        ledger: {
          receivedSame: async () => new Set([toPathKey('가 안내.txt')]),
          sameNameAndSize: async (rest) => new Map(rest.filter((candidate) => candidate.name === '다 안내.txt').map((candidate) => [`다 안내.txt\n${candidate.sizeBytes}`, [sameHash]])),
        },
      })
      expect(Object.fromEntries([...dups].map(([key, finding]) => [key, finding.why]))).toEqual({
        [toPathKey('가 안내.txt')]: 'already-received',
        [toPathKey('다 안내.txt')]: 'already-have',
        [toPathKey('라 안내 (1).txt')]: 'same-content',
      })
    } finally {
      dir.cleanup()
    }
  })

  it('한도를 넘는 파일과 정션 아래의 파일은 읽지 않습니다', async () => {
    const dir = createTempDir('ragdb-survey-dup2-')
    try {
      mkdirSync(join(dir.path, '진짜'), { recursive: true })
      writeFileSync(join(dir.path, '진짜', '안내.txt'), '같은 내용입니다')
      writeFileSync(join(dir.path, '진짜', '안내 (1).txt'), '같은 내용입니다')
      const candidates = (await walkSurvey({ rootAbs: dir.path, rules: RULES, dataRoot: null, typeGroupOf })).lines.map((line) => ({ relPath: line.relPath, pathKey: line.pathKey, name: line.name, extension: line.extension, sizeBytes: line.sizeBytes as number, mtimeMs: line.mtimeMs }))
      expect((await findDuplicates({ rootAbs: dir.path, candidates, cloud: false })).size).toBe(1)
      expect((await findDuplicates({ rootAbs: dir.path, candidates, cloud: false, hashLimitBytes: 4 })).size).toBe(0)
      let linked = true
      try {
        makeJunction(join(dir.path, '진짜'), join(dir.path, '정션'))
      } catch {
        linked = false
      }
      if (linked) {
        const viaLink = candidates.map((candidate) => ({ ...candidate, relPath: candidate.relPath.replace('진짜/', '정션/'), pathKey: candidate.pathKey.replace('진짜/', '정션/') }))
        expect((await findDuplicates({ rootAbs: dir.path, candidates: viaLink, cloud: false })).size).toBe(0)
      }
    } finally {
      dir.cleanup()
    }
  })
})

describe('놓치기 쉬운 경우', () => {
  it('자격 증명 파일은 이름 규칙(비밀 값 파일)에 걸려 고를 수 없는 무더기로 갑니다 — 예전에 심은 규칙에도 듣습니다', async () => {
    const dir = createTempDir('ragdb-survey-cred-')
    try {
      const names = ['.git-credentials', '.netrc', '도서관 서버 EXAMPLE.ppk', '금고 EXAMPLE.kdbx', 'release EXAMPLE.jks', 'wallet.dat', 'credentials', 'credentials.csv']
      for (const name of names) writeFileSync(join(dir.path, name), 'EXAMPLE-not-a-real-secret')
      writeFileSync(join(dir.path, '안내.txt'), '도서관 이용 안내')
      // 자격 증명 이름이 들어가기 전에 심은 규칙 모양
      const oldSpecs = DEFAULT_EXCLUSION_RULES.map((spec) => (spec.key === 'default:secret-file' ? { ...spec, patterns: ['.env', '.env.*', '*.pem', '*.key'] } : spec))
      const walked = await walkSurvey({ rootAbs: dir.path, rules: compileExclusionRules(oldSpecs), dataRoot: null, typeGroupOf })
      const placed = Object.fromEntries(walked.lines.map((line) => [line.name, (line.fixed ?? classifyFile(line, { nowMs: NOW })).bundle]))
      for (const name of names) expect([name, placed[name]]).toEqual([name, 'system'])
      expect(placed['안내.txt']).toBe('docs-recent')
    } finally {
      dir.cleanup()
    }
  })

  it('유니코드 정규화만 다른 두 이름(경로 열쇠가 같음)은 내용을 따로 읽어 견줍니다', async () => {
    const dir = createTempDir('ragdb-survey-nfd-')
    try {
      const nfc = '보고서.txt'.normalize('NFC')
      const nfd = '보고서.txt'.normalize('NFD')
      writeFileSync(join(dir.path, nfc), '첫째 내용 AAAA')
      writeFileSync(join(dir.path, nfd), '둘째 내용 BBBB')
      const names = readdirSync(dir.path)
      // 두 이름을 한 폴더에 둘 수 없는 파일 시스템이면 볼 것이 없습니다.
      if (names.length < 2) return
      const walked = await walkSurvey({ rootAbs: dir.path, rules: RULES, dataRoot: null, typeGroupOf })
      expect(new Set(walked.lines.map((line) => line.pathKey)).size).toBe(1)
      const candidates = walked.lines.map((line) => ({ relPath: line.relPath, pathKey: line.pathKey, name: line.name, extension: line.extension, sizeBytes: line.sizeBytes as number, mtimeMs: line.mtimeMs }))
      // 크기는 같지만 내용이 다릅니다 → 겹침이 아닙니다(첫 파일의 해시를 둘째에 쓰면 '내용이 같음'이 됩니다).
      expect((await findDuplicates({ rootAbs: dir.path, candidates, cloud: false })).size).toBe(0)
      writeFileSync(join(dir.path, nfd), '첫째 내용 AAAA')
      const same = await findDuplicates({ rootAbs: dir.path, candidates, cloud: false })
      // 내용이 정말 같으면 하나만 겹침이고 하나는 남습니다.
      expect(same.size).toBe(1)
    } finally {
      dir.cleanup()
    }
  })

  it('견주는 동안 진행을 알리고, 읽는 도중에도 멈춥니다', async () => {
    const dir = createTempDir('ragdb-survey-hash-')
    try {
      for (const name of ['가.txt', '나.txt', '다.txt']) writeFileSync(join(dir.path, name), '같은 내용입니다')
      const walked = await walkSurvey({ rootAbs: dir.path, rules: RULES, dataRoot: null, typeGroupOf })
      const candidates = walked.lines.map((line) => ({ relPath: line.relPath, pathKey: line.pathKey, name: line.name, extension: line.extension, sizeBytes: line.sizeBytes as number, mtimeMs: line.mtimeMs }))
      const seen: number[] = []
      expect((await findDuplicates({ rootAbs: dir.path, candidates, cloud: false, onHashed: (done) => seen.push(done) })).size).toBe(2)
      expect(seen).toEqual([1, 2, 3])
      // 첫 조각을 읽는 순간 멈추라고 하면 해시가 나오지 않아 겹침으로 치지 않습니다.
      let asked = 0
      const stopped = await findDuplicates({ rootAbs: dir.path, candidates, cloud: false, isCanceled: () => (asked += 1) > 1 })
      expect(stopped.size).toBe(0)
    } finally {
      dir.cleanup()
    }
  })

  it('데이터 폴더를 다른 모양의 경로로 줘도 살펴보지 않습니다(뿌리 자신과 그 안)', async () => {
    const data = createTempDir('ragdb-survey-data-')
    try {
      mkdirSync(join(data.path, 'blobs'), { recursive: true })
      writeFileSync(join(data.path, 'access-key'), 'EXAMPLE-not-a-real-key')
      const guard = { dataRoot: data.path, sandbox: null }
      // 대소문자만 바꾼 경로, 그 안의 폴더
      for (const path of [data.path, data.path.toUpperCase(), join(data.path, 'blobs')]) {
        const checked = await checkFolderPath(path, guard)
        expect([path, checked.ok, checked.ok ? '' : checked.message]).toEqual([path, false, '이 프로그램의 데이터 폴더는 살펴보지 않습니다'])
      }
      // 걷기도 뿌리를 스스로 확인합니다(경로 검사를 지나쳐 온 경우).
      await expect(walkSurvey({ rootAbs: data.path, rules: RULES, dataRoot: data.path, typeGroupOf })).rejects.toThrow('데이터 폴더')
      await expect(walkSurvey({ rootAbs: join(data.path, 'blobs'), rules: RULES, dataRoot: data.path, typeGroupOf })).rejects.toThrow('데이터 폴더')
      if (process.platform === 'win32') {
        // Windows 의 짧은 이름(8.3)이 만들어지는 디스크라면 그 이름으로도 막힙니다. 짧은 이름이 없으면 볼 것이 없습니다.
        const { spawnSync } = await import('node:child_process')
        const asked = spawnSync('cmd', ['/d', '/s', '/c', `for %I in ("${data.path}") do @echo %~sI`], { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true, shell: false })
        const short = asked.status === 0 ? asked.stdout.trim() : ''
        if (short !== '' && existsSync(short) && toRootKey(short) !== toRootKey(data.path)) {
          const viaShort = await checkFolderPath(short, guard)
          expect([viaShort.ok, viaShort.ok ? '' : viaShort.message]).toEqual([false, '이 프로그램의 데이터 폴더는 살펴보지 않습니다'])
          await expect(walkSurvey({ rootAbs: short, rules: RULES, dataRoot: data.path, typeGroupOf })).rejects.toThrow('데이터 폴더')
        }
      }
    } finally {
      data.cleanup()
    }
  })
})
