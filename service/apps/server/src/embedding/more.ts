/**
 * 임베딩의 쓸모를 응답의 꼴로: 준비 n/m, 글이 거의 같은 문서, 자리와 갈래의 짐작. 응답의 원본은 v1/embedding-more.ts 입니다.
 *
 * 셈은 모두 찾기 일꾼이 합니다(seek.ts). 여기서는 켜져 있는지 보고 꼴만 맞춥니다. 장부를 바꾸지 않습니다.
 * 세거나 견주지 못했으면 0 이나 빈 목록 대신 오류를 던집니다.
 */
import { v1 } from '@ragdb/contract'
import { RagdbError, type Clock, type Scope } from '@ragdb/core'
import type { Store } from '@ragdb/store'
import type { SeekFailure } from './seek.ts'
import type { Embedding } from './service.ts'
import { TEXT_SIG_KIND } from './sign-step.ts'

export interface EmbeddingMore {
  /** recipe 를 주면 그 데이터세트에 실릴 글로 셉니다 */
  coverage(scope: Scope, recipe?: v1.DatasetRecipe): Promise<v1.EmbeddingCoverageResponse>
  nearText(scope: Scope): Promise<v1.NearTextResponse>
  nearCategories(scope: Scope, limit: number): Promise<v1.NearCategoriesResponse>
  /** 갈래마다 짐작한 문서 번호 모두. 꺼져 있으면 null */
  nearKinds(scope: Scope): Promise<Array<{ kind: v1.DocKindKey; docs: Array<{ itemId: string; title: string }> }> | null>
  nearDocs(scope: Scope): Promise<v1.NearDocsResponse>
}

export interface EmbeddingMoreDeps {
  store: Store
  clock: Clock
  /** 임베딩이 없는 조립이면 null. 꺼진 것으로 답합니다 */
  embedding: Pick<Embedding, 'isOn' | 'seek'> | null
}

/** docs/list 의 ?group= 열쇠 */
export const nearGroupKey = (kind: v1.DocKindKey): string => `near:${kind}`

export function createEmbeddingMore(deps: EmbeddingMoreDeps): EmbeddingMore {
  const { store, clock, embedding } = deps
  const notCompared = (): RagdbError => new RagdbError('internal', '글을 견주지 못했습니다. 잠시 뒤에 다시 해 주세요.')
  const isOn = async (scope: Scope): Promise<boolean> => embedding !== null && (await embedding.isOn(scope))
  /** 만든 벡터가 하나도 없으면 근거가 없는 것이고, 그 밖의 실패는 견주지 못한 것입니다 */
  const noneOrThrow = (failure: SeekFailure): [] => {
    if (failure.code === 'no-set') return []
    throw notCompared()
  }

  const nearKinds: EmbeddingMore['nearKinds'] = async (scope) => {
    if (embedding === null || !(await isOn(scope))) return null
    const found = await embedding.seek.nearKinds(scope)
    return found.ok ? found.kinds : noneOrThrow(found)
  }

  return {
    async coverage(scope, recipe) {
      if (embedding === null || !(await isOn(scope))) return { state: 'off', ready: 0, total: 0, failed: 0 }
      const counted = await embedding.seek.coverage(scope, { unset: true, ...(recipe === undefined ? {} : { recipe }) })
      if (counted === null) throw new RagdbError('internal', '글을 세지 못했습니다. 잠시 뒤에 다시 해 주세요.')
      return { state: 'ready', ...counted }
    },

    async nearText(scope) {
      if (embedding === null) throw new RagdbError('conflict', '지금은 글을 견줄 수 없습니다.')
      // 도는지를 먼저 봅니다. 나중에 보면, 그사이 끝난 준비를 '모자란데 돌지도 않음'으로 답합니다.
      const moving = await store.db.selectFrom('job').select('id').where('workspace_id', '=', scope.workspaceId).where('kind', '=', TEXT_SIG_KIND).where('status', 'in', ['queued', 'leased']).where('run_after', '<=', clock.now()).limit(1).executeTakeFirst()
      const found = await embedding.seek.nearText(scope, v1.NEAR_TEXT.threshold)
      if (!found.ok) throw notCompared()
      const { ready, total, docs, capped } = found
      const percent = (value: number): string => `${Math.round(value * 100)}%`
      const groups = found.groups.map(
        ({ min, max, members }): v1.NearTextGroup => ({
          id: `nt_${(members[0] as { sha256: string }).sha256.slice(0, 16)}`,
          similarity: { min, max },
          confidence: min >= 0.95 ? 'high' : min >= 0.88 ? 'medium' : 'low',
          decidedBy: 'text',
          evidence: `글이 ${percent(min) === percent(max) ? percent(min) : `${percent(min)}~${percent(max)}`} 겹칩니다(다섯 글자씩 끊어 견준 어림).`,
          members: members.map(({ itemId, sourceId, title, path, kind, chars }) => ({ itemId, sourceId, title, path, kind, chars })),
        }),
      )
      groups.sort((a, b) => b.similarity.max - a.similarity.max || (a.id < b.id ? -1 : 1))
      return { state: 'ready', model: null, threshold: v1.NEAR_TEXT.threshold, docs, capped, pendingDocs: total - ready, groups, ready, total, running: moving !== undefined }
    },

    async nearCategories(scope, limit) {
      if (embedding === null || !(await isOn(scope))) return { state: 'off', items: [] }
      const found = await embedding.seek.nearCategories(scope, limit)
      return { state: 'ready', items: found.ok ? found.rows : noneOrThrow(found) }
    },

    nearKinds,

    async nearDocs(scope) {
      const kinds = await nearKinds(scope)
      if (kinds === null) return { state: 'off', groups: [] }
      return {
        state: 'ready',
        groups: kinds.map(({ kind, docs }) => ({
          key: nearGroupKey(kind),
          source: 'near' as const,
          kind,
          clue: null,
          confidence: 'ask' as const,
          words: [],
          place: null,
          count: docs.length,
          itemIds: docs.slice(0, v1.DOC_LIMITS.items).map((doc) => doc.itemId),
          samples: [...new Set(docs.map((doc) => doc.title))].slice(0, v1.DOC_LIMITS.samples),
        })),
      }
    },
  }
}
