import type { NearDuplicateGroup } from '../../api/embedding'

/**
 * 뜻이 가까운 묶음에서 '글이 거의 같음' 목록에 이미 나온 쌍을 뺀다.
 * 글이 거의 같은 것끼리는 첫 것만 남기고, 남은 것이 하나뿐이면 묶음째 뺀다. folded 는 접은 자료의 수다.
 */
export function withoutTextPairs(groups: readonly NearDuplicateGroup[], text: readonly NearDuplicateGroup[]): { group: NearDuplicateGroup; folded: number }[] {
  const inText = new Map(text.flatMap((group) => group.members.map((member) => [member.itemId, group.id] as const)))
  return groups.flatMap((group) => {
    const seen = new Set<string>()
    const members = group.members.filter((member) => {
      const key = inText.get(member.itemId)
      if (key === undefined) return true
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    return members.length < 2 ? [] : [{ group: { ...group, members }, folded: group.members.length - members.length }]
  })
}
