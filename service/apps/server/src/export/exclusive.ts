/** 써 내기의 잠금 하나 — 색인 · 데이터세트 · 프로젝트 폴더가 함께 씁니다. 같은 폴더에 두 요청이 한꺼번에 쓰지 않게 한 번에 하나만 합니다 */
import { RagdbError } from '@ragdb/core'

let writing = false

export async function exclusive<T>(run: () => Promise<T>): Promise<T> {
  if (writing) throw new RagdbError('conflict', '지금 다른 써 내기가 돌고 있습니다. 끝난 뒤에 다시 해 주세요.')
  writing = true
  try {
    return await run()
  } finally {
    writing = false
  }
}
