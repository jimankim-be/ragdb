/**
 * 글자 집합 판별과 해석의 시험 — BOM → UTF-8 엄격 → CP949(EUC-KR 과 확장) → (글이 아님 | 바꿔 읽기).
 */
import { encodeCp949, encodeUtf16Le } from '@ragdb/testkit'
import { describe, expect, it } from 'vitest'
import { decodeCp949, decodeText } from './encoding.ts'

const utf8 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'))
const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values)

describe('글자 집합', () => {
  it('UTF-8 글은 UTF-8 로 읽습니다(한글이 CP949 로도 풀릴 수 있는 바이트여도 UTF-8 이 먼저)', () => {
    expect(decodeText(utf8('대출 기간은 14일입니다. late_fee_rule'))).toEqual({ text: '대출 기간은 14일입니다. late_fee_rule', encoding: 'utf-8', lossy: false })
    expect(decodeText(utf8(''))).toEqual({ text: '', encoding: 'utf-8', lossy: false })
  })

  it('UTF-8 BOM 은 걷어 냅니다', () => {
    const decoded = decodeText(new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8('회원 안내')])))
    expect(decoded).toEqual({ text: '회원 안내', encoding: 'utf-8', lossy: false })
  })

  it('UTF-8 로 엄격하게 읽히지 않으면 CP949 로 읽습니다', () => {
    const text = '휴관 공지: 연체료는 하루에 100원입니다.\r\n무인 반납함은 24시간 엽니다.\r\n'
    const encoded = encodeCp949(text)
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(encoded)).toThrow()
    expect(decodeText(encoded)).toEqual({ text, encoding: 'euc-kr', lossy: false })
  })

  it('CP949 확장 영역(KS X 1001 에 없는 한글 음절)을 읽습니다', () => {
    // 내장 TextDecoder('euc-kr') 는 이 자리들을 오류 없이 엉뚱하게 읽습니다.
    expect(decodeCp949(bytes(0x81, 0x41))).toBe('갂') // 확장 영역의 첫 자리
    expect(decodeCp949(bytes(0x8c, 0x63, 0xb9, 0xe6, 0xb0, 0xa2, 0xc7, 0xcf))).toBe('똠방각하')
    expect(decodeCp949(bytes(0x94, 0xee))).toBe('뷁')
    expect(decodeCp949(bytes(0xc6, 0x52))).toBe('힣') // 확장 영역의 끝 자리
    expect(decodeCp949(bytes(0xb0, 0xa1))).toBe('가') // KS X 1001 영역
    expect(decodeCp949(bytes(0xa2, 0xe6))).toBe('€')
    expect(decodeText(bytes(0x8c, 0x63, 0x20, 0x94, 0xee))).toEqual({ text: '똠 뷁', encoding: 'euc-kr', lossy: false })
  })

  it('CP949 표에 없는 자리가 하나라도 있으면 CP949 가 아닙니다', () => {
    expect(decodeCp949(bytes(0xb0, 0xa1, 0xff, 0xff))).toBeNull()
    expect(decodeCp949(bytes(0xb0))).toBeNull() // 둘째 바이트가 없음
    expect(decodeCp949(bytes(0x80, 0x41))).toBeNull()
    expect(decodeCp949(bytes(0x81, 0x40))).toBeNull()
  })

  it('UTF-16 BOM 을 처리합니다(LE · BE)', () => {
    expect(decodeText(encodeUtf16Le('회의 메모: 예약 알림'))).toEqual({ text: '회의 메모: 예약 알림', encoding: 'utf-16le', lossy: false })
    const le = Buffer.from('반납 안내', 'utf16le')
    const be = Buffer.from(le)
    be.swap16()
    expect(decodeText(new Uint8Array(Buffer.concat([Buffer.from([0xfe, 0xff]), be])))).toEqual({ text: '반납 안내', encoding: 'utf-16be', lossy: false })
  })

  it('BOM 없는 UTF-16 도 0 바이트가 한쪽에 몰려 있으면 알아봅니다', () => {
    const decoded = decodeText(new Uint8Array(Buffer.from('loan rules and late fee rule for members\n', 'utf16le')))
    expect(decoded?.encoding).toBe('utf-16le')
    expect(decoded?.text).toBe('loan rules and late fee rule for members\n')
  })

  it('0 바이트가 섞인 이진 자료는 글이 아닙니다', () => {
    expect(decodeText(bytes(0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x01, 0x02, 0xff, 0xfe, 0x00, 0x10))).toBeNull()
    expect(decodeText(bytes(0x00, 0x00, 0x00, 0x00, 0x00, 0x00), { allowLossy: true })).toBeNull()
  })

  it('어느 글자 집합으로도 읽히지 않으면 글이 아니거나(null), 글이어야 하는 파일이면 깨진 자리를 바꿔 읽습니다', () => {
    const broken = new Uint8Array(Buffer.concat([utf8('연체료 '), Buffer.from([0xff, 0xff, 0x80]), utf8(' 안내')]))
    expect(decodeText(broken)).toBeNull()
    const lossy = decodeText(broken, { allowLossy: true })
    expect(lossy?.lossy).toBe(true)
    expect(lossy?.text).toContain('연체료')
    expect(lossy?.text).toContain('\ufffd')
  })
})
