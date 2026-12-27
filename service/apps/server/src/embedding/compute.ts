/**
 * 계산 한 차례 — 남은 글을 정해진 시간만큼 벡터로 만듭니다. 무엇을 만들지와 끝난 뒤의 일은 service.ts 가 정합니다.
 *
 *   보내기 직전   요청 하나마다 설정 · 승인 · 멈춤 · 세트를 다시 봅니다(turn.guard). 밖으로 나가면 그 요청의 글로 관문을 거칩니다.
 *   짧은 글       한 묶음에 통째로 들어가는 글은 여럿을 한 요청에 담습니다. 묶음이 조금이라도 어긋나면 그 글들을 하나씩 보내, 아래의 규칙이 그대로 통합니다.
 *   긴 글         묶음이 끝날 때마다 vec_part 에 적습니다. 시간이 다 되거나 일꾼이 죽어도 다음 차례가 이어받고, 보낸 조각은 다시 보내지 않습니다.
 *   문제 조각     묶음이 거절되면 반으로 나눠 찾습니다. 조각 하나가 안 되면 고정된 확인 문장을 보내 봐서, 그것은 될 때만 그 조각을 뺍니다.
 *   글을 빼기     처음 여덟 조각이 다 안 됐거나 절반 넘게 빠졌을 때만 '못 만든 글'로 둡니다.
 *   막는 글       글 하나가 차례 셋에 잇달아 계산하는 곳의 오류(5xx, 끊김)를 내면 확인 문장을 보내 봅니다. 그것은 되는데 그 글만 또 안 되면
 *                하루 미뤄 두고 다음 글로 갑니다. 늘 같은 글부터 시작하므로, 미루지 않으면 뒤의 글이 모두 막힙니다.
 *   죽는 글       시작하기 전에 적어 두고 물러날 때 지웁니다. 같은 글에서 세 번 죽으면 빼고 다음 글로 갑니다.
 */
import { createHash } from 'node:crypto'
import type { Clock, Extractor, Scope } from '@ragdb/core'
import type { EgressGate } from '../egress.ts'
import { chunkText, splitLong } from '../export/chunking.ts'
import { EmbedError, errorText, type EmbedErrorCode, type ErrorPlace } from './errors.ts'
import type { EmbedProvider } from './providers.ts'
import type { TargetDoc } from './targets.ts'
import { decodeTrying, EMBED_CHUNK, encodeTrying, MAX_CHUNKS_PER_DOC, metaKey, type SetInfo } from './vector-schema.ts'
import { PREVIEW_CHARS, type NewChunk, type Part, type VectorStore } from './vector-store.ts'

/** 서버가 멀쩡한지 보는 문장. 자료의 글이 아닙니다 */
export const CHECK_SENTENCE = '도서관은 아홉 시에 문을 엽니다'
const UNREADABLE_RETRY_MS = 60 * 60_000
/** 조각 하나를 반으로 나눌 수 있는 자리의 수(800자 → 100자까지 세 번) */
const SLOTS = 8
const MIN_HALF_CHARS = 100
/** 이만큼의 앞 조각이 다 안 되면 그 글을 뺍니다 */
const HEAD_LEAVES = 8
/** 바깥 API 에서 글 하나를 나눠 다시 보내는 요청의 한도 */
const MAX_RESENDS = 40
const MAX_DEATHS = 3
/** 잇달아 이만큼의 차례를 막은 글은 확인 문장과 견줘 봅니다 */
const MAX_STALLS = 3
const STALL_RETRY_MS = 24 * 60 * 60_000
/** 시간이 다 됐지만 하나도 적지 못했을 때 더 해 보는 시간. 작업의 제한 시간(10분)보다 넉넉히 짧게 */
const GRACE_MS = 4 * 60_000
/** 한 묶음에 담는 자료의 한도. 전송 기록에 남는 자료 번호의 수(../egress.ts)를 넘기지 않습니다 */
const MAX_PACK_ITEMS = 50

/** 차례가 끝난 까닭 */
export type HaltReason =
  /** 시간이 다 됨 */
  | { kind: 'time' }
  /** 서버가 멈춤 */
  | { kind: 'abort' }
  /** 설정이나 세트가 달라짐 */
  | { kind: 'changed' }
  /** 꺼짐 · 잠시 멈춤 · 승인이 풀림 등. 사용자가 다시 켤 때까지 할 일이 없음 */
  | { kind: 'stopped'; why: string }
  /** 묶음이 너무 큼. 다음 차례부터 이 크기로 */
  | { kind: 'shrink'; batch: number }
  /** 확인 문장의 벡터는 멀쩡한데 길이가 세트의 것과 다름: 이름은 같고 모델이 바뀐 것입니다. probe 는 그 벡터 */
  | { kind: 'resized'; probe: Float32Array }
  /** 계산하는 곳의 탓. check 는 확인 문장까지 받지 않은 것 */
  | { kind: 'error'; code: EmbedErrorCode; status: number | null; retryAfter: string | null; check: boolean }

export class Halt extends Error {
  readonly reason: HaltReason
  constructor(reason: HaltReason) {
    super(reason.kind)
    this.name = 'Halt'
    this.reason = reason
  }
}

/** 관문이 막음 */
class Refused extends Error {}

export interface Turn {
  /** 작업 공간 전체의 범위. 계산은 어느 프로젝트의 글이든 합니다 */
  scope: Scope
  set: SetInfo
  /** 만들 차례대로 */
  todo: readonly TargetDoc[]
  /** 요청 하나를 보내기 직전에 봅니다. 지금 쓸 연결을 내거나 Halt 를 던집니다 */
  guard: () => Promise<{ provider: EmbedProvider; external: boolean }>
  /** 줄여 둔 묶음 크기 */
  batch: number | null
  place: ErrorPlace
  budgetMs: number
  signal?: AbortSignal
  heartbeat?: () => void
  /** 묶음 요청 하나의 시간 한도 */
  timeoutMs: number
}

export interface TurnTally {
  /** 다 만든 글 */
  embedded: number
  /** 적은 것(만든 글 · 묶음 · 못 만든 글). 0 이면 나아가지 못한 차례입니다 */
  recorded: number
  /** 제때 오지 않은 답이 있었는가 */
  slow: boolean
}

export interface ComputeDeps {
  vectors: VectorStore
  extractor: Extractor
  clock: Clock
  gate: EgressGate | undefined
}

/** 글 하나를 읽어 조각낸 것 */
interface Prepared {
  doc: TargetDoc
  text: string
  pieces: string[]
}

/** 보낼 조각 하나. 길어서 거절되면 반으로 나뉘어 두 자리가 됩니다 */
interface Leaf {
  slot: number
  size: number
  text: string
  hash: string
  /** undefined 아직 · null 뺀 조각 */
  vector: Float32Array | null | undefined
}

const hashOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const leafOf = (slot: number, size: number, text: string): Leaf => ({ slot, size, text, hash: hashOf(text), vector: undefined })

/** 반으로 나눈 글. 되도록 빈칸에서 자르고, 늘 같은 자리에서 자릅니다(이어받을 때 맞춰 보게) */
function halvesOf(leaf: Leaf): [Leaf, Leaf] | null {
  if (leaf.size < 2 || leaf.text.length <= MIN_HALF_CHARS) return null
  const middle = Math.ceil(leaf.text.length / 2)
  const space = leaf.text.slice(middle - 40, middle).search(/\s\S*$/u)
  let cut = space === -1 ? middle : middle - 40 + space
  // 두 자로 된 글자(이모지 등)의 가운데를 자르지 않습니다.
  if (/[\uD800-\uDBFF]/.test(leaf.text[cut - 1] ?? '')) cut -= 1
  const [first, second] = [leaf.text.slice(0, cut).trim(), leaf.text.slice(cut).trim()]
  if (first === '' || second === '') return null
  return [leafOf(leaf.slot, leaf.size / 2, first), leafOf(leaf.slot + leaf.size / 2, leaf.size / 2, second)]
}

/** 앞 차례가 적어 둔 것을 맞춰 봅니다. 글이 달라졌으면(해시가 다르면) 쓰지 않습니다 */
function restore(leaf: Leaf, saved: ReadonlyMap<number, Part>): Leaf[] {
  const part = saved.get(leaf.slot)
  if (part !== undefined && part.textHash === leaf.hash) return [{ ...leaf, vector: part.vector }]
  const halves = halvesOf(leaf)
  if (halves === null) return [leaf]
  const inside = halves.flatMap((half) => restore(half, saved))
  return inside.some((one) => one.vector !== undefined) ? inside : [leaf]
}

/** 보낼 조각의 글. 한도를 넘는 조각이 없습니다 */
export function piecesOf(text: string): string[] {
  return chunkText(text, EMBED_CHUNK)
    .flatMap((chunk) => splitLong(chunk.text, EMBED_CHUNK.maxChars))
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '')
}

/** 조각이 읽어 낸 글의 어디서 시작하는지(글자 위치)를 조각의 첫 줄로 찾습니다. 못 찾으면 앞 조각의 자리 */
function locate(text: string, chunk: string, cursor: number): number {
  const firstLine = (chunk.split('\n').find((line) => line.trim() !== '') ?? '').slice(0, 60)
  if (firstLine === '') return cursor
  const from = text.indexOf(firstLine, cursor)
  if (from !== -1) return from
  const anywhere = text.indexOf(firstLine)
  return anywhere === -1 ? cursor : anywhere
}

function lineAt(text: string, offset: number): number {
  let line = 1
  for (let at = text.indexOf('\n'); at !== -1 && at < offset; at = text.indexOf('\n', at + 1)) line += 1
  return line
}

function groupsOf(leaves: readonly Leaf[], size: number): Leaf[][] {
  const groups: Leaf[][] = []
  for (let at = 0; at < leaves.length; at += size) groups.push(leaves.slice(at, at + size))
  return groups
}

const halt = (error: EmbedError, check: boolean): Halt => new Halt({ kind: 'error', code: error.code, status: error.status, retryAfter: error.retryAfter, check })
/** 글 탓일 수 있는 오류 */
const byText = (error: unknown): error is EmbedError => error instanceof EmbedError && (error.code === 'input' || error.code === 'bad-response')

export function createSender(deps: ComputeDeps, turn: Turn) {
  let dims = turn.set.dims
  let checked = false
  const alive = (): void => {
    if (turn.signal?.aborted === true) throw new Halt({ kind: 'abort' })
  }

  /** 요청 하나: 확인 → 관문 → 보내기 */
  async function request(texts: readonly string[], envelope: { action: string; summary: string; itemIds: readonly string[] }): Promise<Float32Array[]> {
    alive()
    const { provider, external } = await turn.guard()
    const prefixed = texts.map((text) => `${turn.set.docPrefix}${text}`)
    if (external) {
      // 관문이 없으면 연결을 쓸 수 없게 막혀 있습니다(service.ts 의 resolve). 그래도 여기서 다시 막습니다.
      if (deps.gate === undefined) throw new Refused()
      const released = await deps.gate.release(turn.scope, {
        channel: 'embedding',
        destination: provider.destination,
        ...envelope,
        text: prefixed.join(''),
        request: { model: provider.model, texts: texts.length },
        decidedBy: 'member',
      })
      if (!released.ok) throw new Refused()
    }
    alive()
    let vectors: Float32Array[]
    try {
      vectors = await provider.embed(prefixed, { timeoutMs: turn.timeoutMs, ...(turn.signal === undefined ? {} : { signal: turn.signal }) })
    } catch (error) {
      alive()
      throw error
    }
    turn.heartbeat?.()
    dims ??= vectors[0]?.length ?? null
    return vectors
  }

  /** 답의 벡터가 세트의 것과 길이가 다르면 bad-response */
  async function send(texts: readonly string[], envelope: Parameters<typeof request>[1]): Promise<Float32Array[]> {
    const vectors = await request(texts, envelope)
    if (vectors.some((vector) => vector.length !== dims)) throw new EmbedError('bad-response', errorText('bad-response', turn.place), { otherLength: turn.set.dims !== null })
    return vectors
  }

  return {
    send,

    /** 확인 문장. 한 차례에 한 번 되면 다시 보내지 않습니다. 이것까지 안 되면 글이 아니라 계산하는 곳의 탓입니다. again 은 됐어도 지금 다시 */
    async check(options: { again?: boolean } = {}): Promise<Float32Array | null> {
      if (checked && options.again !== true) return null
      try {
        const [vector] = (await request([CHECK_SENTENCE], { action: 'embed-check', summary: '벡터 계산: 확인 문장', itemIds: [] })) as [Float32Array]
        if (vector.length !== dims) {
          if (turn.set.dims !== null) throw new Halt({ kind: 'resized', probe: vector })
          throw new EmbedError('bad-response', errorText('bad-response', turn.place))
        }
        checked = true
        return vector
      } catch (error) {
        if (byText(error)) throw halt(error, true)
        throw error
      }
    },
  }
}

export type Sender = ReturnType<typeof createSender>

/** 차례 하나. tally 는 부른 쪽의 것이라 Halt 로 끝나도 어디까지 했는지 남습니다 */
export async function computeDocs(deps: ComputeDeps, turn: Turn, sender: Sender, tally: TurnTally): Promise<void> {
  const { vectors, clock } = deps
  const { set } = turn
  const tryingKey = metaKey.trying(set.workspaceId)
  const begun = performance.now()
  const elapsed = (): number => performance.now() - begun

  /** 적지 못했으면 세트가 그새 바뀐 것입니다 */
  const wrote = (ok: boolean): void => {
    if (!ok) throw new Halt({ kind: 'changed' })
    tally.recorded += 1
  }
  const fail = async (doc: TargetDoc, reason: 'unreadable' | 'empty' | 'rejected' | 'stuck', code: EmbedErrorCode | null = null, retryMs: number | null = null): Promise<void> => {
    const at = clock.now()
    wrote(await vectors.putFail(set, { sha256: doc.sha256, reason, code, at, retryAt: retryMs === null ? null : at + retryMs }))
  }

  /** 읽지 못했거나 글자가 없으면 못 만든 글로 적고 null */
  async function prepare(doc: TargetDoc): Promise<Prepared | null> {
    const read = await deps.extractor.readText(turn.scope, doc.sha256)
    if (read.status !== 'ok') {
      await fail(doc, 'unreadable', null, UNREADABLE_RETRY_MS)
      return null
    }
    const pieces = piecesOf(read.value.text)
    if (pieces.length === 0) {
      await fail(doc, 'empty')
      return null
    }
    return { doc, text: read.value.text, pieces }
  }

  /** 다 만든 글을 저장합니다. 뺀 조각은 세어만 둡니다 */
  async function save({ doc, text, pieces }: Prepared, leaves: readonly Leaf[]): Promise<void> {
    let cursor = 0
    const rows: NewChunk[] = []
    for (const leaf of leaves) {
      cursor = locate(text, leaf.text, cursor)
      if (leaf.vector instanceof Float32Array) rows.push({ line: lineAt(text, cursor), start: cursor, preview: leaf.text.slice(0, PREVIEW_CHARS), vector: leaf.vector })
    }
    wrote(await vectors.putDoc(set, { sha256: doc.sha256, chars: text.length, truncated: pieces.length > MAX_CHUNKS_PER_DOC, skipped: leaves.length - rows.length, embeddedAt: clock.now() }, rows))
    tally.embedded += 1
  }

  async function embedDoc(doc: TargetDoc, ready?: Prepared): Promise<void> {
    const prepared = ready ?? (await prepare(doc))
    if (prepared === null) return
    const { pieces } = prepared
    const saved = new Map((await vectors.parts(set, doc.sha256)).map((part) => [part.seq, part]))
    let leaves = pieces.slice(0, MAX_CHUNKS_PER_DOC).flatMap((piece, index) => restore(leafOf(index * SLOTS, SLOTS, piece), saved))

    const { external, provider } = await turn.guard()
    const batch = Math.max(1, Math.min(provider.batchSize, turn.batch ?? provider.batchSize))
    let groups = groupsOf(leaves.filter((leaf) => leaf.vector === undefined), batch).map((group) => ({ group, again: false }))
    // 앞 차례에서 뺀 조각마다 적어도 한 번은 다시 보냈습니다.
    let resends = leaves.filter((leaf) => leaf.vector === null).length
    let lastCode: EmbedErrorCode = 'input'

    const summaryOf = (group: readonly Leaf[]): string => {
      const from = leaves.indexOf(group[0] as Leaf) + 1
      const to = from + group.length - 1
      return `벡터 계산: ${doc.title} (조각 ${from === to ? from : `${from}~${to}`}/${leaves.length})`
    }
    /** 결과가 나온 조각. 더 보낼 것이 남았을 때만 vec_part 에 적습니다 — 묶음 하나로 끝나는 글은 바로 저장합니다 */
    const settle = async (group: readonly Leaf[]): Promise<void> => {
      if (groups.length === 0) return
      wrote(await vectors.putParts(set, doc.sha256, group.map((leaf) => ({ seq: leaf.slot, textHash: leaf.hash, vector: leaf.vector ?? null }))))
    }
    const headLost = (): boolean => leaves.slice(0, HEAD_LEAVES).every((leaf) => leaf.vector === null)

    if (headLost()) return fail(doc, 'rejected', lastCode)
    while (groups.length > 0) {
      if (elapsed() > turn.budgetMs) {
        if (tally.recorded > 0) throw new Halt({ kind: 'time' })
        // 하나도 적지 못하고 물러나면 다음 차례도 똑같이 됩니다. 조금 더 해 보고, 그래도 안 되면 묶음을 줄입니다.
        if (elapsed() > turn.budgetMs + GRACE_MS) throw new Halt(batch > 1 ? { kind: 'shrink', batch: Math.floor(batch / 2) } : { kind: 'time' })
      }
      const { group, again } = groups[0] as { group: Leaf[]; again: boolean }
      groups = groups.slice(1)
      if (external && again && resends >= MAX_RESENDS) {
        // 나눠 다시 보내는 것만 그만둡니다. 한 번도 보내지 않은 묶음은 계속 보냅니다.
        for (const leaf of group) leaf.vector = null
        if (headLost()) return fail(doc, 'rejected', lastCode)
        await settle(group)
        continue
      }
      if (again) resends += 1
      try {
        const made = await sender.send(group.map((leaf) => leaf.text), { action: 'embed', summary: summaryOf(group), itemIds: doc.itemIds })
        group.forEach((leaf, index) => {
          leaf.vector = made[index] as Float32Array
        })
        await settle(group)
        continue
      } catch (error) {
        const slow = error instanceof EmbedError && error.code === 'slow'
        if (slow) tally.slow = true
        if (slow && group.length > 1) throw new Halt({ kind: 'shrink', batch: Math.floor(group.length / 2) })
        if (!slow && !byText(error)) throw error
        const { code, tooLong, otherLength } = error as EmbedError
        // 모델이 바뀐 것이면 여기서 멈춥니다(Halt 'resized'). 나눠 보내 봐야 모두 안 됩니다.
        if (otherLength) await sender.check({ again: true })
        if (group.length > 1) {
          const middle = Math.ceil(group.length / 2)
          groups = [{ group: group.slice(0, middle), again: true }, { group: group.slice(middle), again: true }, ...groups]
          continue
        }
        await sender.check()
        const leaf = group[0] as Leaf
        const halves = tooLong ? halvesOf(leaf) : null
        if (halves !== null) {
          leaves = leaves.flatMap((one) => (one === leaf ? halves : [one]))
          groups = [...halves.map((half) => ({ group: [half], again: true })), ...groups]
          continue
        }
        lastCode = code
        leaf.vector = null
      }
      if (headLost()) return fail(doc, 'rejected', lastCode)
      await settle(group)
    }

    const made = leaves.filter((leaf) => leaf.vector instanceof Float32Array)
    const lost = leaves.length - made.length
    if (made.length === 0 || lost * 2 > leaves.length) return fail(doc, 'rejected', lastCode)
    await save(prepared, leaves)
  }

  const stallKey = metaKey.stall(set.workspaceId)
  let stalled = decodeTrying(await vectors.meta(stallKey))
  const stall = async (mark: typeof stalled): Promise<void> => {
    if (mark === null && stalled === null) return
    stalled = mark
    await vectors.setMeta(stallKey, mark === null ? null : encodeTrying(mark))
  }
  /** 계산하는 곳의 오류이지만 이 글 때문일 수도 있는 것. 429 는 글과 상관없습니다 */
  const blocks = (error: unknown): error is EmbedError => error instanceof EmbedError && ((error.code === 'busy' && error.status !== 429) || error.code === 'unreachable')

  /** 글 하나. 잇달아 차례를 막은 글이면 미뤄 둡니다 */
  async function embedOrPass(doc: TargetDoc, ready?: Prepared): Promise<void> {
    const before = tally.recorded
    try {
      await embedDoc(doc, ready)
    } catch (error) {
      // 조금이라도 나아갔으면 막힌 것이 아닙니다.
      if (!blocks(error) || tally.recorded > before) throw error
      const times = (stalled?.sha256 === doc.sha256 ? stalled.times : 0) + 1
      await stall({ sha256: doc.sha256, times })
      if (times < MAX_STALLS) throw error
      // 확인 문장도 안 되면 여기서 끝납니다. 되면 멀쩡한 것을 본 바로 뒤에 한 번 더 해 봅니다 — 오락가락하는 곳의 탓을 글에 돌리지 않게.
      await sender.check({ again: true })
      try {
        await embedDoc(doc)
      } catch (again) {
        if (!blocks(again) || tally.recorded > before) throw again
        await fail(doc, 'rejected', again.code, STALL_RETRY_MS)
      }
    }
    if (stalled?.sha256 === doc.sha256) await stall(null)
  }

  /** 글 여럿을 한 요청으로. false 면 아무것도 적지 않은 것이라 하나씩 보내야 합니다 */
  async function embedPack(pack: readonly Prepared[]): Promise<boolean> {
    const leaves = pack.map(({ pieces }) => pieces.map((piece, index) => leafOf(index * SLOTS, SLOTS, piece)))
    const flat = leaves.flat()
    try {
      const made = await sender.send(flat.map((leaf) => leaf.text), {
        action: 'embed',
        summary: `벡터 계산: ${(pack[0] as Prepared).doc.title} 등 글 ${pack.length}개 (조각 ${flat.length}개)`,
        itemIds: pack.flatMap(({ doc }) => doc.itemIds),
      })
      flat.forEach((leaf, index) => {
        leaf.vector = made[index] as Float32Array
      })
    } catch (error) {
      if (error instanceof Refused || byText(error)) return false
      if (error instanceof EmbedError && error.code === 'slow') {
        tally.slow = true
        throw new Halt({ kind: 'shrink', batch: Math.floor(flat.length / 2) })
      }
      // 어느 글이 막았는지 모릅니다. 0번 막은 것으로 적어 두면 다음 차례가 하나씩 보내 가려냅니다.
      if (blocks(error)) await stall({ sha256: (pack[0] as Prepared).doc.sha256, times: 0 })
      throw error
    }
    for (const [index, one] of pack.entries()) await save(one, leaves[index] as Leaf[])
    return true
  }

  // 앞에서 일꾼이 죽은 글이 있으면 그 글부터 봅니다. 뒤로 밀리면 몇 번 죽었는지가 지워집니다.
  const left = decodeTrying(await vectors.meta(tryingKey))
  const todo = left === null ? turn.todo : [...turn.todo].sort((a, b) => Number(b.sha256 === left.sha256) - Number(a.sha256 === left.sha256))
  // 앞 차례가 죽었거나 막혔으면 이번 차례는 하나씩 보냅니다. 묶으면 어느 글 탓인지 모릅니다.
  if (stalled !== null && !todo.some((doc) => doc.sha256 === stalled?.sha256)) await stall(null)
  const packing = left === null && stalled === null
  const failedBefore = packing ? (await vectors.stateOf(set)).fails : new Map<string, unknown>()
  const goOn = (): void => {
    if (turn.signal?.aborted === true) throw new Halt({ kind: 'abort' })
    if (elapsed() > turn.budgetMs) throw new Halt({ kind: 'time' })
  }
  /** 묶는 차례의 시간. 하나도 적지 못하고 물러나면 다음 차례도 똑같이 되므로, 하나는 적을 때까지 더 합니다(GRACE_MS 까지) */
  const late = (): boolean => elapsed() > turn.budgetMs + (tally.recorded > 0 ? 0 : GRACE_MS)
  const stayOn = (): void => {
    if (turn.signal?.aborted === true) throw new Halt({ kind: 'abort' })
    if (late()) throw new Halt({ kind: 'time' })
  }

  /** at 부터 한 요청에 담을 글. 이번에 못 담은 짧은 글(carried)은 다음 묶음의 첫 글이 되고, 묶을 수 없는 글(alone)은 따로 보냅니다 */
  async function gather(at: number, first: Prepared | null): Promise<{ pack: Prepared[]; carried: Prepared | null; alone: Prepared | null; next: number }> {
    const { provider } = await turn.guard()
    const room = Math.max(1, Math.min(provider.batchSize, turn.batch ?? provider.batchSize))
    const pack = first === null ? [] : [first]
    let [pieces, items, next] = [first?.pieces.length ?? 0, first?.doc.itemIds.length ?? 0, at]
    for (; next < todo.length && pieces < room; next += 1) {
      stayOn()
      // 읽는 데만 시간을 다 썼으면 모은 것까지만 보냅니다.
      if (pack.length > 0 && elapsed() > turn.budgetMs) break
      const one = await prepare(todo[next] as TargetDoc)
      if (one === null) continue
      // 만들다 만 조각이 있으면 이어받는 길로 보냅니다. 전에 못 만든 글은 새 글까지 막지 않게 섞지 않습니다.
      if (one.pieces.length > room || failedBefore.has(one.doc.sha256) || (await vectors.parts(set, one.doc.sha256)).length > 0) return { pack, carried: null, alone: one, next: next + 1 }
      if (pack.length > 0 && (pieces + one.pieces.length > room || items + one.doc.itemIds.length > MAX_PACK_ITEMS)) return { pack, carried: one, alone: null, next: next + 1 }
      pack.push(one)
      pieces += one.pieces.length
      items += one.doc.itemIds.length
    }
    return { pack, carried: null, alone: null, next }
  }

  const embedOne = async (doc: TargetDoc, times: number, ready?: Prepared): Promise<void> => {
    await vectors.setMeta(tryingKey, encodeTrying({ sha256: doc.sha256, times }))
    try {
      await embedOrPass(doc, ready)
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      // 그새 대상이 아니게 된 글입니다. 못 만든 글로 적지 않습니다 — 풀어 주면 저절로 다시 대상이 됩니다.
      await vectors.dropParts(set, doc.sha256)
    }
  }

  try {
    let [at, carried]: [number, Prepared | null] = [0, null]
    if (!packing) at = todo.length
    while (at < todo.length || carried !== null) {
      stayOn()
      // 읽다가 죽어도 표시가 남게, 읽기 전에 적습니다. 다음 차례가 하나씩 하며 어느 글인지 가려냅니다.
      await vectors.setMeta(tryingKey, encodeTrying({ sha256: (carried?.doc ?? (todo[at] as TargetDoc)).sha256, times: 1 }))
      const { pack, alone, ...more } = await gather(at, carried)
      ;[at, carried] = [more.next, more.carried]
      const refused = pack.length > 1 && !(await embedPack(pack))
      const before = tally.embedded
      for (const one of pack.length > 1 && !refused ? [] : pack) {
        // 거절된 묶음을 다음 차례가 또 보내지 않게, 남은 글은 하나씩 보내라고 적어 두고 물러납니다.
        if (refused && late()) await stall({ sha256: one.doc.sha256, times: 0 })
        stayOn()
        await embedOne(one.doc, 1, one)
      }
      // 하나씩은 모두 되는데 묶음만 안 받는 곳입니다. 줄이지 않으면 모든 글이 두 번씩 나갑니다.
      const shrink = refused && tally.embedded - before === pack.length
      if (alone !== null && !shrink) {
        stayOn()
        await embedOne(alone.doc, 1, alone)
      }
      if (shrink) throw new Halt({ kind: 'shrink', batch: Math.max(1, Math.floor(pack.reduce((sum, one) => sum + one.pieces.length, 0) / 2)) })
    }
    for (const doc of packing ? [] : todo) {
      goOn()
      const deaths = left?.sha256 === doc.sha256 ? left.times : 0
      if (deaths >= MAX_DEATHS) {
        await fail(doc, 'stuck')
        continue
      }
      await embedOne(doc, deaths + 1)
    }
  } catch (error) {
    throw error instanceof EmbedError ? halt(error, false) : error
  } finally {
    // 여기까지 왔으면 죽은 것이 아닙니다.
    await vectors.setMeta(tryingKey, null)
  }
}
