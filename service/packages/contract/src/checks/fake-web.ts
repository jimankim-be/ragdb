/**
 * 시험 도우미 — '살아 있는 web/src' 노릇을 하는 폴더를 운영체제 임시 폴더에 만듭니다.
 *
 * 시험이 실제 web 폴더의 상태에 기대지 않게 합니다. 사본(web-snapshot)의 형식 파일을
 * 그대로 복사하고, 사본에 없는 제품 정의 값(mocks/data/world)은 떠 둔 JSON 에서 다시 적습니다.
 * 이렇게 만든 폴더는 '사본을 뜬 직후의 web' 과 같으므로, 고치지 않으면 차이 0건이 나와야 합니다.
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readValuesFile, WORLD_VALUES_FILE } from '../../scripts/lib/definitions.ts'
import { makeTempDir, removeTempDir, SNAPSHOT_DIR } from '../../scripts/lib/paths.ts'

export interface FakeWeb {
  /** web/src 에 해당하는 폴더 */
  src: string
  /** 파일 하나의 글을 바꿉니다. 바뀐 것이 없으면 예외 */
  edit(path: string, mutate: (text: string) => string): void
  cleanup(): void
}

export function createFakeWeb(prefix: string): FakeWeb {
  const root = makeTempDir(prefix)
  const src = join(root, 'src')
  for (const dir of ['model', 'demo', 'api']) cpSync(join(SNAPSHOT_DIR, dir), join(src, dir), { recursive: true })
  const world = readValuesFile(WORLD_VALUES_FILE)
  if (world === null) throw new Error('definitions/world-values.json 이 없습니다.')
  for (const [path, values] of Object.entries(world.files)) {
    const target = join(src, path)
    mkdirSync(join(target, '..'), { recursive: true })
    const lines = Object.entries(values).map(([name, value]) => `export const ${name} = ${JSON.stringify(value, null, 2)}`)
    writeFileSync(target, `${lines.join('\n\n')}\n`)
  }
  return {
    src,
    edit(path, mutate) {
      const file = join(src, path)
      const before = readFileSync(file, 'utf8')
      const after = mutate(before)
      if (after === before) throw new Error(`바꿀 자리를 찾지 못했습니다: ${path}`)
      writeFileSync(file, after)
    },
    cleanup: () => removeTempDir(root),
  }
}
