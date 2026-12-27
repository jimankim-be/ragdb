/**
 * 짧은 글 묶기가 차례를 넘어서도 나아가는지 — 저장소와 계산하는 곳을 가짜로 두고 computeDocs 만 차례마다 부릅니다.
 * 일꾼이 죽은 것은 '그 뒤로 아무것도 적지 못함'으로 흉내 냅니다. 자료는 모두 지어낸 것입니다.
 */
import { describe, expect, it } from 'vitest'
import { computeDocs, createSender, Halt, type ComputeDeps, type Turn } from './compute.ts'
import { EmbedError } from './errors.ts'

class Death extends Error {}
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface Options {
  embed?: (texts: string[]) => Promise<void>
  read?: (sha256: string) => Promise<void>
  budgetMs?: number
}

function world(names: string[], options: Options) {
  const meta = new Map<string, string>()
  const made = new Set<string>()
  const fails = new Map<string, string>()
  const hidden = new Set<string>()
  const sent: string[][] = []
  let batch: number | null = null
  let dead = false
  const vectors = {
    meta: async (key: string) => meta.get(key) ?? null,
    setMeta: async (key: string, value: string | null) => {
      if (dead) return
      if (value === null) meta.delete(key)
      else meta.set(key, value)
    },
    parts: async () => [],
    putParts: async () => true,
    dropParts: async () => undefined,
    putDoc: async (_set: unknown, doc: { sha256: string }) => made.add(doc.sha256) !== undefined,
    putFail: async (_set: unknown, fail: { sha256: string; reason: string }) => fails.set(fail.sha256, fail.reason) !== undefined,
    stateOf: async () => ({ docs: new Map(), fails: new Map() }),
  }
  const provider = {
    model: 'x',
    destination: 'x',
    batchSize: 16,
    embed: async (texts: string[]) => {
      sent.push(texts)
      await options.embed?.(texts)
      return texts.map(() => Float32Array.from([1, 0]))
    },
  }
  const extractor = {
    readText: async (_scope: unknown, sha256: string) => {
      try {
        await options.read?.(sha256)
      } catch (error) {
        dead = true
        throw error
      }
      return { status: 'ok', value: { text: `글 ${sha256}` } }
    },
  }
  const deps = { vectors, clock: { now: () => 0 }, gate: undefined, extractor } as unknown as ComputeDeps
  return {
    names,
    hidden,
    sent,
    made: () => [...made].sort(),
    fails: () => Object.fromEntries(fails),
    /** 차례 하나. 끝난 까닭과 이 차례에 보낸 요청마다의 글 수 */
    async turn(): Promise<{ end: string; sizes: number[] }> {
      dead = false
      const before = sent.length
      const todo = names.filter((name) => !made.has(name) && !fails.has(name) && !hidden.has(name)).map((name) => ({ sha256: name, title: name, chars: 5, itemIds: [name] }))
      const turn = {
        scope: {},
        set: { id: 1, workspaceId: 'w', modelKey: 'm', dims: 2, docPrefix: '' },
        todo,
        guard: async () => ({ provider, external: false }),
        batch,
        place: { where: 'x', model: 'x', ollama: true },
        budgetMs: options.budgetMs ?? 60_000,
        timeoutMs: 1_000,
      } as unknown as Turn
      let end = 'done'
      try {
        await computeDocs(deps, turn, createSender(deps, turn), { embedded: 0, recorded: 0, slow: false })
      } catch (error) {
        end = error instanceof Halt ? error.reason.kind : (error as Error).constructor.name
        if (error instanceof Halt && error.reason.kind === 'shrink') batch = error.reason.batch
      }
      return { end, sizes: sent.slice(before).map((texts) => texts.length) }
    },
  }
}

describe('막히지 않기', () => {
  it('읽다가 일꾼을 죽이는 글은 세 번 뒤에 빠지고 나머지가 됩니다', async () => {
    const w = world(['가', '나', '다', '라'], {
      read: async (sha256) => {
        if (sha256 === '다') throw new Death()
      },
    })
    for (let turn = 0; turn < 6; turn += 1) await w.turn()
    expect([w.made(), w.fails()]).toEqual([['가', '나', '라'], { 다: 'stuck' }])
  })

  it('시간을 넘긴 뒤에 거절된 묶음을 차례마다 되풀이해 보내지 않습니다', async () => {
    const w = world(['가', '나', '다', '라'], {
      budgetMs: 60,
      embed: async (texts) => {
        if (!texts.includes('글 다')) return
        await sleep(90)
        throw new EmbedError('input', 'x', { status: 500 })
      },
    })
    const sizes: number[] = []
    for (let turn = 0; turn < 4; turn += 1) sizes.push(...(await w.turn()).sizes)
    expect([w.made(), w.fails()]).toEqual([['가', '나', '라'], { 다: 'rejected' }])
    expect(sizes.filter((size) => size > 1)).toEqual([4])
  })

  it('읽는 데만 시간을 다 써도 차례마다 나아갑니다', async () => {
    const w = world(['가', '나', '다'], { budgetMs: 30, read: async () => sleep(50) })
    for (let turn = 1; turn <= 3; turn += 1) {
      await w.turn()
      expect(w.made().length).toBeGreaterThanOrEqual(turn)
    }
  })
})

describe('묶기를 다시 켜고 줄이기', () => {
  it('막은 글로 적어 둔 것이 대상에서 빠지면 다시 묶습니다', async () => {
    let down = true
    const w = world(['가', '나', '다', '라'], {
      embed: async () => {
        if (down) throw new EmbedError('busy', 'x', { status: 503 })
      },
    })
    expect(await w.turn()).toEqual({ end: 'error', sizes: [4] })
    down = false
    w.hidden.add('가')
    expect((await w.turn()).sizes).toEqual([3])
  })

  it('하나씩은 되는데 묶음만 안 받는 곳이면 묶음을 줄입니다. 모든 글을 두 번씩 보내지 않습니다', async () => {
    const names = Array.from({ length: 48 }, (_, index) => `글${index}`)
    const w = world(names, {
      embed: async (texts) => {
        if (texts.length > 1) throw new EmbedError('input', 'x', { status: 400 })
      },
    })
    expect(await w.turn()).toEqual({ end: 'shrink', sizes: [16, ...Array.from({ length: 16 }, () => 1)] })
    for (let turn = 0; turn < 6; turn += 1) await w.turn()
    expect(w.made()).toHaveLength(48)
    // 16 + 8 + 4 + 2 개만 한 번 더 나갑니다.
    expect(w.sent.flat()).toHaveLength(48 + 30)
  })
})
