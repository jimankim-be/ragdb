/**
 * zip + XML 처리기(HWPX · XLSX · PPTX)와 DOCX 처리기, 품질 판정의 시험.
 * 문서는 시험 도우미로 만들거나 zip + XML 을 직접 적습니다(오피스 프로그램을 띄우지 않습니다).
 */
import { buildDocx, buildHwpx, buildPptx, buildXlsx, zipDeterministic } from '@ragdb/testkit'
import { describe, expect, it } from 'vitest'
import { ReadFailure } from '../failure.ts'
import { DEFAULT_LIMITS, type ExtractLimits } from '../limits.ts'
import { markdownTable, pageMarker, withoutPageMarkers } from '../markdown.ts'
import { assessQuality, countChars, normalizeText } from '../quality.ts'
import { docxProcessor, htmlToMarkdown } from './docx.ts'
import { hwpxProcessor } from './hwpx.ts'
import { pptxProcessor } from './pptx.ts'
import type { ExtractProcessor, ProcessorOutput } from './types.ts'
import { isDateFormatCode, serialToDateText, xlsxProcessor } from './xlsx.ts'

const read = (processor: ExtractProcessor, bytes: Uint8Array, limits: Partial<ExtractLimits> = {}): Promise<ProcessorOutput> =>
  processor.read({ bytes, fileName: `자료.${processor.info.formats[0]}`, format: processor.info.formats[0] as string, limits: { ...DEFAULT_LIMITS, ...limits } })

async function failureOf(run: () => Promise<unknown>): Promise<ReadFailure> {
  try {
    await run()
  } catch (error) {
    if (error instanceof ReadFailure) return error
    throw error
  }
  throw new Error('읽기 실패가 나야 합니다')
}

const HP = 'xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section"'

describe('HWPX 처리기(zip + XML 직접 읽기)', () => {
  it('문단과 표를 문서 순서대로 옮깁니다', async () => {
    const output = await read(hwpxProcessor, buildHwpx([{ type: 'paragraph', text: '도서 예약 안내' }, { type: 'table', rows: [['구분', '기간'], ['예약 보관', '3일']] }, { type: 'paragraph', text: '연체 중에는 예약할 수 없습니다.' }]))
    expect(output.method).toBe('hwp')
    expect(output.pages).toBeNull()
    expect(output.text).toBe('도서 예약 안내\n\n| 구분 | 기간 |\n| --- | --- |\n| 예약 보관 | 3일 |\n\n연체 중에는 예약할 수 없습니다.')
  })

  it('한 문단의 여러 글 조각, 줄바꿈·탭, 칸 안의 여러 문단, 구역 순서(spine)를 따릅니다', async () => {
    const section = (body: string): string => `<?xml version="1.0" encoding="UTF-8"?><hs:sec ${HP}>${body}</hs:sec>`
    const bytes = zipDeterministic([
      { name: 'mimetype', data: 'application/hwp+zip', store: true },
      {
        name: 'Contents/content.hpf',
        data:
          '<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest>' +
          '<opf:item id="s0" href="Contents/section0.xml"/><opf:item id="s1" href="Contents/section1.xml"/></opf:manifest>' +
          '<opf:spine><opf:itemref idref="s1"/><opf:itemref idref="s0"/></opf:spine></opf:package>',
      },
      { name: 'Contents/section0.xml', data: section('<hp:p><hp:run><hp:t>둘째 구역: 반납 &amp; 예약 &#44508;정</hp:t></hp:run></hp:p>') },
      {
        name: 'Contents/section1.xml',
        data: section(
          '<hp:p><hp:run><hp:secPr/><hp:t>첫째 구역: 회원</hp:t></hp:run><hp:run><hp:t> 등급<hp:lineBreak/>둘째 줄<hp:tab/>끝</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0"/></hp:linesegarray></hp:p>' +
            '<hp:p><hp:run><hp:tbl><hp:tr>' +
            '<hp:tc><hp:subList><hp:p><hp:run><hp:t>등급</hp:t></hp:run></hp:p><hp:p><hp:run><hp:t>(회원)</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="0"/></hp:tc>' +
            '<hp:tc><hp:subList><hp:p><hp:run><hp:t>대출 | 권수</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="0"/></hp:tc>' +
            '</hp:tr><hp:tr><hp:tc><hp:subList><hp:p><hp:run><hp:t>우수</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="0" rowAddr="1"/></hp:tc>' +
            '<hp:tc><hp:subList><hp:p><hp:run><hp:t>10</hp:t></hp:run></hp:p></hp:subList><hp:cellAddr colAddr="1" rowAddr="1"/></hp:tc></hp:tr></hp:tbl></hp:run></hp:p>',
        ),
      },
    ])
    const output = await read(hwpxProcessor, bytes)
    expect(output.text).toBe(
      ['첫째 구역: 회원 등급\n둘째 줄\t끝', '| 등급<br>(회원) | 대출 \\| 권수 |\n| --- | --- |\n| 우수 | 10 |', '둘째 구역: 반납 & 예약 규정'].join('\n\n'),
    )
  })

  it('암호가 걸린 HWPX 는 암호, 본문 구역이 없거나 zip 이 아니면 손상', async () => {
    const locked = zipDeterministic([
      { name: 'mimetype', data: 'application/hwp+zip', store: true },
      { name: 'META-INF/manifest.xml', data: '<odf:manifest xmlns:odf="urn:x"><odf:file-entry odf:full-path="Contents/section0.xml"><odf:encryption-data odf:checksum-type="SHA1"/></odf:file-entry></odf:manifest>' },
      { name: 'Contents/section0.xml', data: '암호화된 바이트' },
    ])
    expect((await failureOf(() => read(hwpxProcessor, locked))).reason).toBe('password')
    expect((await failureOf(() => read(hwpxProcessor, zipDeterministic([{ name: 'mimetype', data: 'application/hwp+zip' }])))).reason).toBe('corrupt')
    expect((await failureOf(() => read(hwpxProcessor, new Uint8Array(Buffer.from('한글 문서가 아닙니다'))))).reason).toBe('corrupt')
  })

  it('조각 하나의 XML 이 상한을 넘으면 너무 큼', async () => {
    const bytes = buildHwpx(Array.from({ length: 200 }, () => ({ type: 'paragraph' as const, text: '예약한 책이 반납되면 문자로 알립니다.' })))
    expect((await failureOf(() => read(hwpxProcessor, bytes, { xmlMaxPartBytes: 2048 }))).reason).toBe('too-large')
  })
})

describe('XLSX 처리기', () => {
  it('시트마다 이름과 표를 옮깁니다', async () => {
    const output = await read(xlsxProcessor, buildXlsx([{ name: '대출 현황', rows: [['회원 등급', '대출 권수'], ['일반', 120], ['우수', 86.5]] }, { name: '연체', rows: [['월', '연체료 합계'], ['1월', 12300]] }]))
    expect(output.method).toBe('table')
    expect(output.truncated).toBe(false)
    expect(output.text).toBe('## 대출 현황\n\n| 회원 등급 | 대출 권수 |\n| --- | --- |\n| 일반 | 120 |\n| 우수 | 86.5 |\n\n## 연체\n\n| 월 | 연체료 합계 |\n| --- | --- |\n| 1월 | 12300 |')
  })

  it('행·열 상한을 넘으면 줄이고 그 사실을 글과 결과에 적습니다', async () => {
    const rows = Array.from({ length: 30 }, (_unused, index) => ['회원', '대출', '반납', index])
    const output = await read(xlsxProcessor, buildXlsx([{ name: '대출', rows }]), { sheetMaxRows: 10, sheetMaxCols: 2 })
    expect(output.truncated).toBe(true)
    const tableLines = output.text.split('\n').filter((line) => line.startsWith('| '))
    expect(tableLines).toHaveLength(11) // 행 10개 + 구분 줄
    expect(tableLines[0]).toBe('| 회원 | 대출 |')
    expect(output.text).toContain('<!-- 상한(행 10개, 열 2개)을 넘는 부분은 옮겨 적지 않았습니다 -->')
  })

  it('칸의 종류(공유 문자열의 글 조각, 칸 안의 글, 참·거짓, 수식의 글, 날짜 서식, 엔티티)와 시트 순서를 읽습니다', async () => {
    const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    const bytes = zipDeterministic([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'xl/workbook.xml', data: `<workbook ${NS}><sheets><sheet name="반납 &amp; 예약" sheetId="5" r:id="rId9"/><sheet name="빈 시트" sheetId="6" r:id="rId8"/></sheets></workbook>` },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data:
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId9" Type="http://x/worksheet" Target="worksheets/data.xml"/><Relationship Id="rId8" Type="http://x/worksheet" Target="/xl/worksheets/empty.xml"/>' +
          '<Relationship Id="rId1" Type="http://x/sharedStrings" Target="strings.xml"/><Relationship Id="rId2" Type="http://x/styles" Target="styles.xml"/></Relationships>',
      },
      { name: 'xl/strings.xml', data: `<sst ${NS}><si><t>회원</t></si><si><r><t>연체</t></r><r><t xml:space="preserve">료 </t></r><rPh><t>발음</t></rPh></si><si><t>A &lt; B &#44032;</t></si></sst>` },
      { name: 'xl/styles.xml', data: `<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="yyyy&quot;년&quot; m&quot;월&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>` },
      {
        name: 'xl/worksheets/data.xml',
        data:
          `<worksheet ${NS}><sheetData>` +
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>' +
          '<row r="2"><c r="A2" t="inlineStr"><is><t>칸 안의 글</t></is></c><c r="B2" t="b"><v>1</v></c><c r="C2" t="str"><f>A1&amp;"!"</f><v>회원!</v></c><c r="D2" s="1"><v>46027</v></c></row>' +
          '<row r="3"/><row r="4"><c r="A4" s="2"><v>46027.5</v></c><c r="B4"><v>0.30000000000000004</v></c><c r="C4" t="e"><v>#DIV/0!</v></c></row>' +
          '</sheetData></worksheet>',
      },
      { name: 'xl/worksheets/empty.xml', data: `<worksheet ${NS}><sheetData/></worksheet>` },
    ])
    const output = await read(xlsxProcessor, bytes)
    expect(output.text).toBe(
      ['## 반납 & 예약', '| 회원 | 연체료 |  | A < B 가 |\n| --- | --- | --- | --- |\n| 칸 안의 글 | TRUE | 회원! | 2026-01-05 |\n| 2026-01-05 12:00:00 | 0.3 | #DIV/0! |  |', '## 빈 시트'].join('\n\n'),
    )
  })

  it('날짜 서식과 날짜 일련번호', () => {
    expect(isDateFormatCode('yyyy-mm-dd')).toBe(true)
    expect(isDateFormatCode('h:mm AM/PM')).toBe(true)
    expect(isDateFormatCode('#,##0.00')).toBe(false)
    expect(isDateFormatCode('0.00"day"')).toBe(false)
    expect(isDateFormatCode('[Red]General')).toBe(false)
    expect(serialToDateText(1, false)).toBe('1900-01-01')
    expect(serialToDateText(59, false)).toBe('1900-02-28')
    expect(serialToDateText(61, false)).toBe('1900-03-01')
    expect(serialToDateText(46027, false)).toBe('2026-01-05')
    expect(serialToDateText(0.75, false)).toBe('18:00:00')
    expect(serialToDateText(0, true)).toBe('1904-01-01')
  })

  it('목차가 없으면 손상, 암호화된 꾸러미면 암호', async () => {
    expect((await failureOf(() => read(xlsxProcessor, zipDeterministic([{ name: 'a.txt', data: '회원' }])))).reason).toBe('corrupt')
    const cfb = new Uint8Array(1536)
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
    expect((await failureOf(() => read(xlsxProcessor, cfb))).reason).toBe('unsupported')
    cfb.set(Buffer.from('EncryptedPackage', 'utf16le'), 600)
    expect((await failureOf(() => read(xlsxProcessor, cfb))).reason).toBe('password')
  })
})

describe('PPTX 처리기', () => {
  it('슬라이드마다 표지, 제목, 글, 메모를 옮깁니다', async () => {
    const output = await read(pptxProcessor, buildPptx([{ title: '도서관 이용 안내', lines: ['대출 기간은 14일입니다.', '예약은 3권까지입니다.'], notes: '연체료 질문이 자주 나옵니다.' }, { title: '반납 방법', lines: ['무인 반납함은 24시간 엽니다.'] }]))
    expect(output.method).toBe('slides')
    expect(output.pages).toBe(2)
    expect(output.text).toBe(
      ['<!-- p.1 -->', '## 도서관 이용 안내', '- 대출 기간은 14일입니다.\n- 예약은 3권까지입니다.', '### 메모', '연체료 질문이 자주 나옵니다.', '<!-- p.2 -->', '## 반납 방법', '무인 반납함은 24시간 엽니다.'].join('\n\n'),
    )
  })

  it('슬라이드 순서는 파일 번호가 아니라 목차를 따르고, 쪽 번호 자리는 빼고, 묶음 안의 도형과 표를 읽습니다', async () => {
    const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
    const shape = (text: string, placeholder = ''): string => `<p:sp><p:nvSpPr><p:cNvPr id="2" name=""/><p:cNvSpPr/><p:nvPr>${placeholder}</p:nvPr></p:nvSpPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`
    const slide = (inner: string): string => `<p:sld ${NS}><p:cSld><p:spTree>${inner}</p:spTree></p:cSld></p:sld>`
    const table = '<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>회원 등급</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>대출 권수</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>우수</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>10</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>'
    const bytes = zipDeterministic([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'ppt/presentation.xml', data: `<p:presentation ${NS}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>` },
      {
        name: 'ppt/_rels/presentation.xml.rels',
        data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://x/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="http://x/slide" Target="slides/slide2.xml"/></Relationships>',
      },
      { name: 'ppt/slides/slide1.xml', data: slide(`${shape('나중 슬라이드', '<p:ph type="title"/>')}<p:grpSp>${shape('묶음 안의 글: 예약')}</p:grpSp>${shape('7', '<p:ph type="sldNum"/>')}`) },
      { name: 'ppt/slides/slide2.xml', data: slide(`${shape('먼저 슬라이드', '<p:ph type="ctrTitle"/>')}${table}`) },
    ])
    const output = await read(pptxProcessor, bytes)
    expect(output.text).toBe(
      ['<!-- p.1 -->', '## 먼저 슬라이드', '| 회원 등급 | 대출 권수 |\n| --- | --- |\n| 우수 | 10 |', '<!-- p.2 -->', '## 나중 슬라이드', '묶음 안의 글: 예약'].join('\n\n'),
    )
  })

  it('목차가 없으면 손상', async () => {
    expect((await failureOf(() => read(pptxProcessor, zipDeterministic([{ name: 'ppt/slides/slide1.xml', data: '<a/>' }])))).reason).toBe('corrupt')
  })
})

describe('DOCX 처리기(mammoth)', () => {
  it('제목, 문단, 표를 마크다운으로 옮깁니다', async () => {
    const output = await read(docxProcessor, buildDocx([{ type: 'heading', level: 1, text: '연체료 규정' }, { type: 'paragraph', text: '하루에 100원 <상한 10000원> & 예외' }, { type: 'heading', level: 2, text: '회원 등급' }, { type: 'table', rows: [['등급', '권수'], ['우수', '10']] }]))
    expect(output.method).toBe('text')
    expect(output.text).toBe('# 연체료 규정\n\n하루에 100원 <상한 10000원> & 예외\n\n## 회원 등급\n\n| 등급 | 권수 |\n| --- | --- |\n| 우수 | 10 |')
  })

  it('본문이 없거나 zip 이 아니면 손상, 조각이 깨졌으면(CRC) mammoth 에 넘기기 전에 손상', async () => {
    expect((await failureOf(() => read(docxProcessor, zipDeterministic([{ name: 'a.txt', data: '회원' }])))).reason).toBe('corrupt')
    expect((await failureOf(() => read(docxProcessor, new Uint8Array(Buffer.from('워드 문서가 아닙니다'))))).reason).toBe('corrupt')
    const valid = buildDocx([{ type: 'paragraph', text: '연체료' }])
    const broken = valid.slice()
    // 첫 항목의 압축된 바이트 한가운데를 바꿉니다(끝 목록은 멀쩡합니다).
    const view = new DataView(broken.buffer)
    const dataStart = 30 + view.getUint16(26, true) + view.getUint16(28, true)
    const at = dataStart + Math.floor(view.getUint32(18, true) / 2)
    broken[at] = (broken[at] as number) ^ 0x55
    expect((await failureOf(() => read(docxProcessor, broken))).reason).toBe('corrupt')
  })

  it('mammoth 가 내는 HTML 을 마크다운으로 옮깁니다(목록, 링크, 줄바꿈, 그림의 대체 글, 칸 안의 표)', () => {
    expect(htmlToMarkdown('<h2>예약</h2><p>첫 줄<br />둘째 줄 &amp; <strong>굵게</strong></p><ul><li>대출</li><li>반납<ol><li>무인 반납함</li></ol></li></ul><p><a href="https://library.example/rules">규정 보기</a> <a href="javascript:alert(1)">함정</a></p><p><img alt="열람실 지도" src="" /></p>')).toBe(
      '## 예약\n\n첫 줄\n둘째 줄 & 굵게\n\n- 대출\n- 반납\n  1. 무인 반납함\n\n[규정 보기](https://library.example/rules) 함정\n\n[그림: 열람실 지도]',
    )
    expect(htmlToMarkdown('<table><tr><td><p>바깥</p><table><tr><td><p>안1</p></td><td><p>안2</p></td></tr></table></td><td><p>옆</p></td></tr></table>')).toBe('| 바깥<br>안1 / 안2 | 옆 |\n| --- | --- |')
  })
})

describe('글 정리와 품질', () => {
  it('NFC 로 정규화하고 줄 끝을 통일하고 끝의 빈 줄을 걷어 냅니다', () => {
    expect(normalizeText(`\ufeff${'연체료'.normalize('NFD')}\r\n둘째 줄\r셋째 줄\n\n\n  `)).toBe('연체료\n둘째 줄\n셋째 줄\n')
    expect(normalizeText(' \n\n')).toBe('')
  })

  it('글자 수는 공백과 줄바꿈을 빼고 셉니다(쪽 표지도 빼고)', () => {
    expect(countChars('연체료 100원\n')).toBe(7)
    expect(countChars('📚 책')).toBe(2)
    expect(withoutPageMarkers(`${pageMarker(1)}\n\n대출\n\n${pageMarker(12)}\n`).trim()).toBe('대출')
  })

  it('품질: 글이 없으면 나쁨, 깨진 글자 비율, 글자 수 대비 크기, 줄여 적음', () => {
    const base = { content: '대출 기간은 14일입니다.', chars: 11, sizeBytes: 40, mayBeScanned: false, truncated: false, lossy: false }
    expect(assessQuality(base)).toBe('good')
    expect(assessQuality({ ...base, content: '', chars: 0 })).toBe('poor')
    expect(assessQuality({ ...base, lossy: true })).toBe('fair')
    expect(assessQuality({ ...base, truncated: true })).toBe('fair')
    expect(assessQuality({ ...base, content: '대출 \ufffd\ufffd\ufffd 14일', chars: 8 })).toBe('poor')
    const long = '연체료 안내 '.repeat(200)
    expect(assessQuality({ ...base, content: `${long}\ufffd`, chars: countChars(long) + 1 })).toBe('good')
    // 스캔 문서 모양: 파일은 큰데 글자가 거의 없음.
    expect(assessQuality({ ...base, mayBeScanned: true, sizeBytes: 5 * 1024 * 1024, pages: 10, emptyPages: 0 })).toBe('poor')
    expect(assessQuality({ ...base, mayBeScanned: true, sizeBytes: 300 * 1024, chars: 100, pages: 10, emptyPages: 0 })).toBe('fair')
    expect(assessQuality({ ...base, mayBeScanned: true, pages: 10, emptyPages: 6 })).toBe('poor')
    expect(assessQuality({ ...base, mayBeScanned: true, pages: 10, emptyPages: 3 })).toBe('fair')
    // 같은 크기라도 글이 그림으로 들어 있을 수 없는 형식에는 크기 기준을 걸지 않습니다.
    expect(assessQuality({ ...base, sizeBytes: 5 * 1024 * 1024 })).toBe('good')
  })

  it('표의 칸에 든 세로줄과 줄바꿈이 표를 깨지 않습니다', () => {
    expect(markdownTable([['a|b', '줄1\n줄2'], ['c']])).toBe('| a\\|b | 줄1<br>줄2 |\n| --- | --- |\n| c |  |')
    expect(markdownTable([])).toBe('')
  })
})
