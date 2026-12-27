import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import http from 'node:http'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import ignore from 'ignore'
import mammoth from 'mammoth'
import { extractText, getDocumentProxy } from 'unpdf'
import { afterEach, describe, expect, it } from 'vitest'
import { compileExclusionRules, DEFAULT_EXCLUSION_RULES, findSecretsInBytes, matchPathExclusion, toPathKey } from '@ragdb/core'
import {
  blockNetwork,
  buildExpected,
  buildPdf,
  createGitRepoFixture,
  createParentFolderFixture,
  createTempDir,
  expectedJson,
  expectedMode,
  FIXTURE_MTIME_MS,
  FIXTURE_PDF_PASSWORD,
  FIXTURES_ROOT,
  fixturePath,
  fixtureSpec,
  fixtureSpecs,
  GIT_DELETED_TRACKED_PATH,
  hashTree,
  hasGit,
  loadExpected,
  makeJunction,
  writeBulkTree,
  writeFixtureTree,
  type GitRepoFixture,
  type TempDir,
} from './index.ts'

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})
function tempDir(): TempDir {
  const dir = createTempDir()
  cleanups.push(dir.cleanup)
  return dir
}
function gitRepo(options: Parameters<typeof createGitRepoFixture>[0] = {}): GitRepoFixture {
  const repo = createGitRepoFixture(options)
  cleanups.push(repo.cleanup)
  return repo
}
function fileOf(fixture: 'library-loans' | 'library-docs', path: string): Uint8Array {
  const found = fixtureSpec(fixture).files.find((file) => file.path === path)
  if (found === undefined) throw new Error(`정의에 없는 파일: ${path}`)
  return found.data
}
async function pdfText(data: Uint8Array, password?: string): Promise<{ pages: number; text: string[] }> {
  const doc = await getDocumentProxy(new Uint8Array(data), password === undefined ? {} : { password })
  const { totalPages, text } = await extractText(doc, { mergePages: false })
  return { pages: totalPages, text }
}

describe('시험 자료 정의', () => {
  it('두 번 만들어도 같은 바이트입니다', () => {
    const a = tempDir()
    const b = tempDir()
    for (const spec of fixtureSpecs()) {
      writeFixtureTree(spec, join(a.path, spec.name))
      writeFixtureTree(spec, join(b.path, spec.name))
    }
    expect(hashTree(a.path)).toEqual(hashTree(b.path))
    expect(expectedJson()).toBe(expectedJson())
  })

  it('디스크의 시험 자료와 expected.json 이 정의와 같습니다', () => {
    for (const spec of fixtureSpecs()) {
      const temp = tempDir()
      const wanted = writeFixtureTree(spec, join(temp.path, spec.name))
      expect(hashTree(fixturePath(spec.name))).toEqual(wanted)
    }
    expect(readFileSync(join(FIXTURES_ROOT, 'expected.json'), 'utf8')).toBe(expectedJson())
    expect(loadExpected()).toEqual(JSON.parse(JSON.stringify(buildExpected())))
  })

  it('고친 시각이 고정 값이고, 이름이 NFD 인 파일과 260자를 넘는 경로가 디스크에 그대로 있습니다', () => {
    const docs = fixturePath('library-docs')
    const names = readdirSync(join(docs, '회의록'))
    expect(names).toHaveLength(1)
    expect(names[0]).not.toBe((names[0] as string).normalize('NFC'))
    expect(statSync(join(docs, '회의록', names[0] as string)).mtimeMs).toBe(FIXTURE_MTIME_MS)
    const long = loadExpected().fixtures['library-docs'].files.filter((file) => file.pathLength > 260)
    expect(long).toHaveLength(1)
    expect(readFileSync(join(docs, ...(long[0] as { path: string }).path.split('/')), 'utf8')).toContain('연체료 계산 예시')
  })

  it('영수증 등식이 맞고, 칸별·사유별 건수가 줄 목록과 맞습니다', () => {
    const expected = loadExpected()
    for (const fixture of Object.values(expected.fixtures)) {
      for (const mode of Object.values(fixture.modes)) {
        const { counts } = mode
        expect(counts.scanned).toBe(counts.received + counts.alreadyHad + counts.excluded + counts.notReceived)
        expect(counts.scanned).toBe(mode.entries.length)
        expect(Object.values(mode.excludedByReason).reduce((sum, n) => sum + n, 0)).toBe(counts.excluded)
        expect(mode.items).toBe(counts.received)
        expect(mode.blobs).toBe(mode.items - mode.duplicates.reduce((sum, group) => sum + group.length - 1, 0))
        expect(mode.duplicateGroups).toBe(1)
        expect(mode.reingest.alreadyHad).toBe(counts.received)
        expect(new Set(mode.entries.map((entry) => entry.pathKey)).size).toBe(mode.entries.length)
        for (const entry of mode.entries) expect(entry.pathKey).toBe(toPathKey(entry.path))
      }
    }
  })

  it('손으로 적은 기대값(폴더 걷기)이 core 의 기본 제외 규칙 + .gitignore + 0바이트 순서와 맞습니다', () => {
    const rules = compileExclusionRules(DEFAULT_EXCLUSION_RULES)
    for (const spec of fixtureSpecs()) {
      const gitignoreFile = spec.files.find((file) => file.path === '.gitignore')
      const ig = ignore().add(gitignoreFile === undefined ? '' : Buffer.from(gitignoreFile.data).toString('utf8'))
      const dirLines = new Map<string, string>()
      const fileLines = new Map<string, string>()
      for (const file of spec.files) {
        const byName = matchPathExclusion(rules, { relPath: file.path })
        if (byName !== null && byName.matchedPath !== file.path) {
          dirLines.set(byName.matchedPath, byName.rule.reason)
          continue
        }
        if (byName !== null) {
          fileLines.set(file.path, `excluded:${byName.rule.reason}`)
          continue
        }
        // .gitignore: 걸린 폴더는 폴더 줄 하나로 적습니다.
        const parts = file.path.split('/')
        let ignoredDir: string | null = null
        for (let depth = 1; depth < parts.length && ignoredDir === null; depth += 1) {
          const dir = parts.slice(0, depth).join('/')
          if (ig.ignores(`${dir}/`)) ignoredDir = dir
        }
        if (ignoredDir !== null) dirLines.set(ignoredDir, 'gitignore')
        else if (ig.ignores(file.path)) fileLines.set(file.path, 'excluded:gitignore')
        else if (file.data.length === 0) fileLines.set(file.path, 'excluded:empty-file')
        else fileLines.set(file.path, 'received')
      }
      const computed = [...fileLines].map(([path, value]) => `${path} → ${value}`).concat([...dirLines].map(([path, reason]) => `${path}/ → excluded:${reason}`)).sort()
      const written = expectedMode(spec.name, 'walk').entries.map((entry) => `${entry.path}${entry.isDir ? '/' : ''} → ${entry.outcome === 'received' ? 'received' : `${entry.outcome}:${entry.reason}`}`).sort()
      expect(written).toEqual(computed)
    }
  })

  it("'비밀 의심' 표시가 core 의 비밀 값 규칙과 맞습니다", () => {
    for (const spec of fixtureSpecs()) {
      for (const file of spec.files) {
        const found = findSecretsInBytes(file.data).length > 0
        const received = file.expect.walk.outcome === 'received' || file.expect.git?.outcome === 'received'
        if (received) expect([file.path, found]).toEqual([file.path, file.secretSuspect])
      }
    }
  })
})

describe('이진 문서 만들기', () => {
  it('DOCX 를 mammoth 가 읽고, 손상본은 열리지 않습니다', async () => {
    const html = await mammoth.convertToHtml({ buffer: Buffer.from(fileOf('library-docs', '규정/연체료 규정.docx')) })
    expect(html.value).toContain('<h1>연체료 규정</h1>')
    expect(html.value).toContain('<h2>회원 등급별 대출 권수</h2>')
    expect(html.value).toContain('<td><p>우수</p></td><td><p>10</p></td>')
    await expect(mammoth.extractRawText({ buffer: Buffer.from(fileOf('library-docs', '규정/연체료 규정 (손상).docx')) })).rejects.toThrow()
  })

  it('PDF 에서 영문과 한글을 쪽별로 뽑습니다(바깥 주소 없이)', async () => {
    const net = blockNetwork()
    try {
      const read = await pdfText(fileOf('library-docs', '규정/대출 규정.pdf'))
      expect(read.pages).toBe(2)
      expect(read.text[0]).toContain('Library loan rules')
      expect(read.text[0]).toContain('대출 기간은 14일입니다.')
      expect(read.text[1]).toContain('반납이 늦으면 연체료가 붙습니다.')
    } finally {
      net.restore()
    }
    expect(net.attempts).toEqual([])
  })

  it('암호가 걸린 PDF 는 암호 없이는 열리지 않고, 암호를 주면 글이 나옵니다', async () => {
    const locked = fileOf('library-docs', '규정/대출 내역 (암호).pdf')
    await expect(pdfText(locked)).rejects.toMatchObject({ name: 'PasswordException' })
    const read = await pdfText(locked, FIXTURE_PDF_PASSWORD)
    expect(read.text[0]).toContain('Locked loan report')
  })

  it('미리 정의된 글자 대응표(UniKS-UCS2-H)를 쓰는 PDF 도 만들 수 있습니다', async () => {
    const read = await pdfText(buildPdf({ pages: [['Predefined cmap', '연체료 안내']], koreanEncoding: 'UniKS-UCS2-H' }))
    expect(read.text[0]).toContain('연체료 안내')
  })

  it('HWPX · XLSX · PPTX 는 zip 이고 본문 XML 에 글이 들어 있습니다', () => {
    const hwpx = unzipSync(fileOf('library-docs', '규정/예약 안내.hwpx'))
    expect(Object.keys(hwpx)[0]).toBe('mimetype')
    expect(strFromU8(hwpx.mimetype as Uint8Array)).toBe('application/hwp+zip')
    expect(strFromU8(hwpx['Contents/section0.xml'] as Uint8Array)).toContain('<hp:t>예약한 책이 반납되면 문자로 알립니다.</hp:t>')

    const xlsx = unzipSync(fileOf('library-docs', '통계/2026 대출 통계.xlsx'))
    expect(strFromU8(xlsx['xl/workbook.xml'] as Uint8Array)).toContain('<sheet name="대출 현황" sheetId="1"')
    expect(strFromU8(xlsx['xl/sharedStrings.xml'] as Uint8Array)).toContain('연체료 합계')
    expect(strFromU8(xlsx['xl/worksheets/sheet2.xml'] as Uint8Array)).toContain('<v>12300</v>')

    const pptx = unzipSync(fileOf('library-docs', '발표/도서관 이용 안내.pptx'))
    expect(strFromU8(pptx['ppt/slides/slide1.xml'] as Uint8Array)).toContain('<a:t>예약은 한 사람에 3권까지입니다.</a:t>')
    expect(strFromU8(pptx['ppt/notesSlides/notesSlide1.xml'] as Uint8Array)).toContain('발표자 메모: 연체료 질문이 자주 나옵니다.')
    expect(pptx['ppt/notesSlides/notesSlide2.xml']).toBeUndefined()
  })

  it('CP949 · UTF-16 글은 UTF-8 로는 읽히지 않고 제 인코딩으로 읽힙니다', () => {
    const cp949 = fileOf('library-docs', '메모/공지 cp949.txt')
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(cp949)).toThrow()
    expect(new TextDecoder('euc-kr', { fatal: true }).decode(cp949)).toContain('휴관 공지')
    const utf16 = fileOf('library-docs', '메모/회의 메모 utf16.txt')
    expect([...utf16.subarray(0, 2)]).toEqual([0xff, 0xfe])
    expect(new TextDecoder('utf-16le').decode(utf16)).toContain('예약 알림')
  })
})

describe.skipIf(!hasGit())('git 저장소 시험 자료', () => {
  it('같은 선택이면 HEAD 가 같고, git 목록이 기대값의 줄과 같습니다', () => {
    const a = gitRepo()
    const b = gitRepo()
    expect(a.head).toMatch(/^[0-9a-f]{40}$/)
    expect(b.head).toBe(a.head)
    expect(a.git(['rev-parse', '--abbrev-ref', 'HEAD']).trim()).toBe('main')
    const listed = a.git(['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter((path) => path !== '').sort()
    expect(listed).toEqual(expectedMode('library-loans', 'git').entries.map((entry) => entry.path).sort())
    expect(a.git(['ls-files', '-z']).split('\0').filter((path) => path !== '').sort()).toEqual(a.trackedPaths)
    expect(a.git(['status', '--porcelain', '--untracked-files=no']).trim()).toBe('')
  })

  it('추적 파일을 지운 변형: 목록에는 있고 디스크에는 없습니다', () => {
    const repo = gitRepo({ deleteTracked: true })
    expect(repo.git(['ls-files', '-z']).split('\0')).toContain(GIT_DELETED_TRACKED_PATH)
    expect(existsSync(join(repo.root, ...GIT_DELETED_TRACKED_PATH.split('/')))).toBe(false)
  })

  it('fsmonitor 함정: 보호 없이 돌리면 스크립트가 실행되고, core.fsmonitor=false 를 붙이면 실행되지 않습니다', () => {
    const repo = gitRepo({ fsmonitorTrap: true })
    const marker = repo.trapMarker as string
    expect(existsSync(marker)).toBe(false)
    repo.git(['-c', 'core.fsmonitor=false', 'ls-files', '-co', '--exclude-standard', '-z'])
    repo.git(['-c', 'core.fsmonitor=false', 'status', '--porcelain'])
    expect(existsSync(marker)).toBe(false)
    repo.git(['status', '--porcelain'])
    expect(existsSync(marker)).toBe(true)
    rmSync(marker)
  })

  it('저장소 여러 개가 든 부모 폴더: 뿌리에는 .git 이 없고 안의 저장소마다 있습니다', () => {
    const parent = createParentFolderFixture()
    cleanups.push(parent.cleanup)
    expect(existsSync(join(parent.root, '.git'))).toBe(false)
    for (const repo of parent.repos) expect(existsSync(join(parent.root, repo.relRoot, '.git'))).toBe(true)
    expect(readdirSync(join(parent.root, 'library-docs', '메모')).length).toBeGreaterThan(0)
  })
})

describe('그 밖의 도우미', () => {
  it('정션을 만들 수 있습니다', () => {
    const dir = tempDir()
    writeFixtureTree(fixtureSpec('library-docs'), join(dir.path, 'real'), { only: (path) => path === '메모/반납 안내.md' })
    makeJunction(join(dir.path, 'real'), join(dir.path, 'link'))
    expect(readdirSync(join(dir.path, 'link'))).toEqual(['메모'])
  })

  it('네트워크를 막으면 fetch 와 http 요청이 예외를 내고 시도가 적힙니다', async () => {
    const net = blockNetwork()
    try {
      await expect((async () => fetch('https://library.example/loans'))()).rejects.toThrow('네트워크 요청이 막혀 있습니다')
      expect(() => http.get('http://library.example/loans')).toThrow('네트워크 요청이 막혀 있습니다')
    } finally {
      net.restore()
    }
    expect(net.attempts).toEqual(['fetch https://library.example/loans', 'http.get http://library.example/loans'])
    expect(globalThis.fetch).not.toBe(undefined)
  })

  it('작은 파일 많이 만들기: 씨앗이 같으면 같은 나무가 나옵니다', () => {
    const a = tempDir()
    const b = tempDir()
    const first = writeBulkTree(join(a.path, 'bulk'), { count: 250 })
    writeBulkTree(join(b.path, 'bulk'), { count: 250 })
    expect(first.files).toBe(250)
    expect(first.dirs).toBe(3)
    expect(first.distinctContents).toBeLessThan(250)
    expect(hashTree(join(a.path, 'bulk'))).toEqual(hashTree(join(b.path, 'bulk')))
    expect(hashTree(join(a.path, 'bulk'))).toHaveLength(250)
  })
})
