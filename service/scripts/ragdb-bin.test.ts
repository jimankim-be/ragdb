/** 실행기(bin/ragdb.mjs)가 낮은 Node 판에서 까닭을 알리고 끝나는지 봅니다. 판은 process.versions 를 바꿔 흉내 냅니다 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SERVICE_ROOT } from './lib/safe-write.ts'

function run(version: string): { code: number | null; out: string; err: string } {
  const fake = `data:text/javascript,Object.defineProperty(process.versions,"node",{value:"${version}"})`
  const done = spawnSync(process.execPath, ['--import', fake, join(SERVICE_ROOT, 'bin', 'ragdb.mjs'), '--help'], { encoding: 'utf8', windowsHide: true })
  return { code: done.status, out: done.stdout, err: done.stderr }
}

it('Node 판이 낮으면 표준 오류에만 까닭을 적고 1 로 끝나며, 맞는 판에서는 그대로 돕니다', () => {
  for (const version of ['20.11.0', '22.16.0']) {
    const low = run(version)
    expect([version, low.code, low.out]).toEqual([version, 1, ''])
    expect(low.err).toContain('Node 22.17 이상')
    expect(low.err).toContain(`Node ${version}`)
  }
  for (const version of ['22.17.0', '24.0.0']) expect([version, run(version).code]).toEqual([version, 0])
})
