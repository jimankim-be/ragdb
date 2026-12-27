/**
 * 시험마다 먼저 도는 준비 — 시험이 이 PC의 실제 데이터 폴더(<사용자 홈>/.ragdb)를 건드리지 않게 합니다.
 * RAGDB_HOME 을 운영체제 임시 폴더 아래의, 아직 없는 경로로 돌려 둡니다(만들지는 않습니다).
 * 시험은 createTempHome / openTestStore 로 자기 임시 폴더를 따로 만들어 씁니다.
 */
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'

const guardHome = join(tmpdir(), `ragdb-test-guard-${process.pid}`)
process.env.RAGDB_HOME = guardHome

afterAll(() => {
  rmSync(guardHome, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
})
