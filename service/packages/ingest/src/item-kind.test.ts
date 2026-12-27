import { expect, it } from 'vitest'
import { kindByName } from './item-kind.ts'

it('저장소의 코드 파일은 이름이 문서 같아도(notice.ts, license.py) 코드이고, 문서는 그대로 문서입니다', () => {
  expect(kindByName('src/notice.ts', 'ts', true)).toBe('code/code')
  expect(kindByName('loan/license.py', 'py', true)).toBe('code/code')
  for (const [path, extension] of [['license', ''], ['notice.txt', 'txt'], ['readme.md', 'md']] as const) expect([path, kindByName(path, extension, true)]).toEqual([path, 'code/doc'])
})
