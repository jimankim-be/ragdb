import type { OllamaModel } from '../../api/embedding'

/** 권하는 모델. 크기는 받을 때의 크기다. 한국어는 바깥의 순위에서 옮긴 것이라 점수를 적지 않는다 */
export const SUGGESTED_MODELS = [
  { name: 'bge-m3', size: '1.2GB', korean: 'good' },
  { name: 'snowflake-arctic-embed2', size: '1.2GB', korean: 'good' },
  { name: 'embeddinggemma', size: '622MB', korean: 'good' },
  { name: 'qwen3-embedding:0.6b', size: '639MB', korean: 'fair' },
] as const

export const BEST_MODEL = SUGGESTED_MODELS[0].name

/** Ollama 는 판을 적지 않고 받은 모델에 ':latest' 를 붙인다 */
export const sameModel = (a: string, b: string): boolean => a.replace(/:latest$/, '') === b.replace(/:latest$/, '')

/** 이 PC에 있는 것 가운데 권하는 표에 들지 않은 모델 */
export function otherModels(models: readonly OllamaModel[]): { embedding: OllamaModel[]; rest: OllamaModel[] } {
  const others = models.filter((model) => !SUGGESTED_MODELS.some((one) => sameModel(one.name, model.name)))
  return { embedding: others.filter((model) => model.looksEmbedding), rest: others.filter((model) => !model.looksEmbedding) }
}
