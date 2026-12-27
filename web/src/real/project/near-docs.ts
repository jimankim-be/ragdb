import type { NearDocs } from '../api/embedding-more'
import type { DocGroup } from '../api/project-docs'

/**
 * 가까운 문서로 짐작한 묶음을 묶음 표에 끼운다. 차례는 단서와 제안 · 가까운 문서 · 폴더다.
 * 짐작한 문서는 폴더 묶음에도 들어 있으므로, 한 문서가 두 줄에 나오지 않게 폴더 쪽에서 뺀다.
 */
export function withNear(groups: readonly DocGroup[], near: NearDocs['groups']): DocGroup[] {
  if (near.length === 0) return [...groups]
  const known = groups.filter((group) => group.source !== 'folder')
  const taken = new Set(known.flatMap((group) => group.itemIds))
  const guessed = near.flatMap((group) => drop(group, taken))
  const inNear = new Set(guessed.flatMap((group) => group.itemIds))
  return [...known, ...guessed, ...groups.filter((group) => group.source === 'folder').flatMap((group) => drop(group, inNear))]
}

/** 번호가 out 에 든 문서를 묶음에서 뺀다. 남는 것이 없으면 묶음도 없다. 파일 이름은 앞의 번호와 차례가 같다 */
function drop(group: DocGroup, out: ReadonlySet<string>): DocGroup[] {
  const itemIds = group.itemIds.filter((id) => !out.has(id))
  if (itemIds.length === group.itemIds.length) return [group]
  const samples = group.samples.filter((_, index) => !out.has(group.itemIds[index] ?? ''))
  return itemIds.length === 0 ? [] : [{ ...group, itemIds, samples, count: group.count - (group.itemIds.length - itemIds.length) }]
}
