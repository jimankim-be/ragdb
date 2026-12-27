import type { ScatterBundle } from '../api/projects'
import { STARTER_MAX_PICKED, type StarterScatter } from './memory'

/**
 * 걸음 3 「흩어진 것 찾기」의 고른 것 — 서버의 답과 맞추기, 묶음 · 낱개를 누를 때의 바뀜. React 밖의 순수 함수다.
 * 여기서 바뀌는 것은 이 브라우저의 기억(또는 화면의 상태)뿐이다. 서버에는 아무것도 보내지 않는다.
 */

export type ScatterPicks = Pick<StarterScatter, 'picks' | 'no'>
export type BundleAnswer = 'yes' | 'no' | 'none'

type BundleLike = Pick<ScatterBundle, 'key' | 'confidence' | 'itemIds'>

export function pickedCount(picks: StarterScatter['picks']): number {
  let sum = 0
  for (const pick of picks) sum += pick.ids.length
  return sum
}

export function answerOf(state: ScatterPicks, key: string): BundleAnswer {
  if (state.picks.some((pick) => pick.key === key && pick.ids.length > 0)) return 'yes'
  return state.no.includes(key) ? 'no' : 'none'
}

export function idsOf(state: ScatterPicks, key: string): readonly string[] {
  return state.picks.find((pick) => pick.key === key)?.ids ?? []
}

/**
 * 답을 받을 때마다 한 번 맞춘다.
 * - 처음(prev 가 null): '확실' 묶음만 체크한다.
 * - 다시: 이제 나오지 않는 묶음 · 자료는 고른 것에서 빼고(dropped 에 센다), 처음 보는 '확실' 묶음만 체크한다.
 * 이 덕분에 묶기가 보내는 id 는 언제나 마지막으로 화면에 보인 답 안의 것이다.
 */
export function reconcileScatter(
  prev: StarterScatter | null,
  bundles: readonly BundleLike[],
  max = STARTER_MAX_PICKED,
): { next: StarterScatter; dropped: number } {
  const byKey = new Map(bundles.map((bundle) => [bundle.key, bundle]))
  const picks: StarterScatter['picks'] = []
  let dropped = 0
  for (const pick of prev?.picks ?? []) {
    const bundle = byKey.get(pick.key)
    const ids = bundle === undefined ? [] : pick.ids.filter((id) => bundle.itemIds.includes(id))
    dropped += pick.ids.length - ids.length
    if (ids.length > 0) picks.push({ key: pick.key, ids })
  }
  const no = prev?.no ?? []
  const seenBefore = new Set(prev?.seen ?? [])
  let total = pickedCount(picks)
  for (const bundle of bundles) {
    if (bundle.confidence !== 'sure' || seenBefore.has(bundle.key) || no.includes(bundle.key)) continue
    if (picks.some((pick) => pick.key === bundle.key) || bundle.itemIds.length === 0) continue
    // 윗선을 넘기면 말없이 반만 체크하지 않고, 그 묶음은 체크하지 않은 채로 둔다.
    if (total + bundle.itemIds.length > max) continue
    picks.push({ key: bundle.key, ids: [...bundle.itemIds] })
    total += bundle.itemIds.length
  }
  // 지금 답의 열쇠를 앞에 둔다(기억이 담는 수를 넘으면 오래된 것부터 버려진다).
  const seen = [...new Set([...bundles.map((bundle) => bundle.key), ...(prev?.seen ?? [])])]
  return { next: { picks, no, seen }, dropped }
}

/** [이 프로젝트 것]: 눌려 있으면(일부만 골랐어도) 풀고, 아니면 그 묶음의 자료를 모두 고른다. 윗선을 넘으면 null */
export function toggleYes(state: ScatterPicks, bundle: BundleLike, max = STARTER_MAX_PICKED): ScatterPicks | null {
  const others = state.picks.filter((pick) => pick.key !== bundle.key)
  if (answerOf(state, bundle.key) === 'yes') return { picks: others, no: state.no }
  if (bundle.itemIds.length === 0) return state
  if (pickedCount(others) + bundle.itemIds.length > max) return null
  return { picks: [...others, { key: bundle.key, ids: [...bundle.itemIds] }], no: state.no.filter((key) => key !== bundle.key) }
}

/** [아님]: 눌려 있으면 풀고, 아니면 고른 것에서 빼고 '아님'에 넣는다 */
export function toggleNo(state: ScatterPicks, key: string): ScatterPicks {
  if (state.no.includes(key)) return { picks: state.picks, no: state.no.filter((one) => one !== key) }
  // 새 것을 앞에 둔다(기억이 담는 수를 넘으면 오래된 '아님'부터 버려진다 — 방금 누른 것이 적히지 않는 일이 없게).
  return { picks: state.picks.filter((pick) => pick.key !== key), no: [key, ...state.no] }
}

/** 낱개 체크. 하나라도 체크하면 그 묶음은 '이 프로젝트 것'(일부), 모두 풀면 답이 없는 것이 된다. 윗선을 넘으면 null */
export function toggleItem(state: ScatterPicks, bundle: BundleLike, itemId: string, on: boolean, max = STARTER_MAX_PICKED): ScatterPicks | null {
  if (!bundle.itemIds.includes(itemId)) return state
  const now = idsOf(state, bundle.key)
  const others = state.picks.filter((pick) => pick.key !== bundle.key)
  if (!on) {
    const ids = now.filter((id) => id !== itemId)
    return { picks: ids.length === 0 ? others : state.picks.map((pick) => (pick.key === bundle.key ? { key: pick.key, ids } : pick)), no: state.no }
  }
  if (now.includes(itemId)) return state
  if (pickedCount(state.picks) + 1 > max) return null
  // 묶음의 차례(이름 순)를 지킨다.
  const ids = bundle.itemIds.filter((id) => id === itemId || now.includes(id))
  const picks = now.length === 0 ? [...others, { key: bundle.key, ids }] : state.picks.map((pick) => (pick.key === bundle.key ? { key: pick.key, ids } : pick))
  return { picks, no: state.no.filter((key) => key !== bundle.key) }
}
