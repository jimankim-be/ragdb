/**
 * 앞말 — 모델이 질문과 문서 앞에 붙이기를 바라는 글.
 *
 * 이 표는 벡터 한 벌(vec_set)을 새로 만들 때 한 번만 봅니다. 그 뒤에는 세트에 적힌 앞말을 씁니다 — 질문과 글의 앞말이 어긋나지 않게.
 * 앞말은 보내는 글에만 붙고, 발췌와 저장 글에는 들어가지 않습니다. 모르는 모델에는 붙이지 않습니다.
 */
import { createHash } from 'node:crypto'

export interface Prefixes {
  /** 찾는 말 앞에 */
  query: string
  /** 글의 조각 앞에. 빈 글이 아니면 벡터가 달라지므로 model_key 에 표시가 붙습니다 */
  doc: string
}

export const NO_PREFIX: Prefixes = { query: '', doc: '' }

/** 이름의 앞부분 → 앞말. 태그(':0.6b')와 앞의 길('이름/')은 떼고 봅니다 */
const TABLE: ReadonlyArray<readonly [string, Prefixes]> = [
  ['snowflake-arctic-embed2', { query: 'query: ', doc: '' }],
  ['embeddinggemma', { query: 'task: search result | query: ', doc: 'title: none | text: ' }],
  ['qwen3-embedding', { query: 'Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:', doc: '' }],
  ['nomic-embed-text', { query: 'search_query: ', doc: 'search_document: ' }],
  ['multilingual-e5', { query: 'query: ', doc: 'passage: ' }],
]

export function prefixesFor(model: string): Prefixes {
  const name = (model.split('/').at(-1) ?? '').split(':')[0]?.toLowerCase() ?? ''
  return TABLE.find(([head]) => name.startsWith(head))?.[1] ?? NO_PREFIX
}

/** model_key 에 붙는 앞말의 표시(여덟 글자) */
export function prefixMark(docPrefix: string): string {
  return createHash('sha256').update(docPrefix, 'utf8').digest('hex').slice(0, 8)
}
