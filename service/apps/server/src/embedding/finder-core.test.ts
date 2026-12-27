/**
 * finder 의 셈 — 문턱과, 거의 같은 문서를 빠짐없이 견주는지(모든 쌍을 그대로 견준 답과 같은지).
 */
import { describe, expect, it } from 'vitest'
import { seededRandom } from '@ragdb/store/testing'
import { dot, groupNear, normalizeRow, notablyClose, type DocMeans } from './finder-core.ts'

const DIMS = 256
const random = seededRandom(26)
const gauss = (): number => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
const still = async (): Promise<void> => {}

/** 한쪽으로 쏠린 벡터 n 개. 평균과의 가까움이 글마다 다릅니다. pairs 만큼은 앞의 글과 가까운 짝입니다 */
function skewedDocs(n: number, pairs: number): DocMeans {
  const data = new Float32Array(n * DIMS)
  const center = Float32Array.from({ length: DIMS }, gauss)
  normalizeRow(center, 0, DIMS)
  for (let row = 0; row < n; row += 1) {
    const from = row - (n - pairs)
    const lean = 0.6 + 0.35 * random()
    // 짝은 앞 글에 잡음을 섞은 것(가까움 0.88 ~ 1 쯤)
    const noise = (from < 0 ? Math.sqrt(1 - lean * lean) : 0.5 * random()) / Math.sqrt(DIMS)
    for (let i = 0; i < DIMS; i += 1) data[row * DIMS + i] = (from < 0 ? lean * (center[i] as number) : (data[from * 3 * DIMS + i] as number)) + noise * gauss()
    normalizeRow(data, row, DIMS)
  }
  return { dims: DIMS, shas: Array.from({ length: n }, (_, row) => `s${row}`), data }
}

/** 모든 쌍을 견준 답: 이어진 글의 묶음 */
function bruteGroups(means: DocMeans, threshold: number): number[][] {
  const n = means.shas.length
  const group = Array.from({ length: n }, (_, at) => at)
  for (let a = 0; a < n; a += 1) {
    for (let b = a + 1; b < n; b += 1) {
      if (dot(means.data, a * DIMS, means.data, b * DIMS, DIMS) < threshold || group[a] === group[b]) continue
      const [to, from] = [group[a] as number, group[b] as number]
      for (let i = 0; i < n; i += 1) if (group[i] === from) group[i] = to
    }
  }
  const members = new Map<number, number[]>()
  group.forEach((root, at) => members.set(root, [...(members.get(root) ?? []), at]))
  return [...members.values()].filter((one) => one.length > 1).sort((a, b) => (a[0] as number) - (b[0] as number))
}

describe('문턱', () => {
  const ranked = (...scores: number[]) => scores.map((score) => ({ score }))
  it('8개보다 적으면 거르지 않고, 그 위로는 평균(30개부터는 평균 + 표준편차)보다 가까운 것과 앞의 3개를 남깁니다', () => {
    expect(notablyClose(ranked(0.9, 0.2, 0.1, 0.1, 0.1, 0.1, 0.1))).toHaveLength(7)
    expect(notablyClose(ranked(0.9, 0.2, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1))).toHaveLength(3)
    expect(notablyClose(ranked(0.9, 0.8, 0.8, 0.7, 0.1, 0.1, 0.1, 0.1))).toHaveLength(4)
    expect(notablyClose(ranked(...Array.from({ length: 5 }, () => 0.9), ...Array.from({ length: 25 }, () => 0.1)))).toHaveLength(5)
  })
})

describe('거의 같은 문서', () => {
  it('글이 2,000개를 넘어도 모든 쌍을 견준 것과 같은 묶음입니다(평균과의 가까움이 글마다 달라도)', async () => {
    const means = skewedDocs(2_300, 300)
    const rows = means.shas.map((_, row) => row)
    // 기준이 낮으면 거의 모든 글이 후보가 됩니다. 그때도 같아야 합니다.
    for (const threshold of [0.9, 0.97]) {
      const found = await groupNear(means, rows, threshold, still)
      const expected = bruteGroups(means, threshold)
      expect(found.capped).toBe(false)
      expect(found.groups.map((one) => one.members)).toEqual(expected)
      expect(expected.flat().some((row) => row > 2_000)).toBe(true)
      // min 은 이은 짝이 아니라 묶음 안에서 가장 먼 짝의 것입니다.
      for (const { members, min, max } of found.groups) {
        const scores = members.flatMap((a, i) => members.slice(i + 1).map((b) => dot(means.data, a * DIMS, means.data, b * DIMS, DIMS)))
        expect([min, max]).toEqual([Math.min(...scores), Math.max(...scores)])
        expect(max >= threshold && max <= 1.0001).toBe(true)
      }
    }
  }, 120_000)

  it('주어진 줄만 견주고, 후보가 한도를 넘으면 멈췄다고 알립니다. 모두 똑같은 글도 됩니다', async () => {
    const means = skewedDocs(40, 10)
    const some = await groupNear(means, [0, 30], 0.8, still)
    expect(some.groups.map((one) => one.members)).toEqual([[0, 30]])
    const same: DocMeans = { ...means, shas: Array.from({ length: 1_500 }, (_, row) => `s${row}`), data: new Float32Array(1_500 * DIMS) }
    for (let row = 0; row < 1_500; row += 1) same.data[row * DIMS] = 1
    const rows = same.shas.map((_, row) => row)
    expect((await groupNear(same, rows, 0.9, still)).groups).toMatchObject([{ members: rows, min: 1, max: 1 }])
    expect(await groupNear(same, rows, 0.9, still, 1_000)).toMatchObject({ capped: true })
  })

  it('이웃한 판끼리만 가까운 묶음은 가장 먼 짝의 가까움을 함께 적습니다', async () => {
    const angles = [0, 0.4, 0.8, 1.2]
    const means: DocMeans = { dims: 2, shas: angles.map(String), data: Float32Array.from(angles.flatMap((x) => [Math.cos(x), Math.sin(x)])) }
    const [group] = (await groupNear(means, [0, 1, 2, 3], 0.9, still)).groups
    expect(group?.members).toEqual([0, 1, 2, 3])
    expect(group?.min).toBeCloseTo(Math.cos(1.2), 5)
    expect(group?.max).toBeCloseTo(Math.cos(0.4), 5)
  })

  it('쉬라는 부름에서 던지면 멈춥니다', async () => {
    const means = skewedDocs(20, 1)
    await expect(groupNear(means, means.shas.map((_, row) => row), 0.9, async () => Promise.reject(new Error('멈춤')))).rejects.toThrow('멈춤')
  })
})
