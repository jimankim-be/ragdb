/**
 * PDF 처리기 — 본문의 글을 쪽별로 뽑습니다(unpdf 3.1.0 이 묶어 온 PDF.js 6.5.438).
 *
 * 네트워크를 쓰지 않습니다.
 *   - 글자 대응표(cMap)와 표준 글꼴은 설치된 pdfjs-dist 꾸러미의 폴더(cmaps, standard_fonts)를 **로컬 경로**로만 줍니다.
 *     주소(http…)는 어디에도 주지 않고, 경로가 주소 모양이면 시작하지 않습니다.
 *   - useWorkerFetch 를 끕니다(켜면 PDF.js 가 대응표를 fetch 로 가져옵니다). 끄면 Node 의 파일 읽기로 가져옵니다.
 *   - 한글 글꼴이 파일에 없고 미리 정의된 대응표 이름(UniKS-UCS2-H, KSCms-UHC-H 등)만 적힌 PDF 는 이 로컬 대응표가 있어야 글이 나옵니다.
 *
 * 자료의 내용을 실행하지 않습니다: PDF.js 6 에는 글꼴·함수 프로그램을 코드로 바꿔 실행하는 길이 없습니다
 * (옛 판의 isEvalSupported 선택지가 없어졌고, 묶음 안에 eval·new Function 이 없음을 시험이 확인합니다). XFA 를 풀지 않습니다.
 *
 * 암호가 걸린 파일은 '암호', 열리지 않는 파일은 '손상'입니다. 글이 한 글자도 없는 PDF(스캔 문서)는 실패가 아니라
 * 글자 수 0 · 품질 poor 로 적습니다(문자 인식은 이 구현에 없습니다).
 * 읽어 낸 글에는 쪽마다 표지 `<!-- p.N -->` 를 넣습니다.
 */
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'
import { getDocumentProxy } from 'unpdf'
import { describeError, ReadFailure } from '../failure.ts'
import { pageMarker } from '../markdown.ts'
import type { ExtractProcessor } from './types.ts'

/** 안에서 쓰는 라이브러리의 판. 설정 해시에 들어가므로, 판을 올리면 PDF 를 새로 읽습니다(시험이 설치된 판과 견줍니다) */
export const PDF_ENGINE = { unpdf: '3.1.0', pdfjs: '6.5.438' } as const

export interface PdfAssets {
  cMapUrl: string
  standardFontDataUrl: string
  wasmUrl: string
}

let cachedAssets: PdfAssets | null = null

/** 설치된 pdfjs-dist 꾸러미 안의 글자 대응표·표준 글꼴 폴더(로컬 절대 경로, 끝에 /) */
export function localPdfAssets(): PdfAssets {
  if (cachedAssets !== null) return cachedAssets
  const require = createRequire(import.meta.url)
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const folder = (name: string): string => {
    const path = `${join(root, name)}/`
    // 로컬 절대 경로만 받습니다. 주소 모양(scheme://)이면 네트워크로 나갈 수 있으므로 거절합니다.
    if (!isAbsolute(path) || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) throw new Error(`PDF 자원 폴더가 로컬 경로가 아닙니다: ${path}`)
    return path
  }
  cachedAssets = { cMapUrl: folder('cmaps'), standardFontDataUrl: folder('standard_fonts'), wasmUrl: folder('wasm') }
  return cachedAssets
}

interface TextItemLike {
  str?: string
  hasEOL?: boolean
}

function failureOf(error: unknown): ReadFailure {
  const name = error instanceof Error ? error.name : ''
  if (name === 'PasswordException') return new ReadFailure('password', 'PDF 에 암호가 걸려 있습니다')
  return new ReadFailure('corrupt', `PDF 를 열지 못했습니다 (${describeError(error)})`)
}

export const pdfProcessor: ExtractProcessor = {
  info: { name: 'pdf-unpdf', version: '1', formats: ['pdf'], grade: 'none' },
  mayBeScanned: true,
  maxBytes: (limits) => limits.pdfMaxBytes,
  config: (limits) => ({ pdfMaxBytes: limits.pdfMaxBytes, pdfMaxPages: limits.pdfMaxPages, engine: PDF_ENGINE }),
  async read(input) {
    const assets = localPdfAssets()
    let doc: Awaited<ReturnType<typeof getDocumentProxy>>
    try {
      // PDF.js 가 넘겨받은 바이트의 주인이 되므로(버퍼를 떼어 감) 사본을 줍니다.
      doc = await getDocumentProxy(new Uint8Array(input.bytes), {
        cMapUrl: assets.cMapUrl,
        cMapPacked: true,
        standardFontDataUrl: assets.standardFontDataUrl,
        wasmUrl: assets.wasmUrl,
        useSystemFonts: false,
        useWorkerFetch: false,
        disableFontFace: true,
        enableXfa: false,
        stopAtErrors: false,
        disableAutoFetch: true,
        disableRange: true,
        disableStream: true,
        verbosity: 0,
      })
    } catch (error) {
      throw failureOf(error)
    }

    try {
      const total = doc.numPages
      if (total > input.limits.pdfMaxPages) {
        throw new ReadFailure('too-large', `PDF 가 ${total}쪽으로 쪽 수 상한(${input.limits.pdfMaxPages}쪽)을 넘습니다`)
      }
      const blocks: string[] = []
      let emptyPages = 0
      let failedPages = 0
      let lastError: unknown = null
      for (let pageNo = 1; pageNo <= total; pageNo += 1) {
        let pageText = ''
        try {
          const page = await doc.getPage(pageNo)
          const content = await page.getTextContent()
          for (const item of content.items as TextItemLike[]) {
            if (typeof item.str !== 'string') continue
            pageText += item.str
            if (item.hasEOL === true) pageText += '\n'
          }
          page.cleanup()
        } catch (error) {
          failedPages += 1
          lastError = error
        }
        pageText = pageText.replace(/[ \t]+\n/g, '\n').trim()
        if (pageText === '') emptyPages += 1
        blocks.push(pageText === '' ? pageMarker(pageNo) : `${pageMarker(pageNo)}\n\n${pageText}`)
      }
      if (total > 0 && failedPages === total) throw failureOf(lastError)
      return { text: blocks.join('\n\n'), method: 'text', pages: total, emptyPages }
    } finally {
      await doc.loadingTask.destroy().catch(() => undefined)
    }
  },
}
