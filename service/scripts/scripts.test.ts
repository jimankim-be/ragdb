import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertSafeWritePath, SERVICE_ROOT } from './lib/safe-write.ts'

describe('스크립트가 쓰는 자리', () => {
  it('service, 운영체제 임시 폴더, RAGDB_HOME 아래만 허용합니다', () => {
    expect(assertSafeWritePath(join(SERVICE_ROOT, 'fixtures', 'a.txt'))).toBe(join(SERVICE_ROOT, 'fixtures', 'a.txt'))
    expect(assertSafeWritePath(join(tmpdir(), 'ragdb-x', 'a.txt'))).toBe(join(tmpdir(), 'ragdb-x', 'a.txt'))
    const home = resolve(SERVICE_ROOT, '..', 'somewhere-else')
    expect(() => assertSafeWritePath(join(home, 'a.txt'), {})).toThrow('쓰기가 허용되지 않은 경로')
    expect(assertSafeWritePath(join(home, 'a.txt'), { RAGDB_HOME: home })).toBe(join(home, 'a.txt'))
    expect(() => assertSafeWritePath(resolve(SERVICE_ROOT, '..', 'web', 'src', 'a.ts'), {})).toThrow('쓰기가 허용되지 않은 경로')
    expect(() => assertSafeWritePath(`${SERVICE_ROOT}-other/a.txt`, {})).toThrow('쓰기가 허용되지 않은 경로')
  })

  it('scripts 의 .ts 스크립트는 파일을 직접 쓰지 않고 safe-write 의 문을 거칩니다', () => {
    const direct = /\b(writeFileSync|appendFileSync|mkdirSync|rmSync|rmdirSync|unlinkSync|copyFileSync|cpSync|renameSync|writeFile|mkdir|rm|cp|rename)\s*\(/
    const offenders: string[] = []
    for (const name of readdirSync(join(SERVICE_ROOT, 'scripts'))) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts') || name === 'vitest-setup.ts') continue
      const lines = readFileSync(join(SERVICE_ROOT, 'scripts', name), 'utf8').split('\n')
      lines.forEach((line, index) => {
        if (direct.test(line) && !line.trim().startsWith('*') && !line.trim().startsWith('//')) offenders.push(`${name}:${index + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })

  it('service 안에 .git 폴더와 web 을 가리키는 쓰기 경로가 없습니다', () => {
    expect(readdirSync(SERVICE_ROOT)).not.toContain('.git')
    expect(readdirSync(join(SERVICE_ROOT, 'fixtures', 'library-loans'))).not.toContain('.git')
  })
})
