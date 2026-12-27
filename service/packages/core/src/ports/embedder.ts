/**
 * Embedder 포트 — 자리만 둡니다. 기본 구현은 '없음'입니다.
 * 나중에 내 컴퓨터의 모델이 붙으면 이 모양을 따릅니다.
 */
import type { PortResult } from '../result.ts'
import { blocked } from '../result.ts'
import type { Scope } from '../scope.ts'

export interface EmbedderInfo {
  model: string
  dimensions: number
}

export interface Embedder {
  /** 쓸 수 있는 모델. 없으면 null */
  info(): EmbedderInfo | null
  embed(scope: Scope, texts: string[]): Promise<PortResult<Float32Array[]>>
}

/** 임베딩 없음. 부르면 '막힘'을 냅니다 */
export function createNoEmbedder(): Embedder {
  return {
    info: () => null,
    embed: async () => blocked('embedder: 임베딩 모델이 없습니다(첫 구현에 포함되지 않음)', 'capability:embedding'),
  }
}
