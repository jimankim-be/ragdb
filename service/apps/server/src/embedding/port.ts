/**
 * core 의 Embedder 포트에 임베딩(service.ts)을 잇습니다.
 *
 * info() 는 동기라서 마지막으로 확인한 상태를 내고, 5초가 지났으면 뒤에서 다시 확인합니다(Ollama 가 켜지거나 꺼진 것을 따라가게).
 * 조립 지점(main.ts)이 만든 한 벌을 요청 처리(routes/v1/embedding.ts)가 embeddingOf 로 꺼내 씁니다.
 */
import { blocked, failedFrom, ok, RagdbError, type Embedder } from '@ragdb/core'
import type { Embedding } from './service.ts'

const REFRESH_MS = 5_000
const registry = new WeakMap<Embedder, Embedding>()

export function createEmbedderPort(embedding: Embedding): Embedder {
  let checkedAt = Date.now()
  const port: Embedder = {
    info() {
      if (Date.now() - checkedAt > REFRESH_MS) {
        checkedAt = Date.now()
        void embedding.refreshInfo().catch(() => undefined)
      }
      return embedding.info()
    },
    async embed(scope, texts) {
      try {
        return ok(await embedding.embedTexts(scope, texts))
      } catch (error) {
        if (error instanceof RagdbError && error.kind === 'conflict') return blocked(error.message, 'capability:embedding')
        return failedFrom(error)
      }
    },
  }
  registry.set(port, embedding)
  return port
}

/** 조립 지점이 만든 임베딩. 다른 구현(임베딩 없음)이 끼워져 있으면 null */
export function embeddingOf(embedder: Embedder): Embedding | null {
  return registry.get(embedder) ?? null
}
