/**
 * 형식 판별의 시험 — 내용(매직 바이트)이 확장자보다 먼저, 그다음 확장자, 모르면 글로 읽어 봄.
 */
import { buildDocx, buildFakeHwp, buildHwpx, buildPdf, buildPng, buildPptx, buildXlsx, zipDeterministic } from '@ragdb/testkit'
import { describe, expect, it } from 'vitest'
import { detectFormat, extensionOfName, sniffZipFormat, textFormatByName } from './detect.ts'
import { DEFAULT_LIMITS } from './limits.ts'
import { openZip } from './zip.ts'

const utf8 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'))
const detect = (fileName: string, bytes: Uint8Array): ReturnType<typeof detectFormat> => detectFormat({ fileName, head: bytes.subarray(0, 8192) })

describe('형식 판별', () => {
  it('글·마크다운·소스코드는 이름으로 정합니다', async () => {
    expect(await detect('연체료 정책.md', utf8('# 연체료'))).toEqual({ outcome: 'read', format: 'markdown' })
    expect(await detect('LoanCancelService.ts', utf8('export class LoanCancelService {}'))).toEqual({ outcome: 'read', format: 'code' })
    expect(await detect('member_grade.py', utf8('member_grade = 1'))).toEqual({ outcome: 'read', format: 'code' })
    expect(await detect('schema.sql', utf8('create table member (id int);'))).toEqual({ outcome: 'read', format: 'code' })
    expect(await detect('할 일.txt', utf8('예약'))).toEqual({ outcome: 'read', format: 'text' })
    expect(textFormatByName('Dockerfile')).toBe('code')
    expect(textFormatByName('.gitignore')).toBe('text')
    expect(textFormatByName('.env.example')).toBe('text')
    expect(textFormatByName('docs\\하위/README.MD')).toBe('markdown')
    expect(textFormatByName('자료.dat')).toBeNull()
    expect(extensionOfName('a/b.c/이름')).toBe('')
  })

  it('PDF 와 zip 문서는 내용과 확장자로 정합니다', async () => {
    expect(await detect('대출 규정.pdf', buildPdf({ pages: [['Loan']] }))).toEqual({ outcome: 'read', format: 'pdf' })
    // 확장자가 틀려도 내용이 PDF 면 PDF 입니다.
    expect(await detect('대출 규정.txt', buildPdf({ pages: [['Loan']] }))).toEqual({ outcome: 'read', format: 'pdf' })
    expect(await detect('규정.docx', buildDocx([{ type: 'paragraph', text: '연체료' }]))).toEqual({ outcome: 'read', format: 'docx' })
    expect(await detect('통계.XLSX', buildXlsx([{ name: '대출', rows: [['회원', 1]] }]))).toEqual({ outcome: 'read', format: 'xlsx' })
    expect(await detect('안내.pptx', buildPptx([{ title: '안내', lines: ['예약'] }]))).toEqual({ outcome: 'read', format: 'pptx' })
    expect(await detect('예약 안내.hwpx', buildHwpx([{ type: 'paragraph', text: '예약' }]))).toEqual({ outcome: 'read', format: 'hwpx' })
  })

  it('확장자로 알 수 없는 zip 은 안의 조각 이름으로 정합니다', async () => {
    const docx = buildDocx([{ type: 'paragraph', text: '연체료' }])
    expect(await detect('규정 사본.bak', docx)).toEqual({ outcome: 'zip-unknown' })
    expect(sniffZipFormat(openZip(docx, DEFAULT_LIMITS))).toBe('docx')
    expect(sniffZipFormat(openZip(buildXlsx([{ name: '대출', rows: [['회원']] }]), DEFAULT_LIMITS))).toBe('xlsx')
    expect(sniffZipFormat(openZip(buildPptx([{ title: '안내', lines: [] }]), DEFAULT_LIMITS))).toBe('pptx')
    expect(sniffZipFormat(openZip(buildHwpx([{ type: 'paragraph', text: '예약' }]), DEFAULT_LIMITS))).toBe('hwpx')
    expect(sniffZipFormat(openZip(zipDeterministic([{ name: '메모.txt', data: '반납' }]), DEFAULT_LIMITS))).toBeNull()
  })

  it('옛 한글(HWP)과 옛 오피스 이진 형식, 압축 파일은 미지원', async () => {
    const hwp = await detect('옛 대출 규정.hwp', buildFakeHwp(7))
    // 복합 문서 머리글이 있는 .hwp 는 HWP 5 처리기로 갑니다(내용이 깨졌으면 처리기가 '손상'으로 적습니다).
    expect(hwp).toEqual({ outcome: 'read', format: 'hwp' })
    expect((await detect('통계.xls', buildFakeHwp(8))).outcome).toBe('unsupported')
    expect((await detect('옛 문서.hwp', utf8('HWP Document File V3.00 \u001a\u0001\u0002\u0003'))).outcome).toBe('unsupported')
    expect((await detect('자료.7z', Uint8Array.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4, 0, 0, 0, 0]))).outcome).toBe('unsupported')
    expect((await detect('자료.tar.gz', Uint8Array.from([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 3, 1, 2, 3]))).outcome).toBe('unsupported')
    // 내용이 그 모양이 아니어도 확장자가 문서·압축이면 미지원입니다(글로 읽어 보지 않습니다).
    expect((await detect('안내.rtf', utf8('안내문')))).toMatchObject({ outcome: 'unsupported' })
    expect((await detect('자료.rar', utf8('rar 이 아님')))).toMatchObject({ outcome: 'unsupported' })
  })

  it('그림처럼 글이 아닌 형식은 파일 정보만 — 확장자가 글이어도 내용이 먼저입니다', async () => {
    const png = buildPng(2, 2, [1, 2, 3])
    expect((await detect('열람실 안내.png', png)).outcome).toBe('metadata-only')
    expect((await detect('열람실 안내.md', png)).outcome).toBe('metadata-only')
    expect((await detect('도구.exe', Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff, 0, 0]))).outcome).toBe('metadata-only')
  })

  it('모르는 확장자는 글로 읽어 봅니다', async () => {
    expect(await detect('메모.dat', utf8('반납 안내'))).toEqual({ outcome: 'read', format: 'text' })
    expect(await detect('LICENSE', utf8('MIT'))).toEqual({ outcome: 'read', format: 'text' })
  })

  it('확장자는 문서인데 내용이 그 모양이 아니면 그 처리기로 보내 손상으로 적히게 합니다', async () => {
    expect(await detect('규정.docx', utf8('이것은 워드 문서가 아닙니다'))).toEqual({ outcome: 'read', format: 'docx' })
    expect(await detect('규정.pdf', utf8('이것은 PDF 가 아닙니다'))).toEqual({ outcome: 'read', format: 'pdf' })
    expect(await detect('규정.hwpx', utf8('이것은 한글 문서가 아닙니다'))).toEqual({ outcome: 'read', format: 'hwpx' })
  })
})
