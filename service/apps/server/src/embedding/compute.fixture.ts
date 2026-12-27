/**
 * 계산 시험의 자리 — 장부에 줄만 넣고, 읽어 낸 글과 임베딩 서버는 가짜로 끼웁니다. 네트워크에 나가지 않습니다. 시험만 가져옵니다.
 * 자료는 모두 지어낸 도서관 글입니다.
 */
import type { Extractor, Scope } from '@ragdb/core'
import { openDatabase, type Store } from '@ragdb/store'
import { sql } from 'kysely'
import type { DataHome } from '@ragdb/core'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { createEgressGate } from '../egress.ts'
import { hashEmbed } from './providers.ts'
import { createEmbedding, type Embedding, type EmbeddingDeps } from './service.ts'

export const OLLAMA = 'http://127.0.0.1:11434'
export const REMOTE = 'https://embed.library.example/v1'
export const DIMS = 32

/** openTestStore 가 내는 것 가운데 쓰는 것 */
export interface Ground {
  store: Store
  home: DataHome
  scope: Scope
  seed: {
    item(input: never): Promise<{ item: { id: string }; revision: { sha256: string } }>
    derivation(input: never): Promise<unknown>
  }
}

export interface Asked {
  url: string
  model: string
  texts: string[]
}

export interface Tag {
  name: string
  digest?: string
  size?: number
  remote_host?: string
}

export function createBench(ground: Ground, extra: Partial<EmbeddingDeps> = {}) {
  const texts = new Map<string, string>()
  const asked: Asked[] = []
  const clock: { now: () => number } = { now: () => bench.now }
  const bench = {
    now: 1_798_000_000_000 as number,
    asked,
    texts,
    /** 이 PC의 Ollama. null 이면 꺼져 있음 */
    tags: [{ name: 'bge-m3:latest', digest: 'sha256:aaaaaaaaaaaaaaaa' }] as Tag[] | null,
    /** 모델 목록(/api/tags)의 답을 바꿔 끼웁니다. undefined 를 내면 평소대로 답합니다 */
    list: null as ((url: string, signal: AbortSignal | null) => Response | undefined | Promise<Response | undefined>) | null,
    /** 답을 바꿔 끼웁니다. undefined 를 내면 평소대로 답합니다 */
    answer: null as ((call: Asked, index: number, signal: AbortSignal | null) => Response | undefined | Promise<Response | undefined>) | null,
    vectorOf: (text: string, _model: string): number[] => [...hashEmbed(text, DIMS)],
    /** 보낸 글(앞말 포함) 전부 */
    sent: (): string[] => asked.flatMap((call) => call.texts),
    gate: createEgressGate({ store: ground.store, clock }),

    async add(path: string, text: string | null, over: Record<string, unknown> = {}): Promise<{ id: string; sha: string }> {
      const { item, revision } = await ground.seed.item({ path, content: `${path}\n${text ?? ''}`, ...over } as never)
      await ground.seed.derivation({ kind: 'text', input_key: revision.sha256, status: 'done', method: 'text', quality: 'good', chars: Math.max(1, text?.length ?? 1), output_path: `derived/${revision.sha256}.md` } as never)
      if (text !== null) texts.set(revision.sha256, text)
      return { id: item.id, sha: revision.sha256 }
    },

    open(more: Partial<EmbeddingDeps> = {}): Embedding {
      return createEmbedding({ store: ground.store, home: ground.home, extractor, clock, gate: bench.gate, fetch: fetcher, env: {}, ...extra, ...more })
    },

    /** vectors.db 를 따로 연 연결로 봅니다. 파일이 없으면 빈 목록 */
    async rows<T>(query: string): Promise<T[]> {
      const file = join(ground.home.root, 'vectors.db')
      if (!existsSync(file)) return []
      const handle = openDatabase<Record<string, never>>(file, { readonly: true })
      try {
        return (await sql.raw(query).execute(handle.db)).rows as T[]
      } finally {
        await handle.close()
      }
    },
  }

  const extractor = {
    readText: async (_scope: Scope, sha256: string) => {
      const text = texts.get(sha256)
      return text === undefined ? { status: 'failed', error: { kind: 'not_found', message: '읽어 낸 글의 파일이 없습니다' } } : { status: 'ok', value: { text, derivationId: 'drv_x', outputPath: 'x' } }
    },
  } as unknown as Extractor

  const fetcher = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.endsWith('/api/tags')) {
      const listed = await bench.list?.(url, init?.signal ?? null)
      if (listed !== undefined) return listed
      // Ollama 가 아닌 임베딩 서버에는 이 주소가 없습니다.
      if (!url.startsWith(OLLAMA)) return new Response('not found', { status: 404 })
      if (bench.tags === null) throw new TypeError('fetch failed')
      return Response.json({ models: bench.tags })
    }
    if (url.startsWith(OLLAMA) && bench.tags === null) throw new TypeError('fetch failed')
    const body = JSON.parse(String(init?.body ?? '{}')) as { model: string; input: string[] }
    const call = { url, model: body.model, texts: body.input }
    asked.push(call)
    const special = await bench.answer?.(call, asked.length - 1, init?.signal ?? null)
    if (special !== undefined) return special
    const vectors = body.input.map((text) => bench.vectorOf(text, body.model))
    return url.endsWith('/embeddings') ? Response.json({ data: vectors.map((embedding, index) => ({ index, embedding })) }) : Response.json({ embeddings: vectors })
  }
  return bench
}

export type Bench = ReturnType<typeof createBench>

/** 조각이 정확히 count 개가 되는 글. 조각마다 '대목 n' 이 한 번씩 듭니다(제목이 다르면 조각이 섞이지 않습니다) */
export function longText(count: number, mark: (index: number) => string = () => ''): string {
  return Array.from({ length: count }, (_, index) => `# 대목 ${index + 1}\n\n대출 규칙의 ${index + 1}번째 대목입니다. ${mark(index)}`).join('\n\n')
}

/** 바깥 API 를 고르고 승인합니다 */
export async function useRemote(embedding: Embedding, scope: Scope): Promise<void> {
  await embedding.configure(scope, { provider: 'openai', baseUrl: REMOTE, model: 'embed-small', apiKey: 'sk-EXAMPLE-0001' })
  await embedding.approve(scope, 'screen')
}
