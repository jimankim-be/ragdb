/**
 * 읽기 처리기 등록부 — 이름과 판을 가진 처리기를 형식별로 찾습니다.
 *
 * 진짜 처리기 말고 두 개의 '자리 처리기'가 있습니다. 읽지 않고 장부에 결과만 적는 경우의 이름입니다.
 *   file-info     글로 읽을 수 없는 형식 → done · metadata-only (list() 에 나옵니다)
 *   unsupported   처리기가 없는 문서·압축 파일 → failed · unsupported (list() 에 나오지 않습니다)
 * 두 자리 처리기의 설정 해시는 '지금 등록된 처리기와 형식의 목록'으로 만듭니다. 나중에 처리기가 더해지면
 * (예: 옛 한글 HWP, 그림의 문자 인식) 그 열쇠가 달라져 '미지원'·'파일 정보만'으로 적어 둔 원본을 다시 판별합니다.
 */
import type { Capability } from '@ragdb/contract'
import type { ExtractorInfo } from '@ragdb/core'
import { configHashOf, type ExtractLimits } from './limits.ts'
import { archiveProcessor } from './processors/archive.ts'
import { docxProcessor } from './processors/docx.ts'
import { htmlProcessor } from './processors/html.ts'
import { hwpProcessor } from './processors/hwp.ts'
import { hwpxProcessor } from './processors/hwpx.ts'
import { pdfProcessor } from './processors/pdf.ts'
import { pptxProcessor } from './processors/pptx.ts'
import { mailboxProcessor, mailProcessor } from './processors/mail.ts'
import { shortcutProcessor } from './processors/shortcut.ts'
import { textProcessor } from './processors/text.ts'
import type { ExtractProcessor } from './processors/types.ts'
import { xlsxProcessor } from './processors/xlsx.ts'

export const DEFAULT_PROCESSORS: readonly ExtractProcessor[] = [textProcessor, docxProcessor, pdfProcessor, hwpxProcessor, xlsxProcessor, pptxProcessor, hwpProcessor, htmlProcessor, shortcutProcessor, archiveProcessor, mailProcessor, mailboxProcessor]

export const FILE_INFO_PROCESSOR: ExtractorInfo = { name: 'file-info', version: '1', formats: ['other'], grade: 'none' }
export const UNSUPPORTED_PROCESSOR: ExtractorInfo = { name: 'unsupported', version: '1', formats: [], grade: 'none' }

const SAFE_NAME = /^[0-9a-z][0-9a-z._-]*$/

export interface ProcessorKey {
  processor: string
  processorVersion: string
  configHash: string
  /** 기능 등급(derivation.grade) */
  grade: Capability
}

export interface Registry {
  processors: readonly ExtractProcessor[]
  forFormat(format: string): ExtractProcessor | undefined
  keyOf(processor: ExtractProcessor): ProcessorKey
  fileInfoKey: ProcessorKey
  unsupportedKey: ProcessorKey
  /** 지금의 열쇠인가(이 열쇠로 적힌 줄은 다시 읽지 않고 돌려줍니다) */
  isCurrent(row: { processor: string; processor_version: string; config_hash: string }): boolean
  infos(): ExtractorInfo[]
}

export function createRegistry(processors: readonly ExtractProcessor[], limits: ExtractLimits): Registry {
  const byFormat = new Map<string, ExtractProcessor>()
  const names = new Set<string>([FILE_INFO_PROCESSOR.name, UNSUPPORTED_PROCESSOR.name])
  for (const processor of processors) {
    const { name, version, formats } = processor.info
    if (!SAFE_NAME.test(name) || !SAFE_NAME.test(version)) throw new Error(`처리기 이름과 판에는 영문 소문자·숫자·점·줄표만 씁니다: ${name}@${version}`)
    if (names.has(name)) throw new Error(`처리기 이름이 겹칩니다: ${name}`)
    names.add(name)
    for (const format of formats) {
      if (byFormat.has(format)) throw new Error(`형식 ${format} 을(를) 맡는 처리기가 둘입니다`)
      byFormat.set(format, processor)
    }
  }

  const keys = new Map<ExtractProcessor, ProcessorKey>()
  for (const processor of processors) {
    keys.set(processor, { processor: processor.info.name, processorVersion: processor.info.version, configHash: configHashOf(processor.config(limits)), grade: processor.info.grade })
  }
  const signature = configHashOf({ registry: processors.map((processor) => ({ name: processor.info.name, formats: [...processor.info.formats].sort() })).sort((a, b) => (a.name < b.name ? -1 : 1)) })
  const fileInfoKey: ProcessorKey = { processor: FILE_INFO_PROCESSOR.name, processorVersion: FILE_INFO_PROCESSOR.version, configHash: signature, grade: 'none' }
  const unsupportedKey: ProcessorKey = { processor: UNSUPPORTED_PROCESSOR.name, processorVersion: UNSUPPORTED_PROCESSOR.version, configHash: signature, grade: 'none' }
  const current = new Set([...keys.values(), fileInfoKey, unsupportedKey].map((key) => `${key.processor}\n${key.processorVersion}\n${key.configHash}`))

  return {
    processors,
    forFormat: (format) => byFormat.get(format),
    keyOf: (processor) => keys.get(processor) as ProcessorKey,
    fileInfoKey,
    unsupportedKey,
    isCurrent: (row) => current.has(`${row.processor}\n${row.processor_version}\n${row.config_hash}`),
    infos: () => [...processors.map((processor) => ({ ...processor.info, formats: [...processor.info.formats] })), { ...FILE_INFO_PROCESSOR, formats: [...FILE_INFO_PROCESSOR.formats] }],
  }
}
