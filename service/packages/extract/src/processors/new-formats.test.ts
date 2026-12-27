/**
 * 넓힌 형식의 시험 — 옛 한글(HWP 5.x), HTML(글만), 바로가기, zip 압축 파일(목록과 꺼내기).
 * 문서는 시험 도우미가 코드로 만듭니다(한글 프로그램을 띄우지 않습니다).
 */
import { buildCfb, buildHwp, buildHwpSection, zipDeterministic } from '@ragdb/testkit'
import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { archiveListingText, openArchive, safeMemberPath } from '../archive.ts'
import { openCfb } from '../cfb.ts'
import { detectFormat } from '../detect.ts'
import { ReadFailure } from '../failure.ts'
import { DEFAULT_LIMITS, type ExtractLimits } from '../limits.ts'
import { archiveProcessor } from './archive.ts'
import { htmlProcessor, htmlToText } from './html.ts'
import { hwpProcessor, paragraphsOfSection } from './hwp.ts'
import { shortcutProcessor, shortcutUrlFromText } from './shortcut.ts'
import type { ExtractProcessor, ProcessorOutput } from './types.ts'

const utf8 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'))
const read = (processor: ExtractProcessor, bytes: Uint8Array, fileName: string, limits: Partial<ExtractLimits> = {}): Promise<ProcessorOutput> =>
  processor.read({ bytes, fileName, format: processor.info.formats[0] as string, limits: { ...DEFAULT_LIMITS, ...limits } })

async function failureOf(run: () => Promise<unknown> | unknown): Promise<ReadFailure> {
  try {
    await run()
  } catch (error) {
    if (error instanceof ReadFailure) return error
    throw error
  }
  throw new Error('읽기 실패가 나야 합니다')
}

describe('복합 문서(CFB) 읽기', () => {
  it('작은 흐름(mini stream)과 큰 흐름, 폴더 안의 흐름을 읽습니다', () => {
    const big = new Uint8Array(9000).map((_, at) => at % 251)
    const cfb = openCfb(buildCfb([{ path: 'FileHeader', data: utf8('머리') }, { path: 'BodyText/Section0', data: big }, { path: 'BodyText/Section1', data: utf8('둘째') }]), { maxStreamBytes: 1 << 20 })
    expect(cfb.entries.map((entry) => entry.path)).toEqual(['BodyText', 'BodyText/Section0', 'BodyText/Section1', 'FileHeader'])
    expect(Buffer.from(cfb.read('FileHeader')).toString('utf8')).toBe('머리')
    expect(Buffer.from(cfb.read('BodyText/Section1')).toString('utf8')).toBe('둘째')
    expect(cfb.read('BodyText/Section0')).toEqual(big)
  })

  it('머리글만 있고 내용이 깨진 파일은 손상, 흐름이 상한을 넘으면 너무 큼', async () => {
    const fake = new Uint8Array(2048)
    fake.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
    expect((await failureOf(() => openCfb(fake, { maxStreamBytes: 1000 }))).reason).toBe('corrupt')
    const cfb = openCfb(buildCfb([{ path: 'A', data: new Uint8Array(5000) }]), { maxStreamBytes: 1000 })
    expect((await failureOf(() => cfb.read('A'))).reason).toBe('too-large')
  })
})

describe('옛 한글(HWP 5.x) 처리기', () => {
  const paragraphs = ['도서관 대출 규정', '제1조(목적) 이 규정은 대출과 반납을 정한다.', '연체료는\t하루 100원이다.']

  it('압축된 본문 구역에서 문단 글을 차례로 읽습니다(개체 자리 표시와 탭 제어를 건너뜀)', async () => {
    const output = await read(hwpProcessor, buildHwp(paragraphs), '옛 대출 규정.hwp')
    expect(output.method).toBe('hwp')
    expect(output.text).toBe('도서관 대출 규정\n\n제1조(목적) 이 규정은 대출과 반납을 정한다.\n\n연체료는\t하루 100원이다.')
  })

  it('압축하지 않은 문서와 구역이 여럿인 문서(번호 순서), 4KB 를 넘는 구역도 읽습니다', async () => {
    const long = Array.from({ length: 400 }, (_, at) => `문단 ${at + 1}: 예약 보관 기간은 3일입니다.`)
    const output = await read(hwpProcessor, buildHwp([['첫 구역'], long, ['셋째 구역']], { compressed: false }), '여러 구역.hwp')
    const lines = output.text.split('\n\n')
    expect(lines[0]).toBe('첫 구역')
    expect(lines[400]).toBe('문단 400: 예약 보관 기간은 3일입니다.')
    expect(lines[401]).toBe('셋째 구역')
  })

  it('암호 문서는 암호, 배포용 문서는 미지원, 5.x 가 아닌 판은 미지원, 깨진 문서는 손상', async () => {
    expect((await failureOf(() => read(hwpProcessor, buildHwp(paragraphs, { password: true }), 'a.hwp'))).reason).toBe('password')
    const distribution = await failureOf(() => read(hwpProcessor, buildHwp(paragraphs, { distribution: true }), 'a.hwp'))
    expect(distribution.reason).toBe('unsupported')
    expect(distribution.message).toContain('배포용')
    expect((await failureOf(() => read(hwpProcessor, buildHwp(paragraphs, { version: [3, 0, 0, 0] }), 'a.hwp'))).reason).toBe('unsupported')
    const noBody = buildCfb([{ path: 'FileHeader', data: buildHwp(['x']).subarray(0, 0) }])
    expect((await failureOf(() => read(hwpProcessor, noBody, 'a.hwp'))).reason).toBe('corrupt')
    const broken = buildHwp(paragraphs)
    // 압축된 구역의 내용을 망가뜨립니다(작은 흐름 영역).
    const bad = buildCfb([{ path: 'FileHeader', data: openCfb(broken, { maxStreamBytes: 1 << 20 }).read('FileHeader') }, { path: 'BodyText/Section0', data: new Uint8Array(300).fill(0xff) }])
    expect((await failureOf(() => read(hwpProcessor, bad, 'a.hwp'))).reason).toBe('corrupt')
  })

  it('구역을 풀 때 상한을 넘으면 너무 큼', async () => {
    const huge = Array.from({ length: 2000 }, () => '가'.repeat(100))
    const failure = await failureOf(() => read(hwpProcessor, buildHwp(huge), 'a.hwp', { zipMaxEntryBytes: 10_000 }))
    expect(failure.reason).toBe('too-large')
  })

  it('레코드가 구역 밖으로 나가면 손상', () => {
    const section = buildHwpSection(['가나다'])
    expect(() => paragraphsOfSection(section.subarray(0, section.length - 3))).toThrow(ReadFailure)
  })

  it('판별: 복합 문서 머리글 + .hwp 는 hwp 처리기로 갑니다', async () => {
    expect(await detectFormat({ fileName: '규정.hwp', head: buildHwp(['가']).subarray(0, 4096) })).toEqual({ outcome: 'read', format: 'hwp' })
  })
})

describe('HTML 처리기(글만)', () => {
  it('꼬리표·스크립트·스타일을 걷고 글만 남깁니다', async () => {
    const html = `<!doctype html><html><head><title>반납 안내</title><style>p{color:red}</style><script>alert('x')</script></head>
<body><h1>반납 안내</h1><p>반납은 <b>대출한 도서관</b>에서 합니다.&nbsp;연체료 &amp; 예약</p><!-- 숨은 글 -->
<ul><li>평일 9시</li><li>주말 &#44032;&#xB2A5;</li></ul><table><tr><td>구분</td><td>기간</td></tr></table><img src="a.png" alt="열람실"><a href="https://library.example/x">자세히</a></body></html>`
    const output = await read(htmlProcessor, utf8(html), '안내.html')
    expect(output.method).toBe('text')
    expect(output.text).toBe('반납 안내\n\n반납은 대출한 도서관에서 합니다. 연체료 & 예약\n\n평일 9시\n주말 가능\n\n구분\t기간\n[그림: 열람실] 자세히')
    expect(output.text).not.toContain('alert')
    expect(output.text).not.toContain('library.example')
  })

  it('닫히지 않은 script 뒤의 글은 버립니다', () => {
    expect(htmlToText('<p>앞</p><script>var a = "<p>뒤</p>"')).toBe('앞')
  })

  it('판별: .html · .htm 은 html 처리기로 갑니다', async () => {
    expect(await detectFormat({ fileName: 'a.HTM', head: utf8('<html></html>') })).toEqual({ outcome: 'read', format: 'html' })
  })
})

describe('바로가기 처리기', () => {
  it('.url 의 주소를 적습니다', async () => {
    const output = await read(shortcutProcessor, utf8('[InternetShortcut]\r\nURL=https://docs.library.example/rules\r\nIconIndex=0\r\n'), '규정.url')
    expect(output.text.split('\n').slice(0, 2)).toEqual(['바로가기', '가리키는 주소: https://docs.library.example/rules'])
    expect(shortcutUrlFromText(output.text)).toBe('https://docs.library.example/rules')
  })

  it('.gdoc(JSON)의 url, 없으면 doc_id 로 만든 주소. 계정 메일은 옮기지 않습니다', async () => {
    const withUrl = await read(shortcutProcessor, utf8('{"url": "https://docs.google.com/document/d/EXAMPLEexample123/edit", "email": "kim@library.example"}'), '회의록.gdoc')
    expect(shortcutUrlFromText(withUrl.text)).toBe('https://docs.google.com/document/d/EXAMPLEexample123/edit')
    expect(withUrl.text).not.toContain('kim@library.example')
    const withId = await read(shortcutProcessor, utf8('{"doc_id": "EXAMPLEexample123", "email": "kim@library.example"}'), '통계.gsheet')
    expect(shortcutUrlFromText(withId.text)).toBe('https://docs.google.com/spreadsheets/d/EXAMPLEexample123')
  })

  it('.webloc 과 주소가 없는 바로가기', async () => {
    const webloc = await read(shortcutProcessor, utf8('<?xml version="1.0"?><plist version="1.0"><dict><key>URL</key><string>https://library.example/a?x=1&amp;y=2</string></dict></plist>'), 'a.webloc')
    expect(shortcutUrlFromText(webloc.text)).toBe('https://library.example/a?x=1&y=2')
    const none = await read(shortcutProcessor, utf8('{"nothing": true}'), 'a.gdoc')
    expect(shortcutUrlFromText(none.text)).toBeNull()
    expect(none.text).toContain('가리키는 주소를 찾지 못했습니다')
  })

  it('판별: .url · .gdoc 은 shortcut, 보통 글에서는 주소를 읽지 않습니다', async () => {
    expect(await detectFormat({ fileName: 'a.url', head: utf8('[InternetShortcut]') })).toEqual({ outcome: 'read', format: 'shortcut' })
    expect(await detectFormat({ fileName: 'a.gslides', head: utf8('{}') })).toEqual({ outcome: 'read', format: 'shortcut' })
    expect(shortcutUrlFromText('가리키는 주소: https://x.example')).toBeNull()
  })
})

describe('zip 압축 파일', () => {
  const sample = zipDeterministic([
    { name: '2025/대출 통계.txt', data: '2025년 대출 통계\n' },
    { name: '2025/빈 파일.txt', data: '' },
    { name: '설정/.env', data: 'A=1\n' },
  ])

  it('처리기는 안의 목록을 글로 적습니다(읽은 방법 archive)', async () => {
    const output = await read(archiveProcessor, sample, '2025 자료.zip')
    expect(output.method).toBe('archive')
    expect(output.text).toContain('압축 파일 — 안의 파일 3개(꺼내지 않는 것 1개)')
    expect(output.text).toContain('- 2025/대출 통계.txt (')
    expect(output.text).toContain('- 2025/빈 파일.txt (0바이트) — 꺼내지 않음: 0바이트 파일')
  })

  it('안의 파일을 꺼냅니다. 폴더 항목은 빠집니다', () => {
    const archive = openArchive(sample, DEFAULT_LIMITS)
    expect(archive.members.map((member) => [member.path, member.skip?.reason ?? null])).toEqual([['2025/대출 통계.txt', null], ['2025/빈 파일.txt', 'empty'], ['설정/.env', null]])
    expect(Buffer.from(archive.read(archive.members[0] as never)).toString('utf8')).toBe('2025년 대출 통계\n')
  })

  it('밖을 가리키는 경로(.. · 절대 경로 · 드라이브 글자 · 역슬래시)는 꺼내지 않습니다', () => {
    expect(safeMemberPath('../밖.txt')).toBeNull()
    expect(safeMemberPath('a/../../밖.txt')).toBeNull()
    expect(safeMemberPath('/etc/passwd')).toBeNull()
    expect(safeMemberPath('C:/Windows/x.txt')).toBeNull()
    expect(safeMemberPath('..\\..\\밖.txt')).toBeNull()
    expect(safeMemberPath('a//b.txt')).toBeNull()
    expect(safeMemberPath('a\0b.txt')).toBeNull()
    expect(safeMemberPath('안/글.txt')).toBe('안/글.txt')
    expect(safeMemberPath('안\\글.txt')).toBe('안/글.txt')
    const evil = zipSync({ '../밖.txt': utf8('x'), '안/글.txt': utf8('y'), '/abs.txt': utf8('z') })
    const archive = openArchive(evil, DEFAULT_LIMITS)
    expect(archive.members.map((member) => member.path)).toEqual(['안/글.txt'])
    expect(archive.unsafeCount).toBe(2)
    expect(archiveListingText(archive)).not.toContain('밖.txt')
  })

  it('한도: 파일 하나의 크기, 꺼내는 수, 풀린 크기의 합, 항목 수', async () => {
    const files = zipSync({ 'a.txt': utf8('가'.repeat(100)), 'b.txt': utf8('나'.repeat(100)), 'c.txt': utf8('다') })
    const bySize = openArchive(files, { ...DEFAULT_LIMITS, zipMaxEntryBytes: 100 })
    expect(bySize.members.map((member) => member.skip?.reason ?? null)).toEqual(['too-large', 'too-large', null])
    const byCount = openArchive(files, { ...DEFAULT_LIMITS, archiveMaxMembers: 1 })
    expect(byCount.members.map((member) => member.skip?.reason ?? null)).toEqual([null, 'too-many', 'too-many'])
    const byTotal = openArchive(files, { ...DEFAULT_LIMITS, zipMaxTotalBytes: 350 })
    expect(byTotal.members.map((member) => member.skip?.reason ?? null)).toEqual([null, 'too-large', null])
    expect((await failureOf(() => openArchive(files, { ...DEFAULT_LIMITS, zipMaxEntries: 2 }))).reason).toBe('too-large')
  })

  it('암호가 걸린 항목이 있으면 압축 파일 전체가 암호로 실패합니다', async () => {
    const locked = Uint8Array.from(zipSync({ 'a.txt': utf8('비밀') }))
    const view = new DataView(locked.buffer)
    // 일반 목적 비트의 0번(암호)을 켭니다: 항목 머리(6)와 끝 목록의 줄(8).
    for (let at = 0; at + 4 <= locked.length; at += 1) {
      const signature = view.getUint32(at, true)
      if (signature === 0x04034b50) view.setUint16(at + 6, view.getUint16(at + 6, true) | 1, true)
      if (signature === 0x02014b50) view.setUint16(at + 8, view.getUint16(at + 8, true) | 1, true)
    }
    expect((await failureOf(() => openArchive(locked, DEFAULT_LIMITS))).reason).toBe('password')
    expect((await failureOf(() => read(archiveProcessor, locked, 'a.zip'))).reason).toBe('password')
  })

  it('CP949 로 적힌 이름(UTF-8 표시 없음)을 읽습니다', () => {
    const zip = Uint8Array.from(zipSync({ 'XXXX.txt': utf8('x') }))
    // '한글' 의 CP949 바이트: C7 D1 B1 DB
    const name = [0xc7, 0xd1, 0xb1, 0xdb]
    for (let at = 0; at + 4 <= zip.length; at += 1) {
      if (zip[at] === 0x58 && zip[at + 1] === 0x58 && zip[at + 2] === 0x58 && zip[at + 3] === 0x58) zip.set(name, at)
    }
    const view = new DataView(zip.buffer)
    for (let at = 0; at + 4 <= zip.length; at += 1) {
      const signature = view.getUint32(at, true)
      if (signature === 0x04034b50) view.setUint16(at + 6, view.getUint16(at + 6, true) & ~0x0800, true)
      if (signature === 0x02014b50) view.setUint16(at + 8, view.getUint16(at + 8, true) & ~0x0800, true)
    }
    expect(openArchive(zip, DEFAULT_LIMITS).members.map((member) => member.path)).toEqual(['한글.txt'])
  })
})

describe('csv · json · yaml 은 글로 읽습니다', () => {
  it('판별 결과가 글·코드 처리기입니다', async () => {
    expect(await detectFormat({ fileName: '대출.csv', head: utf8('이름,권수\n김,3\n') })).toEqual({ outcome: 'read', format: 'text' })
    expect(await detectFormat({ fileName: 'a.json', head: utf8('{"a":1}') })).toEqual({ outcome: 'read', format: 'code' })
    expect(await detectFormat({ fileName: 'a.yaml', head: utf8('a: 1\n') })).toEqual({ outcome: 'read', format: 'code' })
    expect(await detectFormat({ fileName: 'a.yml', head: utf8('a: 1\n') })).toEqual({ outcome: 'read', format: 'code' })
  })
})
