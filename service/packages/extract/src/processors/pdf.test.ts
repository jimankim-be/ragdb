/**
 * PDF 처리기의 시험 — 로컬 글자 대응표(cMap), 네트워크 없음, 쪽 표지, 암호·손상·쪽 수 상한, 안에서 쓰는 라이브러리의 판.
 */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import { blockNetwork, buildPdf, FIXTURE_PDF_PASSWORD } from '@ragdb/testkit'
import { getDocumentProxy } from 'unpdf'
import { describe, expect, it } from 'vitest'
import { ReadFailure } from '../failure.ts'
import { DEFAULT_LIMITS } from '../limits.ts'
import { localPdfAssets, PDF_ENGINE, pdfProcessor } from './pdf.ts'

const require = createRequire(import.meta.url)
/** unpdf 는 package.json 을 내보내지 않아, 같은 node_modules 에 놓인 pdfjs-dist 옆에서 찾습니다 */
const packageDir = (name: string): string => join(dirname(dirname(require.resolve('pdfjs-dist/package.json'))), name)

const read = (bytes: Uint8Array, limits = DEFAULT_LIMITS): ReturnType<typeof pdfProcessor.read> => pdfProcessor.read({ bytes, fileName: '대출 규정.pdf', format: 'pdf', limits })

/** 글꼴에 ToUnicode 가 없고 미리 정의된 대응표 이름(UniKS-UCS2-H)만 적힌 한국어 PDF */
const cmapPdf = (): Uint8Array =>
  buildPdf({
    koreanEncoding: 'UniKS-UCS2-H',
    pages: [
      ['Library loan rules', '대출 기간은 14일입니다.'],
      ['반납이 늦으면 연체료가 붙습니다.', '예약한 책은 3일 동안 보관합니다.'],
    ],
  })

async function failureOf(run: () => Promise<unknown>): Promise<ReadFailure> {
  try {
    await run()
  } catch (error) {
    if (error instanceof ReadFailure) return error
    throw error
  }
  throw new Error('읽기 실패가 나야 합니다')
}

describe('PDF 처리기', () => {
  it('글자 대응표와 표준 글꼴은 설치된 pdfjs-dist 꾸러미의 로컬 폴더입니다(주소가 아님)', () => {
    const assets = localPdfAssets()
    const root = dirname(require.resolve('pdfjs-dist/package.json'))
    for (const path of [assets.cMapUrl, assets.standardFontDataUrl, assets.wasmUrl]) {
      expect(isAbsolute(path)).toBe(true)
      expect(path).not.toMatch(/^[a-z][a-z0-9+.-]*:\/\//i)
      expect(path.startsWith(root)).toBe(true)
      expect(path.endsWith('/')).toBe(true)
      expect(existsSync(path)).toBe(true)
    }
    expect(existsSync(join(assets.cMapUrl, 'UniKS-UCS2-H.bcmap'))).toBe(true)
    expect(existsSync(join(assets.cMapUrl, 'KSCms-UHC-H.bcmap'))).toBe(true)
  })

  it('글꼴 대응표가 필요한 한국어 PDF 에서 기대 낱말이 나오고, 그동안 네트워크 요청이 없습니다', async () => {
    const bytes = cmapPdf()
    // 이 파일의 글꼴에는 ToUnicode 가 걸려 있지 않습니다(대응표 이름만 있음).
    const raw = Buffer.from(bytes).toString('latin1')
    expect(raw).toContain('/Encoding /UniKS-UCS2-H')
    expect(raw).not.toContain('/ToUnicode')

    const net = blockNetwork()
    let output: Awaited<ReturnType<typeof read>>
    try {
      output = await read(bytes)
    } finally {
      net.restore()
    }
    expect(net.attempts).toEqual([])
    expect(output.pages).toBe(2)
    expect(output.emptyPages).toBe(0)
    for (const word of ['Library loan rules', '대출 기간은 14일입니다.', '연체료', '예약한 책은 3일 동안 보관합니다.']) expect(output.text).toContain(word)
    expect(output.text.indexOf('<!-- p.1 -->')).toBe(0)
    expect(output.text.indexOf('<!-- p.2 -->')).toBeGreaterThan(output.text.indexOf('대출 기간'))
    expect(output.text.indexOf('연체료')).toBeGreaterThan(output.text.indexOf('<!-- p.2 -->'))
  })

  it('같은 파일을 대응표 폴더 없이 열면 한글이 나오지 않습니다(이 시험 자료가 대응표를 실제로 필요로 함)', async () => {
    const net = blockNetwork()
    let text = ''
    let threw = false
    try {
      const doc = await getDocumentProxy(cmapPdf(), { cMapUrl: `${join(localPdfAssets().cMapUrl, '없는-폴더')}/`, useWorkerFetch: false, verbosity: 0 })
      try {
        for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
          const content = await (await doc.getPage(pageNo)).getTextContent()
          for (const item of content.items as Array<{ str?: string }>) text += item.str ?? ''
        }
      } finally {
        await doc.loadingTask.destroy()
      }
    } catch {
      threw = true
    } finally {
      net.restore()
    }
    expect(net.attempts).toEqual([])
    expect(threw || !text.includes('연체료')).toBe(true)
  })

  it('파일 안에 대응표(ToUnicode)가 든 PDF 도 읽습니다', async () => {
    const output = await read(buildPdf({ pages: [['회원 등급에 따라 대출 권수가 다릅니다.']] }))
    expect(output.text).toBe('<!-- p.1 -->\n\n회원 등급에 따라 대출 권수가 다릅니다.')
    expect(output.method).toBe('text')
  })

  it('넘겨받은 바이트를 가져가지 않습니다(읽은 뒤에도 원본 바이트가 그대로)', async () => {
    const bytes = buildPdf({ pages: [['Loan']] })
    const before = bytes.length
    await read(bytes)
    expect(bytes.length).toBe(before)
    expect(bytes[0]).toBe(0x25)
  })

  it('암호가 걸린 PDF 는 암호, 열리지 않는 PDF 는 손상', async () => {
    const locked = await failureOf(() => read(buildPdf({ password: FIXTURE_PDF_PASSWORD, pages: [['Locked loan report']] })))
    expect(locked.reason).toBe('password')
    const broken = await failureOf(() => read(new Uint8Array(Buffer.from('%PDF-1.4\n이것은 PDF 가 아닙니다\n', 'utf8'))))
    expect(broken.reason).toBe('corrupt')
  })

  it('쪽 수 상한을 넘으면 너무 큼', async () => {
    const failure = await failureOf(() => read(buildPdf({ pages: [['a'], ['b'], ['c']] }), { ...DEFAULT_LIMITS, pdfMaxPages: 2 }))
    expect(failure.reason).toBe('too-large')
  })

  it('글이 없는 쪽은 표지만 남기고 빈 쪽으로 셉니다', async () => {
    const output = await read(buildPdf({ pages: [['Loan'], []] }))
    expect(output.pages).toBe(2)
    expect(output.emptyPages).toBe(1)
    expect(output.text).toBe('<!-- p.1 -->\n\nLoan\n\n<!-- p.2 -->')
  })

  it('설정 해시에 넣는 라이브러리의 판이 설치된 판과 같습니다', () => {
    const versionOf = (name: string): string => (JSON.parse(readFileSync(join(packageDir(name), 'package.json'), 'utf8')) as { version: string }).version
    expect(PDF_ENGINE.unpdf).toBe(versionOf('unpdf'))
    expect(PDF_ENGINE.pdfjs).toBe(versionOf('pdfjs-dist'))
    // unpdf 가 묶어 온 PDF.js 의 판도 같아야 로컬 대응표·글꼴 폴더와 짝이 맞습니다.
    const bundle = readFileSync(join(packageDir('unpdf'), 'dist', 'pdfjs.mjs'), 'utf8')
    expect(bundle).toContain(PDF_ENGINE.pdfjs)
  })

  it('unpdf 가 묶어 온 PDF.js 에는 자료의 내용을 코드로 실행하는 길(eval, new Function)이 없습니다', () => {
    const bundle = readFileSync(join(packageDir('unpdf'), 'dist', 'pdfjs.mjs'), 'utf8')
    expect(bundle).not.toMatch(/\bnew Function\b/)
    expect(bundle).not.toMatch(/\beval\(/)
  })
})
