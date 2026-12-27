/**
 * 글이 든 작은 PDF 만들기(시험 자료용). 글꼴 파일 없이 씁니다.
 *
 *   영문 줄   표준 글꼴 Helvetica(Type1, 파일에 넣지 않음)
 *   한글 줄   Type0 글꼴 + Identity-H. 코드 = UTF-16 코드 단위이고, ToUnicode 대응표를 파일 안에 넣어
 *             바깥의 글자 대응표(cMap) 없이도 글을 뽑을 수 있습니다. 글꼴 모양은 넣지 않으므로
 *             화면에 그리면 한글이 제 모양으로 보이지 않을 수 있습니다(글 뽑기 시험용입니다).
 *   koreanEncoding: 'UniKS-UCS2-H' 를 주면 미리 정의된 대응표 이름을 씁니다(Adobe-Korea1). 이 파일은
 *             읽는 쪽에 로컬 cMap 경로가 있어야 글이 나옵니다(네트워크 없이 읽는지 시험하는 본보기).
 *
 * password 를 주면 표준 보안 처리기(RC4 40비트, R2)로 암호를 겁니다 — '암호가 걸린 파일'의 본보기입니다.
 * 같은 입력이면 같은 바이트가 나옵니다(만든 날짜와 문서 ID 고정, 압축 없음).
 */
import { createHash } from 'node:crypto'

export interface PdfOptions {
  /** 쪽마다의 줄 */
  pages: string[][]
  title?: string
  /** 사용자 암호. 주면 암호가 걸립니다 */
  password?: string
  koreanEncoding?: 'Identity-H' | 'UniKS-UCS2-H'
}

const PAD = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe,
  0x64, 0x53, 0x69, 0x7a,
])

function md5(...parts: Uint8Array[]): Uint8Array {
  const hash = createHash('md5')
  for (const part of parts) hash.update(part)
  return new Uint8Array(hash.digest())
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256)
  for (let i = 0; i < 256; i += 1) s[i] = i
  let j = 0
  for (let i = 0; i < 256; i += 1) {
    j = (j + (s[i] as number) + (key[i % key.length] as number)) & 0xff
    const t = s[i] as number
    s[i] = s[j] as number
    s[j] = t
  }
  const out = new Uint8Array(data.length)
  let a = 0
  let b = 0
  for (let n = 0; n < data.length; n += 1) {
    a = (a + 1) & 0xff
    b = (b + (s[a] as number)) & 0xff
    const t = s[a] as number
    s[a] = s[b] as number
    s[b] = t
    out[n] = (data[n] as number) ^ (s[((s[a] as number) + (s[b] as number)) & 0xff] as number)
  }
  return out
}

function padPassword(password: string): Uint8Array {
  const out = new Uint8Array(32)
  const bytes = Buffer.from(password, 'latin1').subarray(0, 32)
  out.set(bytes)
  out.set(PAD.subarray(0, 32 - bytes.length), bytes.length)
  return out
}

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex').toUpperCase()
}

function isAscii(text: string): boolean {
  return /^[\x20-\x7e]*$/.test(text)
}

function utf16Hex(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i += 1) out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0')
  return out
}

function literal(text: string): string {
  return `(${text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')})`
}

function toUnicodeCMap(highBytes: number[]): string {
  const ranges = highBytes.map((high) => {
    const h = high.toString(16).toUpperCase().padStart(2, '0')
    return `<${h}00> <${h}FF> <${h}00>`
  })
  const chunks: string[] = []
  for (let at = 0; at < ranges.length; at += 100) {
    const part = ranges.slice(at, at + 100)
    chunks.push(`${part.length} beginbfrange\n${part.join('\n')}\nendbfrange`)
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    ...chunks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n')
}

export function buildPdf(options: PdfOptions): Uint8Array {
  const encoding = options.koreanEncoding ?? 'Identity-H'
  const fileId = md5(Buffer.from(`ragdb-fixture:${options.title ?? ''}:${options.pages.length}`, 'utf8'))

  // 암호 열쇠(알고리즘 3.2~3.4, R2)
  let encryptionKey: Uint8Array | null = null
  let ownerEntry: Uint8Array | null = null
  let userEntry: Uint8Array | null = null
  const permissions = -4
  if (options.password !== undefined) {
    const user = padPassword(options.password)
    const ownerKey = md5(padPassword(`${options.password}-owner`)).subarray(0, 5)
    ownerEntry = rc4(ownerKey, user)
    const p = new Uint8Array(4)
    new DataView(p.buffer).setInt32(0, permissions, true)
    encryptionKey = md5(user, ownerEntry, p, fileId).subarray(0, 5)
    userEntry = rc4(encryptionKey, PAD)
  }
  const encryptFor = (objectNo: number, data: Uint8Array): Uint8Array => {
    if (encryptionKey === null) return data
    const tail = Uint8Array.from([objectNo & 0xff, (objectNo >> 8) & 0xff, (objectNo >> 16) & 0xff, 0, 0])
    return rc4(md5(encryptionKey, tail).subarray(0, 10), data)
  }

  // 객체 번호: 1 Catalog, 2 Pages, 3 Helvetica, 4 Type0, 5 CIDFont, 6 FontDescriptor, 7 ToUnicode, 8 Info, 9.. 쪽과 내용
  const pageCount = options.pages.length
  const firstPageNo = 9
  const encryptNo = firstPageNo + pageCount * 2
  const objects = new Map<number, Uint8Array>()
  const text = (value: string): Uint8Array => Buffer.from(value, 'latin1')
  const stream = (objectNo: number, dict: string, body: Uint8Array): Uint8Array => {
    const data = encryptFor(objectNo, body)
    return Buffer.concat([text(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, text('\nendstream')])
  }
  const stringObject = (objectNo: number, value: string): string => {
    if (encryptionKey === null) return isAscii(value) ? literal(value) : `<FEFF${utf16Hex(value)}>`
    const plain = isAscii(value) ? Buffer.from(value, 'latin1') : Buffer.from(`FEFF${utf16Hex(value)}`, 'hex')
    return `<${hex(encryptFor(objectNo, plain))}>`
  }

  const highBytes = new Set<number>()
  const pageRefs: string[] = []
  options.pages.forEach((lines, index) => {
    const pageNo = firstPageNo + index * 2
    const contentNo = pageNo + 1
    pageRefs.push(`${pageNo} 0 R`)
    const ops: string[] = ['BT', '14 TL', '72 770 Td']
    for (const line of lines) {
      if (isAscii(line)) {
        ops.push('/F1 11 Tf', `${literal(line)} Tj`, 'T*')
      } else {
        for (let i = 0; i < line.length; i += 1) highBytes.add(line.charCodeAt(i) >> 8)
        ops.push('/F2 11 Tf', `<${utf16Hex(line)}> Tj`, 'T*')
      }
    }
    ops.push('ET')
    objects.set(pageNo, text(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNo} 0 R >>`))
    objects.set(contentNo, stream(contentNo, '', text(ops.join('\n'))))
  })

  objects.set(1, text('<< /Type /Catalog /Pages 2 0 R >>'))
  objects.set(2, text(`<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageCount} >>`))
  objects.set(3, text('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'))
  if (encoding === 'Identity-H') {
    objects.set(4, text('<< /Type /Font /Subtype /Type0 /BaseFont /RagdbFixtureGothic /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 7 0 R >>'))
    objects.set(5, text('<< /Type /Font /Subtype /CIDFontType2 /BaseFont /RagdbFixtureGothic /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R /DW 1000 /CIDToGIDMap /Identity >>'))
  } else {
    objects.set(4, text('<< /Type /Font /Subtype /Type0 /BaseFont /HYGoThic-Medium /Encoding /UniKS-UCS2-H /DescendantFonts [5 0 R] >>'))
    objects.set(5, text('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HYGoThic-Medium /CIDSystemInfo << /Registry (Adobe) /Ordering (Korea1) /Supplement 2 >> /FontDescriptor 6 0 R /DW 1000 >>'))
  }
  // CIDSystemInfo 의 글자값은 암호가 걸려도 그대로 둡니다(대부분의 처리기가 이 값을 풀지 않고 읽습니다) — 암호 본보기는 한글 줄을 쓰지 않습니다.
  const fontName = encoding === 'Identity-H' ? 'RagdbFixtureGothic' : 'HYGoThic-Medium'
  objects.set(6, text(`<< /Type /FontDescriptor /FontName /${fontName} /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>`))
  objects.set(7, stream(7, '', text(toUnicodeCMap([...highBytes].sort((a, b) => a - b)))))
  objects.set(8, text(`<< /Title ${stringObject(8, options.title ?? '')} /Producer ${stringObject(8, 'ragdb fixture generator')} /CreationDate ${stringObject(8, 'D:20260105000000Z')} >>`))
  if (encryptionKey !== null && ownerEntry !== null && userEntry !== null) {
    objects.set(encryptNo, text(`<< /Filter /Standard /V 1 /R 2 /O <${hex(ownerEntry)}> /U <${hex(userEntry)}> /P ${permissions} >>`))
  }

  const numbers = [...objects.keys()].sort((a, b) => a - b)
  const chunks: Uint8Array[] = [Buffer.from('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n', 'latin1')]
  let offset = chunks[0]?.length ?? 0
  const offsets = new Map<number, number>()
  for (const no of numbers) {
    const chunk = Buffer.concat([text(`${no} 0 obj\n`), objects.get(no) as Uint8Array, text('\nendobj\n')])
    offsets.set(no, offset)
    offset += chunk.length
    chunks.push(chunk)
  }
  const size = (numbers[numbers.length - 1] as number) + 1
  let xref = `xref\n0 ${size}\n0000000000 65535 f \n`
  for (let no = 1; no < size; no += 1) {
    const at = offsets.get(no)
    xref += at === undefined ? '0000000000 65535 f \n' : `${String(at).padStart(10, '0')} 00000 n \n`
  }
  const trailer =
    `trailer\n<< /Size ${size} /Root 1 0 R /Info 8 0 R /ID [<${hex(fileId)}> <${hex(fileId)}>]` +
    (encryptionKey === null ? '' : ` /Encrypt ${encryptNo} 0 R`) +
    ` >>\nstartxref\n${offset}\n%%EOF\n`
  chunks.push(text(xref), text(trailer))
  return new Uint8Array(Buffer.concat(chunks))
}
