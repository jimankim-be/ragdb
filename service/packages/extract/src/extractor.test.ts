/**
 * 읽기(Extractor 포트)의 시험.
 * 시험 자료는 service/fixtures 의 가상의 도서관 대출 관리 시스템이고, 데이터 폴더는 시험마다 임시 폴더입니다.
 */
import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { blockNetwork, buildDocx, buildPdf, buildPng, buildXlsx, createTempDir, encodeCp949, fixturePath, loadExpected, openTestStore, zipDeterministic, type ExpectedFile, type FixtureName, type TempDir, type TestStore } from '@ragdb/testkit'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createExtractor, DEFAULT_PROCESSORS, PART, type ExtractorDeps } from './index.ts'
import { bytesOf, countingProcessor, fakeBlobStore, sha256Hex, writeSource, type FakeBlobStore } from './test-harness.ts'

const expected = loadExpected()
const readable = (name: FixtureName): ExpectedFile[] => expected.fixtures[name].files.filter((file) => file.read !== null)
const labelOf = (file: ExpectedFile): string => (file.path.length > 60 ? `…${file.path.slice(-50)}` : file.path)

let t: TestStore
let work: TempDir
let blobStore: FakeBlobStore

beforeEach(async () => {
  t = await openTestStore()
  work = createTempDir('ragdb-extract-src-')
  blobStore = fakeBlobStore()
})

afterEach(async () => {
  await t.cleanup()
  work.cleanup()
})

function makeExtractor(over: Partial<ExtractorDeps> = {}): ReturnType<typeof createExtractor> {
  return createExtractor({ store: t.store, blobStore, home: t.home, clock: t.clock, ids: t.ids, ...over })
}

function inputOf(name: FixtureName, file: ExpectedFile): { sha256: string; fileName: string; sizeBytes: number; absPath: string } {
  return { sha256: file.sha256, fileName: file.path.split('/').pop() as string, sizeBytes: file.sizeBytes, absPath: fixturePath(name, ...file.path.split('/')) }
}

async function derivationRows(sha256: string): Promise<Array<{ id: string; processor: string; processor_version: string; config_hash: string; status: string; failure_reason: string | null; output_path: string | null; method: string | null }>> {
  return t.store.db.selectFrom('derivation').selectAll().where('workspace_id', '=', t.scope.workspaceId).where('kind', '=', 'text').where('input_key', '=', sha256).orderBy('created_at').orderBy('id').execute()
}

const OUTPUT_PATH = /^derived\/([^/]+)\/text\/([0-9a-f]{2})\/([0-9a-f]{64})\.([0-9a-z][0-9a-z._-]*)@([0-9a-z][0-9a-z._-]*)\.([0-9a-f]{8})\.md$/

describe('꾸러미', () => {
  it('구현됨으로 표시돼 있고, 등록된 처리기의 이름·판·형식을 알려 줍니다', () => {
    expect(PART.implemented).toBe(true)
    const infos = makeExtractor().list()
    const formats = infos.flatMap((info) => info.formats)
    for (const format of ['text', 'markdown', 'code', 'docx', 'pdf', 'hwpx', 'xlsx', 'pptx']) expect(formats).toContain(format)
    for (const info of infos) {
      expect(info.name).toMatch(/^[0-9a-z][0-9a-z-]*$/)
      expect(info.version).not.toBe('')
      expect(info.grade).toBe('none')
    }
    // 옛 한글(HWP 5.x)은 직접 구현한 처리기가 읽습니다. kordoc 을 쓰지 않습니다.
    for (const format of ['hwp', 'html', 'shortcut', 'archive']) expect(formats).toContain(format)
  })
})

describe.each(['library-loans', 'library-docs'] as const)('시험 자료 %s 를 읽습니다', (name) => {
  it.each(readable(name).map((file) => [labelOf(file), file] as const))('%s', async (_label, file) => {
    const extractor = makeExtractor()
    const result = await extractor.extractBlob(t.scope, inputOf(name, file))
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    const value = result.value
    const read = file.read as NonNullable<ExpectedFile['read']>
    const rows = await derivationRows(file.sha256)
    expect(rows).toHaveLength(1)
    const row = rows[0] as (typeof rows)[number]
    // derivation 줄에 처리기 이름과 판이 적힙니다.
    expect(row.id).toBe(value.derivationId)
    expect(row.processor).toBe(value.processor)
    expect(row.processor_version).toBe(value.processorVersion)
    expect(row.processor).not.toBe('')
    expect(row.processor_version).not.toBe('')

    if (read.status === 'failed') {
      expect(value.status).toBe('failed')
      expect(value.failure?.reason).toBe(read.reason)
      expect(value.failure?.detail).not.toBe('')
      expect(value.outputPath).toBeNull()
      expect(row.status).toBe('failed')
      expect(row.failure_reason).toBe(read.reason)
      return
    }

    expect(value.status).toBe('done')
    expect(value.failure).toBeNull()
    if (read.format === 'metadata-only') {
      // 글로 읽을 수 없는 형식은 실패가 아니라 '파일 정보만'입니다.
      expect(value.method).toBe('metadata-only')
      expect(value.outputPath).toBeNull()
      expect(value.chars).toBe(0)
      return
    }

    const info = extractor.list().find((candidate) => candidate.name === value.processor)
    expect(info?.formats).toContain(read.format)
    expect(info?.version).toBe(value.processorVersion)

    // .md 가 데이터 폴더의 derived/<workspace_id>/text 아래에 생깁니다.
    const match = OUTPUT_PATH.exec(value.outputPath ?? '')
    expect(match).not.toBeNull()
    expect(match?.[1]).toBe(t.scope.workspaceId)
    expect(match?.[2]).toBe(file.sha256.slice(0, 2))
    expect(match?.[3]).toBe(file.sha256)
    expect(match?.[4]).toBe(value.processor)
    expect(match?.[5]).toBe(value.processorVersion)
    expect(match?.[6]).toBe(value.configHash.slice(0, 8))
    expect(row.output_path).toBe(value.outputPath)
    const text = await readFile(join(t.home.root, ...(value.outputPath as string).split('/')), 'utf8')

    for (const word of file.contains) expect(text, `'${word}' 가 읽어 낸 글에 있어야 합니다`).toContain(word)
    expect(text).not.toContain('\ufffd')
    expect(text).toBe(text.normalize('NFC'))
    expect(value.chars).toBeGreaterThan(0)
    expect(value.quality).toBe('good')
    if (read.pages !== undefined) expect(value.pages).toBe(read.pages)

    const again = await extractor.readText(t.scope, file.sha256)
    expect(again.status === 'ok' && again.value.text).toBe(text)
  })
})

describe('글자 집합', () => {
  it('CP949 파일의 한글이 깨지지 않습니다', async () => {
    const extractor = makeExtractor()
    for (const [name, path] of [
      ['library-loans', 'legacy/공지 cp949.txt'],
      ['library-docs', '메모/공지 cp949.txt'],
    ] as const) {
      const file = expected.fixtures[name].files.find((candidate) => candidate.path === path) as ExpectedFile
      expect(file.read).toMatchObject({ encoding: 'euc-kr' })
      const raw = await readFile(fixturePath(name, ...path.split('/')))
      // 원본은 UTF-8 로는 읽히지 않는 바이트입니다.
      expect(() => new TextDecoder('utf-8', { fatal: true }).decode(raw)).toThrow()
      const result = await extractor.extractBlob(t.scope, inputOf(name, file))
      expect(result.status === 'ok' && result.value.status).toBe('done')
      const text = await extractor.readText(t.scope, file.sha256)
      expect(text.status).toBe('ok')
      if (text.status !== 'ok') continue
      expect(text.value.text).not.toContain('\ufffd')
      for (const word of file.contains) expect(text.value.text).toContain(word)
      // 한글 음절과 아스키·문장 부호 말고 엉뚱한 글자(잘못 풀린 바이트)가 없어야 합니다.
      expect(text.value.text).toMatch(/^[\uac00-\ud7a3\u0020-\u007e\n\u3000-\u303f·]+$/)
    }
  })

  it('CP949 확장 영역의 글자(똠, 뷁)도 그대로 읽습니다', async () => {
    const body = '공지: 똠방각하 뷁 연체료 안내\n'
    // 똠 = 8C 63, 뷁 = 94 EE (KS X 1001 에 없는 음절). 나머지는 시험 도우미의 표로 적습니다.
    const bytes = Buffer.concat([encodeCp949('공지: '), Buffer.from([0x8c, 0x63]), encodeCp949('방각하 '), Buffer.from([0x94, 0xee]), encodeCp949(' 연체료 안내\n')])
    const input = await writeSource(work.path, '공지 확장.txt', new Uint8Array(bytes))
    const extractor = makeExtractor()
    const result = await extractor.extractBlob(t.scope, input)
    expect(result.status === 'ok' && result.value.status).toBe('done')
    const text = await extractor.readText(t.scope, input.sha256)
    expect(text.status === 'ok' && text.value.text).toBe(body)
  })

  it('읽어 낸 글은 NFC 로 저장합니다(원본이 자모 분리로 적혀 있어도)', async () => {
    const nfd = '연체료 반납 예약'.normalize('NFD')
    expect(nfd).not.toBe(nfd.normalize('NFC'))
    const input = await writeSource(work.path, '자모 분리.md', bytesOf(`# ${nfd}\r\n\r\n회원\r\n`))
    const extractor = makeExtractor()
    const result = await extractor.extractBlob(t.scope, input)
    expect(result.status === 'ok' && result.value.status).toBe('done')
    const text = await extractor.readText(t.scope, input.sha256)
    expect(text.status === 'ok' && text.value.text).toBe('# 연체료 반납 예약\n\n회원\n')
  })
})

describe('읽기 실패는 예외가 아니라 이유로 기록됩니다', () => {
  it('상한을 넘는 글 파일은 너무 큼', async () => {
    const input = await writeSource(work.path, '대출 기록.txt', bytesOf('대출 기록 한 줄\n'.repeat(200)))
    const extractor = makeExtractor({ limits: { textMaxBytes: 1024 } })
    const result = await extractor.extractBlob(t.scope, input)
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    expect(result.value.status).toBe('failed')
    expect(result.value.failure?.reason).toBe('too-large')
    expect(result.value.outputPath).toBeNull()
    const rows = await derivationRows(input.sha256)
    expect(rows.map((row) => [row.status, row.failure_reason])).toEqual([['failed', 'too-large']])
  })

  it('풀린 크기 상한을 넘는 zip 형식(xlsx)은 너무 큼', async () => {
    // 같은 글이 되풀이돼 작게 압축되지만 풀면 큰 시트.
    const rows = Array.from({ length: 4000 }, (_unused, index) => ['회원', '대출', '연체료', index])
    const bytes = buildXlsx([{ name: '대출 현황', rows }])
    const input = await writeSource(work.path, '큰 통계.xlsx', bytes)
    expect(bytes.length).toBeLessThan(64 * 1024)

    const total = await makeExtractor({ limits: { zipMaxTotalBytes: 64 * 1024 } }).extractBlob(t.scope, input)
    expect(total.status === 'ok' && total.value.status).toBe('failed')
    expect(total.status === 'ok' && total.value.failure?.reason).toBe('too-large')
    expect(total.status === 'ok' && total.value.failure?.detail).toContain('합계 상한')

    const entry = await makeExtractor({ limits: { zipMaxEntryBytes: 32 * 1024 } }).extractBlob(t.scope, input)
    expect(entry.status === 'ok' && entry.value.failure?.reason).toBe('too-large')
    expect(entry.status === 'ok' && entry.value.failure?.detail).toContain('항목 상한')

    // 상한이 넉넉하면 같은 파일이 읽힙니다.
    const fine = await makeExtractor().extractBlob(t.scope, input)
    expect(fine.status === 'ok' && fine.value.status).toBe('done')
    // 상한마다 설정 해시가 달라 줄이 따로 남습니다.
    expect((await derivationRows(input.sha256)).map((row) => row.failure_reason)).toEqual(['too-large', 'too-large', null])
  })

  it('풀린 크기 상한을 넘는 zip 형식(docx)은 mammoth 에 넘기기 전에 너무 큼', async () => {
    const bytes = buildDocx(Array.from({ length: 3000 }, () => ({ type: 'paragraph' as const, text: '연체료는 하루에 100원입니다.' })))
    const input = await writeSource(work.path, '긴 규정.docx', bytes)
    const result = await makeExtractor({ limits: { zipMaxTotalBytes: 16 * 1024 } }).extractBlob(t.scope, input)
    expect(result.status === 'ok' && result.value.status).toBe('failed')
    expect(result.status === 'ok' && result.value.failure?.reason).toBe('too-large')
  })

  it('항목 수 상한을 넘는 zip 형식은 너무 큼', async () => {
    const docx = buildDocx([{ type: 'paragraph', text: '예약 안내' }])
    const input = await writeSource(work.path, '예약 안내.docx', docx)
    const result = await makeExtractor({ limits: { zipMaxEntries: 2 } }).extractBlob(t.scope, input)
    expect(result.status === 'ok' && result.value.failure?.reason).toBe('too-large')
    expect(result.status === 'ok' && result.value.failure?.detail).toContain('항목')
  })

  it('암호가 걸린 워드 문서(복합 문서 안의 암호화된 꾸러미)는 암호', async () => {
    const cfb = new Uint8Array(2048)
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
    cfb.set(Buffer.from('EncryptedPackage', 'utf16le'), 1024)
    const input = await writeSource(work.path, '회원 명부.docx', cfb)
    const result = await makeExtractor().extractBlob(t.scope, input)
    expect(result.status === 'ok' && result.value.failure?.reason).toBe('password')
  })

  it('옛 이진 문서는 미지원, 깨진 HWP 는 손상, zip 은 안의 목록을 읽고, 그림과 글이 아닌 파일은 파일 정보만', async () => {
    const extractor = makeExtractor()
    const cfb = new Uint8Array(1024)
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
    const cases: Array<[string, Uint8Array, 'unsupported' | 'corrupt' | 'archive' | 'metadata-only']> = [
      ['대출 통계.xls', cfb, 'unsupported'],
      ['회원 안내.hwp', cfb.slice(0, 900), 'corrupt'],
      ['자료 묶음.zip', zipDeterministic([{ name: '메모.txt', data: '반납 안내' }]), 'archive'],
      ['이름 없는 묶음', zipDeterministic([{ name: '메모2.txt', data: '예약 안내' }]), 'archive'],
      ['열람실.txt', buildPng(3, 3, [10, 20, 30]), 'metadata-only'],
      ['알 수 없는 자료.dat', Uint8Array.from({ length: 600 }, (_unused, index) => (index * 37 + 11) % 256), 'metadata-only'],
    ]
    for (const [fileName, bytes, want] of cases) {
      const result = await extractor.extractBlob(t.scope, await writeSource(work.path, fileName, bytes))
      expect(result.status, fileName).toBe('ok')
      if (result.status !== 'ok') continue
      if (want === 'unsupported' || want === 'corrupt') {
        expect(result.value.status, fileName).toBe('failed')
        expect(result.value.failure?.reason, fileName).toBe(want)
      } else if (want === 'archive') {
        expect(result.value.status, fileName).toBe('done')
        expect(result.value.method, fileName).toBe('archive')
      } else {
        expect(result.value.status, fileName).toBe('done')
        expect(result.value.method, fileName).toBe('metadata-only')
      }
    }
  })

  it('확장자가 없는 zip 이라도 안이 문서면 그 형식으로 읽습니다', async () => {
    const input = await writeSource(work.path, '연체료 규정 사본', buildDocx([{ type: 'heading', level: 1, text: '연체료 규정' }, { type: 'paragraph', text: '하루에 100원' }]))
    const extractor = makeExtractor()
    const result = await extractor.extractBlob(t.scope, input)
    expect(result.status === 'ok' && result.value.processor).toBe('docx-mammoth')
    const text = await extractor.readText(t.scope, input.sha256)
    expect(text.status === 'ok' && text.value.text).toContain('# 연체료 규정')
  })

  it('어떤 바이트를 어떤 확장자로 주어도 예외로 끝나지 않습니다', async () => {
    const extractor = makeExtractor()
    const validDocx = buildDocx([{ type: 'paragraph', text: '회원 안내' }])
    const validPdf = buildPdf({ pages: [['Library loan rules']] })
    const garbage: Uint8Array[] = [
      Uint8Array.from({ length: 512 }, (_unused, index) => (index * 131 + 7) % 256),
      new Uint8Array(64),
      bytesOf('PK\u0003\u0004 이것은 zip 이 아닙니다'),
      bytesOf('%PDF-1.7\n이것은 PDF 가 아닙니다\n'),
      validDocx.slice(0, validDocx.length - 9),
      validDocx.slice(40),
      validPdf.slice(0, Math.floor(validPdf.length / 2)),
      bytesOf('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "예약예약예약">]><a>&x;&x;&x;</a>'),
    ]
    const extensions = ['txt', 'md', 'ts', 'docx', 'pdf', 'hwpx', 'xlsx', 'pptx', 'hwp', 'zip', 'bin', '']
    let n = 0
    for (const bytes of garbage) {
      for (const ext of extensions) {
        n += 1
        // 같은 내용이라도 확장자마다 따로 판별되게 꼬리를 한 바이트씩 달리합니다.
        const unique = new Uint8Array(bytes.length + 2)
        unique.set(bytes)
        unique.set([n & 0xff, n >> 8], bytes.length)
        const input = await writeSource(work.path, `garbage/${n}${ext === '' ? '' : `.${ext}`}`, unique)
        const result = await extractor.extractBlob(t.scope, input)
        expect(result.status, `${input.fileName}`).toBe('ok')
        if (result.status !== 'ok') continue
        if (result.value.status === 'failed') expect(['password', 'corrupt', 'unsupported', 'too-large']).toContain(result.value.failure?.reason)
      }
    }
    expect(n).toBe(garbage.length * extensions.length)
  }, 120_000)

  it('zip 형식 안의 XML 이 엔티티를 정의하면 부풀리지 않고 손상으로 적습니다', async () => {
    const pptx = zipDeterministic([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'ppt/presentation.xml', data: '<?xml version="1.0"?><!DOCTYPE p [<!ENTITY a "예약예약예약예약">]><p:presentation xmlns:p="x"><p:sldIdLst/></p:presentation>' },
      { name: 'ppt/slides/slide1.xml', data: '<?xml version="1.0"?><!DOCTYPE p [<!ENTITY a "예약예약">]><p:sld xmlns:p="x" xmlns:a="y"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>&a;&a;&a;</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>' },
    ])
    const input = await writeSource(work.path, '함정.pptx', pptx)
    const result = await makeExtractor().extractBlob(t.scope, input)
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') return
    if (result.value.status === 'failed') expect(result.value.failure?.reason).toBe('corrupt')
    else {
      const text = await makeExtractor().readText(t.scope, input.sha256)
      expect(text.status === 'ok' && text.value.text).not.toContain('예약예약예약예약')
    }
  })
})

describe('다시 읽지 않기와 처리기의 판', () => {
  it('같은 원본을 두 번 넣으면 읽기 함수가 한 번만 불립니다', async () => {
    const processor = countingProcessor()
    const extractor = makeExtractor({ processors: [processor] })
    const input = await writeSource(work.path, '반납 안내.md', bytesOf('# 반납 안내\n\n무인 반납함은 정문 옆에 있습니다.\n'))

    const first = await extractor.extractBlob(t.scope, input)
    const second = await extractor.extractBlob(t.scope, input)
    // 다른 이름으로 들어온 같은 내용도 같은 원본입니다.
    const third = await extractor.extractBlob(t.scope, { ...input, fileName: '반납 안내 사본.md' })

    expect(processor.calls).toHaveLength(1)
    expect(first.status === 'ok' && first.value.reused).toBe(false)
    expect(second.status === 'ok' && second.value.reused).toBe(true)
    expect(third.status === 'ok' && third.value.reused).toBe(true)
    expect(second.status === 'ok' && first.status === 'ok' && second.value.derivationId).toBe(first.status === 'ok' ? first.value.derivationId : '')
    expect(await derivationRows(input.sha256)).toHaveLength(1)

    // 새로 만든 읽기 부품(프로세스를 다시 띄운 것과 같음)도 장부를 보고 다시 읽지 않습니다.
    const fresh = makeExtractor({ processors: [processor] })
    const fourth = await fresh.extractBlob(t.scope, input)
    expect(fourth.status === 'ok' && fourth.value.reused).toBe(true)
    expect(processor.calls).toHaveLength(1)
  })

  it('동시에 두 번 불러도 읽기 함수는 한 번만 불립니다', async () => {
    const processor = countingProcessor()
    const extractor = makeExtractor({ processors: [processor] })
    const input = await writeSource(work.path, '예약 안내.md', bytesOf('예약 도서는 3일 동안 보관합니다.\n'))
    const results = await Promise.all([extractor.extractBlob(t.scope, input), extractor.extractBlob(t.scope, input), extractor.extractBlob(t.scope, input)])
    expect(processor.calls).toHaveLength(1)
    expect(results.every((result) => result.status === 'ok' && result.value.status === 'done')).toBe(true)
    expect(results.filter((result) => result.status === 'ok' && !result.value.reused)).toHaveLength(1)
    expect(await derivationRows(input.sha256)).toHaveLength(1)
  })

  it('읽기 실패도 같은 처리기·같은 판이면 다시 읽지 않습니다', async () => {
    const file = expected.fixtures['library-docs'].files.find((candidate) => candidate.path === '규정/연체료 규정 (손상).docx') as ExpectedFile
    const extractor = makeExtractor()
    const first = await extractor.extractBlob(t.scope, inputOf('library-docs', file))
    const second = await extractor.extractBlob(t.scope, inputOf('library-docs', file))
    expect(first.status === 'ok' && first.value.failure?.reason).toBe('corrupt')
    expect(second.status === 'ok' && second.value.reused).toBe(true)
    expect(second.status === 'ok' && second.value.failure?.reason).toBe('corrupt')
    expect(await derivationRows(file.sha256)).toHaveLength(1)
  })

  it('처리기 판을 올리면 새 줄이 생기고 옛 줄이 남습니다', async () => {
    const input = await writeSource(work.path, '회원 등급.md', bytesOf('회원 등급: 일반, 우수\n'))
    const v1 = countingProcessor({ name: 'counting', version: '1' })
    const v2 = countingProcessor({ name: 'counting', version: '2', read: async (processorInput) => ({ text: `${Buffer.from(processorInput.bytes).toString('utf8')}\n(판 2)`, method: 'text', pages: null }) })

    const first = await makeExtractor({ processors: [v1] }).extractBlob(t.scope, input)
    const second = await makeExtractor({ processors: [v2] }).extractBlob(t.scope, input)
    expect(v1.calls).toHaveLength(1)
    expect(v2.calls).toHaveLength(1)
    expect(second.status === 'ok' && second.value.reused).toBe(false)

    const rows = await derivationRows(input.sha256)
    expect(rows.map((row) => [row.processor, row.processor_version, row.status])).toEqual([
      ['counting', '1', 'done'],
      ['counting', '2', 'done'],
    ])
    expect(rows[0]?.id).toBe(first.status === 'ok' ? first.value.derivationId : '')
    expect(rows[0]?.output_path).not.toBe(rows[1]?.output_path)
    // 옛 판이 읽어 낸 글의 파일도 남습니다.
    for (const row of rows) expect(existsSync(join(t.home.root, ...(row.output_path as string).split('/')))).toBe(true)
    expect(rows[0]?.output_path).toContain('.counting@1.')
    expect(rows[1]?.output_path).toContain('.counting@2.')

    // 가져오는 글은 가장 최근 줄의 것입니다.
    t.clock.tick(1)
    const text = await makeExtractor({ processors: [v2] }).readText(t.scope, input.sha256)
    expect(text.status === 'ok' && text.value.derivationId).toBe(second.status === 'ok' ? second.value.derivationId : '')
  })

  it('상한(설정)을 바꾸면 설정 해시가 달라져 새 줄이 생깁니다', async () => {
    const input = await writeSource(work.path, '대출 규정.md', bytesOf('대출 기간은 14일입니다.\n'))
    const first = await makeExtractor().extractBlob(t.scope, input)
    const second = await makeExtractor({ limits: { textMaxBytes: 4096 } }).extractBlob(t.scope, input)
    expect(first.status === 'ok' && second.status === 'ok' && first.value.configHash !== second.value.configHash).toBe(true)
    expect(await derivationRows(input.sha256)).toHaveLength(2)
  })

  it('읽어 낸 글의 파일이 사라졌으면 다시 읽어 같은 줄을 고칩니다', async () => {
    const processor = countingProcessor()
    const extractor = makeExtractor({ processors: [processor] })
    const input = await writeSource(work.path, '연체료.md', bytesOf('연체료는 하루에 100원\n'))
    const first = await extractor.extractBlob(t.scope, input)
    if (first.status !== 'ok') throw new Error('읽기가 돼야 합니다')
    await rm(join(t.home.root, ...(first.value.outputPath as string).split('/')))
    const missing = await extractor.readText(t.scope, input.sha256)
    expect(missing.status === 'failed' && missing.error.kind).toBe('not_found')
    const second = await extractor.extractBlob(t.scope, input)
    expect(processor.calls).toHaveLength(2)
    expect(second.status === 'ok' && second.value.derivationId).toBe(first.value.derivationId)
    expect(await derivationRows(input.sha256)).toHaveLength(1)
    const text = await extractor.readText(t.scope, input.sha256)
    expect(text.status === 'ok' && text.value.text).toBe('연체료는 하루에 100원\n')
  })
})

describe('원본의 자리', () => {
  it('absPath 를 주지 않으면 보관소에서 찾습니다', async () => {
    const input = await writeSource(work.path, 'blob/회원 안내.txt', bytesOf('회원증을 가져오세요.\n'))
    blobStore.paths.set(input.sha256, input.absPath)
    const extractor = makeExtractor()
    const result = await extractor.extractBlob(t.scope, { sha256: input.sha256, fileName: input.fileName, sizeBytes: input.sizeBytes })
    expect(blobStore.pathOfCalls).toBe(1)
    expect(result.status === 'ok' && result.value.status).toBe('done')
  })

  it('보관소가 아직 없으면 예외가 아니라 막힘을 돌려주고 줄을 남기지 않습니다', async () => {
    const extractor = makeExtractor({ blobStore: fakeBlobStore('blocked') })
    const sha256 = sha256Hex(bytesOf('반납'))
    const result = await extractor.extractBlob(t.scope, { sha256, fileName: '반납.txt', sizeBytes: 6 })
    expect(result.status).toBe('blocked')
    expect(await derivationRows(sha256)).toHaveLength(0)
  })

  it('위치만 기억한 원본이 사라졌으면 다시 만들 수 없음을 장부에 드러냅니다', async () => {
    const input = await writeSource(work.path, '옛 대출 규정.md', bytesOf('대출은 5권까지\n'))
    await rm(input.absPath)
    const extractor = makeExtractor()
    const result = await extractor.extractBlob(t.scope, input)
    expect(result.status === 'failed' && result.error.kind).toBe('not_found')
    const rows = await derivationRows(input.sha256)
    expect(rows.map((row) => row.status)).toEqual(['unrecoverable'])
    const text = await extractor.readText(t.scope, input.sha256)
    expect(text.status === 'failed' && text.error.kind).toBe('not_found')
  })

  it('위치만 기억한 원본의 내용이 바뀌었으면 읽지 않고 그 사실을 드러냅니다', async () => {
    const processor = countingProcessor()
    const extractor = makeExtractor({ processors: [processor] })
    const input = await writeSource(work.path, '연체료 정책.md', bytesOf('연체료는 하루에 100원\n'))
    // 크기는 같고 내용만 다름.
    await writeFile(input.absPath, bytesOf('연체료는 하루에 900원\n'))
    const sameSize = await extractor.extractBlob(t.scope, input)
    expect(sameSize.status === 'failed' && sameSize.error.kind).toBe('conflict')
    // 크기부터 다름.
    await writeFile(input.absPath, bytesOf('연체료 없음\n'))
    const otherSize = await extractor.extractBlob(t.scope, input)
    expect(otherSize.status === 'failed' && otherSize.error.kind).toBe('conflict')
    expect(processor.calls).toHaveLength(0)
    expect((await derivationRows(input.sha256)).map((row) => row.status)).toEqual(['unrecoverable'])

    // 원본이 제 내용으로 돌아오면 같은 줄이 done 으로 바뀝니다.
    await writeFile(input.absPath, bytesOf('연체료는 하루에 100원\n'))
    const back = await extractor.extractBlob(t.scope, input)
    expect(back.status === 'ok' && back.value.status).toBe('done')
    expect((await derivationRows(input.sha256)).map((row) => row.status)).toEqual(['done'])
  })

  it('해시나 크기가 올바르지 않으면 invalid_input', async () => {
    const extractor = makeExtractor()
    const bad = await extractor.extractBlob(t.scope, { sha256: '../../etc', fileName: 'a.txt', sizeBytes: 1 })
    expect(bad.status === 'failed' && bad.error.kind).toBe('invalid_input')
    const negative = await extractor.extractBlob(t.scope, { sha256: 'a'.repeat(64), fileName: 'a.txt', sizeBytes: -1 })
    expect(negative.status === 'failed' && negative.error.kind).toBe('invalid_input')
    const text = await extractor.readText(t.scope, 'ZZ')
    expect(text.status === 'failed' && text.error.kind).toBe('invalid_input')
  })

  it('파일 이름은 힌트일 뿐이라 경로처럼 생겨도 데이터 폴더 밖에 쓰지 않습니다', async () => {
    const input = await writeSource(work.path, '안내.md', bytesOf('예약 안내\n'))
    const result = await makeExtractor().extractBlob(t.scope, { ...input, fileName: '..\\..\\..\\밖으로/../../안내.md' })
    expect(result.status === 'ok' && OUTPUT_PATH.test(result.value.outputPath ?? '')).toBe(true)
  })

  it('다른 작업 공간의 줄은 보이지 않습니다', async () => {
    const input = await writeSource(work.path, '회원.md', bytesOf('회원 안내\n'))
    const extractor = makeExtractor()
    await extractor.extractBlob(t.scope, input)
    const other = { ...t.scope, workspaceId: 'ws_other' as typeof t.scope.workspaceId }
    const text = await extractor.readText(other, input.sha256)
    expect(text.status === 'failed' && text.error.kind).toBe('not_found')
  })
})

describe('네트워크', () => {
  it('읽는 동안 네트워크 요청이 없습니다(전역 fetch 와 http·https·소켓을 막아 놓고 모든 형식을 읽음)', async () => {
    const net = blockNetwork()
    const done: string[] = []
    try {
      // 막아 둔 것이 실제로 막히는지 먼저 확인합니다.
      expect(() => fetch('http://blocked.example/')).toThrow()
      net.attempts.length = 0

      const extractor = makeExtractor({ processors: DEFAULT_PROCESSORS })
      for (const file of readable('library-docs')) {
        const result = await extractor.extractBlob(t.scope, inputOf('library-docs', file))
        expect(result.status, file.path).toBe('ok')
        if (result.status === 'ok' && result.value.status === 'done' && result.value.method !== 'metadata-only') done.push(result.value.processor)
      }
      // 글자 대응표(cMap)가 있어야 읽히는 한국어 PDF — 대응표를 네트워크가 아니라 로컬 꾸러미에서 읽어야 합니다.
      const cmapPdf = await writeSource(work.path, '대출 규정 (대응표).pdf', buildPdf({ koreanEncoding: 'UniKS-UCS2-H', pages: [['Loan rules'], ['연체료는 하루에 100원입니다.']] }))
      const result = await extractor.extractBlob(t.scope, cmapPdf)
      expect(result.status === 'ok' && result.value.status).toBe('done')
      const text = await extractor.readText(t.scope, cmapPdf.sha256)
      expect(text.status === 'ok' && text.value.text).toContain('연체료는 하루에 100원입니다.')
    } finally {
      net.restore()
    }
    expect(net.attempts).toEqual([])
    for (const processor of ['text', 'docx-mammoth', 'pdf-unpdf', 'hwpx', 'xlsx', 'pptx']) expect(done).toContain(processor)
  })
})
