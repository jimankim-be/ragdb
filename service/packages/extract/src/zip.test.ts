/**
 * zip 을 상한 안에서 읽기의 시험 — 항목 수·풀린 크기의 상한, 크기를 속인 압축 폭탄, CRC, 암호, 모르는 압축 방식.
 */
import { zipDeterministic } from '@ragdb/testkit'
import { describe, expect, it } from 'vitest'
import { ReadFailure } from './failure.ts'
import { DEFAULT_LIMITS } from './limits.ts'
import { looksLikeZip, openZip, resolvePartPath, type ZipLimits } from './zip.ts'

const LIMITS: ZipLimits = { zipMaxEntries: DEFAULT_LIMITS.zipMaxEntries, zipMaxEntryBytes: DEFAULT_LIMITS.zipMaxEntryBytes, zipMaxTotalBytes: DEFAULT_LIMITS.zipMaxTotalBytes }

function failureOf(run: () => unknown): ReadFailure {
  try {
    run()
  } catch (error) {
    if (error instanceof ReadFailure) return error
    throw error
  }
  throw new Error('읽기 실패가 나야 합니다')
}

/** 끝 목록(중앙 디렉터리)에서 이름이 name 인 줄의 시작 위치 */
function centralOffsetOf(bytes: Uint8Array, name: string): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const wanted = Buffer.from(name, 'utf8')
  for (let at = 0; at + 46 <= bytes.length; at += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) continue
    const nameLength = view.getUint16(at + 28, true)
    if (nameLength === wanted.length && Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).equals(wanted)) return at
  }
  throw new Error(`목록에 없는 이름: ${name}`)
}

function patched(bytes: Uint8Array, change: (view: DataView, copy: Uint8Array) => void): Uint8Array {
  const copy = bytes.slice()
  change(new DataView(copy.buffer), copy)
  return copy
}

const repeated = '연체료는 하루에 100원입니다. '.repeat(2000)

describe('zip 읽기', () => {
  it('압축한 항목과 그대로 넣은 항목을 읽고, 한글 이름과 대소문자가 다른 이름을 찾습니다', () => {
    const bytes = zipDeterministic([
      { name: 'mimetype', data: 'application/hwp+zip', store: true },
      { name: 'Contents/대출 규정.xml', data: repeated },
      { name: 'Word/Document.xml', data: '<w/>' },
    ])
    expect(looksLikeZip(bytes)).toBe(true)
    const archive = openZip(bytes, LIMITS)
    expect(archive.entries.map((entry) => entry.name)).toEqual(['mimetype', 'Contents/대출 규정.xml', 'Word/Document.xml'])
    expect(archive.readText('mimetype')).toBe('application/hwp+zip')
    expect(archive.readText('Contents/대출 규정.xml')).toBe(repeated)
    expect(archive.has('word/document.xml')).toBe(true)
    expect(archive.has('word/styles.xml')).toBe(false)
    expect(archive.inflatedBytes).toBe(Buffer.byteLength('application/hwp+zip') + Buffer.byteLength(repeated))
  })

  it('목록을 읽을 때는 아무것도 풀지 않습니다', () => {
    const archive = openZip(zipDeterministic([{ name: 'a.xml', data: repeated }]), LIMITS)
    expect(archive.inflatedBytes).toBe(0)
  })

  it('항목 수가 상한을 넘으면 너무 큼', () => {
    const bytes = zipDeterministic(Array.from({ length: 6 }, (_unused, index) => ({ name: `예약/${index}.txt`, data: '예약' })))
    expect(failureOf(() => openZip(bytes, { ...LIMITS, zipMaxEntries: 5 })).reason).toBe('too-large')
    expect(openZip(bytes, { ...LIMITS, zipMaxEntries: 6 }).entries).toHaveLength(6)
  })

  it('항목 하나의 풀린 크기가 상한을 넘으면 풀지 않고 너무 큼', () => {
    const size = Buffer.byteLength(repeated)
    const archive = openZip(zipDeterministic([{ name: 'big.xml', data: repeated }]), { ...LIMITS, zipMaxEntryBytes: size - 1 })
    expect(failureOf(() => archive.read('big.xml')).reason).toBe('too-large')
    expect(archive.inflatedBytes).toBe(0)
  })

  it('푼 바이트의 합이 상한을 넘으면 너무 큼', () => {
    const size = Buffer.byteLength(repeated)
    const bytes = zipDeterministic([
      { name: 'a.xml', data: repeated },
      { name: 'b.xml', data: repeated },
    ])
    const archive = openZip(bytes, { ...LIMITS, zipMaxTotalBytes: size + 10 })
    expect(archive.read('a.xml')).toHaveLength(size)
    const failure = failureOf(() => archive.read('b.xml'))
    expect(failure.reason).toBe('too-large')
    expect(failure.message).toContain('합계 상한')
    expect(failureOf(() => openZip(bytes, { ...LIMITS, zipMaxTotalBytes: size + 10 }).verify(() => true)).reason).toBe('too-large')
  })

  it('목록에 풀린 크기를 작게 속여 적은 항목(압축 폭탄)은 적힌 크기에서 멈추고 손상', () => {
    const honest = zipDeterministic([{ name: 'bomb.xml', data: repeated }])
    const at = centralOffsetOf(honest, 'bomb.xml')
    const lying = patched(honest, (view) => view.setUint32(at + 24, 100, true))
    // 항목 상한(1000바이트)보다 적힌 크기(100바이트)가 작아 상한 검사는 지나가지만, 푸는 도중에 멈춥니다.
    const archive = openZip(lying, { ...LIMITS, zipMaxEntryBytes: 1000, zipMaxTotalBytes: 1000 })
    const failure = failureOf(() => archive.read('bomb.xml'))
    expect(failure.reason).toBe('corrupt')
    expect(archive.inflatedBytes).toBe(0)
  })

  it('풀린 크기를 크게 속여 적은 항목도 손상', () => {
    const honest = zipDeterministic([{ name: 'a.xml', data: '회원 안내' }])
    const at = centralOffsetOf(honest, 'a.xml')
    const lying = patched(honest, (view) => view.setUint32(at + 24, 5000, true))
    expect(failureOf(() => openZip(lying, LIMITS).read('a.xml')).reason).toBe('corrupt')
  })

  it('내용 검사 값(CRC)이 다르면 손상', () => {
    const bytes = zipDeterministic([{ name: 'a.txt', data: '반납 안내문입니다', store: true }])
    const dataAt = Buffer.from(bytes).indexOf(Buffer.from('반납', 'utf8'))
    const broken = patched(bytes, (_view, copy) => {
      copy[dataAt] = (copy[dataAt] as number) ^ 0xff
    })
    const failure = failureOf(() => openZip(broken, LIMITS).read('a.txt'))
    expect(failure.reason).toBe('corrupt')
    expect(failure.message).toContain('CRC')
  })

  it('암호가 걸린 항목은 암호, 모르는 압축 방식은 미지원', () => {
    const bytes = zipDeterministic([{ name: 'a.xml', data: repeated }])
    const at = centralOffsetOf(bytes, 'a.xml')
    const encrypted = patched(bytes, (view) => view.setUint16(at + 8, view.getUint16(at + 8, true) | 1, true))
    expect(failureOf(() => openZip(encrypted, LIMITS).read('a.xml')).reason).toBe('password')
    const lzma = patched(bytes, (view) => view.setUint16(at + 10, 14, true))
    expect(failureOf(() => openZip(lzma, LIMITS).read('a.xml')).reason).toBe('unsupported')
  })

  it('잘린 파일, 끝 목록이 없는 파일, 목록이 밖을 가리키는 파일은 손상', () => {
    const bytes = zipDeterministic([{ name: 'a.xml', data: repeated }])
    expect(failureOf(() => openZip(bytes.slice(0, Math.floor(bytes.length * 0.6)), LIMITS)).reason).toBe('corrupt')
    expect(failureOf(() => openZip(new Uint8Array(10), LIMITS)).reason).toBe('corrupt')
    expect(failureOf(() => openZip(new Uint8Array(Buffer.from('PK\u0003\u0004 zip 이 아닌 글입니다. 끝 목록이 없습니다.')), LIMITS)).reason).toBe('corrupt')
    const eocd = bytes.length - 22
    const outside = patched(bytes, (view) => view.setUint32(eocd + 16, bytes.length + 50, true))
    expect(failureOf(() => openZip(outside, LIMITS)).reason).toBe('corrupt')
    const at = centralOffsetOf(bytes, 'a.xml')
    const badLocal = patched(bytes, (view) => view.setUint32(at + 42, 7, true))
    expect(failureOf(() => openZip(badLocal, LIMITS).read('a.xml')).reason).toBe('corrupt')
  })

  it('없는 조각을 읽으라고 하면 손상', () => {
    const archive = openZip(zipDeterministic([{ name: 'a.xml', data: '<a/>' }]), LIMITS)
    expect(failureOf(() => archive.read('b.xml')).reason).toBe('corrupt')
  })

  it('꾸러미 안의 상대 경로는 꾸러미 밖으로 나가지 않습니다', () => {
    expect(resolvePartPath('ppt', 'slides/slide1.xml')).toBe('ppt/slides/slide1.xml')
    expect(resolvePartPath('ppt/slides', '../notesSlides/notesSlide1.xml')).toBe('ppt/notesSlides/notesSlide1.xml')
    expect(resolvePartPath('xl', '/xl/worksheets/sheet1.xml')).toBe('xl/worksheets/sheet1.xml')
    expect(resolvePartPath('xl', '../../../../밖/secret.xml')).toBe('밖/secret.xml')
  })
})
