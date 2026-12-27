/** 임시 데이터 폴더에서만 장부와 앱을 엽니다. 끝나면 지웁니다 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function inTempHome<T>(run: (home: string) => Promise<T>): Promise<T> {
  const home = mkdtempSync(join(tmpdir(), 'ragdb-guide-'))
  const names = ['RAGDB_HOME', 'RAGDB_SURVEY_SANDBOX'] as const
  const saved = names.map((name) => process.env[name])
  for (const name of names) process.env[name] = home
  try {
    return await run(home)
  } finally {
    names.forEach((name, at) => {
      if (saved[at] === undefined) delete process.env[name]
      else process.env[name] = saved[at]
    })
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
