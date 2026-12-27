/**
 * 디스크에 만들어 둔 시험 자료의 자리와 기대값 읽기.
 * 시험 자료는 `npm run fixtures` 가 service/fixtures 아래에 만듭니다.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Expected, ExpectedFixture, ExpectedMode } from './expected.ts'
import type { FixtureName, ScanModeName } from './spec.ts'

/** service/fixtures */
export const FIXTURES_ROOT = resolve(fileURLToPath(new URL('../../../../fixtures', import.meta.url)))

/** 시험 자료 폴더의 절대 경로. 없으면 만드는 법을 알리는 오류 */
export function fixturePath(name: FixtureName, ...rel: string[]): string {
  const root = join(FIXTURES_ROOT, name)
  if (!existsSync(root)) throw new Error(`시험 자료가 없습니다: ${root} — service 폴더에서 \`npm run fixtures\` 를 먼저 돌립니다.`)
  return join(root, ...rel)
}

let cachedExpected: Expected | null = null

/** fixtures/expected.json */
export function loadExpected(): Expected {
  if (cachedExpected !== null) return cachedExpected
  const file = join(FIXTURES_ROOT, 'expected.json')
  if (!existsSync(file)) throw new Error(`기대값 파일이 없습니다: ${file} — service 폴더에서 \`npm run fixtures\` 를 먼저 돌립니다.`)
  cachedExpected = JSON.parse(readFileSync(file, 'utf8')) as Expected
  return cachedExpected
}

export function expectedFixture(name: FixtureName): ExpectedFixture {
  return loadExpected().fixtures[name]
}

/** 한 시험 자료를 한 방식으로 훑었을 때의 기대값 */
export function expectedMode(name: FixtureName, mode: ScanModeName): ExpectedMode {
  const found = expectedFixture(name).modes[mode]
  if (found === undefined) throw new Error(`${name} 에는 ${mode} 기대값이 없습니다`)
  return found
}
