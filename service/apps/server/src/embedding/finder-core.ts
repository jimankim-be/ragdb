/**
 * finder 의 셈 — 점수 · 문턱 · 거의 같은 문서의 묶음 · 가까운 글. 파일도 네트워크도 모릅니다.
 *
 * 오래 걸리는 셈은 breathe() 를 자주 부릅니다. 부른 쪽이 거기서 다른 일에 자리를 내주거나 멈춥니다.
 */

/** 견준 글이 이보다 적으면 문턱을 쓰지 않습니다 */
export const MIN_DOCS_FOR_FLOOR = 8
const DOCS_FOR_DEVIATION = 30
const ALWAYS_KEEP = 3

export function dot(a: Float32Array, aOffset: number, b: Float32Array, bOffset: number, dims: number): number {
  let s0 = 0
  let s1 = 0
  let s2 = 0
  let s3 = 0
  const even = dims - (dims % 4)
  for (let i = 0; i < even; i += 4) {
    const x = aOffset + i
    const y = bOffset + i
    s0 += (a[x] as number) * (b[y] as number)
    s1 += (a[x + 1] as number) * (b[y + 1] as number)
    s2 += (a[x + 2] as number) * (b[y + 2] as number)
    s3 += (a[x + 3] as number) * (b[y + 3] as number)
  }
  for (let i = even; i < dims; i += 1) s0 += (a[aOffset + i] as number) * (b[bOffset + i] as number)
  return s0 + s1 + s2 + s3
}

/**
 * 눈에 띄게 가까운 글만 남깁니다(ranked 는 가까운 순). 벡터 찾기는 무엇을 물어도 '가장 가까운 것'을 내므로 평균보다 뚜렷이
 * 가까운 것만 고릅니다: 글이 30개 이상이면 평균 + 표준편차 이상, 그보다 적으면 평균 이상. 적어도 앞의 3개는 남기고,
 * 8개보다 적으면 거르지 않습니다. 점수는 볼 수 있는 글만의 것이어야 합니다.
 */
export function notablyClose<T extends { score: number }>(ranked: readonly T[]): T[] {
  if (ranked.length < MIN_DOCS_FOR_FLOOR) return [...ranked]
  const mean = ranked.reduce((sum, one) => sum + one.score, 0) / ranked.length
  const deviation = Math.sqrt(ranked.reduce((sum, one) => sum + (one.score - mean) ** 2, 0) / ranked.length)
  const floor = ranked.length >= DOCS_FOR_DEVIATION ? mean + deviation : mean
  return ranked.filter((one, index) => index < ALWAYS_KEEP || one.score >= floor)
}

/** 글마다의 평균 벡터(길이 1). 조각이 없는 글은 넣지 않습니다 */
export interface DocMeans {
  dims: number
  shas: string[]
  /** 글 수 × dims */
  data: Float32Array
}

/** 더해 둔 줄을 길이 1 로 맞춥니다 */
export function normalizeRow(data: Float32Array, row: number, dims: number): void {
  const at = row * dims
  const norm = Math.sqrt(dot(data, at, data, at, dims))
  if (norm > 0) for (let i = at; i < at + dims; i += 1) data[i] = (data[i] as number) / norm
}

// ───────────────────────────── 거의 같은 문서 ─────────────────────────────

/** 글이 이보다 적으면 거르지 않고 모두 견줍니다(50만 쌍까지) */
const FILTER_FROM_DOCS = 1_000
/** 실제로 견준 쌍이 이만큼을 넘으면 멈춥니다 */
export const MAX_CANDIDATES = 5_000_000
const CELLS = 2_000
/** 이보다 평균에 붙은 글은 부호가 잡음이라 거르지 않습니다 */
const NEAR_CENTER = 1e-5

function bitCount(value: number): number {
  let x = value - ((value >>> 1) & 0x55555555)
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24
}

/** 코사인(−1 ~ 1 을 2,000칸으로) → bits 개의 부호 가운데 다른 것을 이만큼까지 봐줌. 칸의 낮은 쪽으로 셈해 놓치지 않게 합니다 */
function bitLimits(bits: number, deviations: number): Int32Array {
  const table = new Int32Array(CELLS + 1)
  let most = 0
  for (let cell = CELLS; cell >= 0; cell -= 1) {
    const share = Math.acos((cell / CELLS) * 2 - 1) / Math.PI
    most = Math.max(most, Math.min(bits, Math.ceil(bits * share + deviations * Math.sqrt(bits * share * (1 - share)))))
    table[cell] = most
  }
  return table
}

function centerOf(data: Float32Array, dims: number, offsets: Float64Array): Float32Array {
  const center = new Float32Array(dims)
  for (const at of offsets) for (let i = 0; i < dims; i += 1) center[i] = (center[i] as number) + (data[at + i] as number) / offsets.length
  return center
}

/** 전체 평균을 뺀 부호를 bits 의 from 자리부터 적습니다 */
function putSigns(data: Float32Array, at: number, center: Float32Array, bits: Int32Array, from: number): void {
  for (let i = 0; i < center.length; i += 1) if ((data[at + i] as number) > (center[i] as number)) bits[from + (i >> 5)] = (bits[from + (i >> 5)] as number) | (1 << (i & 31))
}

export interface NearGroups {
  capped: boolean
  /** members 는 rows 의 순서. min 은 묶음 안에서 가장 먼 짝, max 는 가장 가까운 짝의 점수입니다 */
  groups: Array<{ members: number[]; min: number; max: number }>
}

/** 이보다 큰 묶음은 앞의 이만큼만 모든 짝을 견줍니다(50만 쌍까지). 나머지는 이은 짝의 점수만 봅니다 */
const SPREAD_MEMBERS = 1_000

/**
 * 짝을 이어 묶습니다. n 개의 자리 가운데 이어진 것끼리 한 묶음입니다.
 * 이은 짝의 점수만으로는 묶음의 폭을 알 수 없어(여러 번 고친 판은 이웃한 판끼리만 가깝습니다) 묶은 뒤에 가장 먼 짝을 scoreOf 로 찾습니다.
 */
function createGrouper(n: number, scoreOf: (a: number, b: number) => number, breathe: () => Promise<void>): { join(a: number, b: number, score: number): void; groups(): Promise<NearGroups['groups']> } {
  const parent = Int32Array.from({ length: n }, (_, at) => at)
  const low = new Float64Array(n).fill(2)
  const high = new Float64Array(n).fill(-2)
  const rootOf = (at: number): number => {
    let root = at
    while (parent[root] !== root) root = parent[root] as number
    for (let next = at; parent[next] !== root; ) {
      const up = parent[next] as number
      parent[next] = root
      next = up
    }
    return root
  }
  return {
    join(a, b, score) {
      const x = rootOf(a)
      const y = rootOf(b)
      const [root, other] = x < y ? [x, y] : [y, x]
      parent[other] = root
      low[root] = Math.min(low[root] as number, low[other] as number, score)
      high[root] = Math.max(high[root] as number, high[other] as number, score)
    },
    async groups() {
      const found = new Map<number, NearGroups['groups'][number]>()
      for (let at = 0; at < n; at += 1) {
        const root = rootOf(at)
        if ((high[root] as number) < -1) continue
        const group = found.get(root) ?? { members: [], min: low[root] as number, max: high[root] as number }
        group.members.push(at)
        found.set(root, group)
      }
      for (const group of found.values()) {
        const members = group.members.slice(0, SPREAD_MEMBERS)
        for (const [i, a] of members.entries()) {
          for (let j = i + 1; j < members.length; j += 1) group.min = Math.min(group.min, scoreOf(a, members[j] as number))
          await breathe()
        }
      }
      return [...found.values()]
    },
  }
}

/**
 * rows(means 의 줄 번호)의 모든 쌍을 견줘, threshold 이상인 쌍을 이어 묶습니다.
 * 글이 많으면 전체 평균을 뺀 부호 비트로 먼저 거릅니다. 문턱은 쌍마다 냅니다 — 하나로 자르면 평균과의 가까움이 글마다 다를 때 놓칩니다.
 */
export async function groupNear(means: DocMeans, rows: readonly number[], threshold: number, breathe: () => Promise<void>, maxCandidates: number = MAX_CANDIDATES): Promise<NearGroups> {
  const { dims, data } = means
  const n = rows.length
  const offsets = Float64Array.from(rows, (row) => row * dims)
  const { join, groups } = createGrouper(n, (a, b) => dot(data, offsets[a] as number, data, offsets[b] as number, dims), breathe)

  let capped = false
  if (n <= FILTER_FROM_DOCS) {
    for (let a = 0; a < n; a += 1) {
      for (let b = a + 1; b < n; b += 1) {
        const score = dot(data, offsets[a] as number, data, offsets[b] as number, dims)
        if (score >= threshold) join(a, b, score)
      }
      await breathe()
    }
  } else {
    const center = centerOf(data, dims, offsets)
    await breathe()
    const spread = dot(center, 0, center, 0, dims)
    const words = Math.ceil(dims / 32)
    /** 앞의 4분의 1만 보고 먼 쌍을 먼저 버립니다. 더 넉넉한 문턱(5)이라 이 때문에 놓치는 것은 거의 없습니다 */
    const head = words >> 2
    const bits = new Int32Array(n * words)
    const lean = new Float64Array(n)
    /** 1 / (평균을 뺀 벡터의 길이). 0 이면 거르지 않는 글 */
    const scale = new Float64Array(n)
    for (let a = 0; a < n; a += 1) {
      const at = offsets[a] as number
      putSigns(data, at, center, bits, a * words)
      lean[a] = dot(data, at, center, 0, dims)
      const left = 1 - 2 * (lean[a] as number) + spread
      scale[a] = left < NEAR_CENTER ? 0 : 1 / Math.sqrt(left)
      if (a % 256 === 0) await breathe()
    }
    const limits = bitLimits(dims, 4)
    const headLimits = bitLimits(head * 32, 5)
    let candidates = 0
    for (let a = 0; a < n && !capped; a += 1) {
      const aBits = a * words
      const aAt = offsets[a] as number
      const base = threshold + spread - (lean[a] as number)
      const aScale = scale[a] as number
      for (let b = a + 1; b < n; b += 1) {
        const both = aScale * (scale[b] as number)
        if (both !== 0) {
          const cosine = (base - (lean[b] as number)) * both
          const cell = cosine <= -1 ? 0 : cosine >= 1 ? CELLS : ((cosine + 1) * (CELLS / 2)) | 0
          const bBits = b * words
          let different = 0
          let word = 0
          for (; word < head; word += 1) different += bitCount((bits[aBits + word] as number) ^ (bits[bBits + word] as number))
          if (different > (headLimits[cell] as number)) continue
          for (; word < words; word += 1) different += bitCount((bits[aBits + word] as number) ^ (bits[bBits + word] as number))
          if (different > (limits[cell] as number)) continue
        }
        candidates += 1
        if (candidates > maxCandidates) {
          capped = true
          break
        }
        const score = dot(data, aAt, data, offsets[b] as number, dims)
        if (score >= threshold) join(a, b, score)
      }
      await breathe()
    }
  }

  return { capped, groups: (await groups()).map((group) => ({ ...group, members: group.members.map((at) => rows[at] as number) })) }
}

// ───────────────────────────── 글의 겹침 ─────────────────────────────

/** 서명 하나의 칸 수와, 짝의 후보를 찾는 띠(32 × 4). 겹침이 0.8 이면 후보에서 빠질 확률은 1천만분의 1 보다 작습니다 */
export const SIG_SLOTS = 128
const BANDS = 32
const BAND_SLOTS = SIG_SLOTS / BANDS
/** 한 띠에 이보다 많이 모이면(머리말이 같은 글) 그 띠에서는 짝을 찾지 않습니다 */
export const BAND_DOCS = 200

/** sigs 는 글 n 개 × SIG_SLOTS. 같은 칸의 비율이 겹친 정도의 어림입니다. members 는 글의 자리 */
export async function groupSignatures(sigs: Uint32Array, threshold: number, breathe: () => Promise<void>): Promise<NearGroups> {
  const n = sigs.length / SIG_SLOTS
  const scoreOf = (a: number, b: number): number => {
    let same = 0
    for (let i = 0; i < SIG_SLOTS; i += 1) if (sigs[a * SIG_SLOTS + i] === sigs[b * SIG_SLOTS + i]) same += 1
    return same / SIG_SLOTS
  }
  const { join, groups } = createGrouper(n, scoreOf, breathe)
  const keys = new Uint32Array(n * BANDS)
  for (let at = 0; at < keys.length; at += 1) {
    let key = 0x811c9dc5
    for (let i = 0; i < BAND_SLOTS; i += 1) key = Math.imul(key ^ (sigs[at * BAND_SLOTS + i] as number), 0x9e3779b1) ^ (key >>> 15)
    keys[at] = key
  }
  /** 그 글이 그 띠에서 너무 많이 모인 곳에 있었는가 */
  const crowded = new Uint8Array(n * BANDS)
  let capped = false

  /** 앞의 띠에서 이미 견준 짝인가 */
  const seen = (a: number, b: number, band: number): boolean => {
    for (let i = 0; i < band; i += 1) if (keys[a * BANDS + i] === keys[b * BANDS + i] && crowded[a * BANDS + i] === 0) return true
    return false
  }
  const compare = (a: number, b: number): void => {
    const score = scoreOf(a, b)
    if (score >= threshold) join(a, b, score)
  }
  const order = new Float64Array(n)
  for (let band = 0; band < BANDS; band += 1) {
    // 열쇠와 자리를 한 수에 담아 차례를 매깁니다(32비트 + 21비트까지 정확합니다).
    for (let a = 0; a < n; a += 1) order[a] = (keys[a * BANDS + band] as number) * 0x200000 + a
    order.sort()
    const docAt = (at: number): number => (order[at] as number) % 0x200000
    for (let from = 0; from < n; ) {
      const key = keys[docAt(from) * BANDS + band]
      let to = from + 1
      while (to < n && keys[docAt(to) * BANDS + band] === key) to += 1
      if (to - from > BAND_DOCS) {
        capped = true
        for (let at = from; at < to; at += 1) crowded[docAt(at) * BANDS + band] = 1
      } else if (to - from > 1) {
        for (let i = from; i < to; i += 1) for (let j = i + 1; j < to; j += 1) if (!seen(docAt(i), docAt(j), band)) compare(docAt(i), docAt(j))
        await breathe()
      }
      from = to
    }
    await breathe()
  }
  return { capped, groups: await groups() }
}

// ───────────────────────────── 가까운 글 ─────────────────────────────

/** 부호로 먼저 고르는 글 */
const PICK = 100
/** 문턱을 낼 때 견주는 글 */
const FLOOR_SAMPLE = 256

export interface NearRow {
  row: number
  score: number
}

/**
 * queries(줄 번호)마다 among 가운데 눈에 띄게 가까운 글을 k 개까지, 가까운 차례로. 자기는 뺍니다.
 * 문턱은 all(볼 수 있는 글 전체에서 고르게 뽑은 것)과의 가까움에서 내고, 둘 다 넘어야 합니다.
 *   평균, 30개부터는 평균 + 표준편차(notablyClose 와 같은 잣대)
 *   평균과 셋째로 가까운 글의 가운데. among 이 모두 먼 글이면 그 가운데 덜 먼 것이 가까워 보이는데, 정작 이 글과 가까운 글은 따로 있습니다
 * 견줄 글이 8개보다 적으면 가까운지 알 수 없으므로 내지 않습니다.
 */
export async function nearestRows(means: DocMeans, queries: readonly number[], among: readonly number[], all: readonly number[], k: number, breathe: () => Promise<void>): Promise<NearRow[][]> {
  const { dims, data } = means
  if (all.length <= MIN_DOCS_FOR_FLOOR || among.length === 0) return queries.map(() => [])
  const step = Math.max(1, all.length / FLOOR_SAMPLE)
  const sample: number[] = []
  for (let at = 0; at < all.length; at += step) sample.push(all[Math.floor(at)] as number)

  const filtered = among.length > PICK * 2
  const words = Math.ceil(dims / 32)
  const center = filtered ? centerOf(data, dims, Float64Array.from(among, (row) => row * dims)) : new Float32Array(0)
  const bits = new Int32Array(filtered ? among.length * words : 0)
  if (filtered) {
    for (let a = 0; a < among.length; a += 1) {
      putSigns(data, (among[a] as number) * dims, center, bits, a * words)
      if (a % 256 === 0) await breathe()
    }
  }
  const apart = new Uint16Array(filtered ? among.length : 0)

  /** 부호가 가장 비슷한 PICK 개(같은 거리의 글은 모두) */
  function pick(query: number): number[] {
    const mine = new Int32Array(words)
    putSigns(data, query * dims, center, mine, 0)
    const tally = new Uint32Array(words * 32 + 1)
    for (let a = 0; a < among.length; a += 1) {
      let different = 0
      for (let word = 0; word < words; word += 1) different += bitCount((mine[word] as number) ^ (bits[a * words + word] as number))
      apart[a] = different
      tally[different] = (tally[different] as number) + 1
    }
    let limit = 0
    // 자기가 among 에 들었을 수 있어 하나 더 고릅니다.
    for (let have = tally[0] as number; have <= PICK && limit < words * 32; have += tally[limit] as number) limit += 1
    return among.filter((_, a) => (apart[a] as number) <= limit)
  }

  const out: NearRow[][] = []
  for (const query of queries) {
    const scoreOf = (row: number): number => dot(data, query * dims, data, row * dims, dims)
    const seen = sample.filter((row) => row !== query).map(scoreOf)
    const mean = seen.reduce((sum, score) => sum + score, 0) / seen.length
    const deviation = Math.sqrt(seen.reduce((sum, score) => sum + (score - mean) ** 2, 0) / seen.length)
    const third = seen.sort((a, b) => b - a)[2] as number
    // 모두 똑같은 글이면 셈의 끝자리 때문에 평균에 못 미치기도 합니다.
    const floor = Math.max(seen.length >= DOCS_FOR_DEVIATION ? mean + deviation : mean, (mean + third) / 2) - 1e-6
    const ranked: NearRow[] = []
    for (const row of filtered ? pick(query) : among) {
      if (row === query) continue
      const score = scoreOf(row)
      if (score >= floor) ranked.push({ row, score })
    }
    out.push(ranked.sort((a, b) => b.score - a.score || a.row - b.row).slice(0, k))
    await breathe()
  }
  return out
}
